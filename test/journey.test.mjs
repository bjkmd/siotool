import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createStep } from '../lib/journey.mjs';

/** Records the order of the browsertime calls a step makes. */
function fakeBrowsertime() {
  const calls = [];
  const commands = {
    js: {
      run: async script => {
        calls.push(script.includes('fetch(') ? 'js:touchNetwork' : 'js:clearUserTimings');
      }
    },
    measure: {
      start: async alias => calls.push(`start:${alias}`),
      stop: async () => calls.push('stop'),
      stopAsError: async message => calls.push(`stopAsError:${message}`)
    }
  };
  const context = { log: { info() {}, error() {} } };
  return { calls, commands, context };
}

test('a step measures the action and hands back its result', async () => {
  const { calls, commands, context } = fakeBrowsertime();
  const step = createStep(context, commands);

  const result = await step('01_Landing', async () => {
    calls.push('action');
    return 'next page';
  });

  assert.equal(result, 'next page');
  assert.deepEqual(calls, ['js:clearUserTimings', 'start:01_Landing', 'action', 'stop']);
});

test('an in-page step touches the network inside the measurement, before the action', async () => {
  const { calls, commands, context } = fakeBrowsertime();
  const step = createStep(context, commands);

  await step('02_Menu', async () => calls.push('action'), { inPage: true });

  assert.deepEqual(calls, [
    'js:clearUserTimings',
    'start:02_Menu',
    'js:touchNetwork',
    'action',
    'stop'
  ]);
});

test('a failing step is closed as an error and stops the journey', async () => {
  const { calls, commands, context } = fakeBrowsertime();
  const step = createStep(context, commands);

  await assert.rejects(
    step('03_Broken', async () => {
      throw new Error('no such element');
    }),
    /no such element/
  );

  assert.deepEqual(calls, [
    'js:clearUserTimings',
    'start:03_Broken',
    'stopAsError:03_Broken: no such element'
  ]);
});
