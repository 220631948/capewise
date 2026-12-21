/**
 * ============================================================
 * FILE: scripts/qa/verify-hud-exclusivity.mjs
 * PURPOSE:
 *   Proves the bottom-right HUD exclusivity contract on /app/map:
 *   opening the Suitability Studio must close the right rail (agent/chat),
 *   and opening the rail must close the studio. Guards the 2026-10-29 fix
 *   where MapRightRail and SpatialSuitabilityStudioDrawer overlapped (z-50
 *   over z-40) with no live listener honouring capewise:hud:exclusive-expand.
 * RESPONSIBILITIES:
 *   - load /app/map (guest route per Decision D-01)
 *   - open the GIS agent rail via the app's own capewise:open-gis-agent event,
 *     assert the rail's data-overlay-id node in DOM
 *   - emit the studio's exclusive-expand event, assert rail removed
 *   - open the studio via capewise:open-suitability-studio, assert region
 *   - emit the rail's gis-agent exclusive-expand, assert studio removed
 * ARCHITECTURE ROLE: browser-side regression gate; run via `npm run ui:hud`.
 * KEY ELEMENTS: check() assertions, launch()
 * DEPENDENCIES: playwright (repo devDependency), QA_BASE_URL (default :3002),
 *               CHROME_PATH (default /usr/bin/google-chrome — system Chrome by repo convention)
 * DATA FLOW: Input: running dev server. Output: stdout verdicts; exit 1 on any fail.
 * CHANGE NOTES:
 *   - 2026-10-29: Initial authoring with the frontend-overhaul resumption run.
 *   - Asserts on data-region/aria landmarks only; no selector brittleness on
 *     utility classes.
 * AI AGENT NOTES:
 *   - Never "fix" a red run by loosening assertions; investigate the contract.
 * ============================================================
 */

import { chromium } from 'playwright';

const BASE = process.env.QA_BASE_URL || 'http://localhost:3002';
const RAIL_SELECTOR = '[data-overlay-id="map-right-rail"]';
const STUDIO_SELECTOR = '[aria-label^="Spatial Suitability Studio"]';

let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures++;
};

const browser = await chromium.launch({
  headless: true,
  // System Chrome, matching a11y-assert.mjs and playwright.config.ts — the bundled
  // headless shell is not installed on this machine (chromium-1243 vs required -1248).
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-gpu'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

try {
  const res = await fetch(`${BASE}/api/health`);
  if (!res.ok) throw new Error(`server not healthy on ${BASE}`);
} catch (e) {
  console.error(
    `BLOCKED: dev server unreachable at ${BASE} (${e.message}). Start it with PORT=3002 npm run dev`
  );
  process.exit(2);
}

await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000); // map init + lazy rails (guest settle measured 2026-10-29)

// 1. open the agent rail via the app's own public opener event (MapPage:760 wires
//    capewise:open-gis-agent -> setShowGisAgent(true); the DockedHUDToolbar "AI Query"
//    button opens the spatial builder, not this rail)
await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent('capewise:open-gis-agent'));
});
await page.waitForTimeout(800);
const railOpen1 = await page.locator(RAIL_SELECTOR).count();
check('agent rail opens via capewise:open-gis-agent', railOpen1 > 0, `matches=${railOpen1}`);

// 2. studio requests exclusive expand → rail must close
await page.evaluate(() => {
  window.dispatchEvent(
    new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'suitability-studio' } })
  );
});
await page.waitForTimeout(800);
const railAfterStudio = await page.locator(RAIL_SELECTOR).count();
check(
  'rail closes when Suitability Studio expands',
  railAfterStudio === 0,
  `matches=${railAfterStudio}`
);

// 3. open the studio directly, then the rail expands → studio must close
const studioOpened = await page.evaluate(() => {
  window.dispatchEvent(
    new CustomEvent('capewise:open-suitability-studio', {
      detail: {
        selectedParcel: { erf: '123456', ward: 'Test', areaSqm: 400 },
        coordinates: [18.42, -33.92],
      },
    })
  );
  return true;
});
await page.waitForTimeout(1200);
const studioCount = await page.locator(STUDIO_SELECTOR).count();
check(
  'studio region mounts on open event',
  studioOpened && studioCount > 0,
  `matches=${studioCount}`
);

await page.evaluate(() => {
  window.dispatchEvent(
    new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'gis-agent' } })
  );
});
await page.waitForTimeout(800);
const studioAfterRail = await page.locator(STUDIO_SELECTOR).count();
check(
  'studio closes when agent/chat rail expands',
  studioAfterRail === 0,
  `matches=${studioAfterRail}`
);

await browser.close();

console.log(
  failures
    ? `\nRESULT: FAIL (${failures})`
    : '\nRESULT: PASS — HUD exclusivity holds both directions'
);
process.exit(failures ? 1 : 0);
