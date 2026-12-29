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
 *   - open the studio via capewise:open-suitability-studio, assert studio dialog
 *   - emit the rail's gis-agent exclusive-expand, assert studio removed
 * ARCHITECTURE ROLE: browser-side regression gate; run via `npm run ui:hud`.
 * KEY ELEMENTS: check() assertions, launch()
 * DEPENDENCIES: playwright (repo devDependency), QA_BASE_URL (default :3002),
 *               CHROME_PATH (default /usr/bin/google-chrome — system Chrome by repo convention)
 * DATA FLOW: Input: running dev server. Output: stdout verdicts; exit 1 on any fail.
 * CHANGE NOTES:
 *   - 2026-12-29: Switched studio drawer query from stale aria-label selector to semantic
 *     dialog role (`getByRole('dialog', { name: /Spatial Suitability Studio/i })`) and guarded
 *     rail/studio dismissal checks against vacuous passes by requiring mount count > 0.
 *   - 2026-12-27: Added 1280x800 desktop check verifying every LayerPanel accordion
 *     heading span inside #layer-panel-body has clientWidth >= 140 and either fits
 *     without overflow or uses text-overflow: ellipsis with a matching title attribute.
 *   - 2026-12-27: Added top HUD non-overlap checks between [data-zone="map-search"] and [data-zone="map-workbench-actions"] on mobile (390x844) and desktop (1280x800).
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
  console.error(`BLOCKED: dev server unreachable at ${BASE} (${e.message}). Start it with PORT=3002 npm run dev`);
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
  window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'suitability-studio' } }));
});
await page.waitForTimeout(800);
const railAfterStudio = await page.locator(RAIL_SELECTOR).count();
check('rail closes when Suitability Studio expands', railOpen1 > 0 && railAfterStudio === 0, `before=${railOpen1} after=${railAfterStudio}`);

// 3. open the studio directly, then the rail expands → studio must close
const studioOpened = await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent('capewise:open-suitability-studio', {
    detail: { selectedParcel: { erf: '123456', ward: 'Test', areaSqm: 400 }, coordinates: [18.42, -33.92] },
  }));
  return true;
});
await page.waitForTimeout(1200);
const studioCount = await page.getByRole('dialog', { name: /Spatial Suitability Studio/i }).count();
check('studio dialog mounts on open event', studioOpened && studioCount > 0, `matches=${studioCount}`);

await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'gis-agent' } }));
});
await page.waitForTimeout(800);
const studioAfterRail = await page.getByRole('dialog', { name: /Spatial Suitability Studio/i }).count();
check('studio closes when agent/chat rail expands', studioCount > 0 && studioAfterRail === 0, `before=${studioCount} after=${studioAfterRail}`);

await page.close();

// 4. Viewport collision matrix across 390x844 (mobile) and 1280x800 (desktop)
const rectsOverlap = (a, b) =>
  a.x < b.x + b.width &&
  a.x + a.width > b.x &&
  a.y < b.y + b.height &&
  a.y + a.height > b.y;

const measureHudBoxes = async (targetPage, entries) => {
  const boxes = {};
  for (const [label, selector, resolver] of entries) {
    const loc = targetPage.locator(selector).first();
    if ((await loc.count()) > 0 && (await loc.isVisible())) {
      boxes[label] = resolver ? await loc.evaluate(resolver) : await loc.boundingBox();
    } else {
      boxes[label] = null;
    }
  }
  return boxes;
};

const assertNoPairwiseOverlaps = (viewportLabel, boxes, pairs) => {
  for (const [aName, bName] of pairs) {
    const a = boxes[aName];
    const b = boxes[bName];
    if (!a || !b) {
      check(`${viewportLabel}: ${aName} vs ${bName} present`, false, `${aName}=${Boolean(a)} ${bName}=${Boolean(b)}`);
      continue;
    }
    const overlap = rectsOverlap(a, b);
    check(
      `${viewportLabel}: ${aName} does not overlap ${bName}`,
      !overlap,
      overlap ? `${aName}=${JSON.stringify(a)} ${bName}=${JSON.stringify(b)}` : 'zero intersection'
    );
  }
};

const minimapCardResolver = (el) => {
  const card = el.closest('.rounded-xl') || el;
  const r = card.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
};

// 4a. Mobile 390x844 guest HUD collision & sheet yield checks
const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
const mobilePage = await mobileContext.newPage();
await mobilePage.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
await mobilePage.waitForTimeout(8000);

const mobileBoxes = await measureHudBoxes(mobilePage, [
  ['MapSearchZone', '[data-zone="map-search"]'],
  ['MapWorkbenchActions', '[data-zone="map-workbench-actions"]'],
  ['GuestMapTip', 'aside[aria-label="Guest map getting started tip"]'],
  ['Discovery', 'button[aria-label="Open discovery panel"]'],
  ['UnifiedMapControlStack', '[data-overlay-id="map-controls"]'],
  ['MapLibreAttribution', '.maplibregl-ctrl-bottom-right'],
]);

