/**
 * ============================================================
 * FILE: e2e-verification/pointer-target-size.spec.ts
 * PURPOSE:
 *   Runtime Playwright geometry test suite replacing
 *   `src/components/__tests__/pointerTargetSize.static.test.ts`.
 *   Measures actual computed `getBoundingClientRect()` (including
 *   `.target-min-24` `::after` hitboxes, CSS transforms, and overflow
 *   clipping) on visible interactive controls across public and guest
 *   routes at desktop and mobile viewports to enforce WCAG 2.2 SC 2.5.8
 *   Target Size (Minimum: 24x24 CSS px).
 *
 * RESPONSIBILITIES:
 *   - Verify visible non-inline interactive controls (`button`, `[role="switch"]`,
 *     `[role="checkbox"]`, `input[type="checkbox"]`, `input[type="radio"]`)
 *     measure at least 24x24 CSS px across audited public and guest routes
 *   - Account for `.target-min-24` centered `::after` pseudo-element hitboxes
 *     while still respecting overflow clipping and CSS transforms
 *   - Self-verify that a control scaled or clipped below 24x24px is flagged
 *     as a violation (catching layout bugs that static class regexes miss)
 *
 * ARCHITECTURE ROLE:
 *   Executed in blocking CI (`jobs.a11y-audit` in `.github/workflows/ci.yml`)
 *   against the built local Express server (`PLAYWRIGHT_BASE_URL`).
 *   Complements `eslint-rules/no-undersized-custom-controls.cjs` in `npm run lint`.
 *
 * KEY ELEMENTS:
 *   - measurePointerTargetViolations(page, minPx)
 *   - AUDITED_ROUTES (public + guest /app/* routes)
 *   - VIEWPORTS (desktop 1280x720, mobile 390x844)
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: rendered DOM + computed styles in real Chromium
 *   Output: Playwright assertions on effective >= 24x24px pointer hitboxes
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace src/components/__tests__/pointerTargetSize.static.test.ts
 *     with real browser getBoundingClientRect() geometry verification.
 * ============================================================
 */

import { test, expect, type Page } from '@playwright/test';

const MIN_TARGET_PX = 23.5; // 24px target with 0.5px subpixel tolerance

const AUDITED_ROUTES = [
  '/',
  '/sign-in',
  '/sign-up',
  '/rates',
  '/sources',
  '/verify',
  '/app/map',
  '/app/map3d',
] as const;

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 720 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

interface TargetViolation {
  tag: string;
  role: string;
  label: string;
  effectiveWidth: number;
  effectiveHeight: number;
  rectWidth: number;
  rectHeight: number;
}

/**
 * Evaluates all visible non-inline interactive controls on the page and returns
 * any whose effective clickable hit area (element rect expanded by any active
 * `::after` pseudo-element hitbox, intersected with overflow-clipping ancestors)
 * is smaller than `minPx x minPx`.
 */
