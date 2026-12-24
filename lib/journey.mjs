import { clearUserTimings } from './userTiming.mjs';

/**
 * Gives a measurement that does not navigate its own page in the HAR.
 *
 * The HAR of a run is cut into one page per measurement, and a page only
 * exists if Chrome reported a navigation AND sent at least one request while
 * the measurement was running. A menu or dialog that opens client side does
 * neither; a button that only fetches data does the second but not the
 * first. The HAR then has fewer pages than the run has measurements, the
 * log shows "Could not add meta data to the HAR, miss page N" and
 * "PageIndex out of range", and the HAR no longer matches the steps.
 *
 * replaceState with the current URL is a same-document navigation that
 * changes nothing, the HEAD request for the current document is the request.
 */
const TOUCH_NETWORK = `
  history.replaceState(history.state, '', location.href);
  return fetch(location.href, { method: 'HEAD', cache: 'no-store' })
    .then(() => true, () => false);`;

/**
 * Creates the `step` function used to describe a user journey.
 *
 *   await step('02_CartPage_empty', () => landingPage.openCart());
 *   await step('04_Menu_opened', () => homePage.openMenu(), { inPage: true });
 *
 * It replaces this block around every measured action:
 *
 *   await commands.measure.start('02_CartPage_empty');
 *   try {
 *     await landingPage.openCart();
 *   } catch (error) {
 *     await commands.measure.stopAsError(error.message);
 *     throw error;
 *   }
 *   await commands.measure.stop();
 *
 * The action is passed as a function because `step` has to start the
 * measurement before the action runs and see its error if it fails.
 *
 * A step is one measured page in the report. The alias is the name of the
 * page everywhere downstream: the HTML report, the budget file, the Graphite
 * key and the Grafana heatmap row. `step` resolves to whatever the action
 * returned.
 *
 * Several steps can measure different actions on the same URL, sitespeed.io
 * keeps their results apart by itself. Pass `{ inPage: true }` for every
 * action that does not navigate: no page load, no link, no history entry
 * (see TOUCH_NETWORK for why).
 *
 * If the action throws, the measurement is closed as an error (no metrics
 * for a half finished page end up in the time series) and the journey stops,
 * because the following steps depend on the state this one should have left.
 *
 * @param {object} context the browsertime context of the script
 * @param {object} commands the browsertime commands of the script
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
