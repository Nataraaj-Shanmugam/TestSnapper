// Locator capture (1.1.11) live check: real public websites, so it is kept
// out of the default e2e run. `npm run test:live` (needs `npm run build`).
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests/live',
  timeout: 240_000,
  retries: 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-live' }]],
  use: { headless: process.env.HEADLESS === '1' },
});
