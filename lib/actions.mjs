import { timeUntilSettled } from './userTiming.mjs';

/**
 * Thin wrapper around the browsertime commands that page objects use.
 *
 * Every action is written to the sitespeed.io log together with the page
 * object that triggered it, so a failing hourly run can be read like a
 * story. When an action fails a screenshot of that moment is stored before
 * the error is rethrown. The log has its name (error_<n>_<page object>_<action>);
 * browsertime files it under the page the browser was on, which in the
 * result folder is the last measurement of that URL and not the failing one.
 *
 * Selectors use the browsertime unified syntax: plain CSS by default, or a
 * prefix such as `link:Cart`, `text:Sign in`, `id:login`, `xpath://button`.
 */
export class Actions {
  static #screenshots = 0;
  /** Errors that already have their screenshot and their prefix. */
  static #reported = new WeakSet();

  /**
   * @param {object} context the browsertime context of the script
   * @param {object} commands the browsertime commands of the script
   * @param {string} [owner] name used as prefix in the log, normally the page object
   */
  constructor(context, commands, owner = 'script') {
    this.context = context;
    this.commands = commands;
    this.owner = owner;
  }

  /** Writes a line to the sitespeed.io log, prefixed with the owner. */
  log(...parts) {
    this.context.log.info(`[${this.owner}] ${parts.join(' ')}`);
  }

  navigate(url) {
    return this.#run('navigate', url, () => this.commands.navigate(url));
  }

  /** Clicks an element that does not trigger any loading. */
  click(selector) {
    return this.#run('click', selector, () => this.commands.click(selector));
  }

  /**
   * Clicks an element that makes the page load something. browsertime first
   * waits a fixed time for the loading to start (5 s unless
   * `browsertime.beforePageCompleteWaitTime` says otherwise) and then for the
   * page complete check. The fixed part is not in any metric, only in the
   * duration of the run.
   */
  clickAndWait(selector) {
    return this.#run('clickAndWait', selector, () =>
      this.commands.click(selector, { waitForNavigation: true })
    );
  }

  /** Waits until a JavaScript expression evaluated in the page is truthy. */
  waitUntil(jsExpression, { timeout = 6000 } = {}) {
    return this.#run('waitUntil', jsExpression, () =>
      this.commands.wait.byCondition(jsExpression, timeout)
    );
  }

  /** Waits for a native alert/confirm dialog and accepts it. */
  acceptAlert({ timeout = 5000 } = {}) {
    return this.#run('acceptAlert', '', async () => {
      const { driver, webdriver } = this.context.selenium;
      await driver.wait(webdriver.until.alertIsPresent(), timeout);
      await driver.switchTo().alert().accept();
    });
  }

  /**
   * Performs `action` and measures, inside the page, how long the element
   * matching `selector` needs until it stops changing. The result is stored
   * as the User Timing measure `name`. See lib/userTiming.mjs.
   *
   * The selector is used by document.querySelector in the page: plain CSS
   * only, none of the prefixes the other actions accept.
   *
   * @returns {Promise<number>} duration in milliseconds
   */
  timeUntilSettled(name, selector, action, options) {
    return this.#run('timeUntilSettled', `${name} ${selector}`, async () => {
      const duration = await timeUntilSettled(
        this.commands,
        name,
        selector,
        action,
        options
      );
      this.log(name, 'took', Math.round(duration), 'ms');
      return duration;
    });
  }

  async #run(action, target, callback) {
    this.log(action, target);
    try {
      return await callback();
    } catch (error) {
      // An action can wrap another one (timeUntilSettled): report the inner one only.
      if (error instanceof Error && !Actions.#reported.has(error)) {
        Actions.#reported.add(error);
        await this.#screenshot(action);
        error.message = `${this.owner}.${action}(${target}): ${error.message}`;
      }
      throw error;
    }
  }

  async #screenshot(action) {
    const name = `error_${++Actions.#screenshots}_${this.owner}_${action}`;
    try {
      await this.commands.screenshot.take(name);
      this.log('stored screenshot', name);
    } catch (error) {
      // Never hide the original failure behind a screenshot problem.
      this.context.log.error(`Could not take screenshot: ${error.message}`);
    }
  }
}
