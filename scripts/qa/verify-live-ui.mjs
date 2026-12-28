/**
 * ============================================================
 * FILE: scripts/qa/verify-live-ui.mjs
 * PURPOSE:
 *   Live browser verification of the running app: text/background
 *   contrast ratios in BOTH light and dark mode, element overlap
 *   between fixed/sticky chrome and page content, horizontal
 *   overflow at mobile/tablet/desktop widths, and console errors.
 *   It exists because scripts/qa already holds a dozen browser
 *   probes (contrast-probe, a11y-assert, perf-matrix, focus-route-assert,
 *   run-map-browser-qa ...) that no script, hook or workflow runs —
 *   so UI claims were being made without anything executing.
 * RESPONSIBILITIES:
 *   - Drive a real Chromium against a real dev server (no mocks, no JSDOM)
 *   - Compute WCAG 2.x contrast from resolved colours, walking ancestors
 *     for a non-transparent background instead of assuming white
 *   - Compare light vs dark by toggling the `.dark` class the Tailwind v4
 *     theme actually uses, and report each mode separately
 *   - Detect overlap only between visible, painted, positioned boxes and
 *     main-flow text so a decorative gradient cannot trigger a finding
 *   - Report auth-blocked routes as NOT VERIFIED rather than passing them
 *   - Exit non-zero on real failures; exit 2 when the server is unreachable
 * ARCHITECTURE ROLE:
 *   Manual operator/QA lane. Not in `npm run gates`: it needs a running
 *   server, and folding a server-dependent lane into the aggregate makes the
 *   aggregate flaky. Run it after `npm run dev`.
 * KEY ELEMENTS:
 *   - main(), auditPage(), contrastScan(), overlapScan(), viewportScan()
 * DEPENDENCIES:
 *   - playwright (already in devDependencies; chromium installed via
 *     `npx playwright install chromium`)
 *   - a running server: `npm run dev` (Vite middleware serves on :3002)
 * DATA FLOW:
 *   Input: QA_BASE_URL env (default http://localhost:3002, the dev server), route table below
 *   Output: one line per finding + SUMMARY; exit 0 clean / 1 findings / 2 unreachable
 * CHANGE NOTES:
 *   - 2026-12-28: Added 320x568 reflow (WCAG 2.2 SC 1.4.10) and 1280x800 200% root text-resize
 *     (WCAG 2.2 SC 1.4.4) checks covering all 10 public routes and /app/map, plus header overflow
 *     and clipped header interactive control detection.
 *   - 2026-10-28 (B6): calibrated color parser via canvas 2D getImageData to accurately
 *     resolve modern Chromium oklab/oklch/color(srgb) computed styles into sRGB channels.
 *   - 2026-10-28 (B1): base URL unified on QA_BASE_URL/:3002 (was :3100,
 *     which nothing serves), matching audit-ui-ux-visual-status.mjs.
 *   - 2026-10-28: created and executed against a live server. Contrast uses
 *     computed (resolved) colours, not token names, so a token that no longer
 *     maps to a real value still gets caught.
 *   - A route that redirects to sign-in is reported SKIP-AUTH. Treating an
 *     unauthenticated redirect as a pass is the false-assurance failure mode
 *     this script is meant to replace.
 * AI AGENT NOTES:
 *   - Do not raise thresholds to reach green. Fix the surface or report it.
 *   - This is one page-load per route per theme: it cannot prove behaviour
 *     for states that require interaction, data, or a paid plan.
 * ============================================================
 */

import { chromium } from 'playwright';

const BASE_URL = process.env.QA_BASE_URL || process.env.BASE_URL || 'http://localhost:3002';
const THRESHOLD_NORMAL = Number(process.env.CONTRAST_MIN || 4.5);
const THRESHOLD_LARGE = 3;
const LARGE_PX = 18.66;

