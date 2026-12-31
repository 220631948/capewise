/**
 * ============================================================
 * FILE: e2e-verification/frontend-responsive.spec.ts
 * PURPOSE: Risk-based real-route responsive checks without authentication.
 * RESPONSIBILITIES:
 *   - Check the requested ten widths in both map themes.
 *   - Exercise guest layers, selection menus, zoom and map panning.
 *   - Capture synthetic-free public screenshots and geometry diagnostics.
 * ARCHITECTURE ROLE: Local browser regression, not a full role/state audit.
 * KEY ELEMENTS: guest matrix and public-route reflow tests.
 * DEPENDENCIES: Playwright, local application host, public basemap services.
 * DATA FLOW: Input: guest route. Output: assertions, attachments/screenshots.
 * CHANGE NOTES:
 *   - Uses real guest route, not legacy localStorage auth injection.
 *   - Browser-local theme selection is the only seeded preference.
 *   - 2026-12-30: Added 320x568 reflow regression check for PropertyComparisonModal
 *     (vertical card stacking, zero horizontal overflow, visible remove buttons,
 *     and single-item placeholder card).
 *   - 2026-12-26: Added 320x568 reflow clipping check for /sources (ConnectionDashboard,
 *     ProvenanceCard, and spotlight actions) under default and WCAG SC 1.4.12 text spacing.
 * AI AGENT NOTES:
 *   - DOM/WebGL canvas size is not a GPU performance certification.
 *   - No test claims authenticated exports, roles or saved-map persistence.
 * ============================================================
 */
import { test, expect } from '@playwright/test';

/**
 * The main map canvas. The OverviewMiniMap inset (`#overview-mini-canvas`) also
 * mounts its own MapLibre `<canvas class="maplibregl-canvas">`, so a bare
 * `.maplibregl-canvas` resolves to two DOM elements and trips Playwright strict
 * mode. Scope to the primary map container to keep the assertion on the canvas
 * the guest interacts with.
 */
const MAIN_CANVAS = '.maplibregl-canvas:not(#overview-mini-canvas *)';

const widths = [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920, 2560];

for (const theme of ['light', 'dark']) {
  for (const width of widths) {
    test(`guest map ${theme} ${width}px: canvas and discovery remain reachable`, async ({ page }) => {
      const height = width < 768 ? 844 : 900;
      await page.setViewportSize({ width, height });
      await page.addInitScript(themeName => localStorage.setItem('vite-ui-theme', themeName), theme);
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('/app/map');
      const map = page.getByRole('region', { name: 'Interactive Spatial Intelligence Map', exact: true });
      await expect(map).toBeVisible({ timeout: 45000 });
      const canvas = page.locator(MAIN_CANVAS);
      await expect(canvas).toBeVisible({ timeout: 45000 });
      const geometry = await canvas.evaluate(element => ({
        width: element.getBoundingClientRect().width,
        height: element.getBoundingClientRect().height,
        overflow: document.documentElement.scrollWidth > innerWidth,
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
      }));
      expect(geometry.width).toBeGreaterThan(100);
      expect(geometry.height).toBeGreaterThan(100);
      expect(geometry.overflow).toBe(false);
      expect(geometry.theme).toBe(theme);
      if (width < 1024) {
        const opener = page.getByRole('button', { name: 'Open discovery panel', exact: true });
        await opener.click();
        const dialog = page.getByRole('dialog', { name: 'Discovery & Intelligence' });
        await expect(dialog).toBeVisible();
        // Keyboard focus cannot escape into the obscured map.
        for (let step = 0; step < 4; step++) {
          await page.keyboard.press('Tab');
          expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
        }
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(opener).toBeFocused();
      } else {
        await expect(page.locator('[data-panel-id="left-discovery"]').last()).toBeVisible();
      }
      expect(errors).toEqual([]);
      await test.info().attach('geometry', { body: JSON.stringify(geometry), contentType: 'application/json' });
      if ([320, 768, 1440, 2560].includes(width)) {
        await page.screenshot({ path: `.ai-memory/evidence/frontend-overhaul-20261022/after-map-${theme}-${width}.png` });
      }
    });
  }
}

