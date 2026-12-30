/**
 * Browser mode for every e2e spec (T-84). Headed by default, as before;
 * `HEADLESS=1` (npm run test:e2e:headless) runs Chromium's new headless mode,
 * the only headless mode that loads extensions.
 */
const HEADLESS = process.env.HEADLESS === '1';

// CHROME_PATH runs the tests in another Chromium, such as an older one.
const browserMode = {
  ...(HEADLESS ? { headless: true, channel: 'chromium' } : { headless: false }),
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
};

module.exports = { HEADLESS, browserMode };
