/**
 * ============================================================
 * FILE: playwright.config.ts
 * PURPOSE:
 *   Minimal Playwright config for CapeWise verification track.
 *   Provides Chromium full + WebKit/Firefox smoke if installed,
 *   baseURL http://localhost:3000, webServer tsx server.ts,
 *   viewports 1280x720 and 390x844.
 *
 * RESPONSIBILITIES:
 *   - Define baseURL, webServer reuseExistingServer, timeout, workers
 *   - Expose chromium desktop + mobile + webkit/firefox smoke projects
 *
 * ARCHITECTURE ROLE:
 *   Test harness entry for e2e verification (no production impact).
 *
 * KEY ELEMENTS:
 *   - defineConfig, projects, webServer, expect, use
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: npx playwright test
 *   Output: test results + html report + traces
 *
 * CHANGE NOTES:
 *   - Created for verification track (2026-09-03)
 *   - timeout 45s to allow map load
 *
 * AI AGENT NOTES:
 *   - Keep baseURL 3000 (tsx server.ts), not 5173 vite-only
 *   - reuseExistingServer true so dev server already running is not respawned
 * ============================================================
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e-verification',
  timeout: 60000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: {
    command: 'npx tsx server.ts',
    url: 'http://localhost:3000/api/health',
    reuseExistingServer: true,
    timeout: 30000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
  projects: [
    {
      name: 'chromium-desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        launchOptions: {
          executablePath: '/opt/google/chrome/chrome',
          args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
        },
      },
    },
    {
      name: 'chromium-mobile',
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 390, height: 844 },
        launchOptions: {
          executablePath: '/opt/google/chrome/chrome',
          args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
        },
      },
    },
    {
      name: 'webkit-smoke',
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'firefox-smoke',
      use: { ...devices['Desktop Firefox'] },
    },
  ],
});
