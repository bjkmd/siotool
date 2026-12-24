import assert from 'node:assert/strict';
import { test } from 'node:test';

import { measureSamePage } from '../lib/samePage.mjs';

test('measureSamePage clears old user timings, then gives the measurement a navigation and a request', async () => {
  const scripts = [];
  const commands = { js: { run: async script => scripts.push(script) } };

  await measureSamePage(commands);

  assert.equal(scripts.length, 2);
  assert.match(scripts[0], /clearMeasures/);
  assert.match(scripts[1], /history\.replaceState\(history\.state, '', location\.href\)/);
  assert.match(scripts[1], /fetch\(location\.href, \{ method: 'HEAD'/);
});
