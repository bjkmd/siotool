import { createStep } from '../lib/journey.mjs';
import { LandingPage } from '../lib/pages/demoblaze.mjs';

/**
 * Browse the shop, put one product of every category in the cart and remove
 * two of them again. Each `step` is one measured page in the report.
 *
 * @param {object} context the browsertime context of the script
 * @param {object} commands the browsertime commands of the script
 */
export default async function demoblazeJourney(context, commands) {
  const step = createStep(context, commands);
  const landing = new LandingPage(context, commands);

  // Only stops when sitespeed.io is started with --debug (not in Docker).
  await commands.debug.breakpoint('before journey');

  await step('01_LandingPage', () => landing.open());
  const emptyCart = await step('02_CartPage_empty', () => landing.openCart());
  const home = await step('03_HomePage', () => emptyCart.openHome());

  // In-page interactions: the URL stays the same and no document is loaded.
  await step('04_HomePage_ContactForm', () => home.openContactForm(), {
    inPage: true // opens without a single request
  });
  await home.closeContactForm();
  await step('05_HomePage_Laptops', () => home.openCategory('Laptops'));
  await step('06_HomePage_Monitors', () => home.openCategory('Monitors'));
  await step('07_HomePage_Phones', () => home.openCategory('Phones'));

  let product = await step('08_ProductPage', () => home.openFirstProduct());

  // Not measured: fill the cart so the next steps measure a cart with content.
  for (const category of ['Laptops', 'Monitors', 'Phones']) {
    const shop = await product.openHome();
    await shop.openCategory(category);
    product = await shop.openFirstProduct();
    await product.addToCart();
  }

  const cart = await step('09_CartPage_full', () => product.openCart());
  await step('10_CartPage_delete_1', () => cart.deleteFirstItem());
  await step('11_CartPage_delete_2', () => cart.deleteFirstItem());
}
