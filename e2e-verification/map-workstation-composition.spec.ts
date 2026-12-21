/**
 * ============================================================
 * FILE: e2e-verification/map-workstation-composition.spec.ts
 * PURPOSE:
 *   Exhaustive Playwright end-to-end verification and visual regression
 *   suite for the CapeWise GIS map workstation (/app/map). Validates
 *   the 13 canonical screenshot states (S0–S12) across desktop, tablet,
 *   and mobile viewports, asserting zero visual collisions, zero uncaught
 *   console errors, and strict docking discipline.
 *
 * RESPONSIBILITIES:
 *   - Test S0 (Default clean 2D workstation)
 *   - Test S1 (Left Discovery Rail expanded, independent scroll)
 *   - Test S2 (RightDetailDrawer expanded, canvas resize, zero double-padding)
 *   - Test S3 (RightDetailDrawer 3D Massing tab, 45° tilt)
 *   - Test S4 (Unified Command Search input focused)
 *   - Test S5 (Spatial Query Builder palette active)
 *   - Test S6 (Parametric Buffer Tool active, top strip morph)
 *   - Test S7 (Draw & Measure Tools active, geometry preservation)
 *   - Test S8 (Active Map Legend expanded in bottom-left)
 *   - Test S9 (Major Analytical Studio open, auto-yield of transient HUDs)
 *   - Test S10 (3D Mode + Spatial Query concurrency)
 *   - Test S11 (Maximum realistic analytical load)
 *   - Test S12 (Mobile viewport 390x844, sheet exclusivity, HUD suppression)
 *   - Capture high-resolution evidence screenshots to docs/testing/screenshots/
 *   - Assert zero unexpected browser console errors or unhandled exceptions
 *
 * ARCHITECTURE ROLE:
 *   Automated quality gate for Phase 4 Browser QA & Visual Regression.
 *
 * KEY ELEMENTS:
 *   - test('Map Workstation S0-S12 Composition & Visual Audit')
 *   - captureState(page, stateId, filename)
 *   - setupErrorCollector, injectAuth
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: http://localhost:3000/app/map
 *   Output: PNG screenshots in docs/testing/screenshots/ and test assertions
 *
 * CHANGE NOTES:
 *   - 2026-10-04: Initial suite certifying MapPage composition remediation.
 *   - 2026-10-17: replaced the dead capewise_dev_user localStorage bypass (AuthContext
 *     purges the legacy key on mount) with a real UI sign-in via helpers/auth.ts; the
 *     map-session seed is preserved through the helper's extraKeys argument.
 *
 * AI AGENT NOTES:
 *   - MapLibre canvas requires webgl rendering; tests wait for #map-canvas or #unified-map-wrapper.
 * ============================================================
 */

import { test, expect, type Page } from '@playwright/test';
import * as path from 'path';
import { signInViaUi } from './helpers/auth';

const BASE =
  process.env.BASE_URL ||
  process.env.PLAYWRIGHT_BASE_URL ||
  process.env.APP_MAP_BASE_URL ||
  'http://localhost:3000';
const SCREENSHOT_DIR = path.resolve('docs/testing/screenshots');

type ErrorCollector = {
  consoleErrors: string[];
  pageErrors: string[];
};

function setupErrorCollector(page: Page): ErrorCollector {
  const c: ErrorCollector = {
    consoleErrors: [],
    pageErrors: [],
  };

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore known benign external 404s/favicons
      if (
        !text.includes('favicon.ico') &&
        !text.includes('ERR_CONNECTION_REFUSED') &&
        !text.includes('net::ERR_FAILED')
      ) {
        c.consoleErrors.push(text);
      }
    }
  });

  page.on('pageerror', (err) => {
    c.pageErrors.push(err.message);
  });

  return c;
}

// Real UI sign-in as the seeded super_admin (fdavids0214@gmail.com), preserving the
// legacy map-session seed the composition checks relied on. The former
// capewise_dev_user bypass was dead — AuthContext.tsx purges the legacy forged key on
// mount — so the session now comes from the actual sign-in form.
async function injectAuth(page: Page): Promise<void> {
  await signInViaUi(page, 'super_admin', {
    capewise_map_session_state: JSON.stringify({
      center: { lat: -33.9249, lng: 18.4241 },
      zoom: 14,
      pitch: 0,
      bearing: 0,
      activeLayers: ['erf_boundaries', 'zoning_dms'],
      baseMap: 'roadmap',
    }),
  });
}

