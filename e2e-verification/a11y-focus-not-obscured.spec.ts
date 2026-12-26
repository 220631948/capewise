/**
 * ============================================================
 * FILE: e2e-verification/a11y-focus-not-obscured.spec.ts
 * PURPOSE:
 *   Playwright keyboard-scroll regression suite verifying WCAG 2.2 SC 2.4.11
 *   (Focus Not Obscured — Minimum, Level AA) and Technique C43 across public
 *   routes on both chromium-desktop and chromium-mobile viewports.
 *
 * RESPONSIBILITIES:
 *   - Verify html computed scroll-padding-top tracks live sticky header height
 *   - Verify expanding and collapsing #public-mobile-nav dynamically updates
 *     html scroll-padding-top on mobile viewports
 *   - Walk keyboard focus (Tab and Shift+Tab) across /, /sources, /support,
 *     /rates, and /verify and assert zero fully obscured controls
 *   - Verify footer links (including Terms on /) are never obscured by fixed HUD overlays
 *   - Capture verification screenshots in /tmp/ for PR review
 *
 * ARCHITECTURE ROLE:
 *   Playwright E2E regression test in e2e-verification/ targeting chromium-desktop
 *   and chromium-mobile projects defined in playwright.config.ts.
 *
 * KEY ELEMENTS:
 *   - PUBLIC_ROUTES: ['/', '/sources', '/support', '/rates', '/verify']
 *   - auditFocusedElementObscuration(): evaluates elementsFromPoint across focused rect
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input:  Live app server via PLAYWRIGHT_BASE_URL or playwright.config.ts webServer
 *   Output: Zero fully obscured control assertions + screenshots in /tmp/
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial regression suite for dynamic ResizeObserver scroll-padding sync.
 * ============================================================
 */

import { test, expect, type Page } from '@playwright/test';

const PUBLIC_ROUTES = ['/', '/sources', '/support', '/rates', '/verify'] as const;

interface FocusObscurationFinding {
  route: string;
  direction: 'Tab' | 'Shift+Tab' | 'direct';
  tag: string;
  text: string;
  href: string | null;
  fullyObscured: boolean;
  obscuringElement: string | null;
  rect: { top: number; bottom: number; left: number; right: number };
}

async function checkActiveElementObscuration(
  page: Page,
  route: string,
  direction: 'Tab' | 'Shift+Tab' | 'direct',
): Promise<FocusObscurationFinding | null> {
  return page.evaluate(
    ({ routeName, dir }) => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body || el === document.documentElement) {
        return null;
      }

      // Skip links are intentionally fixed at top-left z-[100] when focused.
      if (el.getAttribute('href') === '#main-content' || el.getAttribute('href') === '#commercial-sections') {
        return null;
      }

      // Elements inside the sticky header itself are never obscured by the header.
      const header = document.querySelector('header');
      if (header && header.contains(el)) {
        return null;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) {
        return null;
      }

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const visLeft = Math.max(0, rect.left);
      const visRight = Math.min(vw, rect.right);
      const visTop = Math.max(0, rect.top);
      const visBottom = Math.min(vh, rect.bottom);

      if (visRight - visLeft < 1 || visBottom - visTop < 1) {
        return null;
      }

      const insetX = Math.min(4, (visRight - visLeft) / 4);
      const insetY = Math.min(4, (visBottom - visTop) / 4);
      const samplePoints: Array<[number, number]> = [
        [(visLeft + visRight) / 2, (visTop + visBottom) / 2],
        [visLeft + insetX, visTop + insetY],
        [visRight - insetX, visTop + insetY],
        [visLeft + insetX, visBottom - insetY],
        [visRight - insetX, visBottom - insetY],
      ];

      let coveredCount = 0;
      let firstObscurer: string | null = null;

      for (const [x, y] of samplePoints) {
        const stack = document.elementsFromPoint(x, y) as HTMLElement[];
        let blockedBy: string | null = null;

        for (const node of stack) {
          if (node === el || el.contains(node) || node.contains(el)) {
            break;
          }
          const style = window.getComputedStyle(node);
          if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) {
            continue;
          }
          // Check if this node or one of its ancestors is fixed or sticky chrome.
          let cursor: HTMLElement | null = node;
          while (cursor && cursor !== document.body && cursor !== document.documentElement) {
            const pos = window.getComputedStyle(cursor).position;
            if (pos === 'fixed' || pos === 'sticky') {
              blockedBy = `${cursor.tagName.toLowerCase()}${cursor.id ? `#${cursor.id}` : ''}${cursor.getAttribute('data-overlay-id') ? `[data-overlay-id="${cursor.getAttribute('data-overlay-id')}"]` : ''}`;
              break;
            }
            cursor = cursor.parentElement;
          }
          if (blockedBy) {
            break;
          }
        }

        if (blockedBy) {
          coveredCount += 1;
          if (!firstObscurer) firstObscurer = blockedBy;
        }
      }

      const fullyObscured = coveredCount === samplePoints.length;
      if (!fullyObscured) {
        return null;
      }

      return {
        route: routeName,
        direction: dir,
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 60),
        href: el.getAttribute('href'),
        fullyObscured,
        obscuringElement: firstObscurer,
        rect: {
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        },
      };
    },
    { routeName: route, dir: direction },
  );
}

