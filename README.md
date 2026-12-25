# siotool

[![CI](https://github.com/bjkmd/siotool/actions/workflows/ci.yml/badge.svg)](https://github.com/bjkmd/siotool/actions/workflows/ci.yml)

siotool runs UI performance tests for user flows in Chrome with
[sitespeed.io](https://www.sitespeed.io/) 44.7.0. It checks each measured
step against its budget and can show results over time in Grafana.

sitespeed.io doesn’t send budget limits or results to Graphite. A small
[plugin](#budget-metrics-plugin) publishes them as metrics. Grafana shows
them as a heatmap and Prometheus alerts on them.

## Run the demo

The demo measures 11 **steps** in one browser session. A step can be a page
load or an action like opening a form.

With Docker installed, run this from the repository root.

```bash
./scripts/run.sh
```

- Open `sitespeed-result/demoblaze/<timestamp>/index.html` to see which steps passed.
  The report includes video, filmstrips, request waterfalls and CPU timings.
- The command exits with a nonzero status if an action throws or a step
  exceeds a limit.
- [Read the report](#read-the-report) explains what to look at.
- To compare runs over time, [start the Grafana stack](#monitoring).

To use your local Chrome, run `RUNNER=npx ./scripts/run.sh`.

- Video and visual metrics then require FFmpeg and the
  [visual metrics dependencies](https://www.sitespeed.io/documentation/sitespeed.io/installation/).
- A throttled profile then changes your machine’s network settings and
  needs sudo.

## Read the report

The report is sitespeed.io’s. siotool adds the step names, the budgets and
its own timings.

Start at **Budget**. Failing checks come first.

![Budget tab of the report with one failing check](docs/img/report-budget.png)

This run used 4× CPU throttling and tighter limits than the demo budgets,
so that something fails.

Then open the failing step under **Pages**.

![Summary of one step with filmstrip and loading phases](docs/img/report-step.png)

- **Summary** shows a filmstrip and where the time went.
- **Waterfall** lists every request.
- **CPU** shows what kept the main thread busy.
- **Rendering** has the video. It prints each metric at the moment it happens.

![Video of the product page loading, with metrics printed as they happen](docs/img/report-video.gif)

To find a regression, open the last good run and the first slow one.
Compare the videos first, then the waterfalls.

### Custom timings in the report

Steps 04–07 [time an interaction](#measure-an-interaction-without-a-page-load)
instead of a page load. The report shows that timing in two places.

**Metrics** lists the marks and the measure. The first number is when the
interaction started, counted from the page load. `duration` is the result.

![User Timing marks and the productListRendered measure in the Metrics tab](docs/img/report-user-timing.png)

**Budget** checks it against its limit like any other metric.

![Budget check of contactFormOpened, 259 ms against a limit of 230 ms](docs/img/report-budget-user-timing.png)

## Network profiles

`PROFILE` selects the network speed and the matching budget file.
The default, `native`, leaves your connection unchanged.

| Profile | Network | Config | Performance budget |
|---|---|---|---|
| `native` | No throttling | [config/native.json](config/native.json) | [budgets/native.json](budgets/native.json) |
| `4g` | 9 Mbit/s down and up, 85 ms round trip | [config/4g.json](config/4g.json) | [budgets/4g.json](budgets/4g.json) |
| `3g` | 1.6 Mbit/s down, 0.768 Mbit/s up, 150 ms round trip | [config/3g.json](config/3g.json) | [budgets/3g.json](budgets/3g.json) |

The speeds are the Browsertime presets for these profile names.

- [config/base.json](config/base.json) sets one iteration per run.
  All steps share a browser cache.
- `4g` and `3g` need a Linux host with the `ifb` kernel module. Throttling
  uses Linux `tc`. The script adds `--cap-add NET_ADMIN` to the container.

```bash
sudo modprobe ifb numifbs=1
PROFILE=4g ./scripts/run.sh
```

## How budgets work

Each step has a **performance budget**, a set of limits on measurements
such as load time and bytes transferred. One limit for one metric of one
step is a **budget rule**.

Suppose the shop’s main content should appear within 2.5 seconds.
Give the first step, `01_LandingPage`, a Largest Contentful Paint (LCP)
limit of 2,500 ms. An LCP of 2,600 ms fails that check.

If the empty cart needs the same limit, put both steps in a **group**.
A group is a list of steps that share limits.

This example uses two steps from [budgets/native.json](budgets/native.json).

```json
{
  "groups": {
    "documentLoads": {
      "pages": ["01_LandingPage", "02_CartPage_empty"],
      "timings": { "largestContentfulPaint": 2500 },
      "transferSize": { "total": 1000000 }
    }
  },
  "budget": {
    "01_LandingPage": { "transferSize": { "total": 2500000 } }
  }
}
```

`documentLoads` is our name for steps that load a new document.
The `pages` list uses the step names from the journey.

| Step | LCP limit | Transfer limit | Why |
|---|---:|---:|---|
| `01_LandingPage` | 2,500 ms | 2,500,000 bytes | The step overrides the group’s transfer limit. |
| `02_CartPage_empty` | 2,500 ms | 1,000,000 bytes | Both limits come from the group. |

**Where to edit a limit**

1. For all steps, set a default directly under `budget`. Don’t put page
   load timings there if some steps stay on the same page.
2. For several steps, set a shared limit in their group.
3. For one step, set the limit under its name in `budget`.

For each metric, the most specific setting wins.

### Demo budgets

Opening the form and filtering products keep the current document.
In such a step, LCP, FCP and TTFB repeat the previous page load.
The script [times those interactions](#measure-an-interaction-without-a-page-load)
instead.

| Group | Steps | What the budget checks |
|---|---|---|
| `documentLoads` | 01–03, 08–11 | Page load timings, request count and bytes transferred |
| `contactForm` | 04 | Time to open the contact form (`contactFormOpened`) |
| `categoryFilter` | 05–07 | Time to update the list (`productListRendered`), request count and bytes transferred |

Steps 10 and 11 include the click to delete an item and the server request.
Page load timings start with the reload, after the server confirms deletion.

**Time limits by network profile**

| Measurement | `native` | `4g` | `3g` |
|---|---:|---:|---:|
| Largest Contentful Paint (LCP) | 2,500 ms | 4,000 ms | 6,000 ms |
| First Contentful Paint (FCP) | 1,800 ms | 3,000 ms | 4,500 ms |
| Time to First Byte (TTFB, `backEndTime` in the file) | 800 ms | 1,800 ms | 2,500 ms |
| `contactFormOpened` | 600 ms | 600 ms | 600 ms |
| `productListRendered` | 1,000 ms | 2,000 ms | 4,000 ms |

- On all profiles, document loads and category filters allow 40 requests
  and 1 MB per step.
- Step 01 allows 2.5 MB (2,500,000 bytes). The 40-request limit still applies.

The demo limits are loose on purpose. The shop is a public site and CI
runs on shared runners, so tight limits would test the runner.

For your own site, run each profile ten times on the intended runner.
Take the median per step and metric, then add the slowdown you can accept.

## Write a journey

A **journey** is a script that performs a user’s actions in the browser.
The [demo](journeys/demoblaze.mjs) opens [Demoblaze](https://www.demoblaze.com),
filters products, adds items to the cart and removes two of them.

Put each script in `journeys/`. Keep selectors and browser actions in
[page objects](lib/pages/demoblaze.mjs).

- Wrap each step you want to measure in `commands.measure.start(name)`
  and `commands.measure.stop()`. Actions outside those calls can set up
  the next step, such as filling the cart.
- Give each step a unique name. Use that name in exactly one group in
  each budget file. It also appears in the HTML report and Grafana.

The first four steps in [journeys/demoblaze.mjs](journeys/demoblaze.mjs)
open the shop, visit the empty cart, return home and open the contact form.

```js
import { CartPage, HomePage, LandingPage } from '../lib/pages/demoblaze.mjs';
import { measureSamePage } from '../lib/samePage.mjs';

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

  await commands.measure.start('03_HomePage');
  await cartPage.openHome();
  await commands.measure.stop();

  await commands.measure.start('04_HomePage_ContactForm');
  await measureSamePage(commands);
  await homePage.openContactForm();
  await commands.measure.stop();
}
```

### Run a second journey

- `TEST` selects the script to run.
- `SLUG` names the test in Grafana’s **Test** menu and in Prometheus alerts.
  Give each journey its own name and reuse it across runs.

Changing `TEST` alone leaves `SLUG=demoblaze`. If two journeys share that
name and network profile, Prometheus can miss a stopped journey because
the other one still reports results.

For example, after creating `journeys/checkout.mjs` and starting the
[monitoring stack](#monitoring), run the new journey as `checkout`.

```bash
TEST=journeys/checkout.mjs SLUG=checkout MONITORING=1 ./scripts/run.sh
```

### Debug a step

[Actions](lib/actions.mjs) logs each action with the page object that called it.

```text
INFO: Start to measure 05_HomePage_Laptops
INFO: [HomePage] timeUntilSettled productListRendered #tbodyid
INFO: [HomePage] clickAndWait link:Laptops
INFO: [HomePage] productListRendered took 66 ms
```

- If an action throws, the journey stops. Look for
  `error_<n>_<page object>_<action>.jpg` in the results. It is stored under
  the page the browser was on, which may not be the step that failed.
  The log says whether the screenshot was saved.
- Run `RUNNER=npx ./scripts/run.sh --debug` to open DevTools and pause at
  `commands.debug.breakpoint()`. Enter `browsertime.pause = false` in the
  console to continue.

### Measure an interaction without a page load

Opening the contact form sends no request. A step with no network
requests may be missing from the HTTP Archive (HAR).

Call [`measureSamePage(commands)`](lib/samePage.mjs) immediately after
`measure.start`, as in step 04.

1. The helper clears timing entries from the previous interaction.
2. It calls `history.replaceState` with the current URL to signal a navigation
   without leaving the page.
3. It sends a `HEAD` request to that URL so Chrome has a request to record.

If the log says `Could not add meta data to the HAR, miss page N` or
`PageIndex out of range`, check that the HAR pages match the measured steps.

Steps 05–07 don’t need the helper. A category link has `href="#"` and
loads the list, so the click already gives Chrome a navigation and a request.

For the category filter, watch the element that contains the product list.

```js
// lib/pages/demoblaze.mjs
await this.actions.timeUntilSettled('productListRendered', '#tbodyid', () =>
  this.actions.clickAndWait(`link:${name}`)
);
```

[`timeUntilSettled`](lib/userTiming.mjs) records a User Timing measure in
the browser.

- **Start** — the first `pointerdown`, `mousedown`, `keydown` or `click` event.
- **End** — the last change a `MutationObserver` sees on `#tbodyid` or its
  descendants before 300 ms of quiet. The quiet period is excluded.

Set the limit for `productListRendered` under `usertimings` in the group.
The report shows the result under
[Metrics and Budget](#custom-timings-in-the-report).

- Use one timed interaction per step. The next call clears the previous measure.
- If a spinner appears before the data, the timer can stop too early.
  Narrow the selector or increase the `quiet` option (300 ms by default).
- The timer tracks DOM changes. Painting and image downloads can finish later.

## Monitoring

The [Compose stack](monitoring/docker-compose.yml) is for one machine: its
ports are only open on 127.0.0.1.

```bash
docker compose -f monitoring/docker-compose.yml up -d
MONITORING=1 ./scripts/run.sh
./scripts/check-monitoring.sh  # optional, needs curl and jq
```

For another profile, pass it to both scripts:
`PROFILE=4g MONITORING=1 ./scripts/run.sh`, then
`PROFILE=4g ./scripts/check-monitoring.sh`.

Open [Grafana](http://localhost:3000) and repeat the run to build a history.
Viewing is anonymous. The admin login is `admin`/`admin`.

![Grafana heatmap showing distance to budget by step](docs/img/dashboard.png)

- Rows are steps and columns are time intervals. The dashboard and the
  metrics call a step a page. With **Budget metric** set to **All**, each
  cell shows the worst percentage for that step.
- Yellow starts at 10% over budget and red at 20%. A smaller overrun
  stays green even though it fails the budget check.
- Choose a **Page** to inspect timings, CPU usage, long tasks, requests
  and transfer sizes. Each run leaves a blue marker, a Grafana annotation.
  Open it for the HTML report and video.

The screenshot shows 14 runs in 35 minutes.

- For it, the timing limits in `budgets/native.json` were replaced with
  tighter ones, roughly 35–80% above the machine’s medians.
- Three runs between 17:17 and 17:22 used 4× CPU throttling.
- The earlier red cells are normal noise: the product list arrived late.

| Service | Port | Role |
|---|---|---|
| `graphite-exporter` | 9109, [9108](http://localhost:9108/metrics) | Accepts Graphite data and exposes [mapped metrics](monitoring/graphite-exporter/mapping.yml). |
| [Prometheus](http://localhost:9090) | 9090 | Scrapes the exporter every 15 seconds, stores metrics and evaluates alerts. |
| [Grafana](http://localhost:3000) | 3000 | Displays the dashboard and links to reports. |
| `results` (nginx) | 8080 | Serves the HTML reports in `sitespeed-result/`. |

The exporter repeats each value for up to 90 minutes. One run can fill
several cells. Steps that a failed run didn’t reach still show the previous
result.

The exporter and Prometheus read their files at start. After you change or
pull [mapping.yml](monitoring/graphite-exporter/mapping.yml) or
[alerts.yml](monitoring/prometheus/alerts.yml), restart them. Without the
restart, new metrics are dropped and the budget alert can stay silent.

```bash
docker compose -f monitoring/docker-compose.yml restart graphite-exporter prometheus
```

[scripts/check-monitoring.sh](scripts/check-monitoring.sh) checks recent
results of one `SLUG` and `PROFILE`:

- the exporter has every metric family, and step and budget rule results
  less than 10 minutes old;
- Prometheus has scraped that result;
- the six alert and recording rules are loaded and healthy;
- the dashboard is provisioned;
- the newest run annotation is fresh and its report link works.

It doesn’t check that every step arrived, and it doesn’t run the dashboard
queries. A previous run of the same test and profile can pass within the
10-minute window: the script doesn’t link an annotation to a specific run.

### Alerts

View the [alert rules](monitoring/prometheus/alerts.yml) in
[Prometheus](http://localhost:9090/alerts). Compose doesn’t include Alertmanager.

One browser run is noisy. The budget alert therefore waits for three red
results in a row, so one slow run doesn’t alert anyone.

| Alert | When it fires |
|---|---|
| `PerformanceBudgetExceeded` | A budget rule was at least 20% over its limit in three reported runs in a row. |
| `PerformanceTestFailed` | An action threw an error in the last reported run. |
| `PerformanceTestNotReporting` | A test and profile seen in the past three days have no active budget results for 15 minutes, usually 105 minutes after the last result. |
| `PerformanceMetricsExporterDown` | Prometheus can’t scrape the exporter for five minutes. |

**Known limits**

- The time windows assume hourly runs. For another schedule, change the
  windows in `alerts.yml` and `--graphite.sample-expiry` in the Compose file.
  With runs every three hours, the budget alert never fires.
- A previous result below 20% can delay the budget alert by about
  10 minutes. The first new result below 20% clears it.
- The budget alert survives one missed run. If results stop, it clears about
  two and a half hours after the last one.
- `PerformanceTestNotReporting` tracks the whole test and profile. It won’t
  notice a single missing budget rule.
- A new test that has never reported a result triggers no alert.
- The **Firing alerts** panel omits exporter outages. Check Prometheus.

### Budget metrics plugin

The HTML report includes budget results. Use `--budget.output` for JUnit,
TAP or JSON, or `--webhook.url` for a summary.

sitespeed.io sends measured values to Graphite, but not the limits or the
pass/fail results. Without them, a dashboard can’t show how close a step is
to its budget.

With Graphite configured, [plugins/budget-metrics](plugins/budget-metrics/index.mjs)
publishes each budget rule’s numeric results.

- `value` is the measurement and `limit` is its budget.
- `passed` is 1 for a pass and 0 for a failure.
- For a maximum, `diffPercent = 100 × (value - limit) / abs(limit)`.
  For a minimum, reverse the sign. Positive values mean the rule failed.
- A zero limit has no percentage. The rule still counts toward the totals
  but doesn’t appear on the heatmap.
- `timestamp` is the time of the run, for rules with a percentage. The
  budget alert uses it to count the runs of each rule.

An LCP of 2,710 ms against a 4,000 ms limit gives `diffPercent=-32.25`.

[config/base.json](config/base.json) enables the plugin. To reuse it, copy the
folder and pass `--plugins.add ./plugins/budget-metrics/index.mjs`. No npm
install is needed.

## Scheduled runs

[deploy/Dockerfile](deploy/Dockerfile) packages the tests, budgets and plugin
in the official sitespeed.io image.

```bash
docker build -f deploy/Dockerfile -t siotool .
```

The [example Kubernetes CronJob](deploy/k8s/cronjob.yaml) runs `4g` hourly.
It sets `--budget.suppressExitCode=true` so a budget breach alone doesn’t
fail the job.

The manifest is an example. It hasn’t been run on a cluster, and the S3
upload is untested.

- Replace the image, service addresses and Secret references.
- Load `ifb` on nodes that run throttled profiles.
- Set `--s3.bucketname` and `--s3.region` for report uploads.
- Point `--resultBaseURL` at an address Grafana users can open.
  For a private bucket, use a proxy or CDN.

Use one CronJob per profile and stagger the schedules. Pod anti-affinity
keeps concurrent tests on separate nodes.

## Development

Use Node.js 22.13 or later in the 22.x series, or Node.js 24+.
The [alert tests](monitoring/prometheus/alerts.test.yml) require `promtool`.

```bash
npm ci
npm run lint
npm test
promtool test rules monitoring/prometheus/alerts.test.yml
```

[test/budgets.test.mjs](test/budgets.test.mjs) checks group membership
and User Timing names. It recognizes only single-quoted names.

Check each step in the report. If a User Timing is missing, sitespeed.io
logs an error and skips the rule.

**[CI checks](.github/workflows/ci.yml)**

- Lint, [unit tests](test/), Prometheus configuration and alert rules.
- The `native` and `4g` journeys against their budgets. CI keeps the reports
  for 14 days.
- The built image on `native` against Compose, followed by
  `./scripts/check-monitoring.sh`.

CI skips `3g`, Kubernetes and S3 uploads.

The shop is a public site. If a job fails, check the report for delays there.

## License

[MIT](LICENSE)