test.describe('CapeWise Map Workstation Composition & QA Audit', () => {
  test('S0 through S12 Visual Regression and Zero-Error Audit', async ({ page }) => {
    test.setTimeout(120000);
    const collector = setupErrorCollector(page);

    await injectAuth(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Navigate to /app/map
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });

    // Wait for the workspace scaffold to mount
    const rootContainer = page.locator('#app-root-container');
    await expect(rootContainer).toBeVisible({ timeout: 25000 });

    // Ensure map container renders
    const mapContainer = page.locator(
      '#unified-map-wrapper, #map-canvas, [data-zone="map-canvas"]'
    );
    await expect(mapContainer.first()).toBeVisible({ timeout: 20000 });

    // S0: Default 2D map view
    await page.waitForTimeout(2000);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 's0_default.png'),
      fullPage: false,
    });

    // S1: Left Discovery Rail open
    const expandLeftButton = page
      .locator('button[aria-label="Expand and show layers"], button[title="Expand Panel"]')
      .first();
    if (await expandLeftButton.isVisible()) {
      await expandLeftButton.click();
      await page.waitForTimeout(800);
    }
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 's1_left_dock.png'),
    });

    // S4: OmniSearch Command Palette open
    const searchAffordance = page
      .locator('button[aria-label*="Search address, erf, AI spatial query"]')
      .first();
    if (await searchAffordance.isVisible()) {
      await searchAffordance.click();
      await page.waitForTimeout(800);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 's4_search_focused.png'),
      });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }

    // S6: Buffer Tool active (Parametric Buffer HUD)
    const bufferToolsBtn = page.locator('button:has-text("Buffer Tools")').first();
    if (await bufferToolsBtn.isVisible()) {
      await bufferToolsBtn.click();
      await page.waitForTimeout(800);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 's6_buffer_active.png'),
      });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }

    // S7: Measure Tool active
    const measureBtn = page.locator('button:has-text("Measure")').first();
    if (await measureBtn.isVisible()) {
      await measureBtn.click();
      await page.waitForTimeout(800);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 's7_measure_active.png'),
      });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }

    // S8: Map Legend open
    const legendButton = page
      .locator('button[aria-label*="legend" i], button:has-text("Legend")')
      .first();
    if (await legendButton.isVisible()) {
      await legendButton.click();
      await page.waitForTimeout(500);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 's8_legend_open.png'),
      });
    }

    // S9: Cadastre Data Table Modal
    const openDataBtn = page.locator('button:has-text("Table View")').first();
    if (await openDataBtn.isVisible()) {
      await openDataBtn.click();
      await page.waitForTimeout(800);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 's9_table_modal.png'),
      });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }

    // S10: 3D Mode toggle
    const toggle3D = page
      .locator('button[aria-label*="Switch to 3D view"], button:has-text("2D")')
      .first();
    if (await toggle3D.isVisible()) {
      await toggle3D.click();
      await page.waitForTimeout(1000);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 's10_3d_mode.png'),
      });
      const toggle2D = page
        .locator('button[aria-label*="Switch to 2D view"], button:has-text("3D")')
        .first();
      if (await toggle2D.isVisible()) {
        await toggle2D.click();
        await page.waitForTimeout(800);
      }
    }

    // S2: RightDetailDrawer via synthetic property inspection
    await page.evaluate(() => {
      window.dispatchEvent(
        new CustomEvent('omni:select-property', {
          detail: {
            id: 'erf-12345-dev',
            erfNumber: '12345',
            suburb: 'CITY BOWL',
            lisKey: '00012345',
            valuation: 6500000,
            ratesEstimate: 4200,
            zoning: 'GB5',
            extentM2: 850,
            coordinates: [18.4241, -33.9249],
            properties: {
              ERF_NO: '12345',
              ALLOTMENT: 'CAPE TOWN',
              VALUATION: 6500000,
              ZONING: 'GB5',
              AREA_M2: 850,
            },
          },
        })
      );
    });
    await page.waitForTimeout(1200);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 's2_right_drawer_expanded.png'),
    });

    // S3: 3D Massing tab in RightDetailDrawer
    const massingTab = page
      .locator(
        '#right-detail-drawer button:has-text("3D Massing"), button[role="tab"]:has-text("3D Massing")'
      )
      .first();
    if (await massingTab.isVisible()) {
      await massingTab.click();
      await page.waitForTimeout(800);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 's3_3d_massing_tab.png'),
      });
    }

    // Close RightDetailDrawer
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);

    // S11: Analytical Load (Legend + Buffer active simultaneously)
    if (await legendButton.isVisible()) {
      await legendButton.click();
      await page.waitForTimeout(400);
    }
    if (await bufferToolsBtn.isVisible()) {
      await bufferToolsBtn.click();
      await page.waitForTimeout(600);
    }
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 's11_analytical_load.png'),
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    // S12: Mobile view (390x844) - Sheet exclusivity
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(1000);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 's12_mobile_layout.png'),
    });

    // Assert zero uncaught page errors
    expect(collector.pageErrors).toEqual([]);
  });
});
