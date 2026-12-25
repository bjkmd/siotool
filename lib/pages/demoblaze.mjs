import { Actions } from '../actions.mjs';

/**
 * Page objects for https://www.demoblaze.com, the public demo shop that the
 * example journey runs against.
 *
 * One class per page, one method per thing a user can do there. A journey
 * creates the pages it visits once and calls them by name:
 * `cartPage.deleteFirstItem()`.
 */

const BASE_URL = 'https://www.demoblaze.com';

class Page {
  /**
   * @param {object} context the browsertime context of the script
   * @param {object} commands the browsertime commands of the script
   */
  constructor(context, commands) {
    this.actions = new Actions(context, commands, this.constructor.name);
  }
}

/** Every page of the shop has the same top navigation. */
class ShopPage extends Page {
  async openHome() {
    // The link text really is "Home " followed by a screen reader only span.
    await this.actions.clickAndWait('link:Home ');
  }

  async openCart() {
    await this.actions.clickAndWait('link:Cart');
  }

  /**
   * Opens the contact form. Pure client side: not a single request is made.
   *
   * What the timing covers: Bootstrap inserts the backdrop, lets it fade in
   * and then shows the dialog, which is the last change to the DOM. The fade
   * of the dialog itself is CSS and not part of it. A budget on this guards
   * against script work that delays the dialog, not against a slow animation.
   */
  async openContactForm() {
    await this.actions.timeUntilSettled('contactFormOpened', '#exampleModal', () =>
      this.actions.click('link:Contact')
    );
  }

  async closeContactForm() {
    await this.actions.click('#exampleModal .btn-secondary');
    // The dialog and its backdrop fade out. Until both are gone they cover
    // the page and would swallow the next click without any error.
    await this.actions.waitUntil(
      "!document.querySelector('.modal-backdrop') && getComputedStyle(document.querySelector('#exampleModal')).display === 'none'"
    );
  }
}

/** The shop as a visitor enters it: by URL. */
export class LandingPage extends ShopPage {
  async open() {
    await this.actions.navigate(BASE_URL);
  }
}

/** The product list, reached through the navigation. */
export class HomePage extends ShopPage {
  /** @param {'Phones'|'Laptops'|'Monitors'} name */
  async openCategory(name) {
    // Filtering replaces the product cards without a navigation, so time it
    // in the page: from the click until the list has stopped changing.
    await this.actions.timeUntilSettled('productListRendered', '#tbodyid', () =>
      this.actions.clickAndWait(`link:${name}`)
    );
  }

  async openFirstProduct() {
    await this.actions.clickAndWait('.card .card-title a');
  }
}

export class ProductPage extends ShopPage {
  async addToCart() {
    await this.actions.click('.btn[onclick*=addToCart]');
    // The shop confirms with a native alert("Product added").
    await this.actions.acceptAlert();
  }
}

export class CartPage extends ShopPage {
  async deleteFirstItem() {
    // The rows arrive with API responses after the page load. On a slow
    // network the page is complete while the cart is still empty.
    await this.actions.waitUntil("!!document.querySelector('a[onclick*=deleteItem]')", { timeout: 20_000 });
    await this.actions.clickAndWait('a[onclick*=deleteItem]');
  }
}
