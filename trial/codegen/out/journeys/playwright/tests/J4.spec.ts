// Made by the trial translator from the recording "Dropdown, dialog, tab and hover".
// 12 recorded steps. Needs: no secrets. BASE_URL_J4 replaces the recorded site.
import { expect, test } from '@playwright/test';
import { baseUrl, expectAddress, expectValue, lastCheck, onNextDialog, opensTab } from '../support/testsnapper';

const BASE_URL = baseUrl('BASE_URL_J4', 'https://the-internet.herokuapp.com');

test('J4 Dropdown, dialog, tab and hover', async ({ page }) => {
  // Start: open the recorded address
  await page.goto(BASE_URL + '/');
  // Step 1: Navigate to https://the-internet.herokuapp.com/ (opened above)
  // Step 2: Click "Dropdown"
  await page.locator('xpath=//a[normalize-space(.)="Dropdown"]').click();
  // Step 3: Navigate to https://the-internet.herokuapp.com/dropdown
  await expectAddress(page, '/dropdown', BASE_URL);
  // Step 4: Select "Option 1" from Dropdown (replaced by step 5)
  // Step 5: Select "Option 2" from Dropdown
  await page.locator('css=[id="dropdown"]').selectOption({ label: 'Option 2' });
  // After step 5: the value is "Option 2"
  await expectValue(page.locator('css=[id="dropdown"]'), 'Option 2');
  // After step 5: open https://the-internet.herokuapp.com/javascript_alerts
  await page.goto(BASE_URL + '/javascript_alerts');
  // Step 6: Navigate to https://the-internet.herokuapp.com/javascript_alerts (opened above)
  // Step 7: Click "Click for JS Confirm"
  const dialog7 = onNextDialog(page, 'accept');
  await page.locator('xpath=//button[normalize-space(.)="Click for JS Confirm"]').click();
  await dialog7('confirm', 'I am a JS Confirm');
  // After step 7: the text is "You clicked: Ok"
  await expect(page.locator('css=[id="result"]')).toBeVisible();
  await expect(page.locator('css=[id="result"]')).toHaveText('You clicked: Ok');
  // After step 7: open https://the-internet.herokuapp.com/windows
  await page.goto(BASE_URL + '/windows');
  // Step 8: Navigate to https://the-internet.herokuapp.com/windows (opened above)
  // Step 9: Click "Click Here"
  const opened1 = await opensTab(page, async () => {
    await page.locator('xpath=//a[normalize-space(.)="Click Here"]').click();
  });
  // After step 9: the text is "New Window"
  await expect(opened1.locator('xpath=/html/body/div/h3')).toBeVisible();
  await expect(opened1.locator('xpath=/html/body/div/h3')).toHaveText('New Window');
  // After step 9: close the new tab
  await opened1.close();
  // After step 9: open https://the-internet.herokuapp.com/hovers
  await page.goto(BASE_URL + '/hovers');
  // Step 10: Navigate to https://the-internet.herokuapp.com/hovers (opened above)
  // After step 10: hover
  await page.locator('css=#content div > div:nth-of-type(2) > img').hover();
  // Step 11: Click "View profile"
  await page.locator('css=a[href="/users/2"]').click();
  // Step 12: Navigate to https://the-internet.herokuapp.com/users/2
  await expectAddress(page, '/users/2', BASE_URL);
  // After step 12: the address is https://the-internet.herokuapp.com/users/2
  await expectAddress(page, lastCheck('/users/2', '-changed'), BASE_URL);
});
