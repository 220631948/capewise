/**
 * ============================================================
 * FILE: scripts/qa/probe-workspace-anatomy.mjs
 * PURPOSE:
 *   Diagnostic probe that reports the real geometry of the map workspace:
 *   the three react-resizable-panels regions, the published safe-area CSS
 *   variables, and every large fixed-position element on screen. It exists to
 *   answer "who actually owns this horizontal space?" when floating controls
 *   render at an x offset that the safe-area contract cannot explain.
 *
 * RESPONSIBILITIES:
 *   - Boot MapPage with onboarding/tour storage keys pre-seeded
 *   - Report bounding boxes for left-discovery / map-viewport / detail-drawer
 *   - Report the computed --map-safe-* / --dock-* custom properties
 *   - List fixed/absolute elements wider than 300px with their class hints
 *   - Optionally attempt to open the right drawer via a supported user path
 *
 * ARCHITECTURE ROLE:
 *   QA/observation only. Lives under scripts/qa and is not part of the app
 *   bundle. Consumes the running dev server; writes nothing to src/.
 *
 * KEY ELEMENTS:
 *   - collectAnatomy(page)
 *   - openDrawer(page)  (best-effort parcel selection for S2-style states)
 *
 * DEPENDENCIES:
 *   - playwright chromium (resolved from the project node_modules)
 *
 * DATA FLOW:
 *   Input:  CLI flags --url, --try-open, --viewport=WxH.
 *   Output: a compact JSON-ish report on stdout.
 *
 * CHANGE NOTES:
 *   - Storage keys must be seeded before navigation or the boot tour covers
 *     the workspace and every measurement is meaningless.
 *   - The drawer-open attempt deliberately tries several click points because
 *     parcel density varies with zoom; it reports which point worked.
 *
 * AI AGENT NOTES:
 *   - This script must never modify app state beyond user-reachable clicks.
 *   - Do not add production test hooks to src/ to satisfy this probe.
 * ============================================================
 */
import { chromium } from '@playwright/test';

const argv = process.argv.slice(2).reduce((acc, a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  acc[k] = v ?? true;
  return acc;
}, {});

const URL_PATH = argv.url || 'http://localhost:3000/app/map';
const [VW, VH] = (argv.viewport || '1920x1080').split('x').map(Number);

async function collectAnatomy(page) {
  return page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const root = document.getElementById('app-root-container');
    const cs = root ? getComputedStyle(root) : null;
    const vars = {};
    for (const name of [
      '--map-safe-top', '--map-safe-right', '--map-safe-bottom', '--map-safe-left',
      '--map-safe-width', '--map-safe-height', '--dock-left-width', '--dock-right-width',
      '--map-control-rail', '--map-scale-rail',
    ]) {
      vars[name] = cs ? cs.getPropertyValue(name).trim() : null;
    }
    const big = [];
    for (const el of document.querySelectorAll('body *')) {
      const s = getComputedStyle(el);
      if (s.position !== 'fixed' && s.position !== 'absolute') continue;
      if (s.display === 'none' || s.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 300 || r.height < 200) continue;
      if (r.width * r.height > innerWidth * innerHeight * 0.92) continue;
      big.push({
        tag: el.tagName.toLowerCase(),
        cls: (typeof el.className === 'string' ? el.className : '').slice(0, 70),
        pos: s.position,
        z: s.zIndex,
        pe: s.pointerEvents,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      });
    }
    return {
      viewport: { w: innerWidth, h: innerHeight },
      panels: {
        'left-discovery': rect('#left-discovery'),
        'map-viewport': rect('#map-viewport'),
        'detail-drawer': rect('#detail-drawer'),
      },
      canvas: rect('.maplibregl-canvas-container'),
      vars,
      big,
    };
  });
}

/** Best-effort parcel selection: zoom in, then scan click points until the drawer opens. */
async function openDrawer(page) {
  const opened = async () =>
    page.evaluate(() => {
      const el = document.querySelector('#detail-drawer');
      if (!el) return false;
      return el.getBoundingClientRect().width > 60;
    });
  if (await opened()) return { ok: true, via: 'already' };

  const canvas = await page.evaluate(() => {
    const el = document.querySelector('#map-viewport') || document.querySelector('.maplibregl-canvas-container');
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });

  const attempts = [];
  for (const fy of [0.45, 0.55, 0.35, 0.65]) {
    for (const fx of [0.5, 0.4, 0.6, 0.45, 0.55]) {
      const x = Math.round(canvas.x + canvas.w * fx);
      const y = Math.round(canvas.y + canvas.h * fy);
      await page.mouse.click(x, y);
      await page.waitForTimeout(1200);
      const ok = await opened();
      attempts.push({ x, y, ok });
      if (ok) return { ok: true, via: `click ${x},${y}`, attempts: attempts.length };
    }
  }
  return { ok: false, via: 'none', tried: attempts.length, last: attempts.slice(-3) };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: VW, height: VH } });
await ctx.addInitScript(() => {
  localStorage.setItem('capewise_onboarding_completed', 'true');
  localStorage.setItem('capewise_tour_completed', 'true');
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 120)));
await page.goto(URL_PATH, { waitUntil: 'networkidle', timeout: 60000 }).catch((e) => errors.push('goto:' + e.message.slice(0, 80)));
await page.waitForTimeout(4000);

const before = await collectAnatomy(page);
let open = null;
if (argv['try-open']) open = await openDrawer(page);
const after = argv['try-open'] ? await collectAnatomy(page) : null;

console.log(JSON.stringify({ url: URL_PATH, viewport: `${VW}x${VH}`, before, open, after, errors }, null, 1));
await browser.close();
