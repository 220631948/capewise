/**
 * ============================================================
 * FILE: scripts/qa/probe-right-region.mjs
 * PURPOSE:
 *   Observes the right-hand side of the map workspace to answer two questions
 *   the composition probe cannot: what element actually occupies the region
 *   right of the map canvas, and what changes in the DOM when a parcel is
 *   selected. The answer decides how a QA driver can tell "detail drawer open"
 *   apart from "detail dock reserved but empty".
 *
 * RESPONSIBILITIES:
 *   - Boot MapPage exactly like the composition probe (domcontentloaded + waits)
 *   - Enumerate [data-panel-id] panels with rects
 *   - Dump visible elements whose box sits right of the map canvas
 *   - Run a zoom-then-click selection attempt and diff the region
 *
 * ARCHITECTURE ROLE:
 *   QA instrumentation under scripts/qa. Reads the live dev server only and
 *   writes a single JSON artifact; it never patches application code.
 *
 * KEY ELEMENTS:
 *   - collect(page)
 *   - main flow
 *
 * DEPENDENCIES:
 *   - @playwright/test (chromium, channel: 'chrome')
 *
 * DATA FLOW:
 *   Input:  --viewport=WxH, BASE_URL.
 *   Output: artifacts/composition/right-region.json plus a stdout digest.
 *
 * CHANGE NOTES:
 *   - Boot must mirror map-workspace-composition.mjs: networkidle never settles
 *     because the app keeps live connections open, so a goto on it times out and
 *     every measurement then reads an unmounted page.
 *   - The diff is tag+class+first-text based, so it survives a re-render.
 *
 * AI AGENT NOTES:
 *   - Clicks are the only interaction: no store poking, no injected globals.
 *   - Treat a null #map-canvas as a boot failure, not as an empty region.
 * ============================================================
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2).reduce((acc, a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  acc[k] = v ?? true;
  return acc;
}, {});
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const [VW, VH] = (argv.viewport || '1920x1080').split('x').map(Number);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const collect = (page) =>
  page.evaluate(() => {
    const panels = [...document.querySelectorAll('[data-panel-id]')].map((e) => {
      const r = e.getBoundingClientRect();
      return {
        dp: e.getAttribute('data-panel-id'),
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });
    const canvasEl = document.getElementById('map-canvas');
    const cr = canvasEl ? canvasEl.getBoundingClientRect() : null;
    const canvas = cr ? { x: Math.round(cr.x), y: Math.round(cr.y), w: Math.round(cr.width), h: Math.round(cr.height) } : null;
    const rightEdge = canvas ? canvas.x + canvas.w : innerWidth;
    const right = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 24) continue;
      if (r.x < rightEdge - 40) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const txt = (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (!txt) continue;
      right.push({
        tag: el.tagName.toLowerCase(),
        cls: (typeof el.className === 'string' ? el.className : '').slice(0, 60),
        pos: cs.position,
        w: Math.round(r.width),
        h: Math.round(r.height),
        x: Math.round(r.x),
        txt,
      });
    }
    return {
      panels,
      canvas,
      rightCount: right.length,
      right: right.slice(0, 40),
      overlayTags: [...document.querySelectorAll('[data-overlay-id]')].map((e) => e.getAttribute('data-overlay-id')),
    };
  });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: VW, height: VH } });
await ctx.addInitScript(() => {
  localStorage.setItem('capewise_onboarding_completed', 'true');
  localStorage.setItem('capewise_tour_completed', 'true');
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 140)));
await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
try {
  await page.waitForSelector('#map-canvas', { timeout: 25000 });
} catch {
  console.log('#map-canvas never appeared — boot failure');
}
await wait(4500);

const before = await collect(page);
const box = before.canvas;
let clicks = 0;
if (box) {
  const zoomIn = page.getByRole('button', { name: /zoom in/i }).first();
  for (let i = 0; i < 4; i++) {
    try {
      await zoomIn.click({ timeout: 1200 });
      await wait(700);
    } catch {
      break;
    }
  }
  for (const fy of [0.5, 0.4, 0.6]) {
    for (const fx of [0.5, 0.4, 0.6]) {
      await page.mouse.click(Math.round(box.x + box.w * fx), Math.round(box.y + box.h * fy));
      clicks++;
      await wait(1600);
    }
  }
}
await wait(1500);
const after = await collect(page);

const out = { viewport: `${VW}x${VH}`, clicks, errors, before, after };
mkdirSync(resolve('artifacts/composition'), { recursive: true });
writeFileSync(resolve('artifacts/composition/right-region.json'), JSON.stringify(out, null, 2));
console.log('canvas', JSON.stringify(after.canvas));
console.log('panels', JSON.stringify(after.panels));
console.log('overlayTags', JSON.stringify(after.overlayTags));
console.log('rightCount', before.rightCount, '->', after.rightCount);
console.log('BEFORE right:');
for (const r of before.right.slice(0, 10)) console.log('  ', r.w + 'x' + r.h, '@' + r.x, r.pos, r.tag, '|' + r.txt);
console.log('AFTER right:');
for (const r of after.right.slice(0, 14)) console.log('  ', r.w + 'x' + r.h, '@' + r.x, r.pos, r.tag, '|' + r.txt);
console.log('errors', errors.slice(0, 3));
await browser.close();
