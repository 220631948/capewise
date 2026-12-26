/**
 * ============================================================
 * FILE: e2e-verification/focus-not-obscured.spec.ts
 * PURPOSE:
 *   Automated Playwright keyboard regression test for WCAG 2.2 SC 2.4.11
 *   Focus Not Obscured (Minimum) at Level AA (Technique C43).
 *
 * RESPONSIBILITIES:
 *   - Verify computed html scroll-padding-top clears the sticky header height
 *     on /, /sources, /support, /rates, and /verify across desktop & mobile.
 *   - Tab forward (Tab) and backward (Shift+Tab) through interactive controls
 *     on each public route and fail if any focused control is fully obscured
 *     by sticky headers or fixed overlays.
 *   - Verify focused footer links (including Terms) on / remain unobscured
 *     while ViewportHudShell overlays are mounted.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite in e2e-verification/ targeting chromium-desktop
 *   (1280x720) and chromium-mobile (390x844) projects from playwright.config.ts.
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input:  Public routes served by local Express/Vite server
 *   Output: Zero fully obscured controls assertion + optional verification screenshots
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial WCAG 2.2 SC 2.4.11 focus-not-obscured regression test.
 * ============================================================
 */

import { test, expect, type Page } from '@playwright/test';

const PUBLIC_ROUTES = ['/', '/sources', '/support', '/rates', '/verify'] as const;

interface FocusObscurationHit {
  route: string;
  direction: 'Tab' | 'Shift+Tab';
  step: number;
  tag: string;
  label: string;
  rect: { top: number; bottom: number; left: number; right: number; width: number; height: number };
  coveredBy: string;
}

interface ActiveElementCheckResult {
  obscuration: FocusObscurationHit | null;
  inFooter: boolean;
  inHeader: boolean;
  inMain: boolean;
}

/**
 * Inspects document.activeElement and returns a diagnostic record if it is
 * 100% obscured (either off-screen or every interior sample point is covered
 * by another element such as a sticky header or fixed overlay), alongside
 * landmark flags so callers need only one page.evaluate per Tab step.
 */
async function checkActiveElementObscuration(
  page: Page,
  route: string,
  direction: 'Tab' | 'Shift+Tab',
  step: number,
): Promise<ActiveElementCheckResult> {
  return page.evaluate(
    async ({ route: r, direction: dir, step: s }) => {
      const el = document.activeElement as HTMLElement | null;
      const inFooter = Boolean(el?.closest('footer'));
      const inHeader = Boolean(el?.closest('header'));
      const inMain = Boolean(el?.closest('main'));

      if (
        !el ||
        el === document.body ||
        el === document.documentElement ||
        el.id === 'main-content' ||
        el.id === 'commercial-sections'
      ) {
        return { obscuration: null, inFooter, inHeader, inMain };
      }

      const style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') {
        return { obscuration: null, inFooter, inHeader, inMain };
      }

      let rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) {
        return { obscuration: null, inFooter, inHeader, inMain };
      }

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw) {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        rect = el.getBoundingClientRect();
      }

      const label = (
        el.getAttribute('aria-label') ||
        el.textContent?.replace(/\s+/g, ' ').trim() ||
        el.getAttribute('name') ||
        el.id ||
        el.tagName
      ).slice(0, 80);

      const visLeft = Math.max(rect.left, 0);
      const visRight = Math.min(rect.right, vw);
      const visTop = Math.max(rect.top, 0);
      const visBottom = Math.min(rect.bottom, vh);

      if (visRight - visLeft < 1 || visBottom - visTop < 1) {
        return {
          obscuration: {
            route: r,
            direction: dir,
            step: s,
            tag: el.tagName.toLowerCase(),
            label,
            rect: {
              top: Math.round(rect.top),
              bottom: Math.round(rect.bottom),
              left: Math.round(rect.left),
              right: Math.round(rect.right),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
            coveredBy: 'outside-viewport',
          },
          inFooter,
          inHeader,
          inMain,
        };
      }

      const fractions = [0.2, 0.5, 0.8];
      let visibleSamples = 0;
      let lastCover = 'unknown';

      for (const fx of fractions) {
        for (const fy of fractions) {
          const px = Math.min(vw - 1, Math.max(0, visLeft + (visRight - visLeft) * fx));
          const py = Math.min(vh - 1, Math.max(0, visTop + (visBottom - visTop) * fy));
          const hit = document.elementFromPoint(px, py) as HTMLElement | null;
          if (!hit) continue;
          if (hit === el || el.contains(hit) || hit.contains(el)) {
            visibleSamples += 1;
            break;
          }
          const coverHeader = hit.closest('header, [data-hud-shell], [data-overlay-id], [data-fixed-bottom-bar]');
          const coverEl = (coverHeader as HTMLElement | null) ?? hit;
          lastCover = `${coverEl.tagName.toLowerCase()}${coverEl.id ? `#${coverEl.id}` : ''}.${String(coverEl.className || '').slice(0, 60)}`;
        }
        if (visibleSamples > 0) break;
      }

      if (visibleSamples === 0) {
        return {
          obscuration: {
            route: r,
            direction: dir,
            step: s,
            tag: el.tagName.toLowerCase(),
            label,
            rect: {
              top: Math.round(rect.top),
              bottom: Math.round(rect.bottom),
              left: Math.round(rect.left),
              right: Math.round(rect.right),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
            coveredBy: lastCover,
          },
          inFooter,
          inHeader,
          inMain,
        };
      }

      return { obscuration: null, inFooter, inHeader, inMain };
    },
    { route, direction, step },
  );
}

