// Made by the trial translator from the recording "Wikipedia article search".
// 11 recorded steps. Needs: no secrets. BASE_URL_J2 replaces the recorded site.
import { expect, test } from '@playwright/test';
import { baseUrl, expectAddress, lastCheck } from '../support/testsnapper';

const BASE_URL = baseUrl('BASE_URL_J2', 'https://en.wikipedia.org');

test('J2 Wikipedia article search', async ({ page }) => {
  // Start: open the recorded address
  await page.goto(BASE_URL + '/wiki/Main_Page');
  // Step 1: Navigate to https://en.wikipedia.org/wiki/Main_Page (opened above)
  // Step 2: Type "Acceptance testing" in Search Wikipedia
  await page.locator('css=input[role="combobox"][title="Search Wikipedia [alt-f]"]').fill('Acceptance testing');
  // Step 3: Press Enter in Search Wikipedia
  await page.locator('css=input[role="combobox"][title="Search Wikipedia [alt-f]"]').press('Enter');
  // Step 4: Navigate to https://en.wikipedia.org/wiki/Acceptance_testing
  await expectAddress(page, '/wiki/Acceptance_testing', BASE_URL);
  // After step 4: the text is "Acceptance testing"
  await expect(page.locator('css=[id="firstHeading"]')).toBeVisible();
  await expect(page.locator('css=[id="firstHeading"]')).toHaveText('Acceptance testing');
  // Step 5: Click "subdisciplines"
  await page.locator('css=[id="mwEg"]').click();
  // Step 6: Navigate to https://en.wikipedia.org/wiki/Fields_of_engineering (replaced by step 7)
  // Step 7: Navigate to https://en.wikipedia.org/wiki/List_of_engineering_branches
  await expectAddress(page, '/wiki/List_of_engineering_branches', BASE_URL);
  // After step 7: the text is "List of engineering branches"
  await expect(page.locator('css=[id="firstHeading"]')).toBeVisible();
  await expect(page.locator('css=[id="firstHeading"]')).toHaveText('List of engineering branches');
  // Step 8: Click "Talk"
  await page.locator('xpath=//a[normalize-space(.)="Talk"]').click();
  // Step 9: Navigate to https://en.wikipedia.org/wiki/Talk:List_of_engineering_branches
  await expectAddress(page, '/wiki/Talk:List_of_engineering_branches', BASE_URL);
  // Step 10: Click "View history"
  await page.locator('css=#ca-history a').click();
  // Step 11: Navigate to https://en.wikipedia.org/w/index.php?title=Talk:List_of_engineering_branches&action=history
  await expectAddress(page, '/w/index.php', BASE_URL);
  // After step 11: the text is "Talk:List of engineering branches: Revision history"
  await expect(page.locator('css=[id="firstHeading"]')).toBeVisible();
  await expect(page.locator('css=[id="firstHeading"]')).toHaveText(lastCheck('Talk:List of engineering branches: Revision history'));
});
