import { CartPage, HomePage, LandingPage, ProductPage } from '../lib/pages/demoblaze.mjs';
import { measureSamePage } from '../lib/samePage.mjs';

/**
 * Browse the shop, put one product of every category in the cart and remove
 * two of them again.
 *
 * Everything between `commands.measure.start(name)` and
 * `commands.measure.stop()` is one measured page: `name` is what it is called
 * in the report, in the budget file, in the Graphite key and on the heatmap.
 * If an action fails, the script ends there and the run is marked as failed.
 *
 * @param {object} context the browsertime context of the script
 * @param {object} commands the browsertime commands of the script
 */
export default async function demoblazeJourney(context, commands) {
  const landingPage = new LandingPage(context, commands);
  const homePage = new HomePage(context, commands);
  const productPage = new ProductPage(context, commands);
  const cartPage = new CartPage(context, commands);

  // Only stops when sitespeed.io is started with --debug (not in Docker).
  await commands.debug.breakpoint('before journey');

  await commands.measure.start('01_LandingPage');
  await landingPage.open();
  await commands.measure.stop();

  await commands.measure.start('02_CartPage_empty');
  await landingPage.openCart();
  await commands.measure.stop();

  await commands.measure.start('03_HomePage');
  await cartPage.openHome();
  await commands.measure.stop();

  // The contact form opens without a navigation and without a request.
  await commands.measure.start('04_HomePage_ContactForm');
  await measureSamePage(commands);
  await homePage.openContactForm();
  await commands.measure.stop();

  await homePage.closeContactForm();

  await commands.measure.start('05_HomePage_Laptops');
  await homePage.openCategory('Laptops');
  await commands.measure.stop();

  await commands.measure.start('06_HomePage_Monitors');
  await homePage.openCategory('Monitors');
  await commands.measure.stop();

  await commands.measure.start('07_HomePage_Phones');
  await homePage.openCategory('Phones');
  await commands.measure.stop();

  await commands.measure.start('08_ProductPage');
  await homePage.openFirstProduct();
  await commands.measure.stop();

  // Not measured: fill the cart so the next measurements see a cart with content.
  for (const category of ['Laptops', 'Monitors', 'Phones']) {
    await productPage.openHome();
    await homePage.openCategory(category);
    await homePage.openFirstProduct();
    await productPage.addToCart();
  }

  await commands.measure.start('09_CartPage_full');
  await productPage.openCart();
  await commands.measure.stop();

  await commands.measure.start('10_CartPage_delete_1');
  await cartPage.deleteFirstItem();
  await commands.measure.stop();

  await commands.measure.start('11_CartPage_delete_2');
  await cartPage.deleteFirstItem();
  await commands.measure.stop();
}
