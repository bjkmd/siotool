import { timeUntilSettled } from './userTiming.mjs';

/**
 * @typedef {import('browsertime').BrowsertimeContext} BrowsertimeContext
 * @typedef {import('browsertime').BrowsertimeCommands} BrowsertimeCommands
 */

/**
 * Thin wrapper around the browsertime commands that page objects use.
 *
 * Every action is written to the sitespeed.io log together with the page
 * object that triggered it, so a failing hourly run can be read like a
 * story. When an action fails a screenshot is stored (it shows up in the
 * Screenshots tab of the HTML report) before the error is rethrown.
 *
 * Selectors use the browsertime unified syntax: plain CSS by default, or a
 * prefix such as `link:Cart`, `text:Sign in`, `id:login`, `xpath://button`.
 */
export class Actions {
  static #screenshots = 0;

  /**
   * @param {BrowsertimeContext} context
   * @param {BrowsertimeCommands} commands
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

  /** Clicks an element and waits for the page complete check to pass. */
  clickAndWait(selector) {
    return this.#run('clickAndWait', selector, () =>
      this.commands.click(selector, { waitForNavigation: true })
    );
  }

  type(selector, text) {
    return this.#run('type', selector, () =>
      this.commands.addText(selector, text)
    );
  }

  waitFor(selector, { timeout = 6000, visible = false } = {}) {
    return this.#run('waitFor', selector, () =>
      this.commands.wait(selector, { timeout, visible })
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

  /** Runs JavaScript in the page and returns its result. */
  js(script) {
    return this.#run('js', script, () => this.commands.js.run(script));
  }

  /** @returns {Promise<boolean>} true if at least one element matches the CSS selector */
  async exists(cssSelector) {
    const script = `return document.querySelector(${JSON.stringify(cssSelector)}) !== null;`;
    return Boolean(await this.commands.js.run(script));
  }

  async #run(action, target, callback) {
    this.log(action, target);
    try {
      return await callback();
    } catch (error) {
      await this.#screenshot(action);
      error.message = `${this.owner}.${action}(${target}): ${error.message}`;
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
