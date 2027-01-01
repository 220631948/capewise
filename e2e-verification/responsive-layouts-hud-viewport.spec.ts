/**
 * ============================================================
 * FILE: e2e-verification/responsive-layouts-hud-viewport.spec.ts
 * PURPOSE:
 *   Playwright viewport regression suite verifying responsive layouts,
 *   44px touch targets, HUD exclusive-expand coordination, and unclipped
 *   overlays across chromium-mobile (390x844) and chromium-desktop (1280x720).
 *
 * RESPONSIBILITIES:
 *   - Verify SpatialSuitabilityStudioDrawer stays within viewport bounds at
 *     390x844, 480x844, and 1280x720 with >=44x44px Recalculate and Close buttons.
 *   - Verify OverviewMiniMap collapses automatically when
 *     SpatialSuitabilityStudioDrawer opens on desktop viewports.
 *   - Verify CadastreDataTableModal renders at 85vh with multiple visible rows,
 *     non-sticky left columns, and an unclipped column menu at 390x844, while
 *     retaining 52vh height and sticky left columns at 1280x720.
 *   - Verify ComparePage header wraps Back, Export Dossier, Copy Link, and
 *     Clear All inside 390x844 viewports when auth credentials are available.
 *
 * ARCHITECTURE ROLE:
 *   Automated viewport regression gate in e2e-verification/ executed via
 *   playwright.config.ts (`chromium-mobile` and `chromium-desktop` projects).
 *
 * KEY ELEMENTS:
 *   - SpatialSuitabilityStudioDrawer containment + 44px target checks
 *   - OverviewMiniMap collapse on capewise:open-suitability-studio
 *   - CadastreDataTableModal mobile 85vh / desktop 52vh / md:sticky / column menu checks
 *   - ComparePage 390px header wrapping check (authenticated when DEV_TEST_USER_* set)
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *   - ./helpers/auth (optional when DEV_TEST_USER_* env vars are set)
 *
 * DATA FLOW:
 *   Input: /app/map (guest route) and /app/compare (authenticated route)
 *   Output: Playwright bounding-box, computed-style, and visibility assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to guard responsive layout, HUD exclusivity, and
 *     44px touch target fixes across narrow and desktop viewports.
 *
 * AI AGENT NOTES:
 *   - Uses real application custom events (capewise:open-suitability-studio,
 *     capewise:open-spreadsheet) on /app/map without synthetic DOM injection.
 * ============================================================
 */
import { test, expect, type Page } from '@playwright/test';

const MAIN_CANVAS = '.maplibregl-canvas:not(#overview-mini-canvas *)';
const TOLERANCE = 1;

async function prepareMapPage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('vite-ui-theme', 'light');
  });
  await page.goto('/app/map', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(MAIN_CANVAS)).toBeVisible({ timeout: 45000 });
}

async function openSuitabilityStudio(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent('capewise:open-suitability-studio', {
        detail: {
          selectedParcel: {
            erfNumber: '12345',
            suburb: 'Sea Point',
            zoningCode: 'GR4',
            extentM2: 840,
            valuationZar: 6500000,
          },
          coordinates: [18.3851, -33.9185],
        },
      }),
    );
  });
}

async function waitForAnimations(locator: ReturnType<Page['locator']>): Promise<void> {
  await locator.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((anim) => anim.finished.catch(() => undefined)));
  });
}

