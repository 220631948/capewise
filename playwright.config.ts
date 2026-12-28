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
 *   - 2026-10-13: PLAYWRIGHT_BASE_URL override. Port 3000 was held by an unrelated process
 *     (code-assist-mcp), and reuseExistingServer:true made Playwright silently target it, so every
 *     landing spec failed against the wrong server. Set the env var to point at a running server
 *     (e.g. PORT=3005 npx tsx server.ts) and the webServer block is skipped entirely.
 *
 * AI AGENT NOTES:
 *   - Keep baseURL 3000 (tsx server.ts), not 5173 vite-only
 *   - reuseExistingServer true so dev server already running is not respawned
 *   - If PLAYWRIGHT_BASE_URL is set, no server is spawned: the caller owns that process.
 *   - Chromium launches with --disable-gpu (SwiftShader), so WebGL behaviour CANNOT be asserted
 *     here; only DOM/behaviour/a11y are. Verify real GPU pacing on a device.
 * ============================================================
 */
import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';

dotenv.config();

const OVERRIDE_BASE = process.env.PLAYWRIGHT_BASE_URL;

function resolveChromiumExecutable(): string | undefined {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

const CHROMIUM_EXECUTABLE = resolveChromiumExecutable();
const CHROMIUM_LAUNCH_OPTIONS = {
  ...(CHROMIUM_EXECUTABLE ? { executablePath: CHROMIUM_EXECUTABLE } : {}),
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
};

export default defineConfig({
  testDir: 'e2e-verification',
  timeout: 60000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: OVERRIDE_BASE ?? 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: OVERRIDE_BASE
    ? undefined
    : {
        command: 'npx tsx server.ts',
        url: 'http://localhost:3000/api/health',
        reuseExistingServer: true,
        timeout: 30000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
  projects: [
    {
      name: 'public-stubbed-e2e',
      testMatch: '**/public-stubbed/**/*.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        launchOptions: CHROMIUM_LAUNCH_OPTIONS,
      },
    },
    {
      name: 'emulator-fullstack-e2e',
      testMatch: '**/emulator-fullstack/**/*.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        launchOptions: CHROMIUM_LAUNCH_OPTIONS,
      },
    },
    {
      name: 'chromium-desktop',
      testIgnore: ['**/public-stubbed/**', '**/emulator-fullstack/**'],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        launchOptions: CHROMIUM_LAUNCH_OPTIONS,
      },
    },
    {
      name: 'chromium-mobile',
      testIgnore: ['**/public-stubbed/**', '**/emulator-fullstack/**'],
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 390, height: 844 },
        launchOptions: CHROMIUM_LAUNCH_OPTIONS,
      },
    },
    {
      name: 'webkit-smoke',
      testIgnore: ['**/public-stubbed/**', '**/emulator-fullstack/**'],
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'firefox-smoke',
      testIgnore: ['**/public-stubbed/**', '**/emulator-fullstack/**'],
      use: { ...devices['Desktop Firefox'] },
    },
  ],
});
