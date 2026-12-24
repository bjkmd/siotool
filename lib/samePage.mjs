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
 * "PageIndex out of range", and the HAR no longer matches the measurements.
 *
 * replaceState with the current URL is a same-document navigation that
 * changes nothing, the HEAD request for the current document is the request.
 */
const TOUCH_NETWORK = `
  history.replaceState(history.state, '', location.href);
  return fetch(location.href, { method: 'HEAD', cache: 'no-store' })
    .then(() => true, () => false);`;

/**
 * Call it right after `commands.measure.start(alias)` when the measured
 * actions stay on the page: no page load, no link, no history entry.
 *
 *   await commands.measure.start('04_HomePage_ContactForm');
 *   await measureSamePage(commands);
 *   await homePage.openContactForm();
 *   await commands.measure.stop();
 *
 * Several measurements of the same URL are fine, sitespeed.io keeps their
 * results apart by itself. What such a measurement needs is its own page in
 * the HAR (see TOUCH_NETWORK), and a performance timeline without the user
 * timings of the measurement before it, which happened on the same document.
 *
 * @param {object} commands the browsertime commands of the script
 */
export async function measureSamePage(commands) {
  await clearUserTimings(commands);
  await commands.js.run(TOUCH_NETWORK);
}