test.describe('Responsive layouts, HUD coordination, and viewport containment', () => {
  test('SpatialSuitabilityStudioDrawer fits inside viewport with >=44px header buttons', async ({
    page,
  }, testInfo) => {
    const isMobileProject = testInfo.project.name === 'chromium-mobile';
    const viewports = isMobileProject
      ? [
          { width: 390, height: 844 },
          { width: 480, height: 844 },
        ]
      : [{ width: 1280, height: 720 }];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await prepareMapPage(page);
      await openSuitabilityStudio(page);

      const dialog = page.getByRole('dialog', { name: /Spatial Suitability Studio/i });
      await expect(dialog).toBeVisible({ timeout: 15000 });
      await waitForAnimations(dialog);

      const dialogBox = await dialog.boundingBox();
      expect(dialogBox, `Suitability drawer bounding box at ${vp.width}x${vp.height}`).not.toBeNull();
      expect(dialogBox!.x, `Drawer left edge >= 0 at ${vp.width}px`).toBeGreaterThanOrEqual(-TOLERANCE);
      expect(
        dialogBox!.x + dialogBox!.width,
        `Drawer right edge <= ${vp.width}px`,
      ).toBeLessThanOrEqual(vp.width + TOLERANCE);

      const recalcBtn = dialog.getByRole('button', { name: 'Recalculate suitability', exact: true });
      const closeBtn = dialog.getByRole('button', { name: 'Close suitability drawer', exact: true });
      await expect(recalcBtn).toBeVisible();
      await expect(closeBtn).toBeVisible();

      for (const [label, btn] of [
        ['Recalculate suitability', recalcBtn],
        ['Close suitability drawer', closeBtn],
      ] as const) {
        const box = await btn.boundingBox();
        expect(box, `${label} bounding box at ${vp.width}px`).not.toBeNull();
        expect(box!.width, `${label} width >= 44px at ${vp.width}px`).toBeGreaterThanOrEqual(43.5);
        expect(box!.height, `${label} height >= 44px at ${vp.width}px`).toBeGreaterThanOrEqual(43.5);
        expect(box!.x, `${label} left edge inside viewport at ${vp.width}px`).toBeGreaterThanOrEqual(
          -TOLERANCE,
        );
        expect(
          box!.x + box!.width,
          `${label} right edge inside ${vp.width}px`,
        ).toBeLessThanOrEqual(vp.width + TOLERANCE);
      }

      // Close drawer via Close button to verify cleanup between viewports
      await closeBtn.click();
      await expect(dialog).toHaveCount(0);
    }
  });

  test('OverviewMiniMap collapses when SpatialSuitabilityStudioDrawer opens on desktop', async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'OverviewMiniMap HUD coordination applies on desktop viewports',
    );

    await page.setViewportSize({ width: 1280, height: 720 });
    await prepareMapPage(page);

    const minimizeBtn = page.getByRole('button', { name: 'Minimize mini-map', exact: true });
    const maximizeBtn = page.getByRole('button', { name: 'Maximize mini-map', exact: true });

    // Wait for OverviewMiniMap to mount, then ensure it is expanded before opening Suitability Studio
    await expect(minimizeBtn.or(maximizeBtn)).toBeVisible({ timeout: 20000 });
    if (await maximizeBtn.isVisible()) {
      await maximizeBtn.click();
    }
    await expect(minimizeBtn).toBeVisible({ timeout: 15000 });

    await openSuitabilityStudio(page);

    const dialog = page.getByRole('dialog', { name: /Spatial Suitability Studio/i });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await expect(minimizeBtn).toHaveCount(0);
    await expect(maximizeBtn).toBeVisible();
  });

  test('CadastreDataTableModal adapts height, sticky columns, and column menu by viewport', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'chromium-mobile';
    const vp = isMobile ? { width: 390, height: 844 } : { width: 1280, height: 720 };
    await page.setViewportSize(vp);
    await prepareMapPage(page);

    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('capewise:open-spreadsheet'));
    });

    const dialog = page.getByRole('dialog', { name: /Cadastral Parcel & Valuation Spreadsheet/i });
    await expect(dialog).toBeVisible({ timeout: 20000 });

    // Wait for at least one data row to render
    const firstRow = dialog.locator('tbody tr[id^="cadastre-row-"]').first();
    await expect(firstRow).toBeVisible({ timeout: 15000 });

    const modalBox = await dialog.boundingBox();
    expect(modalBox, 'CadastreDataTableModal bounding box').not.toBeNull();

    const tableMetrics = await dialog.evaluate((sectionEl) => {
      const wrap = sectionEl.querySelector('[data-scroll-padding-container="true"]') as HTMLElement | null;
      const wrapRect = wrap?.getBoundingClientRect() ?? null;
      const rows = Array.from(sectionEl.querySelectorAll('tbody tr[id^="cadastre-row-"]')) as HTMLElement[];
      const visibleRowCount = wrapRect
        ? rows.filter((row) => {
            const r = row.getBoundingClientRect();
            return r.height > 0 && r.top >= wrapRect.top - 2 && r.bottom <= wrapRect.bottom + 2;
          }).length
        : 0;

      const headerCells = Array.from(sectionEl.querySelectorAll('thead th')).slice(0, 3);
      const firstRowCells = Array.from(
        sectionEl.querySelectorAll('tbody tr[id^="cadastre-row-"] td'),
      ).slice(0, 3);

      return {
        visibleRowCount,
        tableWrapHeight: wrapRect?.height ?? 0,
        headerPositions: headerCells.map((el) => window.getComputedStyle(el).position),
        bodyPositions: firstRowCells.map((el) => window.getComputedStyle(el).position),
      };
    });

    if (isMobile) {
      // Mobile: 85vh height (~717px at 844px viewport) with multiple visible data rows
      expect(modalBox!.height, 'Mobile cadastre drawer height (~85vh)').toBeGreaterThanOrEqual(
        vp.height * 0.8,
      );
      expect(
        tableMetrics.tableWrapHeight,
        'Mobile cadastre table scroll area height well above legacy 91px clip',
      ).toBeGreaterThanOrEqual(180);
      expect(tableMetrics.visibleRowCount, 'Multiple data rows visible on mobile').toBeGreaterThanOrEqual(2);
      // Frozen left columns are non-sticky below md breakpoint
      for (const pos of [...tableMetrics.headerPositions, ...tableMetrics.bodyPositions]) {
        expect(pos, 'Left columns must not be sticky on 390px mobile').not.toBe('sticky');
      }

      // Open column visibility menu and verify it stays completely inside the viewport
      const colMenuBtn = dialog.getByRole('button', { name: 'Toggle column visibility', exact: true });
      await colMenuBtn.click();
      const colMenu = dialog.getByTestId('cadastre-column-menu');
      await expect(colMenu).toBeVisible();
      const menuBox = await colMenu.boundingBox();
      expect(menuBox, 'Column visibility menu bounding box').not.toBeNull();
      expect(menuBox!.x, 'Column menu left edge >= 0').toBeGreaterThanOrEqual(-TOLERANCE);
      expect(
        menuBox!.x + menuBox!.width,
        `Column menu right edge <= ${vp.width}px`,
      ).toBeLessThanOrEqual(vp.width + TOLERANCE);
    } else {
      // Desktop: retains 52vh default height (~374px at 720px viewport, capped at 560px)
      expect(modalBox!.height, 'Desktop cadastre drawer height (~52vh)').toBeGreaterThanOrEqual(
        vp.height * 0.48,
      );
      expect(modalBox!.height, 'Desktop cadastre drawer height capped <= 560px').toBeLessThanOrEqual(
        560 + TOLERANCE,
      );
      // Frozen left columns (selection, index, Erf) remain sticky on desktop
      expect(tableMetrics.headerPositions).toEqual(['sticky', 'sticky', 'sticky']);
      expect(tableMetrics.bodyPositions).toEqual(['sticky', 'sticky', 'sticky']);
    }
  });
});