async function measurePointerTargetViolations(page: Page, minPx = MIN_TARGET_PX): Promise<TargetViolation[]> {
  return page.evaluate((threshold) => {
    const selector = [
      'button',
      '[role="button"]',
      '[role="switch"]',
      '[role="checkbox"]',
      'input[type="checkbox"]',
      'input[type="radio"]',
    ].join(', ');

    const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
    const violations: TargetViolation[] = [];

    for (const el of nodes) {
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
        continue;
      }
      if (el.getAttribute('aria-hidden') === 'true' || el.closest('[aria-hidden="true"]')) {
        continue;
      }

      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity || '1') === 0 ||
        style.pointerEvents === 'none'
      ) {
        continue;
      }
      if (el.offsetParent === null && style.position !== 'fixed') {
        continue;
      }

      const rect = el.getBoundingClientRect();
      // Skip off-screen or zero-sized sr-only/collapsed elements
      if (rect.width <= 0 || rect.height <= 0) {
        continue;
      }
      if (
        rect.right <= 0 ||
        rect.bottom <= 0 ||
        rect.left >= window.innerWidth ||
        rect.top >= window.innerHeight
      ) {
        continue;
      }
      // Skip Tailwind sr-only utility controls
      if (
        style.position === 'absolute' &&
        rect.width <= 1 &&
        rect.height <= 1 &&
        style.overflow === 'hidden'
      ) {
        continue;
      }

      // Compute base hit box, expanding for `.target-min-24` (::after pseudo-element)
      let hitLeft = rect.left;
      let hitRight = rect.right;
      let hitTop = rect.top;
      let hitBottom = rect.bottom;

      const afterStyle = window.getComputedStyle(el, '::after');
      if (afterStyle && afterStyle.content && afterStyle.content !== 'none' && afterStyle.content !== 'normal') {
        const afterW = Math.max(
          parseFloat(afterStyle.width || '0') || 0,
          parseFloat(afterStyle.minWidth || '0') || 0
        );
        const afterH = Math.max(
          parseFloat(afterStyle.height || '0') || 0,
          parseFloat(afterStyle.minHeight || '0') || 0
        );
        if (afterW > rect.width) {
          const cx = (rect.left + rect.right) / 2;
          hitLeft = Math.min(hitLeft, cx - afterW / 2);
          hitRight = Math.max(hitRight, cx + afterW / 2);
        }
        if (afterH > rect.height) {
          const cy = (rect.top + rect.bottom) / 2;
          hitTop = Math.min(hitTop, cy - afterH / 2);
          hitBottom = Math.max(hitBottom, cy + afterH / 2);
        }
      }

      // Intersect with any overflow-clipping ancestor bounding boxes
      let parent = el.parentElement;
      while (parent && parent !== document.body && parent !== document.documentElement) {
        const pStyle = window.getComputedStyle(parent);
        const clipsX = ['hidden', 'clip', 'scroll', 'auto'].includes(pStyle.overflowX);
        const clipsY = ['hidden', 'clip', 'scroll', 'auto'].includes(pStyle.overflowY);
        if (clipsX || clipsY) {
          const pRect = parent.getBoundingClientRect();
          if (clipsX) {
            hitLeft = Math.max(hitLeft, pRect.left);
            hitRight = Math.min(hitRight, pRect.right);
          }
          if (clipsY) {
            hitTop = Math.max(hitTop, pRect.top);
            hitBottom = Math.min(hitBottom, pRect.bottom);
          }
        }
        parent = parent.parentElement;
      }

      const effectiveWidth = Math.max(0, hitRight - hitLeft);
      const effectiveHeight = Math.max(0, hitBottom - hitTop);

      // Ignore controls completely scrolled/clipped out of view by an ancestor
      if (effectiveWidth === 0 || effectiveHeight === 0) {
        continue;
      }

      if (effectiveWidth < threshold || effectiveHeight < threshold) {
        violations.push({
          tag: el.tagName.toLowerCase(),
          role: el.getAttribute('role') || '',
          label:
            el.getAttribute('aria-label') ||
            el.getAttribute('title') ||
            (el.textContent || '').trim().slice(0, 60) ||
            el.id ||
            el.className.toString().slice(0, 60),
          effectiveWidth: Math.round(effectiveWidth * 10) / 10,
          effectiveHeight: Math.round(effectiveHeight * 10) / 10,
          rectWidth: Math.round(rect.width * 10) / 10,
          rectHeight: Math.round(rect.height * 10) / 10,
        });
      }
    }

    return violations;
  }, minPx);
}

test.describe('WCAG 2.2 SC 2.5.8 computed pointer target size (>= 24x24px)', () => {
  for (const vp of VIEWPORTS) {
    test(`all visible interactive controls meet >= 24x24px on audited routes (${vp.name} ${vp.width}x${vp.height})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const route of AUDITED_ROUTES) {
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('main, header, form', { timeout: 20000 });
        await page.waitForTimeout(400);

        const violations = await measurePointerTargetViolations(page);
        expect(
          violations,
          `Route ${route} (${vp.name}) has interactive controls below 24x24px: ${JSON.stringify(violations, null, 2)}`
        ).toEqual([]);
      }
    });
  }

  test('measurement guard catches CSS transform shrinking and overflow clipping below 24x24px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('form', { timeout: 20000 });

    // Inject two synthetic controls that would pass static class regexes (w-6 h-6)
    // but fail real browser geometry due to CSS transform and overflow clipping.
    await page.evaluate(() => {
      const host = document.createElement('div');
      host.id = 'synthetic-target-size-probe';
      host.style.position = 'fixed';
      host.style.top = '10px';
      host.style.left = '10px';
      host.style.zIndex = '99999';

      const scaled = document.createElement('button');
      scaled.setAttribute('aria-label', 'Synthetic Scaled Below 24px');
      scaled.style.width = '24px';
      scaled.style.height = '24px';
      scaled.style.transform = 'scale(0.5)';
      host.appendChild(scaled);

      const clipWrapper = document.createElement('div');
      clipWrapper.style.width = '14px';
      clipWrapper.style.height = '14px';
      clipWrapper.style.overflow = 'hidden';
      const clipped = document.createElement('button');
      clipped.setAttribute('aria-label', 'Synthetic Clipped Below 24px');
      clipped.style.width = '32px';
      clipped.style.height = '32px';
      clipWrapper.appendChild(clipped);
      host.appendChild(clipWrapper);

      document.body.appendChild(host);
    });

    const violations = await measurePointerTargetViolations(page);
    const labels = violations.map((v) => v.label);
    expect(labels).toContain('Synthetic Scaled Below 24px');
    expect(labels).toContain('Synthetic Clipped Below 24px');
  });
});
