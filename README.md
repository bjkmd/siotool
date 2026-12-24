# siotool

[![CI](https://github.com/bjkmd/siotool/actions/workflows/ci.yml/badge.svg)](https://github.com/bjkmd/siotool/actions/workflows/ci.yml)

UI performance tests for user journeys, built on [sitespeed.io](https://www.sitespeed.io/):
page objects, performance budgets per network profile, and a plugin that turns
the budget into metrics so a Grafana heatmap can show which page drifted away
from its budget and when.

![Grafana dashboard: distance to budget per page](docs/img/dashboard.png)

_Rows are the measured pages of the journey, columns are time: 14 runs. A
cell shows how far the page was from its budget, for the rule that is closest
to (or furthest over) its limit: green is within budget or less than 10 %
over, yellow 10 % or more, red 20 % or more. For this screenshot the budgets
were set 50-80 % above the medians of the machine, and the three runs between
17:17 and 17:22 were executed with 4x CPU throttling to simulate a regression.
The red cells in the second and fifth run are not staged: the product list
took twice as long as usual to arrive. That is the noise an alert has to
ignore._

## What is in here

| | |
|---|---|
| **Journeys as code** | A test reads like the user story: `productPage.openCart()`, `cartPage.deleteFirstItem()`, wrapped in `measure.start('09_CartPage_full')` / `measure.stop()`. Page objects hide the selectors, every action is logged, a failed action stores a screenshot and ends the run as failed. |
| **In-page measurements** | Opening a dialog or filtering a list never shows up in navigation metrics. `timeUntilSettled` measures it inside the page with a `MutationObserver` and the User Timing API. |
| **Budgets per network profile** | `PROFILE=4g` selects the throttling config and the matching budget file. One parameter for the CI job. |
| **Budget metrics plugin** | sitespeed.io checks the budget and reports the verdict, but the limits never reach the time series database. `plugins/budget-metrics` publishes value, limit and distance for every rule to Graphite/Prometheus. |
| **Monitoring stack** | `docker compose up` gives you graphite_exporter, Prometheus, Grafana with the dashboard provisioned, unit-tested alert rules and links from the graph to the HTML report with video. |

```mermaid
flowchart LR
  subgraph run["Test run (hourly, per network profile)"]
    J[Journey + page objects] --> S[sitespeed.io]
    B[(budgets/&lt;profile&gt;.json)] --> S
    S --> BP[budget plugin]
    BP -- budget.result --> P[budget-metrics plugin]
    P -- budget.pageSummary --> G[graphite plugin]
  end
  G -- Graphite protocol --> E[graphite_exporter]
  E -- scrape --> PR[Prometheus]
  PR --> GR[Grafana heatmap]
  PR --> A[Alerts: red 3 runs in a row, run failed, no results]
  S -- HTML, video, HAR --> R[(S3 / static hosting)]
  S -- annotation with link --> GR
  GR -. click a run .-> R
```

## Quick start

Requirements: Docker. The throttled profiles (`4g`, `3g`) also need a Linux
host, see [Network profiles and budgets](#network-profiles-and-budgets).

```bash
# Run the demo journey against https://www.demoblaze.com with the native network
./scripts/run.sh

# The same journey on a throttled 4g connection, checked against budgets/4g.json
PROFILE=4g ./scripts/run.sh
```

The HTML report with video, filmstrip, waterfall and CPU profile of every
measured page is written to `sitespeed-result/`. The exit code is non-zero
when an action fails or a budget is exceeded.

With the monitoring stack:

```bash
docker compose -f monitoring/docker-compose.yml up -d
MONITORING=1 ./scripts/run.sh        # repeat a few times to get a history
./scripts/check-monitoring.sh        # optional: did the run arrive everywhere? (needs jq)
```

Then open Grafana at <http://localhost:3000> (the dashboard is the home page).

Without Docker: `RUNNER=npx ./scripts/run.sh` starts the same sitespeed.io
version from npm and uses your local Chrome. Video and visual metrics
then need ffmpeg and the
[visual metrics dependencies](https://www.sitespeed.io/documentation/sitespeed.io/installation/).

## Repository layout

```
journeys/                 user journeys, one file per scenario
lib/                      page objects, actions wrapper, same-page measurements, in-page timing
plugins/budget-metrics/   sitespeed.io plugin: budget result -> metrics
config/                   sitespeed.io settings: base + one file per network profile
budgets/                  performance budget per network profile
monitoring/               graphite_exporter, Prometheus, Grafana dashboard, alert rules and their tests
deploy/                   Dockerfile and example Kubernetes CronJob
scripts/                  run a journey for one profile; check the monitoring pipeline
test/                     unit tests
```

## Writing a journey

```js
// journeys/demoblaze.mjs
export default async function demoblazeJourney(context, commands) {
  const landingPage = new LandingPage(context, commands);
  const homePage = new HomePage(context, commands);
  const cartPage = new CartPage(context, commands);

  await commands.measure.start('01_LandingPage');
  await landingPage.open();
  await commands.measure.stop();

  await commands.measure.start('02_CartPage_empty');
  await landingPage.openCart();
  await commands.measure.stop();

  await commands.measure.start('04_HomePage_ContactForm');
  await measureSamePage(commands);
  await homePage.openContactForm();
  await commands.measure.stop();
  // ...
}
```

- **`commands.measure.start(name)` ... `commands.measure.stop()`** is one
  measured page, however many actions are in between. The name is what the
  page is called in the report, in the budget file, in the Graphite key and on
  the heatmap. If an action throws, the script ends there: sitespeed.io marks
  the run as failed, the pages measured so far are still reported and the
  exit code is non-zero.
  A second journey is another file in `journeys/`, started with
  `TEST=journeys/<name>.mjs ./scripts/run.sh`. Its measurements need a place
  in the budget files; `npm test` names the ones that have none.
- **Page objects** ([lib/pages/demoblaze.mjs](lib/pages/demoblaze.mjs)): one
  class per page, one method per thing a user can do there, so the journey
  has no selectors in it.
- **`Actions`** ([lib/actions.mjs](lib/actions.mjs)) wraps the browsertime
  commands: one log line per action with the page object that issued it. When
  an action fails, a screenshot of that moment is stored in the result folder
  and the log names it (`error_<n>_<page object>_<action>.jpg`; it is filed
  under the page the browser was on, not under the failing measurement).

```
INFO: Start to measure 05_HomePage_Laptops
INFO: [HomePage] timeUntilSettled productListRendered #tbodyid
INFO: [HomePage] clickAndWait link:Laptops
INFO: [HomePage] productListRendered took 66 ms
```

To debug a journey run it with a visible browser and
`RUNNER=npx ./scripts/run.sh --debug`: the script pauses at every
`commands.debug.breakpoint()` with DevTools open.

### Measuring several actions on the same page

A measurement does not have to navigate. Two details make that work:

1. **A measurement needs its own page in the HAR.** It gets one only if the
   browser reported a navigation and sent at least one request while it was
   running. A dialog that opens client side does neither, a button that
   only fetches data does the second but not the first. sitespeed.io then
   logs `Could not add meta data to the HAR, miss page N` and
   `PageIndex out of range`, and the HAR no longer matches the measurements.
   `measureSamePage(commands)` ([lib/samePage.mjs](lib/samePage.mjs)), called
   right after `measure.start`, issues a same-document navigation to the
   current URL plus one `HEAD` request, which is enough. The URL does not
   change.
2. **Navigation metrics are meaningless for such a measurement** because the document
   was loaded long before: LCP, FCP and TTFB just repeat the last page load.
   Measure the interaction itself:

```js
// lib/pages/demoblaze.mjs
await this.actions.timeUntilSettled('productListRendered', '#tbodyid', () =>
  this.actions.clickAndWait(`link:${name}`)
);
```

[lib/userTiming.mjs](lib/userTiming.mjs) puts a `MutationObserver` on the
element, takes the start from the timestamp of the pointer or key event itself
(the WebDriver round trip is not part of the result) and the end from the last
mutation once the element has been quiet for 300 ms. Both are stored as User
Timing marks with a measure between them, so the value appears in the report,
in the Chrome trace, in Graphite, and can have a budget.

It measures until the DOM stops changing, not until the pixels are painted or
the images of the new markup are loaded. An element that changes in two phases
further apart than the quiet time (spinner first, data later) is reported
after the first phase: watch the element that only changes with the data, or
raise `quiet`.

Why not something built in? Interaction to Next Paint ends at the first paint
after the input, which for a list that arrives with an API response is the
click feedback, not the list. Element Timing needs an `elementtiming`
attribute in the markup of the application under test. Visual metrics need
the video and say that pixels changed, not which part of the page it was.
This needs nothing from the application and names the element.

What it is good for: in one of the runs for this README the shop's API needed
two seconds instead of the usual 50 ms to answer a category request.
`productListRendered` was 1998 ms and its budget failed. The navigation
metrics of that measurement cannot show this.

## Network profiles and budgets

```
config/base.json      browser, video, visual metrics, CPU, plugin
config/native.json    extends base, no throttling,  budgets/native.json
config/4g.json        extends base, 4g throttling,  budgets/4g.json
config/3g.json        extends base, 3g throttling,  budgets/3g.json
```

A budget is only meaningful for the network it was set for, so each profile
has its own file. Budgets are grouped by what a measurement does:

```json
{
  "budget": {
    "01_LandingPage": { "transferSize": { "total": 2500000 } }
  },
  "groups": {
    "documentLoads": {
      "pages": ["01_LandingPage", "02_CartPage_empty", "..."],
      "requests": { "total": 40 },
      "transferSize": { "total": 1000000 },
      "timings": { "largestContentfulPaint": 2500, "firstContentfulPaint": 1800, "backEndTime": 800 }
    },
    "categoryFilter": {
      "pages": ["05_HomePage_Laptops", "06_HomePage_Monitors", "07_HomePage_Phones"],
      "requests": { "total": 40 },
      "transferSize": { "total": 1000000 },
      "usertimings": { "productListRendered": 1000 }
    },
    "contactForm": {
      "pages": ["04_HomePage_ContactForm"],
      "usertimings": { "contactFormOpened": 600 }
    }
  }
}
```

Measurements that load a document get navigation timings, measurements that
only change the page get a user timing.

The limits in this repository are deliberately loose. For the native profile
LCP, FCP and TTFB use the "good" thresholds web.dev publishes (2.5 s, 1.8 s,
0.8 s), for 4g the "needs improvement" ones (4 s, 3 s, 1.8 s); the rest is my
own choice. Those thresholds are meant for field data, and the demo shop
loads in a fraction of them, so these budgets only catch a page that falls
apart. That is on purpose: CI runs on shared runners against a shop I do not
control, and a tight limit there would test the runner. For an application
you own, derive the limit from its baseline, as it was done for the
screenshot above: run the journey ten times on the machine that will run it,
take the median per page and add the margin you are willing to lose. Keep in
mind that the browser session continues through the journey, so every page
after the first is measured with a warm cache, like a visitor who clicks
through the shop.

sitespeed.io matches a budget to a page by its name and says nothing when a
name matches no page; a user timing that does not exist is only a line in the
log. [test/budgets.test.mjs](test/budgets.test.mjs) therefore checks that
every `measure.start` name of the journeys is in exactly one group of every
budget file and that every budgeted user timing is measured by a page object,
so a rename cannot silently drop a budget.

Throttling uses `tc`. It needs a Linux host with the `ifb` kernel module
(`sudo modprobe ifb numifbs=1`) and `--cap-add NET_ADMIN` for the container,
which the run script adds.

## The budget metrics plugin

sitespeed.io evaluates the budget at the end of a run and hands the outcome
to the HTML report, the JUnit/TAP/JSON output, a webhook and the exit code.
The measured values reach the time series database, the limits and the
verdict do not. A dashboard therefore cannot show how close a page is to its
budget over time, and an alert cannot ask for "three runs in a row".

[plugins/budget-metrics](plugins/budget-metrics/index.mjs) listens for the
`budget.result` message on the sitespeed.io message queue and posts one
`budget.pageSummary` message per page. The Graphite plugin forwards
`*.pageSummary` messages, so no second connection is needed:

```
sitespeed_io.default.demoblaze.pageSummary.www_demoblaze_com.08_ProductPage.budget.chrome.4g.timings.Largest_Contentful_Paint.value        2710
sitespeed_io.default.demoblaze.pageSummary.www_demoblaze_com.08_ProductPage.budget.chrome.4g.timings.Largest_Contentful_Paint.limit        4000
sitespeed_io.default.demoblaze.pageSummary.www_demoblaze_com.08_ProductPage.budget.chrome.4g.timings.Largest_Contentful_Paint.diffPercent  -32.25
sitespeed_io.default.demoblaze.pageSummary.www_demoblaze_com.08_ProductPage.budget.chrome.4g.timings.Largest_Contentful_Paint.passed       1
```

`diffPercent` is `(value - limit) / limit`: positive means over budget. For
budgets with a lower bound (scores) the sign is flipped, so positive always
means "worse than the budget". A rule with the limit 0 has no percentage; it
is published with `value`, `limit` and `passed` only and counts in the "Rules
over budget" panel, not on the heatmap. Every page also gets
`...budget.chrome.4g.run.timestamp`, the time of the run, so the dashboard can
tell how old its picture is.

Three things worth knowing if you write a plugin like this:

- The Graphite plugin forwards a message only if the second part of its type
  is `pageSummary` or `summary` (`run` can be switched on), and it adds
  browser and connectivity to the key only for its own list of built-in
  tools. That is why the plugin uses the type `budget.pageSummary` and puts
  browser and connectivity into the data.
- The budget result knows a page only by its alias. The plugin remembers URL
  and group of every `browsertime.pageSummary` to give its own message the
  fields Graphite builds the key from.
- In a script with several pages sitespeed.io 44.7 reports the request and
  size rules of a page more than once: the budget page of the HTML report and
  the "N working" line of the log count every copy. The plugin publishes each
  rule once.

The plugin has no dependencies and is enabled in `config/base.json`
(`plugins.add`). To use it elsewhere copy the folder and add
`--plugins.add ./plugins/budget-metrics/index.mjs`.

## Monitoring

[monitoring/docker-compose.yml](monitoring/docker-compose.yml) starts:

| Service | Role |
|---|---|
| `graphite-exporter` | Accepts the Graphite protocol from sitespeed.io and exposes Prometheus metrics. [mapping.yml](monitoring/graphite-exporter/mapping.yml) turns key parts into labels (`page`, `connectivity`, `metric`, ...) and drops the thousands of keys the dashboard does not use. |
| `prometheus` | Scrapes the exporter and evaluates the [alert rules](monitoring/prometheus/alerts.yml). |
| `grafana` | Dashboard and data source are provisioned. |
| `results` | nginx serving `sitespeed-result/`, the local stand-in for an S3 bucket. |

The dashboard is built for one workflow:

1. The **heatmap** (Grafana's status history panel) shows the measured pages
   against time for the selected network profile. With "Budget metric: All" a
   cell is the worst rule of that page; pick one metric to follow it alone. A
   page that turns yellow or red is easy to spot.
2. Pick that page in the **Page** drop-down. The panels and collapsed rows
   below show its budget rules over time and its standard sitespeed.io
   metrics: navigation and user timings, visual metrics, CPU time per category
   and long tasks, requests and size per content type.
3. Every run leaves an **annotation** with a link to its HTML report. Open the
   last green run and the first red one and compare the videos side by side.

The exporter repeats the last result of a test for 90 minutes and then drops
it, so with hourly runs the series have no gaps while the test is healthy. A
hole in the heatmap means the test did not report, and "Last run" shows the
age of what you are looking at.

### Alerts and noise

A single run of a browser test is noisy, so a single slow run changes nothing
but the colour of one cell: the heatmap only turns yellow from 10 % over
budget, and the budget alert needs three runs in a row.

How noisy? The screenshot at the top is 14 runs from one machine within 35
minutes, 11 of them without throttling. In those 11:

| | Median | Lowest - highest |
|---|---|---|
| LCP of the landing page (cold cache) | 208 ms | 176 - 472 ms |
| LCP of the six pages after it | 100 - 228 ms | within about ±20 % of the median on five pages, +50 % once on the sixth |
| `productListRendered` (waits for the shop's API) | 69 - 81 ms | 61 - 178 ms |
| `contactFormOpened` (no network involved) | 169 ms | 160 - 171 ms |

Three of the eleven runs exceeded a budget, two of them by more than 20 %,
each time in the category filter and never in consecutive runs. The three
throttled runs put four pages into the red three times in a row. An alert on
a single run would have called somebody twice for nothing; three in a row
tells the two apart. The price is time: with hourly runs the alert comes two
hours after the first red cell, and the heatmap is where it shows earlier.
One machine and one afternoon: an illustration, not a statistic.

| Alert | Fires when |
|---|---|
| `PerformanceBudgetExceeded` | A rule was red on the heatmap (20 % or more over budget) in three runs in a row. A missed run in between neither resets the count nor adds to it. |
| `PerformanceTestFailed` | An action of the last run threw an error. The pages before it are still reported, the pages after it are not. This one does react to a single run: it is about the test, not about a measurement. |
| `PerformanceTestNotReporting` | Nothing arrived for more than 90 minutes. A dashboard without red cells is otherwise indistinguishable from a test that stopped running. |
| `PerformanceMetricsExporterDown` | Prometheus cannot scrape the exporter. |

The rules have [unit tests](monitoring/prometheus/alerts.test.yml)
(`promtool test rules`) for the cases that are easy to get wrong: three red
runs fire and a green fourth run ends it, one or two red runs followed by
silence stay quiet, a missed run does not reset the count. The compose file
has no Alertmanager: firing alerts are visible in Prometheus and in the
"Firing alerts" panel, and where they should be routed depends on the
installation.

## Running it for real

Scheduled runs need two more things than the demo; both are flags of
sitespeed.io:

- **A scheduler.** [deploy/Dockerfile](deploy/Dockerfile) bakes journeys,
  budgets and the plugin into the official image, and
  [deploy/k8s/cronjob.yaml](deploy/k8s/cronjob.yaml) is an example CronJob
  that runs one network profile every hour. Two browsers on one node measure
  each other, so the profiles start at different minutes and an anti-affinity
  rule keeps their pods on different nodes. Credentials come from a secret
  through the environment, not through the argument list.
- **Result storage.** `--s3.bucketname` uploads the HTML report and
  `--resultBaseURL` tells sitespeed.io where humans can reach it, which is
  what the Grafana annotations link to.

A run is one iteration; the smoothing happens over consecutive runs (see
[Alerts and noise](#alerts-and-noise)).

What is verified and what is not: the image from the Dockerfile runs the
journey in CI, reports to the compose stack, and
[scripts/check-monitoring.sh](scripts/check-monitoring.sh) checks every hop:
exporter mapping, Prometheus, alert rules, dashboard, annotations, report
link. The CronJob manifest is an example. It has not been run against a
cluster from this repository, and neither has the upload to S3.

## Development

```bash
npm ci
npm run lint
npm test        # plugin, in-page timing, budget files against the journey
```

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) lints, runs the unit
tests and the alert rule tests, runs the journey with the `native` and `4g`
profiles against their budgets, and runs it once more from the built image
against the monitoring stack. The HTML reports are attached to the workflow
run as artifacts.

The journey jobs test a public demo shop that this repository does not
control. A red job can be the shop having a slow minute, which is what a
budget is there to show: look at the report before blaming the code.

## Background

The first version of this repository was the demo for a public talk about UI
performance testing with sitespeed.io in 2021. Version 2 is a rewrite for
sitespeed.io 44: ES modules and the current scripting API, the budget metrics
plugin, network profiles and the monitoring stack.

## License

[MIT](LICENSE)
