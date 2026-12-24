/**
 * What a tester does in each journey, with real mouse and keyboard input. The
 * selectors here only point the tester's hand at an element. They are never
 * copied into a recording: locators come from TestSnapper itself.
 */
const SHOP = 'http://localhost:4173';

export const PRACTICE = [
  { id: 'P1', name: 'Practice form', url: `${SHOP}/practice`, async run(t) {
    await t.type('input[name=full]', 'Asha Rao');
    await t.type('input[name=pin]', '4821');
    await t.select('select[name=country]', 'Canada');
    await t.click('input[value=pro]');
    await t.click('input[name=news]');
    await t.click('form button');
    await t.verifyText('#out', 'after');
    await t.clickWithDialog('button:has-text("Delete")', 'accept');
    await t.click('.box:has(h3:text("Beta")) button');
    await t.verifyText('#dlg', 'after');
    await t.typeInFrame('iframe[title=Card]', 'input', '4111111111111111');
    await t.click('x-counter button');
    await t.verifyText('x-counter output', 'after');
    await t.hover('.m span');
    await t.click('.m a');
    await t.clickOpensTab('a[target=_blank]', async (tab) => { await t.verifyText('h1', 'popup', tab); });
    await t.click('nav a:first-child');
    await t.verifyAddress();
    await t.goto(`${SHOP}/practice`);
    await t.verifyVisible('h1');
  } },
  { id: 'P2', name: 'MDN docs', url: 'https://developer.mozilla.org/en-US/docs/Web/HTML', async run(t) {
    await t.click('main a[href$="/HTML/Reference/Elements"] >> visible=true');
    await t.click('main a[href$="/Elements/input"] >> visible=true');
    await t.verifyText('main h1', 'after');
  } },
  // The plan's side experiment, not counted: a drag that uses HTML5 drag events.
  { id: 'P3', name: 'HTML5 drag', url: `${SHOP}/practice`, async run(t) {
    await t.drag('#src', '#dst');
    await t.verifyText('#dst', 'after');
  } },
];

export const JOURNEYS = [
  { id: 'J1', name: 'Shop order with a new card', url: `${SHOP}/`, async run(t) {
    await t.click('header a[href="/login"]');
    await t.type('input[name=email]', 'asha@example.com');
    await t.type('input[name=password]', process.env.TS_PASSWORD || 'trial-only');
    await t.click('form button');
    await t.hover('.menu button');
    await t.click('.menu a[href="/c/jackets"]');
    await t.click('.card:has(h3:text("Down jacket")) button');
    await t.wait(1800);
    await t.click('header a[href="/cart"]');
    await t.select('select[name=qty-down-jacket]', '2');
    await t.verifyText('[data-testid=cart-total]', 'after');
    await t.click('#go');
    await t.type('textarea[name=note]', 'Leave it with the guard');
    await t.click('input[name=gift]');
    await t.typeInFrame('iframe[title="Card details"]', 'input', '4111111111111111');
    await t.clickWithDialog('#place', 'accept');
    await t.verifyText('[data-testid=order-total]', 'after');
    await t.clickOpensTab('a[target=_blank]', async (tab) => { await t.verifyText('h1', 'popup', tab); });
  } },
  { id: 'J2', name: 'Wikipedia article search', url: 'https://en.wikipedia.org/wiki/Main_Page', async run(t) {
    await t.type('input[name=search] >> visible=true', 'Acceptance testing', { enter: true });
    await t.verifyText('h1', 'after');
    await t.click('#mw-content-text p a[title]:not([title*=":"]) >> visible=true >> nth=1');
    await t.verifyText('h1', 'after');
    await t.click('#ca-talk a');
    await t.click('#ca-history a');
    await t.verifyText('h1', 'after');
  } },
  { id: 'J3', name: 'GitHub repository browsing', url: 'https://github.com/SeleniumHQ/selenium', async run(t) {
    await t.click('table a[title="java"] >> visible=true');
    await t.click('table a[title="CHANGELOG"] >> visible=true');
    await t.verifyAddress();
    await t.click('nav[aria-label="Repository"] a[href$="/pulls"] >> visible=true');
    await t.click('nav[aria-label="Repository"] a[href$="/issues"] >> visible=true');
    await t.click('nav[aria-label="Repository"] a[href="/SeleniumHQ/selenium"] >> visible=true');
    await t.click('a[href="/SeleniumHQ/selenium/releases"] >> visible=true >> nth=0');
    await t.verifyText('h1:text("Releases")', 'after');
  } },
  { id: 'J4', name: 'Dropdown, dialog, tab and hover', url: 'https://the-internet.herokuapp.com/', async run(t) {
    await t.click('a[href="/dropdown"]');
    await t.select('#dropdown', 'Option 2');
    await t.verifyValue('#dropdown');
    await t.goto('https://the-internet.herokuapp.com/javascript_alerts');
    await t.clickWithDialog('button:has-text("JS Confirm")', 'accept');
    await t.verifyText('#result', 'after');
    await t.goto('https://the-internet.herokuapp.com/windows');
    await t.clickOpensTab('.example a', async (tab) => { await t.verifyText('h3', 'popup', tab); });
    await t.goto('https://the-internet.herokuapp.com/hovers');
    await t.hover('.figure:nth-of-type(2) img');
    await t.click('.figure:nth-of-type(2) a');
    await t.verifyAddress();
  } },
  { id: 'J5', name: 'Polymer shop cart', url: 'https://shop.polymer-project.org/', async run(t) {
    await t.click('shop-tabs a[href="/list/mens_outerwear"] >> visible=true');
    await t.click('shop-list a[href*="/detail/mens_outerwear/"] >> visible=true >> nth=1');
    await t.verifyText('shop-detail h1', 'after');
    await t.select('shop-detail #sizeSelect', 'L');
    await t.select('shop-detail #quantitySelect', '2');
    await t.click('shop-detail button[aria-label="Add this item to cart"]');
    await t.click('shop-cart-modal a[href="/cart"]');
    await t.verifyText('shop-cart .subtotal', 'after');
  } },
];
