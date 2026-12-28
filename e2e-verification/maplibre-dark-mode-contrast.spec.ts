/**
 * ============================================================
 * FILE: e2e-verification/maplibre-dark-mode-contrast.spec.ts
 * PURPOSE:
 *   Playwright dark-mode contrast, touch-target, and pan auto-fade
 *   verification for native MapLibre controls on /app/map and /app/map3d
 *   across desktop (1280x800) and mobile (390x844) viewports.
 *
 * RESPONSIBILITIES:
 *   - Verify .maplibregl-ctrl-attrib text and links reach >= 4.5:1 WCAG
 *     contrast in dark mode on /app/map and /app/map3d
 *   - Verify .maplibregl-ctrl-scale, .maplibregl-ctrl-group,
 *     .maplibregl-ctrl-attrib.maplibregl-compact, and .maplibregl-popup-tip
 *     resolve to dark elevated surface tokens instead of MapLibre white
 *   - Verify all MapLibre control buttons maintain >= 44px x 44px touch targets
 *   - Verify .map-is-moving applies opacity 0.3 and scale transform to
 *     .maplibregl-ctrl-group
 *   - Capture verification screenshots in /tmp/ for visual review
 * ============================================================
 */

import { test, expect, type Page } from '@playwright/test';

type Rgb = [number, number, number];

function parseRgb(color: string): Rgb | null {
  const m = color.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function relativeLuminance([r, g, b]: Rgb): number {
  const [rs, gs, bs] = [r / 255, g / 255, b / 255].map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
  );
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(fg: Rgb, bg: Rgb): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

function isDarkSurface(rgb: Rgb): boolean {
  return relativeLuminance(rgb) < 0.1;
}

async function enableDarkMode(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('capewise-theme', 'dark');
      localStorage.setItem('theme', 'dark');
    } catch {
      // ignore storage restrictions
    }
  });
}

async function ensureDarkClass(page: Page) {
  await page.evaluate(() => {
    document.documentElement.classList.add('dark');
  });
}

const VIEWPORTS = [
  { name: 'desktop-1280x800', width: 1280, height: 800 },
  { name: 'mobile-390x844', width: 390, height: 844 },
] as const;

