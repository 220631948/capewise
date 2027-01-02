/**
 * ============================================================
 * FILE: e2e-verification/adaptive-screener-light-contrast.spec.ts
 * PURPOSE:
 *   Automated WCAG 2.2 AA light-mode contrast verification for adaptive
 *   public screener routes mounted inside AppRouteShell:
 *   /hospitality-screener, /second-dwelling, and /micro-developer.
 *
 * RESPONSIBILITIES:
 *   - Verify default light mode (html.dark === false) at 1280x800 viewport
 *   - Run @axe-core/playwright WCAG 2.0/2.1/2.2 A/AA color-contrast checks
 *   - Assert interactive buttons and links on /second-dwelling and
 *     /micro-developer maintain >= 4.5:1 contrast in hover and focus states
 *   - Optionally capture verification screenshots when SCREENSHOT_DIR is set
 *
 * ARCHITECTURE ROLE:
 *   Playwright verification spec under e2e-verification/.
 *
 * KEY ELEMENTS:
 *   - ADAPTIVE_SCREENER_ROUTES: /hospitality-screener, /second-dwelling, /micro-developer
 *   - measureContrastRatio(): WCAG 2.2 relative luminance calculation in-page
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *   - @axe-core/playwright
 *   - node:fs, node:path
 *
 * DATA FLOW:
 *   Input: PLAYWRIGHT_BASE_URL (default http://127.0.0.1:3001), optional SCREENSHOT_DIR
 *   Output: Playwright assertions and optional PNG screenshots
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to enforce light-mode WCAG 2.2 AA contrast on adaptive
 *     public screeners after migrating unprefixed text-primary-300/400 tokens.
 * ============================================================
 */

import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3001';
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || '';

const ADAPTIVE_SCREENER_ROUTES = [
  { path: '/hospitality-screener', slug: 'hospitality-screener', checkHoverFocus: false },
  { path: '/second-dwelling', slug: 'second-dwelling', checkHoverFocus: true },
  { path: '/micro-developer', slug: 'micro-developer', checkHoverFocus: true },
] as const;

async function assertInteractiveHoverFocusContrast(page: Page, routePath: string): Promise<void> {
  const candidates = page.locator('main button:visible, main a:visible');
  const total = await candidates.count();
  const maxToCheck = Math.min(total, 12);
  const failures: string[] = [];

  for (let i = 0; i < maxToCheck; i++) {
    const el = candidates.nth(i);
    const label = ((await el.innerText().catch(() => '')) || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!label) continue;

    for (const mode of ['hover', 'focus'] as const) {
      if (mode === 'hover') {
        await el.hover({ force: false }).catch(() => {});
      } else {
        await el.focus().catch(() => {});
      }
      await page.waitForTimeout(50);

      const result = await el.evaluate((node) => {
        function parseRgba(input: string): [number, number, number, number] | null {
          const m = input.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
          if (!m) return null;
          return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
        }
        function composite(fg: [number, number, number, number], bg: [number, number, number]): [number, number, number] {
          const a = fg[3];
          return [
            fg[0] * a + bg[0] * (1 - a),
            fg[1] * a + bg[1] * (1 - a),
            fg[2] * a + bg[2] * (1 - a),
          ];
        }
        function relLum([r, g, b]: [number, number, number]): number {
          const [rs, gs, bs] = [r, g, b].map((v) => {
            const c = v / 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
          });
          return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
        }
        const style = window.getComputedStyle(node);
        const fg = parseRgba(style.color);
        if (!fg) return null;

        // Walk up ancestors to composite effective opaque background over light canvas (#F8FAFC)
        const layers: [number, number, number, number][] = [];
        let cur: Element | null = node;
        while (cur) {
          const bg = parseRgba(window.getComputedStyle(cur).backgroundColor);
          if (bg && bg[3] > 0) {
            layers.push(bg);
            if (bg[3] >= 0.999) break;
          }
          cur = cur.parentElement;
        }
        let effectiveBg: [number, number, number] = [248, 250, 252];
        for (let idx = layers.length - 1; idx >= 0; idx--) {
          effectiveBg = composite(layers[idx], effectiveBg);
        }
        const effectiveFg = composite(fg, effectiveBg);
        const l1 = relLum(effectiveFg);
        const l2 = relLum(effectiveBg);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        return {
          ratio: Number(ratio.toFixed(2)),
          color: style.color,
          bg: `rgb(${effectiveBg.map((n) => Math.round(n)).join(', ')})`,
        };
      });

      if (result && result.ratio < 4.5) {
        failures.push(
          `${routePath} [${mode}] "${label}": ${result.ratio}:1 (${result.color} on ${result.bg}, min 4.5:1)`
        );
      }
    }
  }

  expect(failures, `Interactive hover/focus contrast failures:\n${failures.join('\n')}`).toEqual([]);
}

test.describe('Adaptive public screeners — default light-mode WCAG 2.2 AA contrast', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
  });

  for (const route of ADAPTIVE_SCREENER_ROUTES) {
    test(`${route.path} passes light-mode WCAG 2.2 AA color-contrast at 1280x800`, async ({ page }) => {
      await page.goto(`${BASE_URL}${route.path}`, { waitUntil: 'domcontentloaded' });
      await page.locator('main h1').first().waitFor({ state: 'visible', timeout: 15000 });
      await page.waitForTimeout(500);

      const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
      expect(isDark, `Expected ${route.path} to render in default light mode (html.dark=false)`).toBe(false);

      const axeResults = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .withRules(['color-contrast'])
        .analyze();

      const contrastViolations = axeResults.violations.filter((v) => v.id === 'color-contrast');
      const summary = contrastViolations.flatMap((v) =>
        v.nodes.map((n) => `${n.target.join(' ')} — ${n.failureSummary ?? v.help}`)
      );

      expect(
        contrastViolations,
        `WCAG 2.2 AA color-contrast violations on ${route.path}:\n${summary.join('\n')}`
      ).toEqual([]);

      if (route.checkHoverFocus) {
        await assertInteractiveHoverFocusContrast(page, route.path);
      }

      if (SCREENSHOT_DIR) {
        fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `${route.slug}-light-1280x800.png`),
          fullPage: false,
        });
      }
    });
  }
});
