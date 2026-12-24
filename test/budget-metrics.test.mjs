import assert from 'node:assert/strict';
import { test } from 'node:test';

import BudgetMetricsPlugin from '../plugins/budget-metrics/index.mjs';
import {
  diffPercent,
  metricsForItem,
  metricsPerPage,
  toKeyPart
} from '../plugins/budget-metrics/metrics.mjs';

test('diffPercent is positive when a max budget is exceeded', () => {
  assert.equal(diffPercent(1200, 1000), 20);
  assert.equal(diffPercent(1000, 1000), 0);
  assert.equal(diffPercent(460, 1000), -54);
  assert.equal(diffPercent(308, 300), 2.67);
});

test('diffPercent flips the sign for min budgets, where higher is better', () => {
  assert.equal(diffPercent(80, 100, 'min'), 20);
  assert.equal(diffPercent(100, 80, 'min'), -25);
});

test('diffPercent is undefined when a percentage makes no sense', () => {
  assert.equal(diffPercent(3, 0), undefined);
  assert.equal(diffPercent(undefined, 100), undefined);
  assert.equal(diffPercent(Number.NaN, 100), undefined);
});

test('metricsForItem reports value, limit, passed and diffPercent', () => {
  assert.deepEqual(metricsForItem({ value: 1500, limit: 1000, limitType: 'max' }), {
    value: 1500,
    limit: 1000,
    passed: 0,
    diffPercent: 50
  });
  assert.deepEqual(metricsForItem({ value: 95, limit: 90, limitType: 'min' }), {
    value: 95,
    limit: 90,
    passed: 1,
    diffPercent: -5.56
  });
});

test('metricsForItem leaves out diffPercent for a zero limit', () => {
  assert.deepEqual(metricsForItem({ value: 2, limit: 0 }), {
    value: 2,
    limit: 0,
    passed: 0
  });
});

test('toKeyPart makes names safe for a Graphite key', () => {
  assert.equal(toKeyPart('Largest Contentful Paint'), 'Largest_Contentful_Paint');
  assert.equal(toKeyPart('https://www.example.com/a?b=1'), 'https_www_example_com_a_b_1');
  assert.equal(toKeyPart(' TTFB '), 'TTFB');
});

const budgetResult = {
  working: {
    '01_LandingPage': [
      { metric: 'Largest Contentful Paint', type: 'timings', value: 460, limit: 1000, limitType: 'max', status: 'working' },
      // The budget plugin can report the same rule more than once in a journey.
      { metric: 'Total Requests', type: 'requests', value: 27, limit: 40, limitType: 'max', status: 'working' },
      { metric: 'Total Requests', type: 'requests', value: 27, limit: 40, limitType: 'max', status: 'working' }
    ]
  },
  failing: {
    '01_LandingPage': [
      { metric: 'TTFB', type: 'timings', value: 360, limit: 300, limitType: 'max', status: 'failing' }
    ],
    '07_ProductPage': [
      { metric: 'Largest Contentful Paint', type: 'timings', value: 1800, limit: 1200, limitType: 'max', status: 'failing' }
    ]
  },
  error: {}
};

test('metricsPerPage merges working and failing rules per page', () => {
  assert.deepEqual(metricsPerPage(budgetResult), {
    '01_LandingPage': {
      timings: {
        Largest_Contentful_Paint: { value: 460, limit: 1000, passed: 1, diffPercent: -54 },
        TTFB: { value: 360, limit: 300, passed: 0, diffPercent: 20 }
      },
      requests: {
        Total_Requests: { value: 27, limit: 40, passed: 1, diffPercent: -32.5 }
      }
    },
    '07_ProductPage': {
      timings: {
        Largest_Contentful_Paint: { value: 1800, limit: 1200, passed: 0, diffPercent: 50 }
      }
    }
  });
});

test('metricsPerPage copes with an empty result', () => {
  assert.deepEqual(metricsPerPage(undefined), {});
  assert.deepEqual(metricsPerPage({ working: {}, failing: {} }), {});
});

function createPlugin(options) {
  const posted = [];
  const context = {
    messageMaker: source => ({
      make: (type, data, extras) => ({ source, type, data, ...extras })
    }),
    getLogger: () => ({ info() {}, warn() {} })
  };
  const queue = { postMessage: message => posted.push(message) };
  return { plugin: new BudgetMetricsPlugin(options, context, queue), queue, posted };
}

test('the plugin posts one budget.pageSummary per page that Graphite can route', () => {
  const { plugin, queue, posted } = createPlugin({
    browser: 'chrome',
    budget: {},
    browsertime: { connectivity: { profile: '4g' } }
  });
  const landing = 'https://www.example.com/';
  const product = 'https://www.example.com/prod.html?id=1';

  plugin.processMessage({ type: 'browsertime.alias', url: landing, data: '01_LandingPage' }, queue);
  plugin.processMessage({ type: 'browsertime.alias', url: product, data: '07_ProductPage' }, queue);
  plugin.processMessage({ type: 'browsertime.pageSummary', url: landing, group: 'www.example.com' }, queue);
  plugin.processMessage({ type: 'browsertime.pageSummary', url: product, group: 'www.example.com' }, queue);
  plugin.processMessage({ type: 'budget.result', data: budgetResult }, queue);

  assert.equal(posted.length, 2);
  const [first, second] = posted;
  assert.equal(first.type, 'budget.pageSummary');
  assert.equal(first.source, 'budgetmetrics');
  // url and group are what the Graphite plugin turns into <group>.<page alias>.
  assert.equal(first.url, landing);
  assert.equal(first.group, 'www.example.com');
  assert.equal(first.data.chrome['4g'].timings.TTFB.diffPercent, 20);
  assert.equal(second.url, product);
  assert.equal(second.data.chrome['4g'].timings.Largest_Contentful_Paint.passed, 0);
});

test('the plugin prefers the connectivity alias and skips pages it never saw', () => {
  const { plugin, queue, posted } = createPlugin({
    browser: 'firefox',
    budget: {},
    browsertime: { connectivity: { profile: 'custom', alias: 'LTE 1' } }
  });
  plugin.processMessage({ type: 'browsertime.pageSummary', url: '07_ProductPage', group: 'shop' }, queue);
  plugin.processMessage({ type: 'budget.result', data: budgetResult }, queue);

  assert.equal(posted.length, 1);
  assert.deepEqual(Object.keys(posted[0].data.firefox), ['LTE_1']);
});
