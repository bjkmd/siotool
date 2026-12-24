/**
 * Timing of interactions that never show up in navigation metrics: a list
 * that re-renders after a click, a menu that opens, text that appears while
 * typing. The page stays on the same document, so there is no load event, no
 * new LCP and often not even a request to look at.
 *
 * The measurement runs inside the page with the Performance API:
 *
 *   start  the first click or key press after the observer is installed,
 *          taken from the event's own timestamp, so the WebDriver round trip
 *          is not part of the result
 *   end    the last DOM mutation below the watched element, once the element
 *          has been quiet for `quiet` ms
 *
 * Both are stored as User Timing marks (`<name>:start`, `<name>:end`) with a
 * measure `<name>` between them. sitespeed.io collects user timings on its
 * own, so the measure appears in the HTML report, is sent to Graphite and can
 * get a budget under "usertimings".
 */

const STATE = '__siotoolUserTiming';

/** Runs in the browser. Kept as a function so it is linted and readable. */
function install(stateKey, name, selector, quiet) {
  const target = document.querySelector(selector);
  if (!target) {
    throw new Error(`No element matches ${selector}`);
  }
  const start = `${name}:start`;
  const end = `${name}:end`;
  for (const mark of [start, end]) performance.clearMarks(mark);
  performance.clearMeasures(name);

  const state = { done: false, duration: undefined };
  window[stateKey] = { ...window[stateKey], [name]: state };

  let startTime;
  let lastMutation;
  let timer;

  const onInput = event => {
    startTime ??= event.timeStamp;
  };
  const inputEvents = ['click', 'keydown'];
  for (const type of inputEvents) {
    document.addEventListener(type, onInput, { capture: true });
  }

  const observer = new MutationObserver(() => {
    if (startTime === undefined) return; // noise before the user did anything
    lastMutation = performance.now();
    clearTimeout(timer);
    timer = setTimeout(finish, quiet);
  });

  function finish() {
    observer.disconnect();
    for (const type of inputEvents) {
      document.removeEventListener(type, onInput, { capture: true });
    }
    performance.mark(start, { startTime });
    performance.mark(end, { startTime: lastMutation });
    state.duration = performance.measure(name, start, end).duration;
    state.done = true;
  }

  observer.observe(target, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true
  });
}

/** Runs in the browser: removes what earlier interactions left behind. */
function clear(stateKey) {
  for (const name of Object.keys(window[stateKey] ?? {})) {
    performance.clearMarks(`${name}:start`);
    performance.clearMarks(`${name}:end`);
    performance.clearMeasures(name);
  }
  window[stateKey] = {};
}

function call(pageFunction, ...args) {
  return `(${pageFunction})(...${JSON.stringify(args)});`;
}

/**
 * Performs `action` and measures how long the element needs to settle.
 *
 * @param {import('browsertime').BrowsertimeCommands} commands
 * @param {string} name name of the User Timing measure, also the key in the budget file
 * @param {string} selector CSS selector of the element that changes
 * @param {() => Promise<unknown>} action the click or typing that triggers the change
 * @param {{quiet?: number, timeout?: number}} [options]
 * @returns {Promise<number>} duration in milliseconds
 */
export async function timeUntilSettled(
  commands,
  name,
  selector,
  action,
  { quiet = 300, timeout = 10_000 } = {}
) {
  await commands.js.run(call(install, STATE, name, selector, quiet));
  await action();
  const state = `window[${JSON.stringify(STATE)}][${JSON.stringify(name)}]`;
  await commands.wait.byCondition(`${state}.done === true`, timeout);
  return commands.js.run(`return ${state}.duration;`);
}

/**
 * Forgets the measures of earlier interactions. A journey stays on the same
 * document between in-page steps, and a measure that is still on the
 * performance timeline would be reported again for the next step.
 *
 * @param {import('browsertime').BrowsertimeCommands} commands
 */
export function clearUserTimings(commands) {
  return commands.js.run(call(clear, STATE));
}
