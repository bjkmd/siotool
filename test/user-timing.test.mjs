import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { pageFunctions } from '../lib/userTiming.mjs';

/**
 * `install` and `clear` run inside the page. Here they get the few browser
 * objects they touch: a document with one element, a MutationObserver that
 * the test triggers by hand, and a clock that the test moves.
 */
const { install, clear } = pageFunctions;
const STATE = '__test';

let page;

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = new Map();
  page = { now: 0, observing: false, listeners };
  mock.method(performance, 'now', () => page.now);

  globalThis.window = globalThis;
  globalThis.document = {
    querySelector: selector => (selector === '#list' ? {} : null),
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: type => listeners.delete(type)
  };
  globalThis.MutationObserver = class {
    constructor(callback) {
      page.mutate = at => {
        page.now = at;
        if (page.observing) callback([]);
      };
    }
    observe() {
      page.observing = true;
    }
    disconnect() {
      page.observing = false;
    }
  };
  page.input = (type, timeStamp) => listeners.get(type)?.({ timeStamp });
});

afterEach(() => {
  clear(STATE);
  mock.timers.reset();
  mock.restoreAll();
  delete globalThis[STATE];
  delete globalThis.document;
  delete globalThis.MutationObserver;
  delete globalThis.window;
});

test('measures from the first input event to the last mutation before the element went quiet', () => {
  install(STATE, 'listRendered', '#list', 300);
  const state = globalThis[STATE].listRendered;

  page.mutate(900); // the page was still busy before the user did anything
  mock.timers.tick(1000);
  assert.equal(state.done, false);

  page.input('pointerdown', 1000);
  page.input('click', 1020); // the same click, later event: the first one counts
  page.mutate(1050);
  mock.timers.tick(200);
  page.mutate(1180);
  mock.timers.tick(299);
  assert.equal(state.done, false);
  mock.timers.tick(1);

  assert.equal(state.done, true);
  assert.equal(state.duration, 180);
  const [measure] = performance.getEntriesByName('listRendered', 'measure');
  assert.equal(measure.startTime, 1000);
  assert.equal(measure.duration, 180);
});

test('stops listening once the measure is taken', () => {
  install(STATE, 'listRendered', '#list', 300);
  page.input('keydown', 10);
  page.mutate(40);
  mock.timers.tick(300);

  assert.equal(page.observing, false);
  assert.equal(page.listeners.size, 0);
});

test('a change that comes after the quiet time is not part of the measure', () => {
  install(STATE, 'listRendered', '#list', 300);
  page.input('click', 100);
  page.mutate(150); // the spinner
  mock.timers.tick(300);
  page.mutate(900); // the data

  assert.equal(globalThis[STATE].listRendered.duration, 50);
});

test('fails right away when no element matches the selector', () => {
  assert.throws(() => install(STATE, 'listRendered', '#missing', 300), /No element matches #missing/);
});

test('clear removes the measures of earlier interactions from the performance timeline', () => {
  install(STATE, 'listRendered', '#list', 300);
  page.input('click', 100);
  page.mutate(150);
  mock.timers.tick(300);
  assert.equal(performance.getEntriesByName('listRendered', 'measure').length, 1);

  clear(STATE);

  assert.equal(performance.getEntriesByName('listRendered', 'measure').length, 0);
  assert.deepEqual(globalThis[STATE], {});
});
