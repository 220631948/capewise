/**
 * ============================================================
 * FILE: e2e-verification/mobile-header-target-size.spec.ts
 * PURPOSE:
 *   Playwright regression suite verifying WCAG 2.2 SC 2.5.8 Target Size
 *   (Minimum) and mobile header width budgeting across 320px–390px viewports
 *   on /app/map and /app/map3d in guest and authenticated states.
 *
 * RESPONSIBILITIES:
 *   - Verify every visible header <button> and <a> measures at least 44x44px
 *     on mobile viewports (and never below 24x24px on wider bars).
 *   - Verify every header interactive control stays inside the viewport width
 *     with zero horizontal bounding-box overlap between siblings.
 *   - Verify clicking the OmniSearchPalette trigger opens the command palette
 *     dialog on mobile viewports.
 *   - Verify desktop (1280x720) preserves the brand wordmark, search
 *     placeholder text, and Cmd+K badge.
 *
 * ARCHITECTURE ROLE:
 *   Regression test in e2e-verification/ executed via playwright.config.ts.
 *
 * KEY ELEMENTS:
 *   - MOBILE_VIEWPORTS: 320x568, 360x800, 375x812, 390x844
 *   - ROUTES: /app/map, /app/map3d
 *   - assertHeaderTargetGeometry helper
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *   - ./helpers/auth (signInViaUi, optional when DEV_TEST_USER_* env vars are set)
 *
 * DATA FLOW:
 *   Input: route + viewport (+ optional seeded auth session)
 *   Output: Playwright geometry, non-overlap, and search-dialog assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to guard the 44x44px OmniSearchPalette trigger and
 *     mobile header width budget across 320px–390px viewports.
 *
 * AI AGENT NOTES:
 *   - Authenticated suite runs when DEV_TEST_USER_EMAIL, DEV_TEST_USER_PASSWORD,
 *     and DEV_TEST_USER_UID are provided (Firebase Auth emulator).
 *   - Uses domcontentloaded + explicit header/search readiness waits so
 *     static preview builds (vite preview) do not hang on networkidle.
 * ============================================================
 */
import { test, expect, type Page } from '@playwright/test';

const MOBILE_VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 360, height: 800 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
] as const;

const ROUTES = ['/app/map', '/app/map3d'] as const;

const SEARCH_LABEL = 'Search address, erf, AI spatial query, layers';

