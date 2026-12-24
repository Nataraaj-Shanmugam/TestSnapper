// Made by the trial translator from the recording "Practice form".
// 17 recorded steps. Needs: TS_PIN, TS_CARD_NUMBER. BASE_URL_P1 replaces the recorded site.
import { expect, test } from '@playwright/test';
import { baseUrl, expectAddress, lastCheck, onNextDialog, opensTab, secret } from '../support/testsnapper';

const BASE_URL = baseUrl('BASE_URL_P1', 'http://localhost:4173');

test('P1 Practice form', async ({ page }) => {
  // Start: open the recorded address
  await page.goto(BASE_URL + '/practice');
  // Step 1: Navigate to http://localhost:4173/practice (opened above)
  // Step 2: Type "Asha Rao" in Full name
  await page.locator('css=[name="full"]').fill('Asha Rao');
  // Step 3: Type "(secret)" in PIN
  await page.locator('css=[name="pin"]').fill(secret('TS_PIN'));
  // Step 4: Select "Canada" from Country India Canada
  await page.locator('css=[name="country"]').selectOption({ label: 'Canada' });
  // Step 5: Select "Pro"
  await page.locator('css=#f label:nth-of-type(5) > input').check();
  // Step 6: Check "Newsletter"
  await page.locator('css=[name="news"]').setChecked(true);
  // Step 7: Click "Save"
  await page.locator('xpath=//button[normalize-space(.)="Save"]').click();
  // After step 7: the text is "Saved Asha Rao"
  await expect(page.locator('css=[id="out"]')).toBeVisible();
  await expect(page.locator('css=[id="out"]')).toHaveText('Saved Asha Rao');
  // Step 8: Click "Delete"
  const dialog8 = onNextDialog(page, 'accept');
  await page.locator('xpath=//button[normalize-space(.)="Delete"]').click();
  await dialog8('confirm', 'Delete it?');
  // Step 9: Click "Pick"
  await page.locator('xpath=//div[h3[normalize-space(.)="Beta"]]//button[normalize-space(.)="Pick"]').click();
  // After step 9: the text is "Picked Beta"
  await expect(page.locator('css=[id="dlg"]')).toBeVisible();
  await expect(page.locator('css=[id="dlg"]')).toHaveText('Picked Beta');
  // Step 10: Type "(secret)" in Card number
  await page.frameLocator('css=iframe[title="Card"]').locator('css=[name="cardnumber"]').fill(secret('TS_CARD_NUMBER'));
  // Step 11: Click "Add one"
  await page.locator('css=x-counter').locator('css=button.up').click();
  // After step 11: the text is "1"
  await expect(page.locator('css=x-counter').locator('css=#n')).toBeVisible();
  await expect(page.locator('css=x-counter').locator('css=#n')).toHaveText('1');
  // After step 11: hover
  await page.locator('xpath=//span[normalize-space(.)="Tools"]').hover();
  // Step 12: Click "Export list"
  await page.locator('xpath=//a[normalize-space(.)="Export list"]').click();
  // Step 13: Navigate to http://localhost:4173/practice#export
  await expectAddress(page, '/practice', BASE_URL);
  // Step 14: Click "Help in a new tab"
  const opened1 = await opensTab(page, async () => {
    await page.locator('xpath=//a[normalize-space(.)="Help in a new tab"]').click();
  });
  // After step 14: the text is "Practice page"
  await expect(opened1.locator('xpath=/html/body/h1')).toBeVisible();
  await expect(opened1.locator('xpath=/html/body/h1')).toHaveText('Practice page');
  // After step 14: close the new tab
  await opened1.close();
  // Step 15: Click "Second page"
  await page.locator('xpath=//a[normalize-space(.)="Second page"]').click();
  // Step 16: Navigate to http://localhost:4173/practice/two
  await expectAddress(page, '/practice/two', BASE_URL);
  // After step 16: the address is http://localhost:4173/practice/two
  await expectAddress(page, lastCheck('/practice/two', '-changed'), BASE_URL);
  // After step 16: open http://localhost:4173/practice
  await page.goto(BASE_URL + '/practice');
  // Step 17: Navigate to http://localhost:4173/practice (opened above)
  // After step 17: "Practice page" is visible
  await expect(page.locator('xpath=//h1[normalize-space(.)="Practice page"]')).toBeVisible();
});