test.describe('WCAG 2.2 SC 2.4.11 — Dynamic scroll-padding & Focus Not Obscured', () => {
  for (const route of PUBLIC_ROUTES) {
    test(`zero fully obscured controls on ${route} during Tab and Shift+Tab navigation`, async ({ page }, testInfo) => {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      const header = page.locator('header').first();
      await expect(header).toBeVisible();

      // Wait for React hydration and ResizeObserver measurement to settle.
      await page.waitForTimeout(400);

      const metrics = await page.evaluate(() => {
        const hdr = document.querySelector('header');
        const headerHeight = hdr ? Math.ceil(hdr.getBoundingClientRect().height) : 0;
        const computedScrollPaddingTop = parseFloat(
          window.getComputedStyle(document.documentElement).scrollPaddingTop || '0',
        );
        return { headerHeight, computedScrollPaddingTop };
      });

      expect(metrics.headerHeight, `Expected visible header height on ${route}`).toBeGreaterThan(0);
      expect(
        metrics.computedScrollPaddingTop,
        `Expected html scroll-padding-top (${metrics.computedScrollPaddingTop}px) to clear header (${metrics.headerHeight}px) on ${route}`,
      ).toBeGreaterThanOrEqual(metrics.headerHeight);

      const findings: FocusObscurationFinding[] = [];

      // 1. Scroll to bottom and focus footer links (including Terms on /).
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(150);

      const termsLink = page.locator('footer a[href="/terms"]').first();
      if (await termsLink.count()) {
        await termsLink.focus();
        await page.waitForTimeout(100);
        const termsFinding = await checkActiveElementObscuration(page, route, 'direct');
        if (termsFinding) findings.push(termsFinding);
      }

      // 2. Shift+Tab upward from the footer so the browser scrolls focused controls
      //    into view against html scroll-padding-top.
      for (let step = 0; step < 30; step++) {
        await page.keyboard.press('Shift+Tab');
        const finding = await checkActiveElementObscuration(page, route, 'Shift+Tab');
        if (finding) findings.push(finding);
      }

      // 3. Scroll back to top and Tab downward so the browser scrolls focused controls
      //    into view against html scroll-padding-bottom.
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(100);
      for (let step = 0; step < 30; step++) {
        await page.keyboard.press('Tab');
        const finding = await checkActiveElementObscuration(page, route, 'Tab');
        if (finding) findings.push(finding);
      }

      if (route === '/' && testInfo.project.name === 'chromium-desktop') {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await termsLink.focus();
        await page.screenshot({ path: '/tmp/focus-scroll-padding-landing-footer-desktop.png' });
      }

      expect(
        findings,
        `Found fully obscured controls on ${route} (${testInfo.project.name}): ${JSON.stringify(findings, null, 2)}`,
      ).toEqual([]);
    });
  }

  test('expanding #public-mobile-nav dynamically updates html scroll-padding-top and keeps focus unobstructed', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-mobile', 'Mobile nav drawer only renders below md breakpoint');

    await page.goto('/sources', { waitUntil: 'domcontentloaded' });
    const header = page.locator('header').first();
    await expect(header).toBeVisible();
    await page.waitForTimeout(300);

    const collapsed = await page.evaluate(() => ({
      headerHeight: Math.ceil(document.querySelector('header')!.getBoundingClientRect().height),
      scrollPaddingTop: parseFloat(window.getComputedStyle(document.documentElement).scrollPaddingTop || '0'),
    }));

    expect(collapsed.scrollPaddingTop).toBeGreaterThanOrEqual(collapsed.headerHeight);

    const menuButton = page.locator('button[aria-controls="public-mobile-nav"]');
    await expect(menuButton).toBeVisible();
    await menuButton.click();

    const mobileNav = page.locator('#public-mobile-nav');
    await expect(mobileNav).toBeVisible();
    await page.waitForTimeout(200);

    const expanded = await page.evaluate(() => ({
      headerHeight: Math.ceil(document.querySelector('header')!.getBoundingClientRect().height),
      scrollPaddingTop: parseFloat(window.getComputedStyle(document.documentElement).scrollPaddingTop || '0'),
    }));

    expect(expanded.headerHeight).toBeGreaterThan(collapsed.headerHeight);
    expect(expanded.scrollPaddingTop).toBeGreaterThan(collapsed.scrollPaddingTop);
    expect(expanded.scrollPaddingTop).toBeGreaterThanOrEqual(expanded.headerHeight);

    // Scroll to bottom and Shift+Tab upward while #public-mobile-nav is expanded.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const termsLink = page.locator('footer a[href="/terms"]').first();
    await termsLink.focus();

    const findings: FocusObscurationFinding[] = [];
    for (let step = 0; step < 15; step++) {
      await page.keyboard.press('Shift+Tab');
      const finding = await checkActiveElementObscuration(page, '/sources', 'Shift+Tab');
      if (finding) findings.push(finding);
    }

    await page.screenshot({ path: '/tmp/focus-scroll-padding-mobile-nav-expanded.png' });
    expect(findings, `Found fully obscured controls with expanded #public-mobile-nav: ${JSON.stringify(findings)}`).toEqual([]);

    // Collapse mobile nav and verify scroll-padding-top restores cleanly.
    await menuButton.click();
    await expect(mobileNav).toBeHidden();
    await page.waitForTimeout(200);

    const restored = await page.evaluate(() => ({
      headerHeight: Math.ceil(document.querySelector('header')!.getBoundingClientRect().height),
      scrollPaddingTop: parseFloat(window.getComputedStyle(document.documentElement).scrollPaddingTop || '0'),
    }));

    expect(restored.scrollPaddingTop).toBeLessThan(expanded.scrollPaddingTop);
    expect(restored.scrollPaddingTop).toBeGreaterThanOrEqual(restored.headerHeight);
  });
});
