// Made by the trial translator from the recording "MDN docs".
// 5 recorded steps. Needs: no secrets. BASE_URL_P2 replaces the recorded site.
import { expect, test } from '@playwright/test';
import { baseUrl, expectAddress, lastCheck } from '../support/testsnapper';

const BASE_URL = baseUrl('BASE_URL_P2', 'https://developer.mozilla.org');

test('P2 MDN docs', async ({ page }) => {
  // Start: open the recorded address
  await page.goto(BASE_URL + '/en-US/docs/Web/HTML');
  // Step 1: Navigate to https://developer.mozilla.org/en-US/docs/Web/HTML (opened above)
  // Step 2: Click "HTML elements"
  await page.locator('xpath=//a[normalize-space(.)="HTML elements"]').click();
  // Step 3: Navigate to https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements
  await expectAddress(page, '/en-US/docs/Web/HTML/Reference/Elements', BASE_URL);
  // Step 4: Click "<input>"
  await page.locator('xpath=/html/body/div[2]/div/main/div[2]/section[13]/figure/table/tbody/tr[5]/td[1]/a').click();
  // Step 5: Navigate to https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input
  await expectAddress(page, '/en-US/docs/Web/HTML/Reference/Elements/input', BASE_URL);
  // After step 5: the text is "<input> HTML input element"
  await expect(page.locator('css=#content div:nth-of-type(1) > h1')).toBeVisible();
  await expect(page.locator('css=#content div:nth-of-type(1) > h1')).toHaveText(lastCheck('<input> HTML input element'));
});
