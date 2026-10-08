#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/contrast-probe.mjs
 * PURPOSE:   Focused color-contrast diagnostic across a small route list.
 *   a11y-assert.mjs is the fail-closed gate; this probe exists for the quick
 *   iterate loop: one command, several routes, per-node ratio/fg/bg detail on
 *   stdout instead of a JSON artifact to dig through.
 * RESPONSIBILITIES:
 *   - Load each route at a chosen viewport, settle, run axe color-contrast only.
 *   - Print per-node ratio, threshold, fg/bg colours and font size/weight.
 *   - Exit 1 when any contrast violation remains, 0 when clean, 2 on tooling error.
 * ARCHITECTURE ROLE: QA diagnostic under scripts/qa/, peer of axe-diag.mjs;
 *   a11y-assert.mjs remains the regression gate — this script proves nothing
 *   about WCAG conformance on its own.
 * KEY ELEMENTS:       systemChrome(), probeRoute(), main()
 * DEPENDENCIES:       @playwright/test (devDep), @axe-core/playwright (devDep),
 *   node:fs. No new packages.
 * DATA FLOW: Input: --base (or BASE_URL) --routes --viewport --settle [--theme light|dark]
 *            Output: stdout per-node detail, process exit code.
 * CHANGE NOTES:
 *   - Imported from a one-off /tmp probe (2026-10-07) and adapted: system-Chrome
 *     discovery instead of a hardcoded /usr/bin/google-chrome, AxeBuilder
 *     instead of raw axe.min.js injection, configurable base/routes/viewport.
 *   - `--theme` added 2026-10-07: without it the probe measures whichever theme the
 *     app mounts from the host prefers-color-scheme, and the corpus shows
 *     color-contrast is THEME-dependent, not viewport-dependent (every
 *     a11y-*-light.json run = 0 nodes, every a11y-*-dark.json run = 2-104). A probe
 *     that cannot pin the theme cannot attribute a result to anything.
 *   - Reporting keys corrected against axe-core 4.13: expectedContrastRatio
 *     (was a non-existent colorContrastThreshold) and n.html for the label.
 * AI AGENT NOTES:
 *   - Diagnostic, not a conformance statement; never quote its output as one.
 *   - The authoritative gate is a11y-assert.mjs with --forbid color-contrast.
 * ============================================================
 */
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}

/**
 * Playwright's bundled chromium may not match the installed build on this host
 * (see a11y-assert.mjs). Driving system Chrome keeps evidence comparable with
 * perf-matrix.mjs, which audits through chrome-launcher on the same binary.
 */
function systemChrome() {
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const BASE = (process.env.BASE_URL || arg('base', 'http://localhost:4179')).replace(/\/$/, '');
const ROUTES = arg('routes', '/sign-up,/sources').split(',').map((s) => s.trim()).filter(Boolean);
const SETTLE_MS = Number(arg('settle', 3500));
const VIEWPORTS = {
  mobile: { width: 412, height: 915 },
  desktop: { width: 1350, height: 900 },
};
const VP = arg('viewport', 'mobile');
if (!VIEWPORTS[VP]) {
  console.error(`ERROR: unknown --viewport "${VP}" (mobile|desktop)`);
  process.exit(2);
}
const THEME = arg('theme', '');
if (THEME && !['light', 'dark'].includes(THEME)) {
  console.error(`ERROR: --theme must be "light" or "dark" (got "${THEME}").`);
  process.exit(2);
}
const EXECUTABLE = arg('executablePath', '') || process.env.QA_CHROME_PATH || systemChrome();

async function launchBrowser() {
  try {
    return await chromium.launch({
      executablePath: EXECUTABLE || undefined,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
  } catch (e) {
    console.error(`ERROR: cannot launch a browser (${EXECUTABLE || 'playwright bundled chromium'}). ` +
      `Install one with \`npx playwright install chromium\` or pass --executablePath. Detail: ${e.message.split('\n')[0]}`);
    process.exit(2);
  }
}

async function probeRoute(browser, route) {
  const ctx = await browser.newContext({ viewport: VIEWPORTS[VP] });
  const page = await ctx.newPage();
  if (THEME) {
    await page.addInitScript((t) => {
      try { localStorage.setItem('vite-ui-theme', t); } catch { /* storage disabled: theme stays default */ }
    }, THEME);
  }
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  let violations = [];
  try {
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(SETTLE_MS);
    const res = await new AxeBuilder({ page })
      .withRules(['color-contrast'])
      .analyze();
    violations = res.violations.flatMap((v) => v.nodes || []);
    for (const n of violations) {
      const d = n.any?.[0]?.data || {};
      // axe-core 4.13 keys: expectedContrastRatio ("4.5:1"), not a threshold field;
      // the node label lives on n.html, not in the check data.
      console.log(route, '|', String(n.target).slice(0, 46),
        '| ratio', d.contrastRatio, 'need', d.expectedContrastRatio,
        '| fg', d.fgColor, 'bg', d.bgColor,
        '|', d.fontSize, d.fontWeight,
        '|', String(n.html || '').replace(/\s+/g, ' ').slice(0, 40));
    }
    if (errs.length) console.log(route, 'PAGEERRORS', errs.join(';').slice(0, 150));
    console.log(`${route} [${VP}]: ${violations.length} contrast-violating node(s)`);
    return violations.length;
  } finally {
    await ctx.close();
  }
}

async function main() {
  // Unreachable target is never evidence of zero violations (a11y-assert.mjs convention).
  try {
    await fetch(BASE + ROUTES[0], { method: 'GET' });
  } catch (e) {
    console.error(`ERROR: ${BASE} is not reachable (${e.message}). Start a preview server first.`);
    process.exit(2);
  }
  const browser = await launchBrowser();
  let total = 0;
  try {
    for (const route of ROUTES) total += await probeRoute(browser, route);
  } finally {
    await browser.close();
  }
  console.log(total ? `FAIL: ${total} color-contrast node(s) remain` : 'PASS: no color-contrast violations');
  process.exit(total ? 1 : 0);
}

await main();