test.describe('MapLibre dark-mode semantic tokens & WCAG contrast', () => {
  for (const vp of VIEWPORTS) {
    test(`/app/map dark mode contrast, touch targets, and pan fade (${vp.name})`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await enableDarkMode(page);
      await page.goto('/app/map', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.maplibregl-ctrl-attrib', { timeout: 20000 });
      await ensureDarkClass(page);
      await page.waitForTimeout(500);

      // Expand compact attribution if collapsed so text & links are measurable
      const compactBtn = page.locator('.maplibregl-ctrl-attrib.maplibregl-compact .maplibregl-ctrl-attrib-button').first();
      if ((await compactBtn.count()) > 0 && (await compactBtn.isVisible())) {
        const isShown = await page.locator('.maplibregl-ctrl-attrib.maplibregl-compact-show').count();
        if (isShown === 0) {
          await compactBtn.click();
          await page.waitForTimeout(200);
        }
      }

      const attribAudit = await page.evaluate(() => {
        const attrib = document.querySelector('.maplibregl-ctrl-attrib');
        if (!attrib) return null;
        const style = getComputedStyle(attrib);
        const link = attrib.querySelector('a');
        const linkStyle = link ? getComputedStyle(link) : null;
        return {
          bg: style.backgroundColor,
          fg: style.color,
          linkFg: linkStyle?.color ?? null,
        };
      });

      expect(attribAudit, 'Expected .maplibregl-ctrl-attrib to be rendered').not.toBeNull();
      const attribBg = parseRgb(attribAudit!.bg);
      const attribFg = parseRgb(attribAudit!.fg);
      expect(attribBg, `Unparseable attribution bg: ${attribAudit!.bg}`).not.toBeNull();
      expect(attribFg, `Unparseable attribution fg: ${attribAudit!.fg}`).not.toBeNull();
      expect(isDarkSurface(attribBg!), `Expected dark surface for attribution, got ${attribAudit!.bg}`).toBe(true);
      expect(contrastRatio(attribFg!, attribBg!)).toBeGreaterThanOrEqual(4.5);

      if (attribAudit!.linkFg) {
        const linkFg = parseRgb(attribAudit!.linkFg);
        expect(linkFg).not.toBeNull();
        expect(contrastRatio(linkFg!, attribBg!)).toBeGreaterThanOrEqual(4.5);
      }

      // Verify scale bar, ctrl-group, popup tip, touch targets, and map-is-moving cascade
      const controlsAudit = await page.evaluate(() => {
        const scale = document.querySelector('.maplibregl-ctrl-scale');
        const scaleBg = scale ? getComputedStyle(scale).backgroundColor : null;
        const scaleFg = scale ? getComputedStyle(scale).color : null;
        const scaleBorder = scale ? getComputedStyle(scale).borderBottomColor : null;

        const buttons = Array.from(document.querySelectorAll('.maplibregl-ctrl button'))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          })
          .map((el) => {
            const r = el.getBoundingClientRect();
            return {
              className: el.className,
              width: Math.round(r.width),
              height: Math.round(r.height),
            };
          });

        // Probe .maplibregl-ctrl-group, .map-is-moving, and .maplibregl-popup-tip in live dark DOM
        const probeWrapper = document.createElement('div');
        probeWrapper.className = 'map-is-moving';
        const group = document.createElement('div');
        group.className = 'maplibregl-ctrl maplibregl-ctrl-group';
        const btn = document.createElement('button');
        btn.type = 'button';
        group.appendChild(btn);
        probeWrapper.appendChild(group);

        const popup = document.createElement('div');
        popup.className = 'maplibregl-popup maplibregl-popup-anchor-bottom';
        const tip = document.createElement('div');
        tip.className = 'maplibregl-popup-tip';
        const content = document.createElement('div');
        content.className = 'maplibregl-popup-content';
        popup.appendChild(tip);
        popup.appendChild(content);

        document.body.appendChild(probeWrapper);
        document.body.appendChild(popup);

        const groupStyle = getComputedStyle(group);
        const btnStyle = getComputedStyle(btn);
        const tipStyle = getComputedStyle(tip);
        const contentStyle = getComputedStyle(content);

        const result = {
          scaleBg,
          scaleFg,
          scaleBorder,
          buttons,
          groupBg: groupStyle.backgroundColor,
          groupMovingOpacity: groupStyle.opacity,
          groupMovingTransform: groupStyle.transform,
          groupBtnMinWidth: parseFloat(btnStyle.minWidth),
          groupBtnMinHeight: parseFloat(btnStyle.minHeight),
          popupTipTopColor: tipStyle.borderTopColor,
          popupContentBg: contentStyle.backgroundColor,
        };

        probeWrapper.remove();
        popup.remove();
        return result;
      });

      if (controlsAudit.scaleBg && controlsAudit.scaleFg) {
        const sBg = parseRgb(controlsAudit.scaleBg)!;
        const sFg = parseRgb(controlsAudit.scaleFg)!;
        expect(isDarkSurface(sBg), `Expected dark scale bg, got ${controlsAudit.scaleBg}`).toBe(true);
        expect(contrastRatio(sFg, sBg)).toBeGreaterThanOrEqual(4.5);
        if (controlsAudit.scaleBorder) {
          const sBorder = parseRgb(controlsAudit.scaleBorder)!;
          expect(contrastRatio(sBorder, sBg)).toBeGreaterThanOrEqual(3.0);
        }
      }

      for (const b of controlsAudit.buttons) {
        expect(b.width, `Button ${b.className} width < 44px`).toBeGreaterThanOrEqual(44);
        expect(b.height, `Button ${b.className} height < 44px`).toBeGreaterThanOrEqual(44);
      }

      expect(isDarkSurface(parseRgb(controlsAudit.groupBg)!)).toBe(true);
      expect(Number(controlsAudit.groupMovingOpacity)).toBeCloseTo(0.3, 1);
      expect(controlsAudit.groupMovingTransform).not.toBe('none');
      expect(controlsAudit.groupBtnMinWidth).toBeGreaterThanOrEqual(44);
      expect(controlsAudit.groupBtnMinHeight).toBeGreaterThanOrEqual(44);
      expect(isDarkSurface(parseRgb(controlsAudit.popupTipTopColor)!)).toBe(true);
      expect(isDarkSurface(parseRgb(controlsAudit.popupContentBg)!)).toBe(true);

      await page.screenshot({ path: `/tmp/map-dark-${vp.name}.png` });
    });

    test(`/app/map3d dark mode compact attribution contrast and touch targets (${vp.name})`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await enableDarkMode(page);
      await page.goto('/app/map3d', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.maplibregl-ctrl-attrib.maplibregl-compact', { timeout: 20000 });
      await ensureDarkClass(page);
      await page.waitForTimeout(500);

      const compactBtn = page.locator('.maplibregl-ctrl-attrib-button').first();
      await expect(compactBtn).toBeVisible();
      const btnBox = await compactBtn.boundingBox();
      expect(btnBox).not.toBeNull();
      expect(Math.round(btnBox!.width)).toBeGreaterThanOrEqual(44);
      expect(Math.round(btnBox!.height)).toBeGreaterThanOrEqual(44);

      const collapsedAudit = await page.evaluate(() => {
        const compact = document.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact');
        const btn = document.querySelector('.maplibregl-ctrl-attrib-button');
        return {
          compactBg: compact ? getComputedStyle(compact).backgroundColor : null,
          btnBg: btn ? getComputedStyle(btn).backgroundColor : null,
        };
      });

      expect(collapsedAudit.compactBg).not.toBeNull();
      expect(isDarkSurface(parseRgb(collapsedAudit.compactBg!)!)).toBe(true);
      expect(collapsedAudit.btnBg).not.toBeNull();
      expect(isDarkSurface(parseRgb(collapsedAudit.btnBg!)!)).toBe(true);

      // Expand compact attribution pill and verify expanded text & links contrast
      await compactBtn.click();
      await page.waitForTimeout(300);

      const expandedAudit = await page.evaluate(() => {
        const attrib = document.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact');
        if (!attrib) return null;
        const style = getComputedStyle(attrib);
        const link = attrib.querySelector('a');
        return {
          bg: style.backgroundColor,
          fg: style.color,
          linkFg: link ? getComputedStyle(link).color : null,
        };
      });

      expect(expandedAudit).not.toBeNull();
      const bg = parseRgb(expandedAudit!.bg)!;
      const fg = parseRgb(expandedAudit!.fg)!;
      expect(isDarkSurface(bg)).toBe(true);
      expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
      if (expandedAudit!.linkFg) {
        const linkFg = parseRgb(expandedAudit!.linkFg)!;
        expect(contrastRatio(linkFg, bg)).toBeGreaterThanOrEqual(4.5);
      }

      await page.screenshot({ path: `/tmp/map3d-dark-${vp.name}.png` });
    });
  }
});