interface ControlBox {
  tag: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

async function assertHeaderTargetGeometry(
  page: Page,
  viewportWidth: number,
  options: { isMobile: boolean }
): Promise<ControlBox[]> {
  const header = page.locator('header').first();
  await expect(header).toBeVisible({ timeout: 30000 });

  const searchTrigger = header.getByRole('button', { name: SEARCH_LABEL, exact: true });
  await expect(searchTrigger).toBeVisible({ timeout: 30000 });

  const controls = await header.evaluate((el) => {
    const items = Array.from(el.querySelectorAll('button, a'));
    return items
      .map((node) => {
        const style = window.getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        const isHidden =
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          parseFloat(style.opacity || '1') === 0 ||
          (rect.width === 0 && rect.height === 0 && style.display === 'none');
        if (isHidden) return null;
        // Skip elements explicitly hidden by responsive classes (display: none on ancestor)
        if ((node as HTMLElement).offsetParent === null && style.position !== 'fixed') {
          return null;
        }
        return {
          tag: node.tagName.toLowerCase(),
          label:
            node.getAttribute('aria-label') ||
            node.getAttribute('title') ||
            (node.textContent || '').trim().slice(0, 60),
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        };
      })
      .filter((item): item is ControlBox => item !== null);
  });

  expect(
    controls.length,
    'Header should expose visible interactive controls'
  ).toBeGreaterThanOrEqual(4);

  const minWidth = options.isMobile ? 43.5 : 24;
  const minHeight = options.isMobile ? 43.5 : 35.5;

  for (const ctrl of controls) {
    expect(
      ctrl.width,
      `${ctrl.tag}("${ctrl.label}") width at ${viewportWidth}px`
    ).toBeGreaterThanOrEqual(minWidth);
    expect(
      ctrl.height,
      `${ctrl.tag}("${ctrl.label}") height at ${viewportWidth}px`
    ).toBeGreaterThanOrEqual(minHeight);
    expect(
      ctrl.width,
      `${ctrl.tag}("${ctrl.label}") must never drop below WCAG 24px minimum`
    ).toBeGreaterThanOrEqual(24);
    expect(
      ctrl.height,
      `${ctrl.tag}("${ctrl.label}") must never drop below WCAG 24px minimum`
    ).toBeGreaterThanOrEqual(24);
    expect(
      ctrl.x,
      `${ctrl.tag}("${ctrl.label}") left edge must stay inside viewport`
    ).toBeGreaterThanOrEqual(-0.5);
    expect(
      ctrl.x + ctrl.width,
      `${ctrl.tag}("${ctrl.label}") right edge must fit within ${viewportWidth}px`
    ).toBeLessThanOrEqual(viewportWidth + 0.5);
  }

  // Sort left-to-right and confirm zero horizontal overlap between siblings
  const sorted = [...controls].sort((a, b) => a.x - b.x);
  for (let i = 0; i < sorted.length - 1; i++) {
    const current = sorted[i];
    const next = sorted[i + 1];
    expect(
      current.x + current.width,
      `Overlap detected between "${current.label}" (right=${(current.x + current.width).toFixed(2)}) and "${next.label}" (left=${next.x.toFixed(2)}) at ${viewportWidth}px`
    ).toBeLessThanOrEqual(next.x + 0.5);
  }

  // Verify clicking the search trigger opens the OmniSearchPalette dialog
  await searchTrigger.click();
  const dialog = page.getByRole('dialog', { name: 'Omni-search command palette' });
  await expect(dialog).toBeVisible({ timeout: 10000 });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  return sorted;
}

test.describe('Mobile header target size (guest mode)', () => {
  for (const route of ROUTES) {
    for (const vp of MOBILE_VIEWPORTS) {
      test(`guest ${route} at ${vp.width}x${vp.height}: >=44px targets, no overlap, search opens`, async ({
        page,
      }) => {
        await page.setViewportSize(vp);
        await page.addInitScript(() => {
          localStorage.setItem('capewise_onboarding_completed', 'true');
          localStorage.setItem('capewise_tour_completed', 'true');
        });
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await assertHeaderTargetGeometry(page, vp.width, { isMobile: true });
      });
    }
  }

  test('desktop 1280x720 preserves search placeholder and Cmd+K badge', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.addInitScript(() => {
      localStorage.setItem('capewise_onboarding_completed', 'true');
      localStorage.setItem('capewise_tour_completed', 'true');
    });
    await page.goto('/app/map', { waitUntil: 'domcontentloaded' });
    await assertHeaderTargetGeometry(page, 1280, { isMobile: false });
    const header = page.locator('header').first();
    await expect(header.getByText(SEARCH_LABEL)).toBeVisible();
    await expect(header.locator('kbd')).toBeVisible();
  });
});

const hasAuthCreds = Boolean(
  process.env.DEV_TEST_USER_EMAIL &&
  process.env.DEV_TEST_USER_PASSWORD &&
  process.env.DEV_TEST_USER_UID
);

test.describe('Mobile header target size (authenticated mode)', () => {
  test.skip(!hasAuthCreds, 'Requires DEV_TEST_USER_* credentials and Firebase Auth emulator');

  for (const route of ROUTES) {
    for (const vp of MOBILE_VIEWPORTS) {
      test(`authenticated ${route} at ${vp.width}x${vp.height}: >=44px targets, no overlap, search opens`, async ({
        page,
      }) => {
        await page.setViewportSize(vp);
        const { signInViaUi } = await import('./helpers/auth');
        await signInViaUi(page, 'standard_user');
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('header button[aria-label="Open account menu"]')).toBeVisible({
          timeout: 20000,
        });
        await assertHeaderTargetGeometry(page, vp.width, { isMobile: true });
      });
    }
  }
});
