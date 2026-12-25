import { connectivityKeyPart, metricsPerPage, toKeyPart } from './metrics.mjs';

const NAME = 'budgetmetrics';

/**
 * sitespeed.io plugin that publishes the performance budget as metrics.
 *
 * The built in budget plugin verifies every page against the budget file and
 * hands the outcome to the HTML report, JUnit/TAP/JSON files, the webhook
 * plugin and the exit code. It never reaches the time series database, so a
 * dashboard cannot show how close a page is to its budget over time. This
 * plugin closes that gap:
 *
 *   budget plugin --(budget.result)--> this plugin --(budget.pageSummary)--> graphite plugin
 *
 * It listens for `budget.result` and posts one `budget.pageSummary` message
 * per page with the current value, the limit, the distance between them in
 * percent and a 0/1 passed flag for every budget rule. The Graphite plugin
 * forwards any `*.pageSummary` message, so the data ends up next to the
 * normal metrics without a second connection or extra configuration:
 *
 *   <namespace>.<slug>.pageSummary.<group>.<page>.budget.<browser>.<connectivity>.<type>.<metric>.diffPercent
 *
 * Every page also gets `...budget.<browser>.<connectivity>.run.timestamp`, the
 * Unix time of the run. A value that is still within its budget looks the
 * same whether it is five minutes or five days old; the timestamp is what
 * tells a dashboard how fresh the picture is. A rule with a diffPercent also
 * gets `...<type>.<metric>.timestamp`, the same time, so the alert can count
 * the runs that reported that rule.
 *
 * Browser and connectivity are part of the data because the Graphite plugin
 * only adds them to the key for its own list of built in message types.
 *
 * The class implements the plugin interface (getName/open/processMessage)
 * without importing @sitespeed.io/plugin, so it loads in the official Docker
 * image straight from a mounted folder, no `npm install` required.
 */
export default class BudgetMetricsPlugin {
  constructor(options, context) {
    this.options = options;
    this.make = context.messageMaker(NAME).make;
    this.log = context.getLogger(`sitespeedio.plugin.${NAME}`);
    /** page alias or URL as used by the budget plugin -> { url, group } */
    this.pages = new Map();
    /** url -> alias */
    this.alias = new Map();
  }

  getName() {
    return NAME;
  }

  open() {
    if (!this.options.budget) {
      this.log.info('No budget is configured, no budget metrics will be sent');
    }
  }

  processMessage(message, queue) {
    switch (message.type) {
      case 'browsertime.alias': {
        this.alias.set(message.url, message.data);
        break;
      }
      case 'browsertime.pageSummary': {
        // Remember where the page lives: the budget result only has its name.
        const page = this.alias.get(message.url) ?? message.url;
        this.pages.set(page, { url: message.url, group: message.group });
        break;
      }
      case 'budget.result': {
        this.publish(message.data, queue);
        break;
      }
    }
  }

  publish(budgetResult, queue) {
    const browser = toKeyPart(this.options.browser ?? 'unknown');
    const connectivity = connectivityKeyPart(
      this.options.browsertime?.connectivity
    );
    const run = { timestamp: Math.round(Date.now() / 1000) };

    let rules = 0;
    let published = 0;
    for (const [page, metrics] of Object.entries(metricsPerPage(budgetResult))) {
      const location = this.pages.get(page);
      if (!location) {
        this.log.warn('Got a budget result for unknown page %s', page);
        continue;
      }
      rules += Object.values(metrics).reduce(
        (sum, perMetric) => sum + Object.keys(perMetric).length,
        0
      );
      // A rule with a percentage gets its own run time: the alert counts the
      // runs that brought this rule, not the runs of the page.
      for (const perMetric of Object.values(metrics)) {
        for (const rule of Object.values(perMetric)) {
          if (rule.diffPercent !== undefined) {
            rule.timestamp = run.timestamp;
          }
        }
      }
      published += 1;
      queue.postMessage(
        this.make(
          'budget.pageSummary',
          { [browser]: { [connectivity]: { ...metrics, run } } },
          location
        )
      );
    }
    this.log.info(
      'Published %d budget rules for %d pages as budget.pageSummary',
      rules,
      published
    );
  }
}
