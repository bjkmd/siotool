import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

/**
 * sitespeed.io matches a budget to a page by its alias and stays silent when
 * nothing matches; a user timing that does not exist is only a line in the
 * log. A renamed measurement or timing would lose its budget without anybody
 * noticing, so the names in the code and in the budget files are checked
 * against each other here.
 */

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');

const sources = folder =>
  readdirSync(new URL(folder, root))
    .filter(name => name.endsWith('.mjs'))
    .map(name => read(folder + name))
    .join('\n');

/** Every commands.measure.start('<name>') of every journey. */
const measurements = [...sources('journeys/').matchAll(/measure\.start\(\s*'([^']+)'/g)].map(match => match[1]);
/** Every timeUntilSettled('<name>', ...) of the page objects. */
const userTimings = [...sources('lib/pages/').matchAll(/timeUntilSettled\(\s*'([^']+)'/g)].map(match => match[1]);

const budgetFiles = readdirSync(new URL('budgets/', root)).filter(name => name.endsWith('.json'));
const budgetTypes = new Set(['timings', 'requests', 'transferSize', 'contentSize', 'usertimings', 'googleWebVitals']);

test('the journeys have measurements with unique names', () => {
  assert.ok(measurements.length > 0);
  assert.deepEqual(measurements, [...new Set(measurements)]);
});

test('every network profile has a config and a budget', () => {
  const profiles = readdirSync(new URL('config/', root))
    .map(name => name.replace('.json', ''))
    .filter(name => name !== 'base');
  assert.deepEqual(budgetFiles.map(name => name.replace('.json', '')).sort(), profiles.sort());
  for (const profile of profiles) {
    const config = JSON.parse(read(`config/${profile}.json`));
    assert.equal(config.budget.configPath, `budgets/${profile}.json`);
  }
});

for (const file of budgetFiles) {
  const { budget, groups } = JSON.parse(read(`budgets/${file}`));

  test(`${file}: every measurement belongs to exactly one budget group`, () => {
    const grouped = Object.values(groups).flatMap(group => group.pages);
    assert.deepEqual([...grouped].sort(), [...measurements].sort());
  });

  test(`${file}: page specific budgets name existing measurements`, () => {
    const pages = Object.keys(budget).filter(key => !budgetTypes.has(key));
    for (const page of pages) {
      assert.ok(measurements.includes(page), `${page} is not a measurement of the journey`);
    }
  });

  test(`${file}: every user timing with a budget is measured by a page object`, () => {
    const budgeted = Object.values(groups).flatMap(group => Object.keys(group.usertimings ?? {}));
    assert.ok(budgeted.length > 0);
    for (const name of budgeted) {
      assert.ok(userTimings.includes(name), `no page object measures ${name}`);
    }
  });
}