test('guest map: menus, zoom and mouse pan survive discovery transitions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/map');
  const map = page.getByRole('region', { name: 'Interactive Spatial Intelligence Map', exact: true });
  await expect(page.locator(MAIN_CANVAS)).toBeVisible({ timeout: 45000 });
  // The mobile toolbar is SpatialActionPill: the split "Select" trigger cycles
  // single/multi, and the "More selection modes" chevron opens the mode list.
  // Menu items pair a label with a description ("Box / Rectangle" + "Drag
  // bounding box"), so the accessible name is the concatenation — match by
  // substring rather than exact equality.
  const moreModes = page.getByRole('button', { name: 'More selection modes', exact: true });
  await moreModes.click();
  await page.getByRole('button', { name: 'Box / Rectangle' }).click();
  await expect(page.getByRole('button', { name: 'Box', exact: true })).toBeVisible();
  await moreModes.click();
  await page.getByRole('button', { name: 'Single Select' }).click();
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeVisible();
  const beforeZoom = (await map.innerText()).match(/\bz\s*(\d+\.\d+)/)?.[1];
  expect(beforeZoom).toBeDefined();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(async () => (await map.innerText()).match(/\bz\s*(\d+\.\d+)/)?.[1]).not.toBe(beforeZoom);
  const center = page.getByRole('button', { name: /Copy center coordinates/ });
  const beforePan = await center.getAttribute('aria-label');
  const bounds = await page.locator(MAIN_CANVAS).boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + bounds!.width / 2 + 50, bounds!.y + bounds!.height / 2 + 30, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => center.getAttribute('aria-label')).not.toBe(beforePan);
});

