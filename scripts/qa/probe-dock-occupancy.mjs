/**
 * ============================================================
 * FILE: scripts/qa/probe-dock-occupancy.mjs
 * PURPOSE:
 *   Answers one question with runtime evidence: does the right detail dock ever
 *   collapse? The workspace layer has a controlled isDetailOpen -> collapse()
 *   sync and the app boots with the drawer closed, yet the panel measures 537px
 *   wide, so either collapse never runs or something restores it. Reading the
 *   layout the panel group persisted is what distinguishes those two cases.
 *
 * RESPONSIBILITIES:
 *   - Boot MapPage exactly like the composition probe (domcontentloaded + waits)
 *   - Report each [data-panel-id] rect plus its own attributes and inline style
 *   - Report the persisted autoSaveId layout from cookie and localStorage
 *   - Report whether the detail dock actually contains drawer content
 *
 * ARCHITECTURE ROLE:
 *   QA instrumentation under scripts/qa. Reads the live dev server only; it
 *   never patches application code and writes one JSON artifact.
 *
 * KEY ELEMENTS:
 *   - snapshot(page)
 *   - main flow
 *
 * DEPENDENCIES:
 *   - @playwright/test (chromium, channel: 'chrome')
 *
 * DATA FLOW:
 *   Input:  --viewport=WxH, BASE_URL.
 *   Output: artifacts/composition/dock-occupancy.json plus a stdout digest.
 *
 * CHANGE NOTES:
 *   - 2026-10-02 (storage-key fix): the layout is persisted under the namespaced key
 *     `react-resizable-panels:map-workbench-3panel-v1` (react-resizable-panels v2.1.7
 *     prefixes autoSaveId). The probe previously read the bare `map-workbench-3panel-v1`,
 *     which never exists, so cookieLayout/localStorageLayout always reported null — a
 *     misleading empty layout. STORAGE_KEY now matches what the app actually writes.
 *   - The cookie value is URL-encoded JSON, so it is decoded before comparison;
 *     cookie wins over localStorage at runtime because the storage adapter reads
 *     it first.
 *   - A drawer with no selection still renders a shell, so content presence is
 *     tested by text, not by panel width.
 *   - The keyboard phase drives collapse through react-resizable-panels' own
 *     separator affordance, which separates a library/constraint failure from a
 *     failure in the app's imperative isDetailOpen -> collapse() sync.
 *
 * AI AGENT NOTES:
 *   - Boot must mirror map-workspace-composition.mjs: networkidle never settles
 *     because the app keeps live connections open.
 *   - Do not treat a missing #map-canvas as an empty dock; it is a boot failure.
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
const GROUP_ID = 'map-workbench-3panel-v1';
// The app persists through react-resizable-panels v2.1.7, whose storage adapter is
// called with the namespaced key `react-resizable-panels:${autoSaveId}` (verified against
// the live dev server: otherStorageKeys returns exactly this). Reading the bare GROUP_ID
// always returned null and made the probe report an empty layout.
const STORAGE_KEY = `react-resizable-panels:${GROUP_ID}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const snapshot = (page, groupId) =>
  page.evaluate((gid) => {
    const panels = [...document.querySelectorAll('[data-panel-id]')].map((el) => {
      const r = el.getBoundingClientRect();
      const attrs = {};
      for (const a of el.attributes) attrs[a.name] = a.value;
      return {
        id: el.getAttribute('data-panel-id'),
        x: Math.round(r.x),
        w: Math.round(r.width),
        styleFlexGrow: el.style.flexGrow,
        styleFlexBasis: el.style.flexBasis,
        attrs,
        textLen: (el.innerText || '').trim().length,
      };
    });
    const canvasEl = document.getElementById('map-canvas');
    const cr = canvasEl ? canvasEl.getBoundingClientRect() : null;
    const cookieRaw = document.cookie
      .split('; ')
      .find((c) => c.startsWith(`${encodeURIComponent(gid)}=`));
    return {
      viewport: { w: innerWidth, h: innerHeight },
      canvas: cr ? { x: Math.round(cr.x), w: Math.round(cr.width) } : null,
      panels,
      cookieLayout: cookieRaw ? decodeURIComponent(cookieRaw.split('=').slice(1).join('=')) : null,
      localStorageLayout: window.localStorage.getItem(gid),
      otherStorageKeys: Object.keys(window.localStorage).filter((k) => /panel|layout|workbench|workspace/i.test(k)),
    };
  }, groupId);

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
await wait(700);

// Sample the dock immediately after the canvas exists, then on a delay. A dock that
// starts at grow=0 and ends at grow=28 was collapsed by the workspace sync and then
// re-expanded by something else; a dock at 28 from the first sample means the sync
// never collapsed it at all. The two cases need different fixes.
const startedAt = Date.now();
const early = [];
while (Date.now() - startedAt < 6000) {
  const s = await snapshot(page, STORAGE_KEY);
  early.push({
    atMs: Date.now() - startedAt,
    detail: s.panels.find((p) => p.id === 'detail-drawer')?.styleFlexGrow ?? null,
    map: s.panels.find((p) => p.id === 'map-viewport')?.styleFlexGrow ?? null,
  });
  await wait(500);
}

const t0 = await snapshot(page, STORAGE_KEY);
await wait(3000);
const t1 = await snapshot(page, STORAGE_KEY);

// Drive collapse through the library's own separator keyboard affordance. This is
// the control condition: if the dock collapses here but not on load, the defect is
// in the app's isDetailOpen -> collapse() sync, not in the panel constraints.
const handle = page.getByRole('separator', { name: /drawer|rail/i }).last();
let keyboardWorks = false;
try {
  await handle.focus();
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
  keyboardWorks = true;
} catch {
  /* separator not reachable by that label */
}
await wait(1200);
const afterKeyboard = await snapshot(page, STORAGE_KEY);

const out = { viewport: `${VW}x${VH}`, groupId: GROUP_ID, storageKey: STORAGE_KEY, errors, keyboardWorks, early, at: t0, settled: t1, afterKeyboard };
mkdirSync(resolve('artifacts/composition'), { recursive: true });
writeFileSync(resolve('artifacts/composition/dock-occupancy.json'), JSON.stringify(out, null, 2));

const fmt = (s) =>
  s.panels
    .map((p) => `${p.id}: w=${p.w} grow=${p.styleFlexGrow} basis=${p.styleFlexBasis} text=${p.textLen}`)
    .join('\n    ');

console.log('canvas   ', JSON.stringify(t1.canvas));
console.log('samples  ', JSON.stringify(early));
console.log('at boot  :\n    ' + fmt(t0));
console.log('settled  :\n    ' + fmt(t1));
console.log(`keyboard (arrow x30 on separator, reachable=${keyboardWorks}):\n    ` + fmt(afterKeyboard));
console.log('cookieLayout      ', t1.cookieLayout);
console.log('localStorageLayout', t1.localStorageLayout);
console.log('otherStorageKeys  ', JSON.stringify(t1.otherStorageKeys));
console.log('errors   ', errors.slice(0, 3));
await browser.close();
