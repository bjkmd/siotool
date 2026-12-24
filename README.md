# siotool

[![CI](https://github.com/bjkmd/siotool/actions/workflows/ci.yml/badge.svg)](https://github.com/bjkmd/siotool/actions/workflows/ci.yml)

UI performance tests for user journeys, built on [sitespeed.io](https://www.sitespeed.io/):
page objects, performance budgets per network profile, and a plugin that turns
the budget into metrics so a Grafana heatmap can show which page drifted away
from its budget and when.

![Grafana dashboard: distance to budget per page](docs/img/dashboard.png)

_Every cell is one test run of one page: green is within budget, yellow more
than 10 % over, red more than 20 % over. For this screenshot the budgets were
tightened to the baseline of the machine and three runs were executed with 4x
CPU throttling to simulate a regression._

## What is in here

| | |
|---|---|
| **Journeys as code** | A test reads like the user story: `step('09_CartPage_full', () => product.openCart())`. Page objects hide the selectors, every action is logged, a failed action stores a screenshot. |
| **In-page measurements** | Opening a dialog or filtering a list never shows up in navigation metrics. `timeUntilSettled` measures it inside the page with a `MutationObserver` and the User Timing API. |
| **Budgets per network profile** | `PROFILE=4g` selects the throttling config and the matching budget file. One parameter for the CI job. |
| **Budget metrics plugin** | sitespeed.io checks the budget but only reports it in HTML/JUnit. `plugins/budget-metrics` publishes value, limit and distance for every rule to Graphite/Prometheus. |
| **Monitoring stack** | `docker compose up` gives you graphite_exporter, Prometheus, Grafana with the dashboard provisioned, an alert rule and links from the graph to the HTML report with video. |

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
  PR --> A[Alert: red for 3 h]
  S -- HTML, video, HAR --> R[(S3 / static hosting)]
  S -- annotation with link --> GR
  GR -. click a run .-> R
```

## Quick start

Requirements: Docker. Nothing else.

```bash
# Run the demo journey against https://www.demoblaze.com with the native network
./scripts/run.sh

# The same journey on a throttled 4g connection, checked against budgets/4g.json
PROFILE=4g ./scripts/run.sh
```

The HTML report with video, filmstrip, waterfall and CPU profile of every step
is written to `sitespeed-result/`. The exit code is non-zero when a step fails
or a budget is exceeded.

With the monitoring stack:

```bash
docker compose -f monitoring/docker-compose.yml up -d
MONITORING=1 ./scripts/run.sh        # repeat a few times to get a history
```

Then open Grafana at <http://localhost:3000> (the dashboard is the home page).

Without Docker: `RUNNER=npm ./scripts/run.sh` starts the same sitespeed.io
version through `npx` and uses your local Chrome. Video and visual metrics
then need ffmpeg and the
[visual metrics dependencies](https://www.sitespeed.io/documentation/sitespeed.io/installation/).

## Repository layout

```
journeys/                 user journeys, one file per scenario
lib/                      step helper, actions wrapper, in-page timing, page objects
plugins/budget-metrics/   sitespeed.io plugin: budget result -> metrics
config/                   sitespeed.io settings: base + one file per network profile
budgets/                  performance budget per network profile
monitoring/               graphite_exporter, Prometheus, Grafana dashboard, alert rule
deploy/                   Dockerfile and example Kubernetes CronJob
scripts/run.sh            runs a journey for one profile (Docker or local)
test/                     unit tests
```

## Writing a journey

```js
// journeys/demoblaze.mjs
export default async function demoblazeJourney(context, commands) {
  const step = createStep(context, commands);
  const landing = new LandingPage(context, commands);

  await step('01_LandingPage', () => landing.open());
  const emptyCart = await step('02_CartPage_empty', () => landing.openCart());
  const home = await step('03_HomePage', () => emptyCart.openHome());

  await step('04_HomePage_ContactForm', () => home.openContactForm(), { inPage: true });
  await home.closeContactForm();
  await step('05_HomePage_Laptops', () => home.openCategory('Laptops'));
  // ...
}
```

- **`step(alias, action)`** ([lib/journey.mjs](lib/journey.mjs)) is one measured
  page. The alias is its name in the report, in the budget file, in the
  Graphite key and on the heatmap. If the action throws, the measurement is
  closed as an error, the journey stops and the run fails.
- **Page objects** ([lib/pages/demoblaze.mjs](lib/pages/demoblaze.mjs)) return
  the page the browser ends up on, so the test has no selectors in it.
- **`Actions`** ([lib/actions.mjs](lib/actions.mjs)) wraps the browsertime
  commands: one log line per action with the page object that issued it, and a
  screenshot in the report when an action fails.

```
INFO: Start to measure 05_HomePage_Laptops
INFO: [HomePage] timeUntilSettled productListRendered #tbodyid
INFO: [HomePage] clickAndWait link:Laptops
INFO: [HomePage] productListRendered took 66 ms
```

To debug a journey run it with a visible browser and
`RUNNER=npm ./scripts/run.sh --debug`: the script pauses at every
`commands.debug.breakpoint()` with DevTools open.

### Measuring several actions on the same page

A step does not have to navigate. Two details make that work:

1. **A measurement needs its own page in the HAR.** sitespeed.io gets one only
   if the browser reported a navigation and sent at least one request while
   the step was measured. A dialog that opens purely client side does neither,
   and the report then fails with `PageIndex out of range` for that page and
   all later ones. `{ inPage: true }` issues a same-document navigation to the
   current URL plus one `HEAD` request at the start of the step, which is
   enough. The URL does not change.
2. **Navigation metrics are meaningless for such a step** because the document
   was loaded long before. Measure the interaction itself:

```js
// lib/pages/demoblaze.mjs
await this.actions.timeUntilSettled('productListRendered', '#tbodyid', () =>
  this.actions.clickAndWait(`link:${name}`)
);
```

[lib/userTiming.mjs](lib/userTiming.mjs) puts a `MutationObserver` on the
element, takes the start from the timestamp of the click or key press itself
(the WebDriver round trip is not part of the result) and the end from the last
mutation once the element has been quiet for 300 ms. Both are stored as User
Timing marks with a measure between them, so the value appears in the report,
in the Chrome trace, in Graphite, and can have a budget.

## Network profiles and budgets

```
config/base.json      browser, video, visual metrics, CPU, plugin
config/native.json    extends base, no throttling,  budgets/native.json
config/4g.json        extends base, 4g throttling,  budgets/4g.json
config/3g.json        extends base, 3g throttling,  budgets/3g.json
```

A budget is only meaningful for the network it was set for, so each profile
has its own file. Budgets are grouped by what a step does:

```json
{
  "budget": {
    "requests": { "total": 40 },
    "transferSize": { "total": 1000000 },
    "01_LandingPage": { "transferSize": { "total": 2500000 } }
  },
  "groups": {
    "documentLoads": {
      "pages": ["01_LandingPage", "02_CartPage_empty", "..."],
      "timings": { "largestContentfulPaint": 2500, "firstContentfulPaint": 1800, "backEndTime": 800 }
    },
    "categoryFilter": {
      "pages": ["05_HomePage_Laptops", "06_HomePage_Monitors", "07_HomePage_Phones"],
      "usertimings": { "productListRendered": 1000 }
    }
  }
}
```

The native limits are the "good" thresholds of the Core Web Vitals, the 4g
limits the "needs improvement" ones. Throttling uses `tc` and therefore needs
`--cap-add NET_ADMIN` in Docker (the run script adds it) and the `ifb` kernel
module on the host (`sudo modprobe ifb numifbs=1`).

## The budget metrics plugin

sitespeed.io evaluates the budget at the end of a run and hands the outcome
to the HTML report, the JUnit/TAP output and the exit code. It is not sent to
the time series database, so there is no way to plot how close a page is to
its budget or to alert on it.

[plugins/budget-metrics](plugins/budget-metrics/index.mjs) listens for the
`budget.result` message on the sitespeed.io message queue and posts one
`budget.pageSummary` message per page. The Graphite plugin forwards every
`*.pageSummary` message, so no second connection is needed:

```
sitespeed_io.default.demoblaze.pageSummary.www_demoblaze_com.08_ProductPage.budget.chrome.4g.timings.Largest_Contentful_Paint.value        2710
sitespeed_io.default.demoblaze.pageSummary.www_demoblaze_com.08_ProductPage.budget.chrome.4g.timings.Largest_Contentful_Paint.limit        4000
sitespeed_io.default.demoblaze.pageSummary.www_demoblaze_com.08_ProductPage.budget.chrome.4g.timings.Largest_Contentful_Paint.diffPercent  -32.25
sitespeed_io.default.demoblaze.pageSummary.www_demoblaze_com.08_ProductPage.budget.chrome.4g.timings.Largest_Contentful_Paint.passed       1
```

`diffPercent` is `(value - limit) / limit`: positive means over budget. For
budgets with a lower bound (scores) the sign is flipped, so positive always
means "worse than the budget".

Two things worth knowing if you write a plugin like this:

- The Graphite plugin only forwards messages whose type ends in `pageSummary`,
  `summary` or `run`, and it only adds browser and connectivity to the key for
  its own list of built-in tools. That is why the plugin uses the type
  `budget.pageSummary` and puts browser and connectivity into the data.
- The budget result knows a page only by its alias. The plugin remembers URL
  and group of every `browsertime.pageSummary` to give its own message the
  fields Graphite builds the key from.

The plugin has no dependencies and is enabled in `config/base.json`
(`plugins.add`). To use it elsewhere copy the folder and add
`--plugins.add ./plugins/budget-metrics/index.mjs`.

## Monitoring

[monitoring/docker-compose.yml](monitoring/docker-compose.yml) starts:

| Service | Role |
|---|---|
| `graphite-exporter` | Accepts the Graphite protocol from sitespeed.io and exposes Prometheus metrics. [mapping.yml](monitoring/graphite-exporter/mapping.yml) turns key parts into labels (`page`, `connectivity`, `metric`, ...) and drops the thousands of keys the dashboard does not use. |
| `prometheus` | Scrapes the exporter and evaluates the [alert rule](monitoring/prometheus/alerts.yml): more than 20 % over budget for three hours, i.e. three hourly runs in a row. |
| `grafana` | Dashboard and data source are provisioned. |
| `results` | nginx serving `sitespeed-result/`, the local stand-in for an S3 bucket. |

The dashboard is built for one workflow:

1. The **heatmap** shows pages against time for the selected network profile
   and budget metric. A page that turns yellow or red is easy to spot.
2. Pick that page in the **Page** drop-down. The collapsed rows below show its
   standard sitespeed.io metrics over the same time range: timings and visual
   metrics, CPU time per category and long tasks, requests and size per
   content type.
3. Every run leaves an **annotation** with a link to its HTML report. Open the
   last green run and the first red one and compare the videos side by side.

## Running it for real

Scheduled runs need three more things than the demo; all of them are flags of
sitespeed.io:

- **A scheduler.** [deploy/Dockerfile](deploy/Dockerfile) bakes journeys,
  budgets and the plugin into the official image, and
  [deploy/k8s/cronjob.yaml](deploy/k8s/cronjob.yaml) is an example CronJob
  that runs one network profile every hour. Give the pod dedicated CPU and
  never run two browsers on the same node at the same time, or the neighbours
  end up in your metrics.
- **Result storage.** `--s3.bucketname` uploads the HTML report and
  `--resultBaseURL` tells sitespeed.io where humans can reach it, which is
  what the Grafana annotations link to.
- **More than one iteration.** `--browsertime.iterations 3` or 5; the median
  is what the budget is checked against.

The CronJob manifest is an example and has not been run against a cluster from
this repository; the Docker image, the journey, the plugin and the monitoring
stack are exercised by CI and by the compose file.

## Development

```bash
npm ci
npm run lint
npm test        # unit tests of the plugin and the step helper (test/)
```

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) lints, runs the unit
tests, validates the Prometheus rules, builds the image and runs the journey
with the `native` and `4g` profiles against their budgets. The HTML reports
are attached to the workflow run as artifacts.

## Background

The first version of this repository was the demo for a public talk about UI
performance testing with sitespeed.io in 2021. Version 2 is a rewrite for
sitespeed.io 44: ES modules and the current scripting API, the budget metrics
plugin, network profiles and the monitoring stack.

## License

[MIT](LICENSE)
