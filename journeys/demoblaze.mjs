import { createStep } from '../lib/journey.mjs';
import { CartPage, HomePage, LandingPage, ProductPage } from '../lib/pages/demoblaze.mjs';

/**
 * Browse the shop, put one product of every category in the cart and remove
 * two of them again. Each `step` is one measured page in the report.
 *
 * @param {object} context the browsertime context of the script
 * @param {object} commands the browsertime commands of the script
 */
export default async function demoblazeJourney(context, commands) {
  const step = createStep(context, commands);

  const landingPage = new LandingPage(context, commands);
  const homePage = new HomePage(context, commands);
  const productPage = new ProductPage(context, commands);
  const cartPage = new CartPage(context, commands);

  // Only stops when sitespeed.io is started with --debug (not in Docker).
  await commands.debug.breakpoint('before journey');

  await step('01_LandingPage', () => landingPage.open());
  await step('02_CartPage_empty', () => landingPage.openCart());
  await step('03_HomePage', () => cartPage.openHome());

  // In-page interactions: the URL stays the same and no document is loaded.
  await step('04_HomePage_ContactForm', () => homePage.openContactForm(), {
    inPage: true // opens without a single request
  });
  await homePage.closeContactForm();
  await step('05_HomePage_Laptops', () => homePage.openCategory('Laptops'));
  await step('06_HomePage_Monitors', () => homePage.openCategory('Monitors'));
  await step('07_HomePage_Phones', () => homePage.openCategory('Phones'));

  await step('08_ProductPage', () => homePage.openFirstProduct());

  // Not measured: fill the cart so the next steps measure a cart with content.
  for (const category of ['Laptops', 'Monitors', 'Phones']) {
    await productPage.openHome();
    await homePage.openCategory(category);
    await homePage.openFirstProduct();
    await productPage.addToCart();
  }

  await step('09_CartPage_full', () => productPage.openCart());
  await step('10_CartPage_delete_1', () => cartPage.deleteFirstItem());
  await step('11_CartPage_delete_2', () => cartPage.deleteFirstItem());
}
