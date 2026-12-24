import { clearUserTimings } from './userTiming.mjs';

/**
 * @typedef {import('browsertime').BrowsertimeContext} BrowsertimeContext
 * @typedef {import('browsertime').BrowsertimeCommands} BrowsertimeCommands
 */

/**
 * Makes sure the measurement owns at least one request.
 *
 * sitespeed.io cuts the HAR into one page per measurement. A measurement
 * during which the browser did not send a single request (a menu or dialog
 * that opens purely client side) leaves no page behind, and building the
 * report then fails with "PageIndex out of range" for this and all later
 * pages. One HEAD request for the current document is enough to prevent it.
 */
const TOUCH_NETWORK = `
  history.replaceState(history.state, '', location.href);
  return fetch(location.href, { method: 'HEAD', cache: 'no-store' })
    .then(() => true, () => false);`;

/**
 * Creates the `step` function used to describe a user journey.
 *
 *   const cart = await step('02_CartPage_empty', () => landing.openCart());
 *   await step('04_Menu_opened', () => home.openMenu(), { inPage: true });
 *
 * A step is one measured page in the report. The alias is the name of the
 * page everywhere downstream: the HTML report, the budget file, the Graphite
 * key and the Grafana heatmap row. `step` resolves to whatever the action
 * returned, which is how page objects are handed from one step to the next.
 *
 * Several steps can measure different actions on the same URL. sitespeed.io
 * keeps their results apart by itself; pass `{ inPage: true }` when the
 * action might not cause any network traffic at all (see TOUCH_NETWORK).
 *
 * If the action throws, the measurement is closed as an error (no metrics
 * for a half finished page end up in the time series) and the journey stops,
 * because the following steps depend on the state this one should have left.
 *
 * @param {BrowsertimeContext} context
 * @param {BrowsertimeCommands} commands
 */
export function createStep(context, commands) {
  return async function step(alias, action, { inPage = false } = {}) {
    await clearUserTimings(commands);
    await commands.measure.start(alias);
    let result;
    try {
      if (inPage) {
        await commands.js.run(TOUCH_NETWORK);
      }
      result = await action();
    } catch (error) {
      context.log.error(`Step ${alias} failed: ${error.message}`);
      await commands.measure.stopAsError(`${alias}: ${error.message}`);
      throw error;
    }
    await commands.measure.stop();
    return result;
  };
}
