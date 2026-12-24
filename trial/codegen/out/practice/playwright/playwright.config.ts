import { defineConfig } from '@playwright/test';

// BROWSER_CHANNEL: 'chrome' unless set; empty means the bundled Chromium.
// CHROME_BINARY, CHROME_ARGS (space separated): for machines that need them.
export default defineConfig({
  testDir: './tests',
  timeout: 300_000,
  expect: { timeout: 10_000 },
  retries: 0,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'results.json' }]],
  use: {
    channel: process.env.CHROME_BINARY ? undefined : (process.env.BROWSER_CHANNEL ?? 'chrome') || undefined,
    headless: ['1', 'true'].includes(process.env.HEADLESS ?? ''),
    launchOptions: {
      executablePath: process.env.CHROME_BINARY || undefined,
      args: (process.env.CHROME_ARGS ?? '').split(' ').filter(Boolean),
    },
    viewport: { width: 1366, height: 900 },
    locale: 'en-US',
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
