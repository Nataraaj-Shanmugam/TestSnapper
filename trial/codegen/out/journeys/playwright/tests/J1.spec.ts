// Made by the trial translator from the recording "Shop order with a new card".
// 21 recorded steps. Needs: TS_EMAIL, TS_PASSWORD, TS_CARD_NUMBER. BASE_URL_J1 replaces the recorded site.
import { expect, test } from '@playwright/test';
import { baseUrl, expectAddress, lastCheck, onNextDialog, opensTab, secret } from '../support/testsnapper';

const BASE_URL = baseUrl('BASE_URL_J1', 'http://localhost:4173');

test('J1 Shop order with a new card', async ({ page }) => {
  // Start: open the recorded address
  await page.goto(BASE_URL + '/');
  // Step 1: Navigate to http://localhost:4173/ (opened above)
  // Step 2: Click "Sign in"
  await page.locator('xpath=//a[normalize-space(.)="Sign in"]').click();
  // Step 3: Navigate to http://localhost:4173/login
  await expectAddress(page, '/login', BASE_URL);
  // Step 4: Type "(secret)" in Email
  await page.locator('css=[name="email"]').fill(secret('TS_EMAIL'));
  // Step 5: Type "(secret)" in Password
  await page.locator('css=[name="password"]').fill(secret('TS_PASSWORD'));
  // Step 6: Click "Sign in"
  await page.locator('xpath=//button[normalize-space(.)="Sign in"]').click();
  // Step 7: Navigate to http://localhost:4173/
  await expectAddress(page, '/', BASE_URL);
  // After step 7: hover
  await page.locator('xpath=//button[normalize-space(.)="Shop"]').hover();
  // Step 8: Click "Jackets"
  await page.locator('xpath=//a[normalize-space(.)="Jackets"]').click();
  // Step 9: Navigate to http://localhost:4173/c/jackets
  await expectAddress(page, '/c/jackets', BASE_URL);
  // Step 10: Click "Add to cart"
  await page.locator('xpath=//article[h3[normalize-space(.)="Down jacket"]]//button[normalize-space(.)="Add to cart"]').click();
  // Step 11: Click "Cart"
  await page.locator('xpath=//a[normalize-space(.)="Cart"]').click();
  // Step 12: Navigate to http://localhost:4173/cart
  await expectAddress(page, '/cart', BASE_URL);
  // Step 13: Select "2" from Quantity 1 2 3
  await page.locator('css=[name="qty-down-jacket"]').selectOption({ label: '2' });
  // After step 13: the text is "₹15,998.00"
  await expect(page.locator('css=[data-testid="cart-total"]')).toBeVisible();
  await expect(page.locator('css=[data-testid="cart-total"]')).toHaveText('₹15,998.00');
  // Step 14: Click "Continue to payment"
  await page.locator('css=[id="go"]').click();
  // Step 15: Navigate to http://localhost:4173/checkout
  await expectAddress(page, '/checkout', BASE_URL);
  // Step 16: Type "Leave it with the guard" in Delivery note
  await page.locator('css=[name="note"]').fill('Leave it with the guard');
  // Step 17: Check "Wrap it as a gift"
  await page.locator('css=[name="gift"]').setChecked(true);
  // Step 18: Type "(secret)" in Card number
  await page.frameLocator('css=iframe[title="Card details"]').locator('css=[name="cardnumber"]').fill(secret('TS_CARD_NUMBER'));
  // Step 19: Click "Place order"
  const dialog19 = onNextDialog(page, 'accept');
  await page.locator('css=[id="place"]').click();
  await dialog19('confirm', 'Place this order?');
  // Step 20: Navigate to http://localhost:4173/order/R3800365
  await expectAddress(page, '/order/*', BASE_URL);
  // After step 20: the text is "₹15,998.00"
  await expect(page.locator('css=[data-testid="order-total"]')).toBeVisible();
  await expect(page.locator('css=[data-testid="order-total"]')).toHaveText('₹15,998.00');
  // Step 21: Click "Open invoice"
  const opened1 = await opensTab(page, async () => {
    await page.locator('xpath=//a[normalize-space(.)="Open invoice"]').click();
  });
  // After step 21: the text is "Tax invoice"
  await expect(opened1.locator('xpath=/html/body/main/h1')).toBeVisible();
  await expect(opened1.locator('xpath=/html/body/main/h1')).toHaveText(lastCheck('Tax invoice'));
  // After step 21: close the new tab
  await opened1.close();
});
