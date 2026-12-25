import assert from 'node:assert/strict';
import { test } from 'node:test';

import BudgetMetricsPlugin from '../plugins/budget-metrics/index.mjs';

/** The parts of the sitespeed.io plugin context and queue the plugin touches. */
function setup(options) {
  const posted = [];
  const warnings = [];
  const context = {
    messageMaker: source => ({
      make: (type, data, extras) => ({ type, data, source, ...extras })
    }),
    getLogger: () => ({ info() {}, warn: (...args) => warnings.push(args) })
  };
  const queue = { postMessage: message => posted.push(message) };
  const plugin = new BudgetMetricsPlugin(options, context);
  plugin.open();
  return { plugin, queue, posted, warnings };
}

const options = {
  browser: 'chrome',
  budget: { configPath: 'budgets/4g.json' },
  browsertime: { connectivity: { profile: '4g' } }
};

const lcp = {
  metric: 'Largest Contentful Paint',
  type: 'timings',
  value: 2710,
  limit: 4000,
  limitType: 'max',
  status: 'working'
};

test('publishes one budget.pageSummary per page with the fields Graphite builds the key from', () => {
  const { plugin, queue, posted } = setup(options);
  const url = 'https://shop.example/product';
  const before = Math.floor(Date.now() / 1000);

  plugin.processMessage({ type: 'browsertime.alias', url, data: '08_ProductPage' }, queue);
  plugin.processMessage({ type: 'browsertime.pageSummary', url, group: 'shop_example' }, queue);
  plugin.processMessage(
    { type: 'budget.result', data: { working: { '08_ProductPage': [lcp] }, failing: {} } },
    queue
  );

  assert.equal(posted.length, 1);
  const [message] = posted;
  assert.equal(message.type, 'budget.pageSummary');
  assert.equal(message.source, 'budgetmetrics');
  assert.equal(message.url, url);
  assert.equal(message.group, 'shop_example');

  const { run, ...rules } = message.data.chrome['4g'];
  assert.ok(run.timestamp >= before && run.timestamp <= before + 5);
  assert.deepEqual(rules, {
    timings: {
      Largest_Contentful_Paint: {
        value: 2710,
        limit: 4000,
        passed: 1,
        diffPercent: -32.25,
        timestamp: run.timestamp
      }
    }
  });
});

test('a rule without a percentage gets no timestamp of its own', () => {
  const { plugin, queue, posted } = setup(options);
  const url = 'https://shop.example/';
  const errors = { ...lcp, metric: 'Console errors', type: 'requests', value: 0, limit: 0 };

  plugin.processMessage({ type: 'browsertime.pageSummary', url, group: 'shop_example' }, queue);
  plugin.processMessage({ type: 'budget.result', data: { working: { [url]: [errors] }, failing: {} } }, queue);

  assert.deepEqual(posted[0].data.chrome['4g'].requests.Console_errors, { value: 0, limit: 0, passed: 1 });
});

test('a page without alias is found by its URL', () => {
  const { plugin, queue, posted } = setup(options);
  const url = 'https://shop.example/';

  plugin.processMessage({ type: 'browsertime.pageSummary', url, group: 'shop_example' }, queue);
  plugin.processMessage(
    { type: 'budget.result', data: { working: {}, failing: { [url]: [{ ...lcp, value: 5000, status: 'failing' }] } } },
    queue
  );

  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, url);
  assert.equal(posted[0].data.chrome['4g'].timings.Largest_Contentful_Paint.passed, 0);
});

test('uses the connectivity alias like sitespeed.io does for its own keys', () => {
  const { plugin, queue, posted } = setup({
    ...options,
    browsertime: { connectivity: { profile: 'custom', alias: '4g (fast)' } }
  });
  const url = 'https://shop.example/';

  plugin.processMessage({ type: 'browsertime.pageSummary', url, group: 'shop_example' }, queue);
  plugin.processMessage({ type: 'budget.result', data: { working: { [url]: [lcp] }, failing: {} } }, queue);

  assert.deepEqual(Object.keys(posted[0].data.chrome), ['4g_(fast)']);
});

test('a budget result for a page that was never measured is skipped with a warning', () => {
  const { plugin, queue, posted, warnings } = setup(options);

  plugin.processMessage({ type: 'budget.result', data: { working: { ghost: [lcp] }, failing: {} } }, queue);

  assert.equal(posted.length, 0);
  assert.equal(warnings.length, 1);
});
