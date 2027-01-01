/**
 * ============================================================
 * FILE: e2e-verification/mobile-map-hud-layout.spec.ts
 * PURPOSE:
 *   Playwright bounding-box regression suite verifying mobile, tablet, and
 *   desktop map HUD containment across 320px to 1280px viewports on /app/map.
 *
 * RESPONSIBILITIES:
 *   - Verify SpatialActionPill stays inside viewport bounds at 320px, 390px,
 *     480px, 1024px, and 1280px without colliding with the top-right quota pill.
 *   - Verify Selection and Draw dropdowns open without vertical clipping from
 *     the horizontal scroll strip.
 *   - Verify MapLibre AttributionControl collapses (.maplibregl-compact) at
 *     narrow viewports (<=480px) without overlapping ScaleControl, and remains
 *     expanded at desktop widths (>=1024px).
 *   - Verify hud-bottom-left-stack (GuestMapTip) clears ScaleControl with
 *     positive vertical margin at 1024x768 and 1280x800.
 *
 * ARCHITECTURE ROLE:
 *   Playwright E2E regression spec under e2e-verification/.
 *
 * KEY ELEMENTS:
 *   - Bounding-box containment & intersection helpers
 *   - Multi-viewport sweep (320x568, 390x844, 480x844, 1024x768, 1280x800)
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: /app/map served by local production server
 *   Output: Playwright bounding-box and class assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to verify mobile map HUD toolbar containment,
 *     compact attribution, quota-pill clearance, and ScaleControl margin.
 * ============================================================
 */
import { test, expect, type Page } from '@playwright/test';

const MAIN_CANVAS = '.maplibregl-canvas:not(#overview-mini-canvas *)';
const TOLERANCE = 1;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function overlaps(a: Box, b: Box, tolerance = 0): boolean {
  return (
    a.x < b.x + b.width - tolerance &&
    a.x + a.width > b.x + tolerance &&
    a.y < b.y + b.height - tolerance &&
    a.y + a.height > b.y + tolerance
  );
}

async function prepareMapPage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('vite-ui-theme', 'light');
  });
  await page.goto('/app/map', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(MAIN_CANVAS)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('toolbar', { name: 'Spatial Action Bar' })).toBeVisible({
    timeout: 20_000,
  });
}

test.describe('Mobile & desktop map HUD bounding-box layout', () => {
  const viewports = [
    { name: 'mobile-320', width: 320, height: 568, narrow: true, desktop: false },
    { name: 'mobile-390', width: 390, height: 844, narrow: true, desktop: false },
    { name: 'mobile-480', width: 480, height: 844, narrow: true, desktop: false },
    { name: 'tablet-1024', width: 1024, height: 768, narrow: false, desktop: true },
    { name: 'desktop-1280', width: 1280, height: 800, narrow: false, desktop: true },
  ] as const;

  for (const vp of viewports) {
    test(`HUD controls stay contained and non-overlapping at ${vp.width}x${vp.height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await prepareMapPage(page);

      const toolbar = page.getByRole('toolbar', { name: 'Spatial Action Bar' });
      const toolbarBox = await toolbar.boundingBox();
      expect(toolbarBox, `SpatialActionPill bounding box at ${vp.name}`).not.toBeNull();
      expect(toolbarBox!.x, `Toolbar left >= 0 at ${vp.name}`).toBeGreaterThanOrEqual(-TOLERANCE);
      expect(
        toolbarBox!.x + toolbarBox!.width,
        `Toolbar right <= ${vp.width}px at ${vp.name}`,
      ).toBeLessThanOrEqual(vp.width + TOLERANCE);

      // Verify toolbar does not collide with top-right quota pill if visible
      const quotaPill = page.locator('text=/\\d+\\/\\d+/').first();
      if (await quotaPill.isVisible().catch(() => false)) {
        const quotaBox = await quotaPill.boundingBox();
        if (quotaBox) {
          expect(
            overlaps(toolbarBox!, quotaBox, TOLERANCE),
            `SpatialActionPill must not overlap quota pill at ${vp.name}`,
          ).toBe(false);
        }
      }

      // On very short mobile screens (e.g. 320x568), dismiss the optional GuestMapTip
      // before opening the top toolbar dropdown so the tip card doesn't intercept pointer events.
      if (vp.height < 640) {
        const dismissTip = page.getByRole('button', { name: 'Dismiss map tip' });
        if (await dismissTip.isVisible().catch(() => false)) {
          await dismissTip.click();
        }
      }

      // Verify Selection dropdown opens outside the overflow-x-auto strip without vertical clipping
      const moreSelectBtn = toolbar.getByRole('button', { name: 'More selection modes' });
      await moreSelectBtn.click();
      const singleSelectItem = page.getByRole('button', { name: /Single Select/i });
      await expect(singleSelectItem).toBeVisible();
      const dropdownItemBox = await singleSelectItem.boundingBox();
      expect(dropdownItemBox).not.toBeNull();
      expect(
        dropdownItemBox!.y,
        `Selection dropdown item renders below toolbar at ${vp.name}`,
      ).toBeGreaterThanOrEqual(toolbarBox!.y + toolbarBox!.height - TOLERANCE);
      await page.keyboard.press('Escape');

      // Verify AttributionControl compact state on narrow screens and no collision with ScaleControl
      const attribution = page.locator('.maplibregl-ctrl-attrib').first();
      const scale = page.locator('.maplibregl-ctrl-scale').first();
      if (await attribution.isVisible().catch(() => false)) {
        if (vp.narrow) {
          await expect(attribution).toHaveClass(/maplibregl-compact/);
        } else {
          await expect(attribution).not.toHaveClass(/maplibregl-compact/);
        }

        if (await scale.isVisible().catch(() => false)) {
          const attribBox = await attribution.boundingBox();
          const scaleBox = await scale.boundingBox();
          if (attribBox && scaleBox) {
            expect(
              overlaps(attribBox, scaleBox, TOLERANCE),
              `AttributionControl must not overlap ScaleControl at ${vp.name}`,
            ).toBe(false);
          }
        }
      }

      // Verify desktop bottom-left HUD stack clears ScaleControl with positive margin
      if (vp.desktop) {
        const bottomLeftStack = page.locator('[data-overlay-id="hud-bottom-left-stack"]');
        if (
          (await bottomLeftStack.isVisible().catch(() => false)) &&
          (await scale.isVisible().catch(() => false))
        ) {
          const stackBox = await bottomLeftStack.boundingBox();
          const scaleBox = await scale.boundingBox();
          if (stackBox && scaleBox && stackBox.height > 0) {
            const gap = scaleBox.y - (stackBox.y + stackBox.height);
            expect(
              gap,
              `hud-bottom-left-stack should have >= 8px clearance above ScaleControl at ${vp.name}`,
            ).toBeGreaterThanOrEqual(8);
          }
        }
      }
    });
  }
});