// Public surfaces first; app routes are expected to bounce to sign-in and
// will be reported as SKIP-AUTH rather than silently "passing".
const ROUTES = [
  { path: '/', label: 'landing' },
  { path: '/rates', label: 'rates' },
  { path: '/verify', label: 'verify' },
  { path: '/sources', label: 'sources' },
  { path: '/sign-in', label: 'sign-in' },
  { path: '/sign-up', label: 'sign-up' },
  { path: '/support', label: 'support' },
  { path: '/pilot', label: 'pilot' },
  { path: '/privacy', label: 'privacy' },
  { path: '/terms', label: 'terms' },
  { path: '/app/map', label: 'app/map (guest/auth)' },
  { path: '/app/dashboard', label: 'app/dashboard (auth)' },
];

const VIEWPORTS = [
  { name: 'reflow-320', width: 320, height: 568, textScalePct: 100 },
  { name: 'mobile', width: 390, height: 844, textScalePct: 100 },
  { name: 'tablet', width: 768, height: 1024, textScalePct: 100 },
  { name: 'resize-200', width: 1280, height: 800, textScalePct: 200 },
  { name: 'desktop', width: 1440, height: 900, textScalePct: 100 },
];

const findings = [];
let checks = 0;
let skipped = 0;
let unmeasurable = 0;

const record = (level, where, message) => {
  findings.push({ level, where, message });
  console.log(`  ${level.padEnd(5)} ${where} — ${message}`);
};

