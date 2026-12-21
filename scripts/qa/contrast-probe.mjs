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
 *   - 2026-10-13 (LPD-013): added a translucent-background compositing pass after the
 *     axe run. axe color-contrast reads one computed background and is blind to
 *     `bg-surface-900/60`-over-shell layering; this pass walks the ancestor chain,
 *     composites translucent flat layers, and reports sub-threshold text as
 *     TRANSLUCENT-FAIL (deduped against axe's own nodes). Gradients/images stay
 *     UNMEASURED and are reported, never passed. Exit code counts axe violations
 *     plus resolvable axe-missed failures.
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
  for (const p of [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const BASE = (process.env.BASE_URL || arg('base', 'http://localhost:4179')).replace(/\/$/, '');
const ROUTES = arg('routes', '/sign-up,/sources')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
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
    console.error(
      `ERROR: cannot launch a browser (${EXECUTABLE || 'playwright bundled chromium'}). ` +
        `Install one with \`npx playwright install chromium\` or pass --executablePath. Detail: ${e.message.split('\n')[0]}`
    );
    process.exit(2);
  }
}

async function probeRoute(browser, route) {
  const ctx = await browser.newContext({ viewport: VIEWPORTS[VP] });
  const page = await ctx.newPage();
  if (THEME) {
    await page.addInitScript((t) => {
      try {
        localStorage.setItem('vite-ui-theme', t);
      } catch {
        /* storage disabled: theme stays default */
      }
    }, THEME);
  }
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  let violations = [];
  try {
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(SETTLE_MS);
    const res = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
    violations = res.violations.flatMap((v) => v.nodes || []);
    for (const n of violations) {
      const d = n.any?.[0]?.data || {};
      // axe-core 4.13 keys: expectedContrastRatio ("4.5:1"), not a threshold field;
      // the node label lives on n.html, not in the check data.
      console.log(
        route,
        '|',
        String(n.target).slice(0, 46),
        '| ratio',
        d.contrastRatio,
        'need',
        d.expectedContrastRatio,
        '| fg',
        d.fgColor,
        'bg',
        d.bgColor,
        '|',
        d.fontSize,
        d.fontWeight,
        '|',
        String(n.html || '')
          .replace(/\s+/g, ' ')
          .slice(0, 40)
      );
    }
    // Translucent-background compositing pass (LPD-013, 2026-10-13). axe's
    // color-contrast check reads a single computed background and is blind to
    // the landing's dominant pattern — `bg-surface-900/60`-style translucent
    // cards layered over the dark-editorial shell. This pass walks the
    // ancestor chain in-page, composites every translucent flat layer over the
    // first opaque one, and reports sub-threshold text axe missed. Gradients,
    // images and blend modes stay UNMEASURED (reported, never passed) — a
    // diagnostic that silently skips a class of nodes must say so, not fail
    // open. Exit code counts only resolvable flat-colour failures axe missed.
    const axeSeen = new Set(
      violations.map((n) =>
        String(n.html || '')
          .replace(/\s+/g, ' ')
          .slice(0, 60)
      )
    );
    const translucent = await page.evaluate(() => {
      const parse = (c) => {
        const m = c.match(/rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[, /]+([\d.]+))?\)/);
        return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
      };
      const blend = (top, bottom) => ({
        r: Math.round(top.r * top.a + bottom.r * (1 - top.a)),
        g: Math.round(top.g * top.a + bottom.g * (1 - top.a)),
        b: Math.round(top.b * top.a + bottom.b * (1 - top.a)),
        a: 1,
      });
      const lum = ({ r, g, b }) => {
        const f = (v) => {
          v /= 255;
          return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const ratio = (a, b) => {
        const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (l1 + 0.05) / (l2 + 0.05);
      };
      const rgb = (c) => `rgb(${c.r} ${c.g} ${c.b})`;
      const out = { fail: [], unmeasured: 0 };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      const seen = new Set();
      while (walker.nextNode()) {
        const el = walker.currentNode;
        const text = [...el.childNodes]
          .filter((n) => n.nodeType === 3)
          .map((n) => n.textContent.trim())
          .join('');
        if (!text || seen.has(el)) continue;
        seen.add(el);
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
        // Collect the background stack upward: every translucent flat layer,
        // stopping at the first opaque one (it is the compositing base).
        const stack = [];
        let base = null;
        let node = el;
        while (node && node !== document.documentElement) {
          const s = getComputedStyle(node);
          const bg = parse(s.backgroundColor);
          const bgImage = s.backgroundImage;
          if (bgImage && bgImage !== 'none') {
            base = { unresolvable: true };
            break;
          }
          if (bg && bg.a > 0) {
            if (bg.a >= 1) {
              base = bg;
              break;
            }
            stack.push(bg);
          }
          node = node.parentElement;
        }
        if (base === null) continue; // page background undefined: skip, axe still ran
        if (base.unresolvable) {
          out.unmeasured += 1;
          continue;
        }
        let composed = base;
        for (let i = stack.length - 1; i >= 0; i--) composed = blend(stack[i], composed);
        const fg = parse(cs.color);
        if (!fg || fg.a === 0) continue;
        const px = parseFloat(cs.fontSize);
        const weight = parseInt(cs.fontWeight, 10) || 400;
        const large = px >= 24 || (px >= 18.66 && weight >= 700);
        const need = large ? 3 : 4.5;
        const r = ratio(fg, composed);
        if (r < need) {
          out.fail.push({
            tag:
              el.tagName.toLowerCase() +
              (el.className && typeof el.className === 'string'
                ? '.' + el.className.split(/\s+/).slice(0, 3).join('.')
                : ''),
            text: text.slice(0, 40),
            fg: rgb(fg),
            bg: rgb(composed),
            ratio: Math.round(r * 100) / 100,
            need,
          });
        }
      }
      return out;
    });
    for (const f of translucent.fail) {
      const sig = `${f.tag} ${f.text}`;
      if ([...axeSeen].some((h) => h.includes(f.text.slice(0, 25)))) continue; // axe already flagged this node
      console.log(
        route,
        `| TRANSLUCENT-FAIL | ${f.tag} | ratio ${f.ratio} need ${f.need} | fg ${f.fg} bg(composed) ${f.bg} | "${f.text}" | axe-miss`
      );
      violations.push({
        any: [
          {
            data: {
              contrastRatio: f.ratio,
              expectedContrastRatio: `${f.need}:1`,
              fgColor: f.fg,
              bgColor: f.bg + ' (composed)',
              fontSize: 'translucent-pass',
            },
          },
        ],
        html: sig,
      });
    }
    if (translucent.unmeasured)
      console.log(
        route,
        `| ${translucent.unmeasured} text node(s) over gradients/images: UNMEASURED by this probe`
      );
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
  console.log(
    total ? `FAIL: ${total} color-contrast node(s) remain` : 'PASS: no color-contrast violations'
  );
  process.exit(total ? 1 : 0);
}

await main();