test.describe('WCAG 2.2 SC 2.4.11 Focus Not Obscured — Public Routes', () => {
  for (const route of PUBLIC_ROUTES) {
    test(`zero fully obscured controls during Tab and Shift+Tab on ${route}`, async ({ page }, testInfo) => {
      if (route === '/') {
        // Landing mounts WebGL under SwiftShader (--disable-gpu), so allow extra time for keyboard scroll sweeps.
        test.setTimeout(120000);
      }

      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await page.locator('header').first().waitFor({ state: 'visible', timeout: 15000 });
      await page.locator('footer').first().waitFor({ state: 'visible', timeout: 15000 });
      if (route === '/') {
        // Wait for async CinematicMapCanvas + ScrollDirector (GSAP pin-spacer) to mount
        // so layout height does not jump by ~400vh mid-Tab-sweep.
        await page.locator('.pin-spacer').first().waitFor({ state: 'attached', timeout: 15000 }).catch(() => {});
      }
      // Allow initial layout/fonts to settle.
      await page.waitForTimeout(300);

      // 1. Assert computed html scroll-padding-top clears the sticky header height.
      const metrics = await page.evaluate(() => {
        const htmlStyle = window.getComputedStyle(document.documentElement);
        const scrollPaddingTop = parseFloat(htmlStyle.scrollPaddingTop) || 0;
        const scrollPaddingBottom = parseFloat(htmlStyle.scrollPaddingBottom) || 0;
        const header = document.querySelector('header');
        const headerHeight = header ? Math.ceil(header.getBoundingClientRect().height) : 0;
        return { scrollPaddingTop, scrollPaddingBottom, headerHeight };
      });

      expect(
        metrics.scrollPaddingTop,
        `Expected html scroll-padding-top (${metrics.scrollPaddingTop}px) to exceed sticky header height (${metrics.headerHeight}px) on ${route}`,
      ).toBeGreaterThan(metrics.headerHeight);
      expect(
        metrics.scrollPaddingBottom,
        `Expected html scroll-padding-bottom (${metrics.scrollPaddingBottom}px) to be positive on ${route}`,
      ).toBeGreaterThan(0);

      const fullyObscured: FocusObscurationHit[] = [];

      // 2. Forward Tab sweep from top of document.
      await page.evaluate(() => window.scrollTo(0, 0));
      const maxForwardSteps = route === '/' ? 55 : 60;
      let sawFooter = false;
      for (let step = 1; step <= maxForwardSteps; step += 1) {
        await page.keyboard.press('Tab');
        const { obscuration, inFooter } = await checkActiveElementObscuration(page, route, 'Tab', step);
        if (obscuration) fullyObscured.push(obscuration);

        if (inFooter) sawFooter = true;
        // Stop once we have cycled through the footer and wrapped back to the top skip/header link.
        if (sawFooter && !inFooter) break;
      }

      // 3. Reverse Shift+Tab sweep starting from the last footer link (reproduces sticky-header obscuration).
      const lastFooterLink = page.locator('footer a, footer button').last();
      await lastFooterLink.scrollIntoViewIfNeeded();
      await lastFooterLink.focus();
      const initialFooterCheck = await checkActiveElementObscuration(page, route, 'Shift+Tab', 0);
      if (initialFooterCheck.obscuration) fullyObscured.push(initialFooterCheck.obscuration);

      const maxReverseSteps = route === '/' ? 55 : 60;
      let capturedReverseShot = false;
      for (let step = 1; step <= maxReverseSteps; step += 1) {
        await page.keyboard.press('Shift+Tab');
        const { obscuration, inHeader, inMain } = await checkActiveElementObscuration(page, route, 'Shift+Tab', step);
        if (obscuration) fullyObscured.push(obscuration);

        // Capture a visual verification screenshot during reverse Tab on /sources (desktop)
        if (
          process.env.CAPTURE_FOCUS_SCREENSHOTS === '1' &&
          !capturedReverseShot &&
          route === '/sources' &&
          testInfo.project.name === 'chromium-desktop' &&
          step >= 10 &&
          inMain
        ) {
          await page.screenshot({ path: '/tmp/focus-reverse-tab-sources-desktop.png' });
          capturedReverseShot = true;
        }

        if (inHeader) break;
      }

      expect(
        fullyObscured,
        `Found ${fullyObscured.length} fully obscured focused control(s) on ${route} (${testInfo.project.name}):\n${JSON.stringify(fullyObscured, null, 2)}`,
      ).toEqual([]);
    });
  }

  test('landing page Terms footer link remains unobscured while ViewportHudShell is mounted', async ({ page }, testInfo) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.locator('footer').first().waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(300);

    const termsLink = page.locator('footer a[href="/terms"]');
    await expect(termsLink).toBeVisible();
    await termsLink.scrollIntoViewIfNeeded();
    await termsLink.focus();
    await expect(termsLink).toBeFocused();

    const { obscuration } = await checkActiveElementObscuration(page, '/', 'Tab', 0);
    expect(
      obscuration,
      `Expected landing footer Terms link to be unobscured (${testInfo.project.name}): ${JSON.stringify(obscuration)}`,
    ).toBeNull();

    if (process.env.CAPTURE_FOCUS_SCREENSHOTS === '1') {
      const suffix = testInfo.project.name === 'chromium-mobile' ? 'mobile' : 'desktop';
      await page.screenshot({ path: `/tmp/focus-landing-terms-${suffix}.png` });
    }
  });
});