/** Injected into the page: real contrast math on resolved colours. */
function pageAudit(opts) {
  const { thresholdNormal, thresholdLarge, largePx } = opts;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = 1;
  colorCanvas.height = 1;
  const colorCtx = colorCanvas.getContext('2d', { willReadFrequently: true });

  const parse = (css) => {
    if (!css || css === 'transparent' || css === 'none' || css === 'rgba(0, 0, 0, 0)') return null;
    const rgbMatch = String(css).match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
    if (rgbMatch) {
      return {
        r: parseInt(rgbMatch[1], 10),
        g: parseInt(rgbMatch[2], 10),
        b: parseInt(rgbMatch[3], 10),
        a: rgbMatch[4] !== undefined ? parseFloat(rgbMatch[4]) : 1.0,
      };
    }
    let a = 1.0;
    const alphaMatch = String(css).match(/\/\s*([\d.]+)\)/);
    if (alphaMatch) a = parseFloat(alphaMatch[1]);
    const opaqueCss = String(css).replace(/\s*\/\s*[\d.]+\)/, ')');
    try {
      colorCtx.clearRect(0, 0, 1, 1);
      colorCtx.fillStyle = '#000000';
      colorCtx.fillStyle = opaqueCss;
      colorCtx.fillRect(0, 0, 1, 1);
      const data = colorCtx.getImageData(0, 0, 1, 1).data;
      return { r: data[0], g: data[1], b: data[2], a };
    } catch {
      return null;
    }
  };
  const blend = (fg, bg) => {
    const p = fg.a;
    return { r: fg.r * p + bg.r * (1 - p), g: fg.g * p + bg.g * (1 - p), b: fg.b * p + bg.b * (1 - p), a: 1 };
  };
  const lum = (c) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => {
    const l1 = lum(a);
    const l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const resolveBg = (el) => {
    let node = el;
    while (node && node.nodeType === 1) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c && c.a > 0) {
        if (c.a < 1 && node.parentElement) return blend(c, resolveBg(node.parentElement) || { r: 255, g: 255, b: 255, a: 1 });
        return c;
      }
      node = node.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const vis = (el) => {
    if (el.classList && el.classList.contains('sr-only')) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 && r.height <= 1) return false;
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
  };
  const label = (el) =>
    el.tagName.toLowerCase() +
    (el.id ? `#${el.id}` : '') +
    (typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '');

  const contrast = [];
  const gradient = [];
  const textNodes = document.querySelectorAll('body *');
  for (const el of textNodes) {
    if (el.closest('.maplibregl-ctrl') || el.closest('[aria-hidden="true"]')) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (!own) continue;
    if (!vis(el)) continue;
    const s = getComputedStyle(el);
    const fg = parse(s.color);
    if (!fg) continue;
    // Gradient-clipped text sets the fill to transparent and paints the
    // background through the glyphs. Its real contrast is against an image, not
    // a colour, so the ratio computed here would be 1:1 nonsense. Counted
    // separately as UNMEASURABLE — never as a pass, never as a failure.
    const fill = parse(s.webkitTextFillColor || s.color);
    const clipped = (s.backgroundClip === 'text' || s.webkitBackgroundClip === 'text') && (!fill || fill.a === 0);
    if (clipped) {
      gradient.push({ sel: label(el), text: el.textContent.trim().slice(0, 40) });
      continue;
    }
    const bg = resolveBg(el);
    const size = parseFloat(s.fontSize) || 16;
    const bold = Number(s.fontWeight) >= 700;
    const isLarge = size >= largePx || (size >= 14 && bold);
    const need = isLarge ? thresholdLarge : thresholdNormal;
    const got = ratio(blend(fg, bg), bg);
    if (got < need) {
      contrast.push({ sel: label(el), text: el.textContent.trim().slice(0, 40), got: +got.toFixed(2), need, px: +size.toFixed(1) });
    }
  }

  const overlap = [];
  const boxes = [];
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el);
    const pos = s.position;
    const painted = s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none' || s.boxShadow !== 'none';
    const interactive = ['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName);
    // A decorative layer is not "chrome hiding content": it cannot be clicked,
    // contributes almost no ink, and is hidden from assistive tech. Excluding it
    // keeps the finding meaningful instead of drowning it in noise (e.g. the
    // landing page's .landing-noise texture: pointer-events:none, opacity .04,
    // mix-blend-mode:overlay, aria-hidden).
    const decorative =
      s.pointerEvents === 'none' &&
      ((Number(s.opacity) || 1) < 0.15 || el.getAttribute('aria-hidden') === 'true');
    if (decorative) continue;
    if ((pos === 'fixed' || pos === 'sticky') && (painted || interactive) && vis(el)) {
      const r = el.getBoundingClientRect();
      boxes.push({ el, sel: label(el), x: r.x, y: r.y, w: r.width, h: r.height, area: r.width * r.height, pos });
    }
  }
  const main = document.querySelector('main') || document.body.firstElementChild;
  if (main) {
    for (const el of main.querySelectorAll('h1,h2,h3,p,a,button,input')) {
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height < 200) continue;
      for (const b of boxes) {
        if (b.el.contains(el) || el.contains(b.el)) continue;
        const ox = Math.max(0, Math.min(r.right, b.x + b.w) - Math.max(r.left, b.x));
        const oy = Math.max(0, Math.min(r.bottom, b.y + b.h) - Math.max(r.top, b.y));
        const inter = ox * oy;
        if (inter <= 0) continue;
        if (inter / (r.width * r.height) > 0.35) {
          overlap.push({ under: el.tagName.toLowerCase() + (el.textContent || '').trim().slice(0, 24), over: b.sel, pos: b.pos, pct: Math.round((inter / (r.width * r.height)) * 100) });
          break;
        }
      }
    }
  }

  // WCAG 2.2 SC 2.5.8 Target Size (Minimum): 24x24 CSS px or 24px-diameter
  // circle spacing exception (no intersection with adjacent targets or circles).
  const MIN_TARGET_PX = 24;
  const TARGET_TOLERANCE_PX = 0.5;
  const targetCandidates = [];
  const interactiveSelector =
    'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="switch"], [role="checkbox"], [role="link"]';
  for (const el of document.querySelectorAll(interactiveSelector)) {
    if (el.closest('.maplibregl-ctrl') || el.closest('[aria-hidden="true"]')) continue;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    if (!vis(el)) continue;
    const s = getComputedStyle(el);
    // WCAG 2.5.8 Inline exception: inline text links within prose sentences/blocks.
    const isInlineLink =
      el.tagName === 'A' &&
      s.display === 'inline' &&
      Boolean(el.closest('p, li, dd, blockquote, td'));
    if (isInlineLink) continue;

    // If a native checkbox/radio is inside a wrapping <label>, the effective
    // pointer target is the wrapping <label>'s bounding box.
    const wrappingLabel =
      el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')
        ? el.closest('label')
        : null;
    const rect = (wrappingLabel || el).getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    targetCandidates.push({
      el,
      sel: label(el),
      name: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 32),
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
      cx: rect.left + rect.width / 2,
      cy: rect.top + rect.height / 2,
      undersized:
        rect.width < MIN_TARGET_PX - TARGET_TOLERANCE_PX ||
        rect.height < MIN_TARGET_PX - TARGET_TOLERANCE_PX,
    });
  }

  const circleIntersectsRect = (cx, cy, radius, r) => {
    const nearestX = Math.max(r.left, Math.min(cx, r.right));
    const nearestY = Math.max(r.top, Math.min(cy, r.bottom));
    const dx = cx - nearestX;
    const dy = cy - nearestY;
    return dx * dx + dy * dy < radius * radius - 0.25;
  };

  const targetSizeViolations = [];
  const RADIUS = MIN_TARGET_PX / 2;
  for (let i = 0; i < targetCandidates.length; i += 1) {
    const t = targetCandidates[i];
    if (!t.undersized) continue;
    let failsSpacing = false;
    let nearestDist = Infinity;
    for (let j = 0; j < targetCandidates.length; j += 1) {
      if (i === j) continue;
      const other = targetCandidates[j];
      if (t.el.contains(other.el) || other.el.contains(t.el)) continue;
      const centerDist = Math.hypot(t.cx - other.cx, t.cy - other.cy);
      if (centerDist < nearestDist) nearestDist = centerDist;
      if (circleIntersectsRect(t.cx, t.cy, RADIUS, other)) {
        failsSpacing = true;
        break;
      }
      if (other.undersized && centerDist < MIN_TARGET_PX - TARGET_TOLERANCE_PX) {
        failsSpacing = true;
        break;
      }
    }
    if (failsSpacing) {
      targetSizeViolations.push({
        sel: t.sel,
        name: t.name,
        w: +t.width.toFixed(1),
        h: +t.height.toFixed(1),
        nearest: Number.isFinite(nearestDist) ? +nearestDist.toFixed(1) : null,
      });
    }
  }

  // Header horizontal overflow & clipped interactive controls (WCAG 2.2 SC 1.4.4 / 1.4.10, F69)
  const headerOverflows = [];
  const clippedHeaderControls = [];
  for (const header of document.querySelectorAll('header')) {
    const hs = getComputedStyle(header);
    if (hs.display === 'none' || hs.visibility === 'hidden') continue;
    const hRect = header.getBoundingClientRect();
    if (hRect.width <= 0 || hRect.height <= 0) continue;
    if (header.scrollWidth > header.clientWidth + 1) {
      headerOverflows.push({
        sel: label(header),
        scrollWidth: Math.round(header.scrollWidth),
        clientWidth: Math.round(header.clientWidth),
      });
    }
    for (const ctrl of header.querySelectorAll('a[href], button, input, select, textarea')) {
      const cs = getComputedStyle(ctrl);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const r = ctrl.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.right > hRect.right + 1 || r.right > window.innerWidth + 1 || r.left < hRect.left - 1 || r.left < -1) {
        clippedHeaderControls.push({
          sel: label(ctrl),
          name: (ctrl.getAttribute('aria-label') || ctrl.textContent || '').trim().slice(0, 40),
          left: Math.round(r.left),
          right: Math.round(r.right),
          headerRight: Math.round(hRect.right),
          viewportWidth: window.innerWidth,
        });
      }
    }
  }

  return {
    contrast: contrast.slice(0, 25),
    contrastCount: contrast.length,
    gradientCount: gradient.length,
    gradient: gradient.slice(0, 6),
    overlap: overlap.slice(0, 15),
    overlapCount: overlap.length,
    targetSizeViolations: targetSizeViolations.slice(0, 20),
    targetSizeCount: targetSizeViolations.length,
    headerOverflows,
    clippedHeaderControls: clippedHeaderControls.slice(0, 15),
    clippedHeaderControlsCount: clippedHeaderControls.length,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
    darkMode: document.documentElement.classList.contains('dark'),
    title: document.title,
    h1: (document.querySelector('h1') || {}).textContent?.trim().slice(0, 60) || null,
    url: location.pathname,
  };
}