assertNoPairwiseOverlaps('mobile-390x844', mobileBoxes, [
  ['MapSearchZone', 'MapWorkbenchActions'],
  ['GuestMapTip', 'Discovery'],
  ['GuestMapTip', 'UnifiedMapControlStack'],
  ['GuestMapTip', 'MapLibreAttribution'],
  ['Discovery', 'UnifiedMapControlStack'],
  ['Discovery', 'MapLibreAttribution'],
  ['UnifiedMapControlStack', 'MapLibreAttribution'],
]);

// Opening Discovery mobile sheet must yield GuestMapTip, and closing must restore it
await mobilePage.locator('button[aria-label="Open discovery panel"]').click();
await mobilePage.waitForTimeout(500);
const tipDuringSheet = await mobilePage.locator('aside[aria-label="Guest map getting started tip"]').count();
check('mobile-390x844: GuestMapTip yields when Discovery sheet opens', tipDuringSheet === 0, `matches=${tipDuringSheet}`);

await mobilePage.locator('button[aria-label="Close discovery panel"]').click();
await mobilePage.waitForTimeout(500);
const tipAfterSheetClose = await mobilePage.locator('aside[aria-label="Guest map getting started tip"]').count();
check('mobile-390x844: GuestMapTip restores when Discovery sheet closes', tipAfterSheetClose > 0, `matches=${tipAfterSheetClose}`);

await mobileContext.close();

// 4b. Desktop 1280x800 guest HUD collision & map-pane containment checks
const desktopContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const desktopPage = await desktopContext.newPage();
await desktopPage.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
await desktopPage.waitForTimeout(8000);

const desktopBoxes = await measureHudBoxes(desktopPage, [
  ['MapSearchZone', '[data-zone="map-search"]'],
  ['MapWorkbenchActions', '[data-zone="map-workbench-actions"]'],
  ['GuestMapTip', 'aside[aria-label="Guest map getting started tip"]'],
  ['UnifiedMapControlStack', '[data-overlay-id="map-controls"]'],
  ['RecentActivityPanel', '#open-recent-activities-btn'],
  ['OverviewMiniMap', 'button[aria-label="Maximize mini-map"], button[aria-label="Minimize mini-map"]', minimapCardResolver],
  ['MapLibreAttribution', '.maplibregl-ctrl-bottom-right'],
  ['MapViewport', '[data-panel-id="map-viewport"]'],
]);

assertNoPairwiseOverlaps('desktop-1280x800', desktopBoxes, [
  ['MapSearchZone', 'MapWorkbenchActions'],
  ['GuestMapTip', 'RecentActivityPanel'],
  ['GuestMapTip', 'UnifiedMapControlStack'],
  ['GuestMapTip', 'OverviewMiniMap'],
  ['GuestMapTip', 'MapLibreAttribution'],
  ['OverviewMiniMap', 'MapLibreAttribution'],
  ['OverviewMiniMap', 'UnifiedMapControlStack'],
  ['UnifiedMapControlStack', 'MapLibreAttribution'],
]);

if (desktopBoxes.GuestMapTip && desktopBoxes.MapViewport) {
  const insideMapPane =
    desktopBoxes.GuestMapTip.x >= desktopBoxes.MapViewport.x &&
    desktopBoxes.GuestMapTip.x + desktopBoxes.GuestMapTip.width <=
      desktopBoxes.MapViewport.x + desktopBoxes.MapViewport.width;
  check(
    'desktop-1280x800: GuestMapTip is contained inside map-viewport pane',
    insideMapPane,
    `tip.x=${desktopBoxes.GuestMapTip.x.toFixed(1)} pane.x=${desktopBoxes.MapViewport.x.toFixed(1)}`
  );
} else {
  check('desktop-1280x800: GuestMapTip and MapViewport present', false);
}

// LayerPanel category accordion headings must have readable width and clean ellipsis truncation
const headingMetrics = await desktopPage.evaluate(() => {
  const spans = Array.from(
    document.querySelectorAll('#layer-panel-body button[aria-expanded] span[data-layer-group-heading="true"]')
  );
  return spans.map((el) => {
    const style = window.getComputedStyle(el);
    return {
      text: (el.textContent || '').trim(),
      title: el.getAttribute('title') || '',
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
      textOverflow: style.textOverflow,
    };
  });
});

check(
  'desktop-1280x800: LayerPanel renders accordion category headings',
  headingMetrics.length >= 8,
  `count=${headingMetrics.length}`
);

for (const metric of headingMetrics) {
  const wideEnough = metric.clientWidth >= 140;
  const cleanOverflow =
    metric.scrollWidth <= metric.clientWidth ||
    (metric.textOverflow === 'ellipsis' && metric.title === metric.text);
  check(
    `desktop-1280x800: LayerPanel heading "${metric.text}" readable without mid-word clip`,
    wideEnough && cleanOverflow,
    `clientWidth=${metric.clientWidth}px scrollWidth=${metric.scrollWidth}px textOverflow=${metric.textOverflow} title=${JSON.stringify(metric.title)}`
  );
}

await desktopContext.close();

await browser.close();

console.log(failures ? `\nRESULT: FAIL (${failures})` : '\nRESULT: PASS — HUD exclusivity and zero-overlap contracts hold');
process.exit(failures ? 1 : 0);