for (const route of ['/', '/sources', '/sign-in', '/sign-up', '/register-tenant']) {
  for (const width of [320, 768, 1440]) {
    test(`public ${route} ${width}px: landmark and horizontal reflow`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(route);
      await expect(page.getByRole('main')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
}

test('public /sources 320x568: ConnectionDashboard and ProvenanceCard reflow without clipping', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/sources');
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Live System Diagnostics' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Retry Connections/i })).toBeVisible();
  await expect(page.getByText('Coverage / Category').first()).toBeVisible({ timeout: 15000 });

  const auditSourcesReflow = async () =>
    page.evaluate(() => {
      const tolerance = 1;
      const horizontalOverflow = document.documentElement.scrollWidth > window.innerWidth;
      const mainEl = document.querySelector('main');
      const mainHorizontalOverflow = mainEl ? mainEl.scrollWidth > mainEl.clientWidth + tolerance : false;

      const diagnosticsHeading = Array.from(document.querySelectorAll('h2')).find(el =>
        el.textContent?.includes('Live System Diagnostics'),
      );
      const diagnosticsCard = diagnosticsHeading?.closest('.overflow-hidden') as HTMLElement | null;
      const diagnosticsCardRight = diagnosticsCard?.getBoundingClientRect().right ?? 0;

      const retryButton = diagnosticsCard?.querySelector('button') as HTMLElement | null;
      const retryButtonClipped =
        !retryButton || !diagnosticsCard || retryButton.getBoundingClientRect().right > diagnosticsCardRight + tolerance;

      const serviceRows = diagnosticsCard
        ? Array.from(diagnosticsCard.querySelectorAll('.divide-y > div'))
        : [];
      const clippedBadges: Array<{ text: string; right: number; cardRight: number }> = [];
      for (const row of serviceRows) {
        const badge = row.querySelector('span.rounded-full') as HTMLElement | null;
        if (!badge) continue;
        const rect = badge.getBoundingClientRect();
        if (rect.right > diagnosticsCardRight + tolerance) {
          clippedBadges.push({
            text: badge.textContent?.trim() ?? '',
            right: rect.right,
            cardRight: diagnosticsCardRight,
          });
        }
      }

      const spotlightSection = document.querySelector(
        'section[aria-labelledby="opendata-spotlight-title"]',
      ) as HTMLElement | null;
      const spotlightRight = spotlightSection?.getBoundingClientRect().right ?? 0;
      const clippedSpotlightButtons: Array<{ text: string; right: number; sectionRight: number }> = [];
      if (spotlightSection) {
        for (const button of Array.from(spotlightSection.querySelectorAll('button'))) {
          const rect = button.getBoundingClientRect();
          if (rect.right > spotlightRight + tolerance) {
            clippedSpotlightButtons.push({
              text: button.textContent?.trim() ?? '',
              right: rect.right,
              sectionRight: spotlightRight,
            });
          }
        }
      }

      const coverageLabels = Array.from(document.querySelectorAll('p')).filter(
        el => el.textContent?.trim() === 'Coverage / Category',
      );
      const clippedCoverageValues: Array<{ text: string; right: number; cardRight: number }> = [];
      for (const label of coverageLabels) {
        const valueEl = label.nextElementSibling as HTMLElement | null;
        const card = label.closest('.overflow-hidden') as HTMLElement | null;
        if (!valueEl || !card) continue;
        const valueRect = valueEl.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        if (valueRect.right > cardRect.right + tolerance || valueEl.scrollWidth > valueEl.clientWidth + tolerance) {
          clippedCoverageValues.push({
            text: valueEl.textContent?.trim() ?? '',
            right: valueRect.right,
            cardRight: cardRect.right,
          });
        }
      }

      return {
        horizontalOverflow,
        mainHorizontalOverflow,
        serviceRowCount: serviceRows.length,
        coverageCount: coverageLabels.length,
        retryButtonClipped,
        clippedBadges,
        clippedSpotlightButtons,
        clippedCoverageValues,
      };
    });

  const defaultResult = await auditSourcesReflow();
  expect(defaultResult.serviceRowCount).toBeGreaterThan(0);
  expect(defaultResult.coverageCount).toBeGreaterThan(0);
  expect(defaultResult.horizontalOverflow).toBe(false);
  expect(defaultResult.mainHorizontalOverflow).toBe(false);
  expect(defaultResult.retryButtonClipped).toBe(false);
  expect(defaultResult.clippedBadges).toEqual([]);
  expect(defaultResult.clippedSpotlightButtons).toEqual([]);
  expect(defaultResult.clippedCoverageValues).toEqual([]);

  // Apply WCAG 2.2 SC 1.4.12 Text Spacing overrides via CSSOM adoptedStyleSheets (CSP-safe) and re-verify
  await page.evaluate(
    () =>
      new Promise<void>(resolve => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(`
          * {
            line-height: 1.5 !important;
            letter-spacing: 0.12em !important;
            word-spacing: 0.16em !important;
          }
          p {
            margin-bottom: 2em !important;
          }
        `);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        requestAnimationFrame(() => resolve());
      }),
  );

  const spacedResult = await auditSourcesReflow();
  expect(spacedResult.mainHorizontalOverflow).toBe(false);
  expect(spacedResult.retryButtonClipped).toBe(false);
  expect(spacedResult.clippedBadges).toEqual([]);
  expect(spacedResult.clippedSpotlightButtons).toEqual([]);
  expect(spacedResult.clippedCoverageValues).toEqual([]);
});

test('guest /app/map 320x568: PropertyComparisonModal reflows vertically without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    localStorage.setItem(
      'capewise_compare_items_v1',
      JSON.stringify({
        schemaVersion: 1,
        items: [
          {
            id: 'erf-101',
            type: 'parcel',
            title: 'ERF 101 — Sea Point Mixed-Use Corner Parcel',
            subtitle: 'Sea Point Atlantic Seaboard',
            projectId: null,
            data: {
              erfNumber: '101',
              suburb: 'Sea Point Atlantic Seaboard',
              municipality: 'City of Cape Town Metropolitan Municipality',
              zoning: 'GR4',
              zoningName: 'General Residential Subzone 4',
              zoningCategory: 'General Residential Subzone 4 (High-Density)',
              areaSqm: 840,
              valuationZar: 6500000,
              monthlyRatesZar: 4120,
              dmsRules: {
                maxFloorFactor: 1.5,
                maxCoveragePct: 60,
                maxHeightM: 24,
              },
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
              zoningName: 'Single Residential 1',
              zoningCategory: 'Conventional Housing',
              areaSqm: 520,
              valuationZar: 5100000,
              monthlyRatesZar: 3180,
              center: { lng: 18.40721, lat: -33.90833 },
            },
          },
        ],
      }),
    );
  });

  await page.goto('/app/map', { waitUntil: 'domcontentloaded' });
  const quickPeekBtn = page.getByRole('button', { name: /Quick Peek/i });
  await expect(quickPeekBtn).toBeVisible({ timeout: 30000 });
  await quickPeekBtn.click();

  const dialog = page.getByRole('dialog', { name: /Property Parity Comparison/i });
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await dialog.evaluate(async el => {
    await Promise.all(el.getAnimations().map(anim => anim.finished.catch(() => undefined)));
  });

  const auditModalReflow = async () =>
    page.evaluate(() => {
      const tolerance = 1;
      const dialogEl = document.querySelector('[role="dialog"]') as HTMLElement | null;
      const bodyEl = dialogEl?.querySelector('[data-testid="property-comparison-body"]') as HTMLElement | null;
      const cards = Array.from(
        dialogEl?.querySelectorAll('[data-testid="property-comparison-card"]') ?? [],
      ) as HTMLElement[];
      const addCard = dialogEl?.querySelector('[data-testid="property-comparison-add-card"]') as HTMLElement | null;

      const dialogRect = dialogEl?.getBoundingClientRect();
      const bodyRect = bodyEl?.getBoundingClientRect();

      const cardBoxes = cards.map(card => {
        const rect = card.getBoundingClientRect();
        const removeBtn = card.querySelector('button[aria-label^="Remove "]') as HTMLElement | null;
        const removeRect = removeBtn?.getBoundingClientRect() ?? null;
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          overflowsBody: bodyRect ? rect.right > bodyRect.right + tolerance : true,
          removeVisible:
            !!removeRect &&
            !!dialogRect &&
            removeRect.width >= 24 &&
            removeRect.left >= dialogRect.left - tolerance &&
            removeRect.right <= dialogRect.right + tolerance &&
            removeRect.right <= window.innerWidth + tolerance,
        };
      });

      const addCardRect = addCard?.getBoundingClientRect() ?? null;

      return {
        docHorizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + tolerance,
        bodyHorizontalOverflow: bodyEl ? bodyEl.scrollWidth > bodyEl.clientWidth + tolerance : true,
        dialogRightWithinViewport: dialogRect ? dialogRect.right <= window.innerWidth + tolerance : false,
        cardCount: cards.length,
        cardBoxes,
        addCardPresent: !!addCardRect,
        addCardOverflowsBody:
          addCardRect && bodyRect ? addCardRect.right > bodyRect.right + tolerance : false,
      };
    });

  const twoCardAudit = await auditModalReflow();
  expect(twoCardAudit.docHorizontalOverflow).toBe(false);
  expect(twoCardAudit.bodyHorizontalOverflow).toBe(false);
  expect(twoCardAudit.dialogRightWithinViewport).toBe(true);
  expect(twoCardAudit.cardCount).toBe(2);
  expect(twoCardAudit.cardBoxes[0].overflowsBody).toBe(false);
  expect(twoCardAudit.cardBoxes[1].overflowsBody).toBe(false);
  expect(twoCardAudit.cardBoxes[0].removeVisible).toBe(true);
  expect(twoCardAudit.cardBoxes[1].removeVisible).toBe(true);
  expect(twoCardAudit.cardBoxes[1].top).toBeGreaterThanOrEqual(twoCardAudit.cardBoxes[0].bottom - 1);

  // Remove the first card to exercise the 1-item "Add another property" placeholder card at 320px
  await dialog.locator('button[aria-label^="Remove "]').first().click();
  await expect(dialog.getByText('Add another property')).toBeVisible();

  const oneCardAudit = await auditModalReflow();
  expect(oneCardAudit.docHorizontalOverflow).toBe(false);
  expect(oneCardAudit.bodyHorizontalOverflow).toBe(false);
  expect(oneCardAudit.cardCount).toBe(1);
  expect(oneCardAudit.cardBoxes[0].overflowsBody).toBe(false);
  expect(oneCardAudit.cardBoxes[0].removeVisible).toBe(true);
  expect(oneCardAudit.addCardPresent).toBe(true);
  expect(oneCardAudit.addCardOverflowsBody).toBe(false);
});
