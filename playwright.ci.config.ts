/**
 * ============================================================
 * FILE: playwright.ci.config.ts
 * PURPOSE:
 *   Isolated Playwright configuration for deterministic, credential-free CI
 *   browser smoke tests under `e2e/ci/`. Uses Playwright-managed Chromium with
 *   SwiftShader WebGL2 flags so headless Linux runners can verify MapLibre
 *   WebGL2 rendering without hardcoded Chrome paths or `DEV_TEST_*` secrets.
 *
 * RESPONSIBILITIES:
 *   - Scope test discovery strictly to `e2e/ci`
 *   - Configure Playwright-managed Chromium with SwiftShader WebGL2 launch args
 *   - Retain failure traces and screenshots for CI artifact upload
 *   - Support `PLAYWRIGHT_BASE_URL` for caller-managed servers (CI) and spawn a
 *     local server automatically when run standalone on developer machines
 *
 * ARCHITECTURE ROLE:
 *   CI and local smoke test harness invoked by `npm run test:e2e:ci` and
 *   `.github/workflows/ci.yml` (`jobs.e2e-smoke`). Leaves `playwright.config.ts`
 *   and `e2e-verification/` untouched for legacy manual/live workflows.
 *
 * KEY ELEMENTS:
 *   - defineConfig, chromium-ci project, SwiftShader ANGLE args, webServer
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: `npm run test:e2e:ci` (optional `PLAYWRIGHT_BASE_URL`, `CI`)
 *   Output: Console/GitHub test report + `test-results/` failure traces
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created isolated CI config to unblock PR browser smoke gates
 *     without breaking manual `e2e-verification/` runs.
 *
 * AI AGENT NOTES:
 *   - Never hardcode `executablePath` here; CI and local dev rely on
 *     Playwright-managed Chromium.
 *   - Never pass `--disable-gpu` here; WebGL2 map startup specs require ANGLE
 *     SwiftShader (`--use-gl=angle`, `--use-angle=swiftshader`,
 *     `--enable-unsafe-swiftshader`).
 * ============================================================
 */
import { defineConfig, devices } from '@playwright/test';

const OVERRIDE_BASE = process.env.PLAYWRIGHT_BASE_URL;
const CUSTOM_EXECUTABLE = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: 'e2e/ci',
  outputDir: 'test-results',
  timeout: 60000,
  expect: { timeout: 15000 },
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['list']] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: OVERRIDE_BASE ?? 'http://127.0.0.1:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: OVERRIDE_BASE
    ? undefined
    : {
        command: 'npx tsx server.ts',
        url: 'http://127.0.0.1:3000/api/health',
        reuseExistingServer: !process.env.CI,
        timeout: 45000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
  projects: [
    {
      name: 'chromium-ci',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        launchOptions: {
          ...(CUSTOM_EXECUTABLE ? { executablePath: CUSTOM_EXECUTABLE } : {}),
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--use-gl=angle',
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
          ],
        },
      },
    },
  ],
});
