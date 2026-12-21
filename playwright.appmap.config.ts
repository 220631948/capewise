/**
 * ============================================================
 * FILE: playwright.appmap.config.ts
 * PURPOSE:
 *   Isolated Playwright project for the /app/map QA campaign, run
 *   from a dedicated git worktree so it cannot contend with the
 *   other agent working in the primary checkout.
 *
 * RESPONSIBILITIES:
 *   - Force a WebGL-capable headless Chromium (SwiftShader)
 *   - Target the locally built production bundle, never a dev server
 *   - Serialize to one worker: one browser, one server
 *
 * ARCHITECTURE ROLE: Test harness entry for e2e-verification/app-map-*.spec.ts.
 * KEY ELEMENTS:       - defineConfig, projects["chromium-map"]
 * DEPENDENCIES:       - @playwright/test; env APP_MAP_BASE_URL
 *
 * DATA FLOW:
 *   Input:  npx playwright test --config=playwright.appmap.config.ts
 *   Output: list + JSON report under qa_artifacts/app-map/
 *
 * CHANGE NOTES:
 *   - No webServer block on purpose: the runner owns server lifecycle,
 *     so a foreign :3000 (another worktree) can never be mistaken for
 *     this checkout.
 *   - --enable-unsafe-swiftshader is mandatory here; without it
 *     MapLibre gets no WebGL context in sandboxed headless Chrome and
 *     every "map rendered" assertion would be vacuous.
 *   - executablePath points at system Chrome because the shared
 *     node_modules Playwright expects browser revision 1243 while the
 *     local ms-playwright cache only holds 1208, and the volume is at
 *     100% so a ~150MB browser download is not acceptable. Matches the
 *     existing precedent in playwright.config.ts.
 *
 * AI AGENT NOTES:
 *   - Never add --disable-gpu; it silently invalidates all map tests.
 *   - Artifacts land in qa_artifacts/app-map/ (images gitignored).
 * ============================================================
 */
import { defineConfig } from '@playwright/test';
import fs from 'fs';

const BASE = process.env.APP_MAP_BASE_URL || 'http://localhost:3009';

export default defineConfig({
  testDir: 'e2e-verification',
  testMatch: ['app-map-*.spec.ts', 'map-workstation-*.spec.ts'],
  outputDir: 'qa_artifacts/app-map/test-output',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'qa_artifacts/app-map/results.json' }]],
  use: {
    baseURL: BASE,
    trace: 'retain-on-failure',
    screenshot: 'off',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium-map',
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
        launchOptions: {
          executablePath:
            process.env.APP_MAP_CHROME ||
            (fs.existsSync('/opt/google/chrome/chrome')
              ? '/opt/google/chrome/chrome'
              : '/opt/google/chrome-beta/chrome'),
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
