// Made by the trial translator from the recording "GitHub repository browsing".
// 13 recorded steps. Needs: no secrets. BASE_URL_J3 replaces the recorded site.
import { expect, test } from '@playwright/test';
import { baseUrl, expectAddress, lastCheck } from '../support/testsnapper';

const BASE_URL = baseUrl('BASE_URL_J3', 'https://github.com');

test('J3 GitHub repository browsing', async ({ page }) => {
  // Start: open the recorded address
  await page.goto(BASE_URL + '/SeleniumHQ/selenium');
  // Step 1: Navigate to https://github.com/SeleniumHQ/selenium (opened above)
  // Step 2: Click "java, (Directory)"
  await page.locator('xpath=/html/body/div[1]/div[5]/div/main/turbo-frame/div/react-app/div/div[2]/div[1]/div/div/div/div/div/div/div/div/div[1]/div/div/div[3]/div[1]/div[3]/table/tbody/tr[9]/td[2]/div/div/div/div/a').click();
  // Step 3: Navigate to https://github.com/SeleniumHQ/selenium/tree/trunk/java
  await expectAddress(page, '/SeleniumHQ/selenium/tree/trunk/java', BASE_URL);
  // Step 4: Click "CHANGELOG, (File)"
  await page.locator('xpath=/html/body/div[1]/div[5]/div/main/turbo-frame/div/react-app/div/div[2]/div[1]/div[2]/div/div[2]/div/div/div[2]/div[4]/div[1]/div[2]/table/tbody/tr[8]/td[2]/div/div/div/div/a').click();
  // Step 5: Navigate to https://github.com/SeleniumHQ/selenium/blob/trunk/java/CHANGELOG
  await expectAddress(page, '/SeleniumHQ/selenium/blob/trunk/java/CHANGELOG', BASE_URL);
  // After step 5: the address is https://github.com/SeleniumHQ/selenium/blob/trunk/java/CHANGELOG
  await expectAddress(page, '/SeleniumHQ/selenium/blob/trunk/java/CHANGELOG', BASE_URL);
  // Step 6: Click "Pull requests 83 (83)"
  await page.locator('css=a[href="/SeleniumHQ/selenium/pulls"]').click();
  // Step 7: Navigate to https://github.com/SeleniumHQ/selenium/pulls
  await expectAddress(page, '/SeleniumHQ/selenium/pulls', BASE_URL);
  // Step 8: Click "Issues 113 (113)"
  await page.locator('css=a[href="/SeleniumHQ/selenium/issues"]').click();
  // Step 9: Navigate to https://github.com/SeleniumHQ/selenium/issues
  await expectAddress(page, '/SeleniumHQ/selenium/issues', BASE_URL);
  // Step 10: Click "Code"
  await page.locator('xpath=//a[normalize-space(.)="Code"]').click();
  // Step 11: Navigate to https://github.com/SeleniumHQ/selenium
  await expectAddress(page, '/SeleniumHQ/selenium', BASE_URL);
  // Step 12: Click "Releases"
  await page.locator('xpath=//a[normalize-space(.)="Releases"]').click();
  // Step 13: Navigate to https://github.com/SeleniumHQ/selenium/releases
  await expectAddress(page, '/SeleniumHQ/selenium/releases', BASE_URL);
  // After step 13: the text is "Releases"
  await expect(page.locator('css=h1.prc-PageHeader-Title-p0Mgh')).toBeVisible();
  await expect(page.locator('css=h1.prc-PageHeader-Title-p0Mgh')).toHaveText(lastCheck('Releases'));
});
