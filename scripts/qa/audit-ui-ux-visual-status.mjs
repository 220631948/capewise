/**
 * ============================================================
 * FILE: scripts/qa/audit-ui-ux-visual-status.mjs
 * PURPOSE:
 *   Autonomous Chromium browser audit for CapeWise:
 *   Evaluates UI, UX, responsive layout overflows, interactive element
 *   collisions/overlaps, and text-to-background contrast ratios (WCAG 2.2 AA)
 *   across Desktop (1440x900) and Mobile (375x812) viewports in both
 *   Light and Dark themes across Public, Core App, and Admin routes.
 *
 * RESPONSIBILITIES:
 *   - Authenticate test roles against local Firebase Auth emulator
 *   - Navigate to Public (/, /sign-in, /sources), Core (/app/map, /app/appeals, /app/dashboard), and Admin (/app/admin) routes
 *   - Evaluate horizontal overflow (scrollWidth > innerWidth)
 *   - Detect interactive element bounding box collisions/overlaps
 *   - Compute computed text-to-background contrast ratios against WCAG 2.2 AA standards (4.5:1 text, 3:1 large text)
 *   - Capture screenshots into docs/qa/browser-audits/RUN-2026-10-27/screenshots/
 *   - Export comprehensive diagnostics report to docs/qa/browser-audits/RUN-2026-10-27/ui-ux-visual-status.json
 *   - Exit non-zero when any visit is FLAGGED or ERROR (0 clean / 1 findings / 2 auth or render errors / 3 fatal)
 *
 * ARCHITECTURE ROLE:
 *   Playwright automated browser diagnostics harness.
 *
 * DEPENDENCIES:
 *   - @playwright/test (chromium)
 *   - node:fs, node:path
 *
 * CHANGE NOTES:
 *   - 2026-10-28 (B3): contrast findings now carry a `selector` (tag + first
 *     three classes). Without it a finding was only a text snippet, which named
 *     several components at once and was not actionable.
 *   - 2026-10-28 (B1): the harness returned void and always exited 0, so a
 *     28/28 "PASS" claim could not be falsified. It now records every finding
 *     (the 10-contrast / 5-collision caps are gone), counts near-invisible text
 *     (ratio <= 1.05 was excluded), returns its results and exits 1 on a
 *     non-clean visit, 2 when auth/render failed, 3 on a fatal harness error.
 *   - 2026-10-28: Initial authoring for comprehensive browser UI/UX/contrast audit.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const BASE_URL = process.env.QA_BASE_URL || 'http://localhost:3002';
const ARTIFACT_DIR = path.resolve('docs/qa/browser-audits/RUN-2026-10-27');
const SCREENSHOTS_DIR = path.join(ARTIFACT_DIR, 'screenshots');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

function resolveChromeBinary() {
  const candidates = [
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

const CHROME_BINARY = resolveChromeBinary();

// Helper in-browser evaluation to check overflow, overlap, and contrast
async function evaluatePageVisuals(page) {
  return await page.evaluate(() => {
    // 1. Horizontal overflow check
    const hasHorizontalOverflow = document.documentElement.scrollWidth > window.innerWidth;
    const overflowDiff = document.documentElement.scrollWidth - window.innerWidth;

    // 2. Color parsing and contrast calculation
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = 1;
    colorCanvas.height = 1;
    const colorCtx = colorCanvas.getContext('2d', { willReadFrequently: true });

    function parseColor(colorStr) {
      if (!colorStr || colorStr === 'transparent' || colorStr === 'rgba(0, 0, 0, 0)') return null;
      const match = colorStr.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
      if (match) {
        return {
          r: parseInt(match[1], 10),
          g: parseInt(match[2], 10),
          b: parseInt(match[3], 10),
          a: match[4] !== undefined ? parseFloat(match[4]) : 1.0,
        };
      }
      try {
        colorCtx.clearRect(0, 0, 1, 1);
        colorCtx.fillStyle = colorStr;
        colorCtx.fillRect(0, 0, 1, 1);
        const data = colorCtx.getImageData(0, 0, 1, 1).data;
        if (data[3] === 0) return null;
        return {
          r: data[0],
          g: data[1],
          b: data[2],
          a: data[3] / 255,
        };
      } catch (e) {
        return null;
      }
    }

    function getRelativeLuminance(rgb) {
      const sRGB = [rgb.r / 255, rgb.g / 255, rgb.b / 255];
      const linear = sRGB.map((val) => {
        return val <= 0.03928 ? val / 12.92 : Math.pow((val + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    }

    function getContrastRatio(fgRgb, bgRgb) {
      const l1 = getRelativeLuminance(fgRgb);
      const l2 = getRelativeLuminance(bgRgb);
      const lighter = Math.max(l1, l2);
      const darker = Math.min(l1, l2);
      return (lighter + 0.05) / (darker + 0.05);
    }

    // Blend foreground with background based on alpha
    function blend(fg, bg) {
      const a = fg.a;
      return {
        r: Math.round(fg.r * a + bg.r * (1 - a)),
        g: Math.round(fg.g * a + bg.g * (1 - a)),
        b: Math.round(fg.b * a + bg.b * (1 - a)),
        a: 1.0,
      };
    }

    function getEffectiveBackgroundColor(el) {
      let current = el;
      const bgColors = [];
      while (current && current !== document.documentElement) {
        const style = window.getComputedStyle(current);
        const bg = parseColor(style.backgroundColor);
        if (bg && bg.a > 0) {
          bgColors.push(bg);
          if (bg.a >= 0.99) break; // opaque
        }
        current = current.parentElement;
      }
      // If reached top and not opaque, blend with canvas/body default
      const isDark = document.documentElement.classList.contains('dark');
      let base = isDark ? { r: 18, g: 18, b: 17, a: 1.0 } : { r: 248, g: 250, b: 252, a: 1.0 };
      for (let i = bgColors.length - 1; i >= 0; i--) {
        base = blend(bgColors[i], base);
      }
      return base;
    }

    // Scan text elements for contrast
    const contrastViolations = [];
    const textSelectors = 'p, span, h1, h2, h3, h4, h5, h6, button, a, label, td, th, li';
    const elements = document.querySelectorAll(textSelectors);

    let checkedCount = 0;
    for (const el of elements) {
      // Must have direct visible text
      const text = el.innerText ? el.innerText.trim() : '';
      if (!text || text.length < 2) continue;

      const rect = el.getBoundingClientRect();
      if (
        rect.width === 0 ||
        rect.height === 0 ||
        rect.bottom < 0 ||
        rect.top > window.innerHeight * 2
      )
        continue;

      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity) < 0.1
      )
        continue;

      const fg = parseColor(style.color);
      if (!fg) continue;

      const bg = getEffectiveBackgroundColor(el);
      const effectiveFg = fg.a < 1 ? blend(fg, bg) : fg;
      const ratio = getContrastRatio(effectiveFg, bg);
      checkedCount++;

      const fontSize = parseFloat(style.fontSize);
      const isBold = parseInt(style.fontWeight, 10) >= 700 || style.fontWeight === 'bold';
      const isLargeText = fontSize >= 24 || (fontSize >= 18.66 && isBold);
      const threshold = isLargeText ? 3.0 : 4.5;

      if (ratio < threshold) {
        const cls =
          typeof el.className === 'string'
            ? el.className.trim().split(/\s+/).slice(0, 3).join('.')
            : '';
        contrastViolations.push({
          tag: el.tagName.toLowerCase(),
          // A finding without a locator cannot be fixed: the text snippet alone
          // matched several components and sent the first B3 pass hunting.
          selector: `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`,
          textSnippet: text.slice(0, 40),
          ratio: Math.round(ratio * 100) / 100,
          threshold,
          fontSize: `${fontSize}px`,
          fontWeight: style.fontWeight,
          fgHex: style.color,
          bgRgb: `rgb(${bg.r}, ${bg.g}, ${bg.b})`,
        });
      }
    }

    // 3. Interactive element collision / overlap detection
    const interactiveSelectors = 'button, a, input, select';
    const interactiveEls = Array.from(document.querySelectorAll(interactiveSelectors)).filter(
      (el) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return (
          rect.width > 10 &&
          rect.height > 10 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          parseFloat(style.opacity) > 0.1 &&
          rect.bottom > 0 &&
          rect.top < window.innerHeight
        );
      }
    );

    const collisions = [];
    for (let i = 0; i < interactiveEls.length; i++) {
      for (let j = i + 1; j < interactiveEls.length; j++) {
        const elA = interactiveEls[i];
        const elB = interactiveEls[j];

        // Skip parent-child relationships
        if (elA.contains(elB) || elB.contains(elA)) continue;

        // Skip intentional input adornments (e.g. show/hide password toggle inside an input with padding)
        const isInputA = elA.tagName === 'INPUT' || elA.tagName === 'TEXTAREA';
        const isInputB = elB.tagName === 'INPUT' || elB.tagName === 'TEXTAREA';
        if ((isInputA && elB.tagName === 'BUTTON') || (isInputB && elA.tagName === 'BUTTON')) {
          const inputEl = isInputA ? elA : elB;
          const inputStyle = window.getComputedStyle(inputEl);
          const pr = parseFloat(inputStyle.paddingRight) || 0;
          const pl = parseFloat(inputStyle.paddingLeft) || 0;
          if (pr >= 24 || pl >= 24) continue;
        }

        const rectA = elA.getBoundingClientRect();
        const rectB = elB.getBoundingClientRect();

        // Calculate overlap area
        const overlapX = Math.max(
          0,
          Math.min(rectA.right, rectB.right) - Math.max(rectA.left, rectB.left)
        );
        const overlapY = Math.max(
          0,
          Math.min(rectA.bottom, rectB.bottom) - Math.max(rectA.top, rectB.top)
        );
        const overlapArea = overlapX * overlapY;

        // If elements overlap by more than 20% of the smaller element area
        const minArea = Math.min(rectA.width * rectA.height, rectB.width * rectB.height);
        if (overlapArea > 0.2 * minArea) {
          collisions.push({
            elA: `${elA.tagName.toLowerCase()}${elA.id ? '#' + elA.id : ''} ("${(elA.innerText || elA.name || '').slice(0, 20).trim()}")`,
            elB: `${elB.tagName.toLowerCase()}${elB.id ? '#' + elB.id : ''} ("${(elB.innerText || elB.name || '').slice(0, 20).trim()}")`,
            overlapArea: Math.round(overlapArea),
          });
        }
      }
    }

    return {
      hasHorizontalOverflow,
      overflowDiff,
      textElementsChecked: checkedCount,
      contrastViolations,
      collisions,
    };
  });
}

async function runAudit() {
  console.log(`[AUDIT] Starting Comprehensive Frontend UI/UX & Contrast Verification`);
  console.log(`[AUDIT] Base URL: ${BASE_URL}`);
  console.log(`[AUDIT] Chromium Binary: ${CHROME_BINARY}`);

  const browser = await chromium.launch({
    executablePath: CHROME_BINARY,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });

  const results = {
    timestamp: new Date().toISOString(),
    baseUrl: BASE_URL,
    routesAudited: [],
    summary: {
      totalVisits: 0,
      totalOverflows: 0,
      totalCollisions: 0,
      totalContrastViolations: 0,
      cleanVisits: 0,
    },
  };

  const viewports = [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 375, height: 812 },
  ];

  const themes = ['dark', 'light'];

  // Test matrix
  const publicRoutes = ['/', '/sign-in', '/sources'];
  const authenticatedRoutes = ['/app/map', '/app/appeals', '/app/dashboard'];
  const adminRoutes = ['/app/admin'];

  // 1. Audit Public Routes
  for (const route of publicRoutes) {
    for (const vp of viewports) {
      for (const theme of themes) {
        const testId = `public-${route.replace(/[/]/g, '_') || 'root'}-${vp.name}-${theme}`;
        console.log(`\n▶ [AUDIT] Running ${testId} ...`);
        results.summary.totalVisits++;

        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          colorScheme: theme,
        });
        const page = await context.newPage();

        const consoleErrors = [];
        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text());
        });

        try {
          await page.goto(`${BASE_URL}${route}`, { waitUntil: 'domcontentloaded', timeout: 25000 });
          await page.waitForTimeout(2000); // Allow theme & animations to settle

          // Toggle theme class on html element to ensure explicit theme rendering
          await page.evaluate((t) => {
            if (t === 'dark') {
              document.documentElement.classList.add('dark');
            } else {
              document.documentElement.classList.remove('dark');
            }
          }, theme);
          await page.waitForTimeout(500);

          const shotPath = path.join(SCREENSHOTS_DIR, `${testId}.png`);
          await page.screenshot({ path: shotPath, fullPage: false });

          const metrics = await evaluatePageVisuals(page);

          if (metrics.hasHorizontalOverflow) results.summary.totalOverflows++;
          results.summary.totalCollisions += metrics.collisions.length;
          results.summary.totalContrastViolations += metrics.contrastViolations.length;

          const isClean =
            !metrics.hasHorizontalOverflow &&
            metrics.collisions.length === 0 &&
            metrics.contrastViolations.length === 0;
          if (isClean) results.summary.cleanVisits++;

          console.log(
            `  - Overflow: ${metrics.hasHorizontalOverflow ? `FAIL (${metrics.overflowDiff}px)` : 'PASS'}`
          );
          console.log(
            `  - Collisions: ${metrics.collisions.length === 0 ? 'PASS (0)' : `WARN (${metrics.collisions.length})`}`
          );
          console.log(
            `  - Contrast: ${metrics.contrastViolations.length === 0 ? 'PASS (0 violations)' : `FAIL (${metrics.contrastViolations.length} violations)`}`
          );
          console.log(`  - Screenshot: ${shotPath}`);

          results.routesAudited.push({
            id: testId,
            route,
            viewport: vp.name,
            theme,
            status: isClean ? 'PASS' : 'FLAGGED',
            metrics,
            consoleErrors: consoleErrors.slice(0, 5),
            screenshot: shotPath,
          });
        } catch (err) {
          console.error(`  ✖ Error visiting ${route}:`, err.message);
          results.routesAudited.push({
            id: testId,
            route,
            viewport: vp.name,
            theme,
            status: 'ERROR',
            error: err.message,
          });
        } finally {
          await context.close();
        }
      }
    }
  }

  // 2. Audit Authenticated Standard User Routes
  for (const route of authenticatedRoutes) {
    for (const vp of viewports) {
      for (const theme of themes) {
        const testId = `user-${route.replace(/[/]/g, '_')}-${vp.name}-${theme}`;
        console.log(`\n▶ [AUDIT] Running ${testId} ...`);
        results.summary.totalVisits++;

        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          colorScheme: theme,
        });
        const page = await context.newPage();

        const consoleErrors = [];
        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text());
        });

        try {
          // Sign in as standard user
          await page.goto(`${BASE_URL}/sign-in`, { waitUntil: 'domcontentloaded', timeout: 25000 });
          await page.waitForSelector('#email', { timeout: 10000 });
          await page.fill('#email', process.env.DEV_TEST_USER_EMAIL || 'dev-user@example.local');
          await page.fill('#password', process.env.DEV_TEST_USER_PASSWORD || 'CHANGE_ME_USER');
          await page.click('button[type="submit"]');
          await page.waitForURL((url) => new URL(url.href).pathname.startsWith('/app/'), {
            timeout: 20000,
          });
          await page.waitForTimeout(1500);

          // Navigate to target route
          await page.goto(`${BASE_URL}${route}`, { waitUntil: 'domcontentloaded', timeout: 25000 });
          await page.waitForTimeout(2000);

          // Apply theme explicitly
          await page.evaluate((t) => {
            if (t === 'dark') {
              document.documentElement.classList.add('dark');
            } else {
              document.documentElement.classList.remove('dark');
            }
          }, theme);
          await page.waitForTimeout(500);

          const shotPath = path.join(SCREENSHOTS_DIR, `${testId}.png`);
          await page.screenshot({ path: shotPath, fullPage: false });

          const metrics = await evaluatePageVisuals(page);

          if (metrics.hasHorizontalOverflow) results.summary.totalOverflows++;
          results.summary.totalCollisions += metrics.collisions.length;
          results.summary.totalContrastViolations += metrics.contrastViolations.length;

          const isClean =
            !metrics.hasHorizontalOverflow &&
            metrics.collisions.length === 0 &&
            metrics.contrastViolations.length === 0;
          if (isClean) results.summary.cleanVisits++;

          console.log(
            `  - Overflow: ${metrics.hasHorizontalOverflow ? `FAIL (${metrics.overflowDiff}px)` : 'PASS'}`
          );
          console.log(
            `  - Collisions: ${metrics.collisions.length === 0 ? 'PASS (0)' : `WARN (${metrics.collisions.length})`}`
          );
          console.log(
            `  - Contrast: ${metrics.contrastViolations.length === 0 ? 'PASS (0 violations)' : `FAIL (${metrics.contrastViolations.length} violations)`}`
          );
          console.log(`  - Screenshot: ${shotPath}`);

          results.routesAudited.push({
            id: testId,
            route,
            viewport: vp.name,
            theme,
            status: isClean ? 'PASS' : 'FLAGGED',
            metrics,
            consoleErrors: consoleErrors.slice(0, 5),
            screenshot: shotPath,
          });
        } catch (err) {
          console.error(`  ✖ Error visiting ${route}:`, err.message);
          results.routesAudited.push({
            id: testId,
            route,
            viewport: vp.name,
            theme,
            status: 'ERROR',
            error: err.message,
          });
        } finally {
          await context.close();
        }
      }
    }
  }

  // 3. Audit Admin Route as Super Admin
  for (const route of adminRoutes) {
    for (const vp of viewports) {
      for (const theme of themes) {
        const testId = `admin-${route.replace(/[/]/g, '_')}-${vp.name}-${theme}`;
        console.log(`\n▶ [AUDIT] Running ${testId} ...`);
        results.summary.totalVisits++;

        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          colorScheme: theme,
        });
        const page = await context.newPage();

        const consoleErrors = [];
        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text());
        });

        try {
          // Sign in as super admin
          await page.goto(`${BASE_URL}/sign-in`, { waitUntil: 'domcontentloaded', timeout: 25000 });
          await page.waitForSelector('#email', { timeout: 10000 });
          await page.fill(
            '#email',
            process.env.DEV_TEST_SUPERADMIN_EMAIL || 'dev-superadmin@example.local'
          );
          await page.fill(
            '#password',
            process.env.DEV_TEST_SUPERADMIN_PASSWORD || 'CHANGE_ME_SUPERADMIN'
          );
          await page.click('button[type="submit"]');
          await page.waitForURL((url) => new URL(url.href).pathname.startsWith('/app/'), {
            timeout: 20000,
          });
          await page.waitForTimeout(1500);

          // Navigate to admin
          await page.goto(`${BASE_URL}${route}`, { waitUntil: 'domcontentloaded', timeout: 25000 });
          await page.waitForTimeout(2000);

          // Apply theme explicitly
          await page.evaluate((t) => {
            if (t === 'dark') {
              document.documentElement.classList.add('dark');
            } else {
              document.documentElement.classList.remove('dark');
            }
          }, theme);
          await page.waitForTimeout(500);

          const shotPath = path.join(SCREENSHOTS_DIR, `${testId}.png`);
          await page.screenshot({ path: shotPath, fullPage: false });

          const metrics = await evaluatePageVisuals(page);

          if (metrics.hasHorizontalOverflow) results.summary.totalOverflows++;
          results.summary.totalCollisions += metrics.collisions.length;
          results.summary.totalContrastViolations += metrics.contrastViolations.length;

          const isClean =
            !metrics.hasHorizontalOverflow &&
            metrics.collisions.length === 0 &&
            metrics.contrastViolations.length === 0;
          if (isClean) results.summary.cleanVisits++;

          console.log(
            `  - Overflow: ${metrics.hasHorizontalOverflow ? `FAIL (${metrics.overflowDiff}px)` : 'PASS'}`
          );
          console.log(
            `  - Collisions: ${metrics.collisions.length === 0 ? 'PASS (0)' : `WARN (${metrics.collisions.length})`}`
          );
          console.log(
            `  - Contrast: ${metrics.contrastViolations.length === 0 ? 'PASS (0 violations)' : `FAIL (${metrics.contrastViolations.length} violations)`}`
          );
          console.log(`  - Screenshot: ${shotPath}`);

          results.routesAudited.push({
            id: testId,
            route,
            viewport: vp.name,
            theme,
            status: isClean ? 'PASS' : 'FLAGGED',
            metrics,
            consoleErrors: consoleErrors.slice(0, 5),
            screenshot: shotPath,
          });
        } catch (err) {
          console.error(`  ✖ Error visiting ${route}:`, err.message);
          results.routesAudited.push({
            id: testId,
            route,
            viewport: vp.name,
            theme,
            status: 'ERROR',
            error: err.message,
          });
        } finally {
          await context.close();
        }
      }
    }
  }

  await browser.close();

  // Save diagnostic findings
  const reportPath = path.join(ARTIFACT_DIR, 'ui-ux-visual-status.json');
  fs.writeFileSync(reportPath, JSON.stringify(results, null, 2));

  console.log(`\n=============================================`);
  console.log(`🏁 AUDIT RUN COMPLETE`);
  console.log(`Total Visits: ${results.summary.totalVisits}`);
  console.log(`Clean Visits: ${results.summary.cleanVisits}`);
  console.log(`Overflows: ${results.summary.totalOverflows}`);
  console.log(`Collisions: ${results.summary.totalCollisions}`);
  console.log(`Contrast Violations: ${results.summary.totalContrastViolations}`);
  console.log(`Report written to: ${reportPath}`);
  console.log(`=============================================\n`);
  return results;
}

runAudit()
  .then((results) => {
    const failed = results.routesAudited.filter((r) => r.status !== 'PASS');
    const errored = failed.filter((r) => r.status === 'ERROR');
    if (failed.length === 0) {
      console.log('✔ AUDIT PASS — every visit is clean');
      process.exit(0);
    }
    console.log(
      `✖ AUDIT FAIL — ${failed.length}/${results.routesAudited.length} visit(s) not clean (${errored.length} harness error(s))`
    );
    for (const r of failed) {
      const m = r.metrics ?? {};
      console.log(
        `   - ${r.id}: ${r.status}` +
          (r.status === 'ERROR'
            ? ` (${r.error})`
            : ` overflow=${m.hasHorizontalOverflow} collisions=${m.collisions?.length ?? 0} contrast=${m.contrastViolations?.length ?? 0}`)
      );
    }
    process.exit(errored.length > 0 ? 2 : 1);
  })
  .catch((err) => {
    console.error('[AUDIT FATAL ERROR]', err);
    process.exit(3);
  });
