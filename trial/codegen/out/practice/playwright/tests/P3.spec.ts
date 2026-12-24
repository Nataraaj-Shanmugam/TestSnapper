// Made by the trial translator from the recording "HTML5 drag".
// 2 recorded steps. Needs: no secrets. BASE_URL_P3 replaces the recorded site.
import { expect, test } from '@playwright/test';
import { baseUrl, lastCheck } from '../support/testsnapper';

const BASE_URL = baseUrl('BASE_URL_P3', 'http://localhost:4173');

test('P3 HTML5 drag', async ({ page }) => {
  // Start: open the recorded address
  await page.goto(BASE_URL + '/practice');
  // Step 1: Navigate to http://localhost:4173/practice (opened above)
  // Step 2: Drag "Drag me" to "Drop here"
  await page.locator('css=[id="src"]').dragTo(page.locator('css=[id="dst"]'));
  // After step 2: the text is "Dropped here"
  await expect(page.locator('css=[id="dst"]')).toBeVisible();
  await expect(page.locator('css=[id="dst"]')).toHaveText(lastCheck('Dropped here'));
});
