import { Actions } from '../actions.mjs';

/**
 * Page objects for https://www.demoblaze.com, the public demo shop that the
 * example journey runs against.
 *
 * One class per page, one method per thing a user can do there. A journey
 * creates the pages it visits once and calls them by name:
 * `cartPage.deleteFirstItem()`. A method that moves the browser to another
 * page also returns the page object of that page, for those who prefer to
 * chain calls.
 */

export const BASE_URL = 'https://www.demoblaze.com';

class Page {
  /**
   * @param {object} context the browsertime context of the script
   * @param {object} commands the browsertime commands of the script
   */
  constructor(context, commands) {
    this.context = context;
    this.commands = commands;
    this.actions = new Actions(context, commands, this.constructor.name);
  }

  /** Creates another page object that shares this browser session. */
  page(PageClass) {
    return new PageClass(this.context, this.commands);
  }
}

/** Every page of the shop has the same top navigation. */
class ShopPage extends Page {
  async openHome() {
    // The link text really is "Home " followed by a screen reader only span.
    await this.actions.clickAndWait('link:Home ');
    return this.page(HomePage);
  }

  async openCart() {
    await this.actions.clickAndWait('link:Cart');
    return this.page(CartPage);
  }

  /** Opens the contact form. Pure client side: not a single request is made. */
  async openContactForm() {
    await this.actions.timeUntilSettled('contactFormOpened', '#exampleModal', () =>
      this.actions.click('link:Contact')
    );
    return this;
  }

  async closeContactForm() {
    await this.actions.click('#exampleModal .btn-secondary');
    // The dialog and its backdrop fade out. Until both are gone they cover
    // the page and would swallow the next click without any error.
    await this.actions.waitUntil(
      "!document.querySelector('.modal-backdrop') && getComputedStyle(document.querySelector('#exampleModal')).display === 'none'"
    );
    return this;
  }
}

export class LandingPage extends ShopPage {
  async open() {
    await this.actions.navigate(BASE_URL);
    return this;
  }
}

export class HomePage extends ShopPage {
  /** @param {'Phones'|'Laptops'|'Monitors'} name */
  async openCategory(name) {
    // Filtering replaces the product cards without a navigation, so time it
    // in the page: from the click until the list has stopped changing.
    await this.actions.timeUntilSettled('productListRendered', '#tbodyid', () =>
      this.actions.clickAndWait(`link:${name}`)
    );
    return this;
  }

  async openFirstProduct() {
    await this.actions.clickAndWait('.card .card-title a');
    return this.page(ProductPage);
  }
}

export class ProductPage extends ShopPage {
  async addToCart() {
    await this.actions.click('.btn[onclick*=addToCart]');
    // The shop confirms with a native alert("Product added").
    await this.actions.acceptAlert();
    return this;
  }
}

export class CartPage extends ShopPage {
  async deleteFirstItem() {
    await this.actions.clickAndWait('a[onclick*=deleteItem]');
    return this;
  }
}
