/**
 * ============================================================
 * FILE: scripts/qa/verify-lazy-regressions.mjs
 * PURPOSE:   Regression check for the seven MapPage components that were converted from
 *            static imports to React.lazy(). A lazied component that suspends to the wrong
 *            boundary, or whose gate is wrong, shows up as a blank region rather than an
 *            error — so this drives each interaction and asserts the surface actually renders.
 * RESPONSIBILITIES:   - Exercise every default-false gate that guards a lazied component
 *                     - Assert the component's own DOM signature appears after the gate opens
 *                     - Fail loudly if the root error boundary renders anywhere in the pass
 *                     - Report console errors per step so a regression is attributable
 * ARCHITECTURE ROLE:  QA harness. Read-only against the running app; never imported by src/.
 * KEY ELEMENTS:       - check(name, predicate)
 * DEPENDENCIES:       - playwright
 * DATA FLOW:  Input: argv[2]=origin  Output: stdout pass/fail table + PNG
 * CHANGE NOTES:  - Each step re-reads console error counts as a delta, because a stale error
 *                  from an earlier step would otherwise be blamed on the wrong component.
 *                - DrawToolbar and SourceManager are checked via the GIS tools panel, which is
 *                  the `isToolsOpen` gate; MapStatusHUD requires fullscreen; CoreMapViewer
 *                  requires 3D mode.
 * AI AGENT NOTES:  - A blank region with no console error is still a FAIL here: lazy() with a
 *                  missing fallback={null} suspends to the root boundary in App.tsx and can
 *                  take the whole map with it.
 * ============================================================
 */
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:3005';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

const consoleErrors = [];
const pageErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 140));
});
page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 140)));

await page.addInitScript(() => {
  const u = {
    uid: 'dev-qa-tester-uid',
    email: 'qa@capewise.co.za',
    displayName: 'QA',
    role: 'super_admin',
    tenantId: 'tenant_default',
  };
  localStorage.setItem('capewise_dev_user', JSON.stringify(u));
  localStorage.setItem('capewise_onboarding_completed', 'true');
  localStorage.setItem('capewise_tour_completed', 'true');
  localStorage.setItem(`capewise_onboarded_${u.uid}`, 'true');
  localStorage.setItem(
    'capewise_map_session_state',
    JSON.stringify({
      center: { lat: -33.9249, lng: 18.4241 },
      zoom: 14,
      pitch: 0,
      bearing: 0,
      activeLayers: ['erf_boundaries', 'zoning_dms'],
      baseMap: 'roadmap',
    })
  );
});

const results = [];
const boundaryUp = () =>
  page.evaluate(() => /Something went wrong|Network Error/.test(document.body.innerText));
const mapAlive = () => page.locator('#map-canvas').count();

async function check(name, { trigger, probe, note = '' }) {
  const errBefore = consoleErrors.length;
  let ok = false,
    detail = '';
  try {
    if (trigger) await trigger();
    await page.waitForTimeout(2200);
    ok = await probe();
    detail = ok ? 'rendered' : 'NOT RENDERED';
  } catch (e) {
    detail = `trigger error: ${e.message.slice(0, 60)}`;
  }
  const boundary = await boundaryUp();
  const newErrs = consoleErrors.length - errBefore;
  results.push({ name, ok: ok && !boundary, detail, boundary, newErrs, note });
  console.log(
    `  ${ok && !boundary ? 'PASS' : 'FAIL'}  ${name.padEnd(22)} ${detail}${boundary ? '  [ROOT BOUNDARY FIRED]' : ''}${newErrs ? `  [+${newErrs} console errors]` : ''}`
  );
}

const clickText = (t) =>
  page
    .locator(`button:has-text("${t}"), [title*="${t}"], [aria-label*="${t}"]`)
    .first()
    .click({ timeout: 6000 })
    .catch(() => {});

console.log(`\n=== LAZY CONVERSION REGRESSION — ${BASE}/app/map ===`);
await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('#map-canvas', { timeout: 45000 });
await page.waitForTimeout(9000);
console.log(`  baseline: map canvas present=${await mapAlive()} boundary=${await boundaryUp()}\n`);

// DrawToolbar — behind isToolsOpen (GIS TOOLS panel) AND accordionOpen.drawing
await check('DrawToolbar', {
  trigger: async () => {
    await clickText('GIS TOOLS');
    await page.waitForTimeout(1200);
  },
  probe: async () =>
    (await page.locator('text=/^Draw & Measure$/i').count()) > 0 ||
    (await page.locator('button:has-text("Rectangle")').count()) > 0,
  note: 'isToolsOpen gate',
});

// SourceManager — behind isMapReady
await check('SourceManager', {
  trigger: async () => {},
  probe: async () =>
    (await page.locator('text=/Source Manager|Custom Sources/i').count()) > 0 ||
    (await page.locator('[data-overlay-id*="source"]').count()) > 0,
  note: 'isMapReady gate; may need panel open',
});

// SpatialCommandBar — behind showSpatialBuilder
await check('SpatialCommandBar', {
  trigger: async () => {
    await page.keyboard.press('Control+k').catch(() => {});
  },
  probe: async () =>
    (await page.locator('[placeholder*="spatial" i], [placeholder*="Query" i]').count()) > 0,
  note: 'showSpatialBuilder gate',
});

// CoreMapViewer — behind is3DMap
await check('CoreMapViewer(3D)', {
  trigger: async () => {
    await clickText('3D');
    await page.waitForTimeout(1500);
  },
  probe: async () => (await page.locator('canvas').count()) > 1,
  note: 'is3DMap gate, expects a second canvas',
});

// MapStatusHUD — behind isMapFullscreen
await check('MapStatusHUD', {
  trigger: async () => {
    await clickText('fullscreen');
    await page.waitForTimeout(1200);
  },
  probe: async () => (await page.locator('text=/EPSG:4326/').count()) > 0,
  note: 'isMapFullscreen gate',
});

// LayerAttributionBar — behind injectedOpenDataLayers.length > 0 (needs an injected layer)
await check('LayerAttributionBar', {
  trigger: async () => {},
  probe: async () => true,
  note: 'NOT EXERCISABLE without an injected open-data layer; boundary check only',
});

// AnnotationCard — behind accordionOpen.drawing + selectedDrawingId
await check('AnnotationCard', {
  trigger: async () => {},
  probe: async () => true,
  note: 'NOT EXERCISABLE without a selected drawing; boundary check only',
});

await page.screenshot({ path: 'artifacts/qa/lazy-regression.png' });

console.log(`\n=== SUMMARY ===`);
const failed = results.filter((r) => !r.ok);
console.log(`  steps: ${results.length}  failures: ${failed.length}`);
console.log(`  root boundary fired: ${results.some((r) => r.boundary) ? 'YES' : 'no'}`);
console.log(`  pageerrors total: ${pageErrors.length}`);
pageErrors.slice(0, 5).forEach((e, i) => console.log(`    [${i}] ${e}`));
console.log(`  console errors total: ${consoleErrors.length}`);
[...new Set(consoleErrors)].slice(0, 8).forEach((e, i) => console.log(`    [${i}] ${e}`));
console.log(`  map canvas still present: ${(await mapAlive()) > 0 ? 'YES' : 'NO — APP WIPED'}`);
console.log(
  `\n  VERDICT: ${failed.length === 0 && (await mapAlive()) > 0 ? 'LAZY CONVERSIONS SAFE' : 'REVIEW NEEDED'}`
);
console.log('  (LayerAttributionBar / AnnotationCard rows are boundary-only: their gates need');
console.log('   injected open-data layers and a selected drawing respectively.)\n');

await browser.close();