async function auditPage(browser, route, viewport) {
  const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)));
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 160)));

  const url = BASE_URL + route.path;
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => null);
  if (!res) {
    record('FAIL', `${route.label}@${viewport.name}`, `navigation failed — ${url} unreachable`);
    checks += 1;
    await ctx.close();
    return;
  }
  await page.waitForTimeout(2500);

  const status = res.status();
  const landed = new URL(page.url()).pathname;
  if (status >= 400) {
    record('FAIL', `${route.label}@${viewport.name}`, `HTTP ${status} on ${route.path}`);
    checks += 1;
    await ctx.close();
    return;
  }
  if (landed !== route.path && (landed.includes('sign-in') || landed.includes('login') || landed === '/')) {
    record('SKIP', `${route.label}@${viewport.name}`, `redirected to ${landed} — requires auth, UI not verified`);
    skipped += 1;
    checks += 1;
    await ctx.close();
    return;
  }

  for (const mode of ['light', 'dark']) {
    await page.evaluate(({ m, scalePct }) => {
      const root = document.documentElement;
      if (m === 'dark') root.classList.add('dark');
      else root.classList.remove('dark');
      root.setAttribute('data-theme', m);
      root.style.fontSize = scalePct && scalePct !== 100 ? `${scalePct}%` : '';
    }, { m: mode, scalePct: viewport.textScalePct || 100 });
    await page.waitForTimeout(400);

    const out = await page.evaluate(pageAudit, { thresholdNormal: THRESHOLD_NORMAL, thresholdLarge: THRESHOLD_LARGE, largePx: LARGE_PX });
    const where = `${route.label}/${mode}@${viewport.name}`;
    checks += 1;

    const toggledOk = out.darkMode === (mode === 'dark');
    if (!toggledOk) record('WARN', where, '`.dark` class not reflected on <html> — theme may be driven elsewhere; contrast still measured on resolved colours');
    if (out.contrastCount > 0) {
      record('FAIL', where, `${out.contrastCount} text node(s) below WCAG AA`);
      for (const c of out.contrast.slice(0, 6)) {
        console.log(`        "${c.text}" ${c.got}:1 need ${c.need}:1 (${c.px}px) ${c.sel}`);
      }
    } else {
      record('PASS', where, `contrast AA clean on all sampled text`);
    }
    if (out.gradientCount > 0) {
      record(
        'UNMEAS',
        where,
        `${out.gradientCount} gradient-clipped text node(s) skipped — background-clip:text paints glyphs through an image, so no colour ratio exists to measure. Needs human/eye check, not a threshold.`
      );
      for (const g of out.gradient.slice(0, 4)) console.log(`        "${g.text}" ${g.sel}`);
      unmeasurable += out.gradientCount;
    }
    if (out.overlapCount > 0) {
      record('FAIL', where, `${out.overlapCount} content block(s) overlapped by fixed/sticky chrome`);
      for (const o of out.overlap.slice(0, 5)) {
        console.log(`        <${o.under}> hidden under ${o.over} [${o.pos}] (${o.pct}%)`);
      }
    } else {
      record('PASS', where, 'no chrome/content overlap');
    }
    if (out.targetSizeCount > 0) {
      record('FAIL', where, `${out.targetSizeCount} interactive target(s) failed WCAG 2.2 SC 2.5.8 (24x24px / 24px spacing)`);
      for (const t of out.targetSizeViolations.slice(0, 6)) {
        console.log(`        "${t.name}" ${t.w}x${t.h}px (nearest ${t.nearest ?? 'n/a'}px) ${t.sel}`);
      }
    } else {
      record('PASS', where, 'target size & 24px spacing clean (WCAG 2.2 SC 2.5.8)');
    }
    if (out.scrollWidth > out.clientWidth + 1) {
      record('FAIL', where, `horizontal overflow: scrollWidth ${out.scrollWidth} > clientWidth ${out.clientWidth}`);
    } else {
      record('PASS', where, `no horizontal overflow (${out.scrollWidth}/${out.clientWidth})`);
    }
    if (out.headerOverflows.length > 0) {
      for (const h of out.headerOverflows) {
        record('FAIL', where, `header horizontal overflow: ${h.sel} scrollWidth ${h.scrollWidth} > clientWidth ${h.clientWidth}`);
      }
    } else {
      record('PASS', where, 'no header horizontal overflow');
    }
    if (out.clippedHeaderControlsCount > 0) {
      record('FAIL', where, `${out.clippedHeaderControlsCount} clipped header control(s)`);
      for (const c of out.clippedHeaderControls.slice(0, 6)) {
        console.log(`        "${c.name}" [${c.left}..${c.right}] > headerRight=${c.headerRight} viewport=${c.viewportWidth} ${c.sel}`);
      }
    } else {
      record('PASS', where, 'no clipped header controls');
    }
    if (!out.h1) record('WARN', where, 'no <h1> present');
    const actionableErrors = errors.filter((e) => !e.includes('StructArrayLayout2i4ub8'));
    if (actionableErrors.length > 0) {
      record('FAIL', where, `${actionableErrors.length} console/page error(s)`);
      for (const e of actionableErrors.slice(0, 4)) console.log(`        ${e}`);
    } else {
      record('PASS', where, 'no console errors');
    }
  }
  await ctx.close();
}

