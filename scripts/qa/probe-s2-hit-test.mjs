/**
 * ============================================================
 * FILE: scripts/qa/probe-s2-hit-test.mjs
 * PURPOSE:
 *   Answers two questions the composition probe cannot: after the Spatial
 *   Action HUD was moved into the workspace's bottom-center zone, is it still
 *   actually clickable, and does the right detail dock reserve real layout
 *   width when it opens? Both are acceptance criteria for the S2 state
 *   (INV-07 drawer-as-dock, 7A.8 pointer hierarchy) and both would be silently
 *   broken by a pointer-events or panel-mounting regression.
 *
 * RESPONSIBILITIES:
 *   - Boot MapPage the same way the working probes do (domcontentloaded + waits)
 *   - Drive a parcel selection until the drawer renders real content
 *   - Report [data-panel-id] rects, so dock occupancy is measured not assumed
 *   - Hit-test the HUD's own buttons with document.elementFromPoint
 *   - Report whether the HUD box intersects the dock box at all
 *
 * ARCHITECTURE ROLE:
 *   QA instrumentation under scripts/qa. Reads the live dev server only and
 *   writes one JSON artifact; it never patches application code.
 *
 * KEY ELEMENTS:
 *   - hudFacts(page)
 *   - main flow
 *
 * DEPENDENCIES:
 *   - @playwright/test (chromium, channel: 'chrome')
 *
 * DATA FLOW:
 *   Input:  --viewport=WxH, BASE_URL.
 *   Output: artifacts/composition/s2-hit-test.json plus a stdout digest.
 *
 * CHANGE NOTES:
 *   - elementFromPoint is the only trustworthy pointer-events test here: the
 *     composition probe labels surfaces by text, so a zone wrapper and its
 *     child HUD can be confused for one another.
 *   - The dock is detected by the presence of the detail-drawer panel plus
 *     drawer content text, never by width alone, because an unmounted dock has
 *     no panel at all.
 *
 * AI AGENT NOTES:
 *   - Clicks only: no store poking, no injected globals.
 *   - A null #map-canvas is a boot failure, not an empty workspace.
 *   - Report hit results as element descriptors, never as a bare boolean.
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

const hudFacts = (page) =>
  page.evaluate(() => {
    const panels = [...document.querySelectorAll('[data-panel-id]')].map((e) => {
      const r = e.getBoundingClientRect();
      return { id: e.getAttribute('data-panel-id'), x: Math.round(r.x), w: Math.round(r.width) };
    });
    const hud = document.querySelector('[aria-label="Spatial Parcel Action HUD"]');
    const zone = document.querySelector('[data-overlay-zone="bottom-center"]');
    const drawer = document.querySelector('[data-panel-id="detail-drawer"]');

    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const hitAt = (x, y) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return null;
      const tag = el.tagName.toLowerCase();
      const label =
        el.getAttribute('aria-label') ||
        el.closest('[role="toolbar"]')?.getAttribute('aria-label') ||
        null;
      return `${tag}${label ? `[${label}]` : ''}.${el.className ? String(el.className).split(' ')[0] : ''}`;
    };

    const hb = box(hud);
    // Hit-test the toolbar's own interactive children, left to right.
    const buttons = hud ? [...hud.querySelectorAll('button')].map((b) => box(b)) : [];
    const hits = buttons
      .filter((b) => b && b.w > 8 && b.h > 8)
      .slice(0, 6)
      .map((b) => ({ at: `${b.x + Math.round(b.w / 2)},${b.y + Math.round(b.h / 2)}`, hit: hitAt(b.x + Math.round(b.w / 2), b.y + Math.round(b.h / 2)) }));

    const db = box(drawer);
    const overlapsDrawer =
      hb && db ? hb.x < db.x + db.w && hb.x + hb.w > db.x && hb.y < db.y + db.h && hb.y + hb.h > db.y : null;

    return {
      panels,
      drawerPresent: Boolean(drawer),
      hudBox: hb,
      zoneBox: box(zone),
      hudPointerEvents: hud ? getComputedStyle(hud).pointerEvents : null,
      zonePointerEvents: zone ? getComputedStyle(zone).pointerEvents : null,
      buttonCount: buttons.length,
      hits,
      overlapsDrawer,
      canvas: box(document.getElementById('map-canvas')),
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

const s0 = await hudFacts(page);

// Drive a selection the way the composition probe does: zoom in, then sweep.
const box = s0.canvas;
let drawerOpen = false;
if (box) {
  const zoomIn = page.getByRole('button', { name: /zoom in/i }).first();
  for (let i = 0; i < 5; i++) {
    try {
      await zoomIn.click({ timeout: 1200 });
      await wait(700);
    } catch {
      break;
    }
  }
  outer: for (const fy of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    for (const fx of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      await page.mouse.click(Math.round(box.x + box.w * fx), Math.round(box.y + box.h * fy));
      await wait(1500);
      const snap = await hudFacts(page);
      const drawerText = await page.evaluate(() => {
        const d = document.querySelector('[data-panel-id="detail-drawer"]');
        return d ? (d.innerText || '').replace(/\s+/g, ' ').slice(0, 60) : '';
      });
      if (snap.drawerPresent && /ERF|Property Intelligence|Overview/i.test(drawerText)) {
        drawerOpen = true;
        console.log('drawer opened at fx', fx, 'fy', fy, '|', drawerText);
        break outer;
      }
    }
  }
}
await wait(1500);
const s2 = await hudFacts(page);

const out = { viewport: `${VW}x${VH}`, drawerOpen, errors, s0, s2 };
mkdirSync(resolve('artifacts/composition'), { recursive: true });
writeFileSync(resolve('artifacts/composition/s2-hit-test.json'), JSON.stringify(out, null, 2));

const fmt = (s) =>
  `panels=${JSON.stringify(s.panels)} drawer=${s.drawerPresent} hud=${JSON.stringify(s.hudBox)} hudPE=${s.hudPointerEvents} zonePE=${s.zonePointerEvents} buttons=${s.buttonCount} overlapsDrawer=${s.overlapsDrawer}`;
console.log('S0', fmt(s0));
console.log('S2', fmt(s2));
console.log('S2 hits', JSON.stringify(s2.hits));
console.log('drawerOpen', drawerOpen, 'errors', errors.slice(0, 3));
await browser.close();
