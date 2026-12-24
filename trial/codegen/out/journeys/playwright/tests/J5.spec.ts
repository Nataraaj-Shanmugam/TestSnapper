// Made by the trial translator from the recording "Polymer shop cart".
// 10 recorded steps. Needs: no secrets. BASE_URL_J5 replaces the recorded site.
import { expect, test } from '@playwright/test';
import { baseUrl, expectAddress, lastCheck } from '../support/testsnapper';

const BASE_URL = baseUrl('BASE_URL_J5', 'https://shop.polymer-project.org');

test('J5 Polymer shop cart', async ({ page }) => {
  // Start: open the recorded address
  await page.goto(BASE_URL + '/');
  // Step 1: Navigate to https://shop.polymer-project.org/ (opened above)
  // Step 2: Click "Men's Outerwear"
  await page.locator('css=shop-app').locator('css=#tabContainer shop-tabs > shop-tab:nth-of-type(1) > a').click();
  // Step 3: Navigate to https://shop.polymer-project.org/list/mens_outerwear
  await expectAddress(page, '/list/mens_outerwear', BASE_URL);
  // Step 4: Click "Anvil L/S Crew Neck - Grey"
  await page.locator('css=shop-app').locator('css=shop-list[name="list"]').locator('css=a[href="/detail/mens_outerwear/Anvil+L+S+Crew+Neck+-+Grey"]').click();
  // Step 5: Navigate to https://shop.polymer-project.org/detail/mens_outerwear/Anvil+L+S+Crew+Neck+-+Grey
  await expectAddress(page, '/detail/mens_outerwear/Anvil+L+S+Crew+Neck+-+Grey', BASE_URL);
  // After step 5: the text is "Anvil L/S Crew Neck - Grey"
  await expect(page.locator('css=shop-app').locator('css=shop-detail[name="detail"]').locator('css=#content div > h1')).toBeVisible();
  await expect(page.locator('css=shop-app').locator('css=shop-detail[name="detail"]').locator('css=#content div > h1')).toHaveText('Anvil L/S Crew Neck - Grey');
  // Step 6: Type "L" in Size
  await page.locator('css=shop-app').locator('css=shop-detail[name="detail"]').locator('css=#sizeSelect').selectOption({ label: 'L' });
  // Step 7: Type "2" in Quantity
  await page.locator('css=shop-app').locator('css=shop-detail[name="detail"]').locator('css=#quantitySelect').selectOption({ label: '2' });
  // Step 8: Click "Add this item to cart"
  await page.locator('css=shop-app').locator('css=shop-detail[name="detail"]').locator('css=button[aria-label="Add this item to cart"]').click();
  // Step 9: Click "View Cart"
  await page.locator('css=shop-app').locator('css=shop-cart-modal[role="dialog"]').locator('css=#viewCartAnchor').click();
  // Step 10: Navigate to https://shop.polymer-project.org/cart
  await expectAddress(page, '/cart', BASE_URL);
  // After step 10: the text is "$44.30"
  await expect(page.locator('css=shop-app').locator('css=shop-cart[name="cart"]').locator('css=span.subtotal')).toBeVisible();
  await expect(page.locator('css=shop-app').locator('css=shop-cart[name="cart"]').locator('css=span.subtotal')).toHaveText(lastCheck('$44.30'));
});
