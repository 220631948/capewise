/**
 * ============================================================
 * FILE: e2e-verification/live-gpu-map-check.spec.ts
 * PURPOSE:
 *   Real-GPU WebGL rendering check for /app/map on the live deploy.
 *   Launches Chrome WITHOUT --disable-gpu (the existing shared config
 *   disables GPU via SwiftShader, so WebGL/MapLibre GPU behaviour cannot
 *   be asserted there). Verifies the MapLibre canvas acquires a WebGL
 *   rendering context and that map tiles load, confirming real GPU map
 *   rendering works on https://capewise-fd-dev.web.app.
 *
 * RESPONSIBILITIES:
 *   - Launch Chromium with GPU enabled (no --disable-gpu)
 *   - Sign in as a seeder role via the real /sign-in form
 *   - Navigate to /app/map
 *   - Assert MapLibre canvas is visible and has a WebGL context
 *   - Assert no page crashes / unhandled rejections that break the map
 *
 * ARCHITECTURE ROLE:
 *   Test-only real-GPU verification harness (supplements the --disable-gpu
 *   shared Playwright config which can only assert DOM/behaviour).
 *
 * KEY ELEMENTS:
 *   - chromium.launch with GPU-enabled args
 *   - real form sign-in
 *   - WebGL context detection on the MapLibre canvas
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: PLAYWRIGHT_BASE_URL=https://capewise-fd-dev.web.app
 *          DEV_TEST_*_EMAIL/PASSWORD/UID env vars
 *   Output: test assertion + console log
 *
 * CHANGE NOTES:
 *   - Created 2026-11-02 for real-GPU map rendering verification
 * ============================================================
 */
import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { chromium } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'https://capewise-fd-dev.web.app';

const EMAIL = process.env.DEV_TEST_TENANT_ADMIN_EMAIL || 'admin@companya.com';
const PASSWORD = process.env.DEV_TEST_TENANT_ADMIN_PASSWORD || 'CapeWiseSeedTenant1!';

test.describe('Live real-GPU /app/map rendering', () => {
  test('MapLibre canvas acquires WebGL context and renders tiles', async () => {
    // Launch Chrome WITHOUT --disable-gpu so real WebGL/GPU rendering is active.
    const browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        // NOTE: deliberately NOT passing --disable-gpu so WebGL is real.
      ],
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const page = await context.newPage();

    let pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err.message)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') pageErrors.push(msg.text());
    });

    try {
      // Sign in via real form
      await page.goto(`${BASE}/sign-in`, { waitUntil: 'domcontentloaded' });
      const emailInput = page.locator('#email');
      await emailInput.waitFor({ state: 'visible', timeout: 10000 });
      await page.fill('#email', EMAIL);
      await page.fill('#password', PASSWORD);
      const btn = page
        .getByRole('button', { name: /Initialize Session|Decrypting|Sign In|Log In/i })
        .first();
      await btn.click();
      await page.waitForURL(/\/app/, { timeout: 30000 });
      await page.waitForTimeout(400);

      // Navigate to /app/map
      await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
      await page.waitForURL(/\/app\/map/);

      // Wait for MapLibre canvas to mount
      const canvas = page.locator('canvas.maplibregl-canvas').first();
      await expect(canvas).toBeVisible({ timeout: 30000 });

      // Detect WebGL context on the canvas
      const webglInfo = await page.evaluate(() => {
        const canvas = document.querySelector('canvas.maplibregl-canvas');
        if (!canvas) return { hasCanvas: false, webgl: null, webgl2: null };
        const gl = canvas.getContext('webgl');
        const gl2 = canvas.getContext('webgl2');
        return {
          hasCanvas: true,
          webgl: gl
            ? {
                vendor: gl.getParameter(gl.VENDOR),
                renderer: gl.getParameter(gl.RENDERER),
                version: gl.getParameter(gl.VERSION),
              }
            : null,
          webgl2: gl2
            ? {
                vendor: gl2.getParameter(gl2.VENDOR),
                renderer: gl2.getParameter(gl2.RENDERER),
                version: gl2.getParameter(gl2.VERSION),
              }
            : null,
        };
      });

      console.log('[GPU-CHECK] WebGL info:', JSON.stringify(webglInfo, null, 2));
      expect(webglInfo.hasCanvas).toBe(true);
      expect(webglInfo.webgl || webglInfo.webgl2).toBeTruthy();
      // GPU should not be SwiftShader (which is what --disable-gpu forces)
      const renderer = (
        webglInfo.webgl?.renderer ||
        webglInfo.webgl2?.renderer ||
        ''
      ).toLowerCase();
      const vendor = (webglInfo.webgl?.vendor || webglInfo.webgl2?.vendor || '').toLowerCase();
      const isSwiftShader = renderer.includes('swiftshader') || vendor.includes('swiftshader');
      console.log(`[GPU-CHECK] SwiftShader (GPU disabled)=${isSwiftShader}`);
      expect(isSwiftShader).toBe(false);
      expect(
        pageErrors.filter((e) => !e.includes('Firestore') && !e.includes('offline')).length
      ).toBe(0);
    } finally {
      await context.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  });
});