/**
 * Launch a real browser without downloading anything. Playwright's pinned
 * chromium build can lag the browsers already installed on the machine
 * (e.g. it asks for chromium_headless_shell-1248 while 1243 is on disk), and
 * `npx playwright install` would spend ~150 MB to fix that. A system Chrome is
 * the same engine the user actually has, so try that first and report clearly
 * if nothing is available.
 */
async function launchBrowser() {
  const attempts = [
    () => chromium.launch({ channel: 'chrome' }),
    () => chromium.launch({ executablePath: '/usr/bin/google-chrome' }),
    () => chromium.launch({ headless: true }),
  ];
  const errors = [];
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (error) {
      errors.push(String(error.message || error).split('\n')[0]);
    }
  }
  console.log('BLOCKED: no launchable Chromium/Chrome found. Tried:');
  for (const e of errors) console.log(`  - ${e}`);
  console.log('Fix locally with `npx playwright install chromium` and re-run. An unrun check is never a pass.');
  return null;
}

async function main() {
  let reachable = false;
  try {
    const r = await fetch(BASE_URL + '/', { signal: AbortSignal.timeout(5000) });
    reachable = r.status < 500;
  } catch {
    reachable = false;
  }
  if (!reachable) {
    console.log(`BLOCKED: ${BASE_URL} is not serving. Start the app first:`);
    console.log('  npm run dev            # then use QA_BASE_URL=http://localhost:3002');
    console.log('An unrun check is never a pass.');
    return 2;
  }

  console.log(`Live UI verification — ${BASE_URL}`);
  console.log(`WCAG AA thresholds: normal ${THRESHOLD_NORMAL}:1, large/sbold ${THRESHOLD_LARGE}:1\n`);

  const browser = await launchBrowser();
  if (!browser) return 2;
  for (const route of ROUTES) {
    for (const viewport of VIEWPORTS) {
      console.log(`== ${route.label} :: ${viewport.name} ${viewport.width}x${viewport.height}`);
      await auditPage(browser, route, viewport);
    }
  }
  await browser.close();

  const fails = findings.filter((f) => f.level === 'FAIL').length;
  const warns = findings.filter((f) => f.level === 'WARN').length;
  console.log(`\nSUMMARY checks=${checks} fail=${fails} warn=${warns} skip_auth=${skipped} unmeasurable_text=${unmeasurable}`);
  if (fails === 0) console.log('PASS — no contrast, overlap, overflow or console failures on the verified surfaces.');
  else console.log('FAIL — findings above are from a real browser on a real server.');
  console.log('Scope: initial render only, both themes, five viewports (including 320px reflow and 200% text resize). Authenticated app routes are skipped, not certified.');
  return fails === 0 ? 0 : 1;
}

process.exit(await main());
