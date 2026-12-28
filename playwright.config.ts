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
 *   - 2026-12-28: Split into explicit `ci-local` and `live-env` projects, removed hardcoded
 *     `/opt/google/chrome/chrome` (now uses Playwright-managed Chromium by default with optional
 *     `PLAYWRIGHT_CHROME_PATH` override), replaced `--disable-gpu` with SwiftShader WebGL2 flags,
 *     and hardened `reuseExistingServer`, `retries`, and `workers` for CI runners.
 *
 * AI AGENT NOTES:
 *   - Keep baseURL 3000 (tsx server.ts), not 5173 vite-only
 *   - reuseExistingServer is `!process.env.CI` so CI always gets a clean server
 *   - If PLAYWRIGHT_BASE_URL is set, no server is spawned: the caller owns that process.
 *   - Chromium launches with SwiftShader WebGL2 flags (`--use-gl=angle`, `--use-angle=swiftshader`,
 *     `--enable-unsafe-swiftshader`) so WebGL2 startup specs run deterministically in headless CI.
 * ============================================================
 */
import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';

dotenv.config();

const OVERRIDE_BASE = process.env.PLAYWRIGHT_BASE_URL;
const CHROME_EXECUTABLE_PATH = process.env.PLAYWRIGHT_CHROME_PATH || undefined;

const CHROMIUM_WEBGL_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
];

const chromiumLaunchOptions = {
  ...(CHROME_EXECUTABLE_PATH ? { executablePath: CHROME_EXECUTABLE_PATH } : {}),
  args: CHROMIUM_WEBGL_ARGS,
};

/**
 * Credential-free, local-only Playwright specs safe for blocking PR CI runs
 * against a local built server without Firebase Auth/Firestore emulators.
 */
const CI_LOCAL_SPECS = [
  '**/map-webgl-startup.spec.ts',
  '**/landing-3d.spec.ts',
  '**/a11y-focus-not-obscured.spec.ts',
  '**/focus-not-obscured.spec.ts',
];

const LIVE_ENV_SPECS = ['**/live-*.spec.ts', '**/mobile-map-full.spec.ts'];
const NON_CI_IGNORE = [...LIVE_ENV_SPECS, '**/debug-*.spec.ts'];

export default defineConfig({
  testDir: 'e2e-verification',
  timeout: 60000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 1,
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
        reuseExistingServer: !process.env.CI,
        timeout: 30000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
  projects: [
    {
      name: 'ci-local',
      testMatch: CI_LOCAL_SPECS,
      testIgnore: NON_CI_IGNORE,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        launchOptions: chromiumLaunchOptions,
      },
    },
    {
      name: 'live-env',
      testMatch: LIVE_ENV_SPECS,
      testIgnore: ['**/debug-*.spec.ts'],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        launchOptions: chromiumLaunchOptions,
      },
    },
    {
      name: 'chromium-desktop',
      testIgnore: NON_CI_IGNORE,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        launchOptions: chromiumLaunchOptions,
      },
    },
    {
      name: 'chromium-mobile',
      testIgnore: NON_CI_IGNORE,
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 390, height: 844 },
        launchOptions: chromiumLaunchOptions,
      },
    },
    {
      name: 'webkit-smoke',
      testMatch: CI_LOCAL_SPECS,
      testIgnore: NON_CI_IGNORE,
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'firefox-smoke',
      testMatch: CI_LOCAL_SPECS,
      testIgnore: NON_CI_IGNORE,
      use: { ...devices['Desktop Firefox'] },
    },
  ],
});
