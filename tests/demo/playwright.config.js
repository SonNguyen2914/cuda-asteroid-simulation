// Playwright config for the interactive demo tests. See README.md in this folder.
const path = require('path');
const { defineConfig, devices } = require('@playwright/test');

const PORT = Number(process.env.DEMO_PORT || 4731);
const ROOT = path.resolve(__dirname, '..', '..');

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: /.*\.spec\.js$/,
  outputDir: path.join(__dirname, 'test-results'),
  timeout: 60000,
  expect: { timeout: 5000 },
  fullyParallel: true,
  // Two Playwright clients attached to ONE browser over CDP reset each other's media emulation, so DEMO_CDP runs single-file.
  workers: process.env.DEMO_WORKERS ? Number(process.env.DEMO_WORKERS) : (process.env.DEMO_CDP ? 1 : 2),
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:' + PORT,
    viewport: { width: 1000, height: 900 },
    deviceScaleFactor: 1,
  },
  // The page is one static file; any static server will do. Playwright starts and stops it.
  webServer: {
    command: 'python3 -m http.server ' + PORT + ' --bind 127.0.0.1',
    cwd: ROOT,
    url: 'http://127.0.0.1:' + PORT + '/asteroid_demo.html',
    reuseExistingServer: false,
    stdout: 'ignore',
    stderr: 'ignore',
  },
  projects: [
    // channel 'chromium' = the full browser in headless mode, on the real GPU. The default headless shell draws in software
    // and logs "GPU stall due to ReadPixels" for its own frame copies, which the console guard would (rightly) report.
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium', viewport: { width: 1000, height: 900 }, deviceScaleFactor: 1 } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1000, height: 900 }, deviceScaleFactor: 1 } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1000, height: 900 }, deviceScaleFactor: 1 } },
  ],
});