const hasAuthCreds = Boolean(
  process.env.DEV_TEST_USER_EMAIL &&
    process.env.DEV_TEST_USER_PASSWORD &&
    process.env.DEV_TEST_USER_UID,
);

test.describe('ComparePage responsive header containment (authenticated)', () => {
  test.skip(!hasAuthCreds, 'Requires DEV_TEST_USER_* credentials and Firebase Auth emulator');

  test('ComparePage header actions stay inside 390px viewport without clipping', async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-mobile',
      'Narrow-viewport ComparePage wrapping check targets chromium-mobile',
    );

    const vp = { width: 390, height: 844 };
    await page.setViewportSize(vp);

    const { signInViaUi } = await import('./helpers/auth');
    await signInViaUi(page, 'standard_user', {
      capewise_compare_items_v1: JSON.stringify({
        version: 1,
        items: [
          {
            id: 'erf-101',
            type: 'parcel',
            title: 'ERF 101 — Sea Point Mixed-Use Corner',
            subtitle: 'Sea Point',
            projectId: null,
            data: {
              erfNumber: '101',
              suburb: 'Sea Point',
              municipality: 'City of Cape Town',
              zoning: 'GR4',
              areaSqm: 840,
              valuationZar: 6500000,
              center: { lng: 18.38512, lat: -33.91845 },
            },
          },
          {
            id: 'erf-102',
            type: 'parcel',
            title: 'ERF 102 — Green Point Residential Plot',
            subtitle: 'Green Point',
            projectId: null,
            data: {
              erfNumber: '102',
              suburb: 'Green Point',
              municipality: 'City of Cape Town',
              zoning: 'SR1',
              areaSqm: 520,
              valuationZar: 5100000,
              center: { lng: 18.40721, lat: -33.90833 },
            },
          },
        ],
      }),
    });

    await page.goto('/app/compare', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Compare Targets' })).toBeVisible({
      timeout: 20000,
    });

    for (const btn of [
      page.getByRole('button', { name: /Back/i }),
      page.getByRole('button', { name: 'Export underwriting dossier' }),
      page.getByRole('button', { name: 'Copy comparison link' }),
      page.getByRole('button', { name: /Clear All/i }),
    ]) {
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(-TOLERANCE);
      expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + TOLERANCE);
    }
  });
});
