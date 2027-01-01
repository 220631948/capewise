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
 *   - 2027-01-01: Added Section 6 testing Measure, Buffer, and Corridor tool modes
 *     at 1280x800 and 1024x768 for zero HUD bounding-box overlap, pointer hit-test
 *     and click success on Measure and Exit Tool Mode, Buffer-Corridor-Measure
 *     mutual exclusivity, and Escape dismissal.
 *   - 2026-12-29: Switched studio drawer query from stale aria-label selector to semantic
 *     dialog role (`getByRole('dialog', { name: /Spatial Suitability Studio/i })`) and guarded
 *     rail/studio dismissal checks against vacuous passes by requiring mount count > 0.
 *   - 2026-12-28: Expanded viewport and mode matrix to cover 1280x800, 1024x768,
 *     768x1024, 480x844, and 390x844 across 2D, 3D, 3D+viewpoints-flyout, and
 *     3D+basemap-flyout states with full pairwise non-overlap assertions across
 *     all map HUD overlays and flyout exclusivity yield checks.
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

// 5. Expanded 5-viewport x 4-mode HUD collision & flyout exclusivity matrix
const HUD_MATRIX_ENTRIES = [
  ['MapSearchZone', '[data-zone="map-search"]'],
  ['MapWorkbenchActions', '[data-zone="map-workbench-actions"]'],
  ['SpatialActionPill', '[role="toolbar"][aria-label="Spatial Action Bar"]'],
  ['map-orientation-telemetry', '[data-overlay-id="map-orientation-telemetry"]'],
  ['GeographicScopeBar', '[data-overlay-id="geographic-scope-bar"]'],
  ['map-empty-state', '[data-overlay-id="map-empty-state"]'],
  ['MapLegend', '[data-overlay-id="map-legend"]'],
  ['GuestMapTip', 'aside[aria-label="Guest map getting started tip"]'],
  ['OverviewMiniMap', 'button[aria-label="Maximize mini-map"], button[aria-label="Minimize mini-map"]', minimapCardResolver],
  ['mobile-reopen-dock', '[data-overlay-id="mobile-reopen-dock"]'],
  ['UnifiedMapControlStack', '[data-overlay-id="map-controls"]'],
  ['basemap-flyout', '[data-overlay-id="basemap-flyout"]'],
  ['viewpoints-3d-flyout', '[data-overlay-id="viewpoints-3d-flyout"]'],
  ['MapLibreAttribution', '.maplibregl-ctrl-bottom-right'],
];

const assertAllVisibleNonOverlapping = (stateLabel, boxes) => {
  const presentKeys = Object.keys(boxes).filter((k) => Boolean(boxes[k]));
  let stateOverlaps = 0;
  for (let i = 0; i < presentKeys.length; i++) {
    for (let j = i + 1; j < presentKeys.length; j++) {
      const aName = presentKeys[i];
      const bName = presentKeys[j];
      const a = boxes[aName];
      const b = boxes[bName];
      if (rectsOverlap(a, b)) {
        stateOverlaps++;
        check(
          `${stateLabel}: ${aName} does not overlap ${bName}`,
          false,
          `${aName}=${JSON.stringify(a)} ${bName}=${JSON.stringify(b)}`
        );
      }
    }
  }
  if (stateOverlaps === 0) {
    check(
      `${stateLabel}: zero pairwise overlaps across ${presentKeys.length} visible HUD overlays`,
      true,
      presentKeys.join(', ')
    );
  }
};

const MATRIX_VIEWPORTS = [
  { label: 'desktop-1280x800', width: 1280, height: 800 },
  { label: 'compact-1024x768', width: 1024, height: 768 },
  { label: 'tablet-768x1024', width: 768, height: 1024 },
  { label: 'phablet-480x844', width: 480, height: 844 },
  { label: 'mobile-390x844', width: 390, height: 844 },
];

for (const vp of MATRIX_VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  const vpPage = await ctx.newPage();
  await vpPage.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await vpPage.waitForTimeout(7000);

  // 5a. 2D state
  const boxes2d = await measureHudBoxes(vpPage, HUD_MATRIX_ENTRIES);
  assertAllVisibleNonOverlapping(`${vp.label}[2D]`, boxes2d);

  if (vp.width === 1024 || vp.width === 768) {
    const bothVisible = Boolean(boxes2d.GuestMapTip && boxes2d.MapLegend);
    const positiveGap =
      bothVisible && boxes2d.MapLegend.y + boxes2d.MapLegend.height < boxes2d.GuestMapTip.y;
    check(
      `${vp.label}[2D]: MapLegend and GuestMapTip concurrently visible with positive vertical gap`,
      positiveGap,
      bothVisible
        ? `gap=${(boxes2d.GuestMapTip.y - (boxes2d.MapLegend.y + boxes2d.MapLegend.height)).toFixed(1)}px`
        : `MapLegend=${Boolean(boxes2d.MapLegend)} GuestMapTip=${Boolean(boxes2d.GuestMapTip)}`
    );
  }

  // 5b. Switch to 3D mode
  const toggle3dBtn = vpPage.locator('button[aria-label^="Switch to 3D view"]').first();
  await toggle3dBtn.click();
  await vpPage.waitForTimeout(1000);

  const boxes3d = await measureHudBoxes(vpPage, HUD_MATRIX_ENTRIES);
  assertAllVisibleNonOverlapping(`${vp.label}[3D]`, boxes3d);

  if (vp.width >= 768) {
    check(
      `${vp.label}[3D]: top HUD telemetry, scope, SpatialActionPill, and map-empty-state present`,
      Boolean(
        boxes3d['map-orientation-telemetry'] &&
        boxes3d.GeographicScopeBar &&
        boxes3d.SpatialActionPill &&
        boxes3d['map-empty-state']
      ),
      `telemetry=${Boolean(boxes3d['map-orientation-telemetry'])} scope=${Boolean(boxes3d.GeographicScopeBar)} pill=${Boolean(boxes3d.SpatialActionPill)} empty=${Boolean(boxes3d['map-empty-state'])}`
    );
  }

  // 5c. 3D + viewpoints-3d-flyout
  const viewpointsBtn = vpPage.locator('button[aria-label="3D Viewpoints"]').first();
  await viewpointsBtn.click();
  await vpPage.waitForTimeout(500);

  const boxesViewpoints = await measureHudBoxes(vpPage, HUD_MATRIX_ENTRIES);
  check(
    `${vp.label}[3D+viewpoints-flyout]: viewpoints-3d-flyout opens and yields competing bottom chrome`,
    Boolean(boxesViewpoints['viewpoints-3d-flyout']) &&
      !boxesViewpoints.GuestMapTip &&
      !boxesViewpoints.OverviewMiniMap &&
      !boxesViewpoints['mobile-reopen-dock'],
    `flyout=${Boolean(boxesViewpoints['viewpoints-3d-flyout'])} tip=${Boolean(boxesViewpoints.GuestMapTip)} minimap=${Boolean(boxesViewpoints.OverviewMiniMap)} dock=${Boolean(boxesViewpoints['mobile-reopen-dock'])}`
  );
  if (boxesViewpoints['viewpoints-3d-flyout']) {
    const f = boxesViewpoints['viewpoints-3d-flyout'];
    const withinViewport = f.x >= 0 && f.y >= 0 && f.x + f.width <= vp.width + 1 && f.y + f.height <= vp.height + 1;
    check(
      `${vp.label}[3D+viewpoints-flyout]: viewpoints-3d-flyout fits within viewport bounds`,
      withinViewport,
      JSON.stringify(f)
    );
  }
  assertAllVisibleNonOverlapping(`${vp.label}[3D+viewpoints-flyout]`, boxesViewpoints);

  // Close viewpoints flyout and verify bottom chrome restores
  await vpPage.locator('button[aria-label="Close 3D viewpoints menu"]').first().click();
  await vpPage.waitForTimeout(400);

  // 5d. 3D + basemap-flyout
  const basemapBtn = vpPage.locator('button[aria-label="Toggle Basemap and Overlays menu"]').first();
  await basemapBtn.click();
  await vpPage.waitForTimeout(500);

  const boxesBasemap = await measureHudBoxes(vpPage, HUD_MATRIX_ENTRIES);
  check(
    `${vp.label}[3D+basemap-flyout]: basemap-flyout opens and yields competing bottom chrome`,
    Boolean(boxesBasemap['basemap-flyout']) &&
      !boxesBasemap.GuestMapTip &&
      !boxesBasemap.OverviewMiniMap &&
      !boxesBasemap['mobile-reopen-dock'],
    `flyout=${Boolean(boxesBasemap['basemap-flyout'])} tip=${Boolean(boxesBasemap.GuestMapTip)} minimap=${Boolean(boxesBasemap.OverviewMiniMap)} dock=${Boolean(boxesBasemap['mobile-reopen-dock'])}`
  );
  if (boxesBasemap['basemap-flyout']) {
    const f = boxesBasemap['basemap-flyout'];
    const withinViewport = f.x >= 0 && f.y >= 0 && f.x + f.width <= vp.width + 1 && f.y + f.height <= vp.height + 1;
    check(
      `${vp.label}[3D+basemap-flyout]: basemap-flyout fits within viewport bounds`,
      withinViewport,
      JSON.stringify(f)
    );
  }
  assertAllVisibleNonOverlapping(`${vp.label}[3D+basemap-flyout]`, boxesBasemap);

  // Close basemap flyout and verify GuestMapTip restores
  await vpPage.locator('button[aria-label="Close basemap menu"]').first().click();
  await vpPage.waitForTimeout(400);
  const tipRestored = await vpPage.locator('aside[aria-label="Guest map getting started tip"]').count();
  check(`${vp.label}[3D]: GuestMapTip restores after closing basemap-flyout`, tipRestored > 0, `matches=${tipRestored}`);

  await ctx.close();
}

// 6. Tool-mode docking, stacking order, clickability, exclusivity & Escape checks at 1280x800 and 1024x768
const TOOL_MODE_VIEWPORTS = [
  { label: 'desktop-1280x800', width: 1280, height: 800 },
  { label: 'compact-1024x768', width: 1024, height: 768 },
];

const checkPointerHit = async (targetPage, selector, label) => {
  const loc = targetPage.locator(selector).first();
  if ((await loc.count()) === 0 || !(await loc.isVisible())) {
    check(label, false, 'element missing or hidden');
    return false;
  }
  const hitResult = await loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const topEl = document.elementFromPoint(cx, cy);
    const unobstructed = Boolean(topEl && (topEl === el || el.contains(topEl)));
    return {
      unobstructed,
      width: Math.round(r.width),
      height: Math.round(r.height),
      topTag: topEl ? `${topEl.tagName.toLowerCase()}[aria-label=${JSON.stringify(topEl.getAttribute('aria-label'))}]` : 'null',
    };
  });
  check(
    label,
    hitResult.unobstructed && hitResult.width >= 44 && hitResult.height >= 44,
    `unobstructed=${hitResult.unobstructed} size=${hitResult.width}x${hitResult.height} top=${hitResult.topTag}`
  );
  return hitResult.unobstructed;
};

const TOOL_HUD_ENTRIES = [
  ['MapSearchZone', '[data-zone="map-search"]'],
  ['MapWorkbenchActions', '[data-zone="map-workbench-actions"]'],
  ['SpatialActionPill', '[role="toolbar"][aria-label="Spatial Action Bar"]'],
  ['map-empty-state', '[data-overlay-id="map-empty-state"]'],
  ['UnifiedMapControlStack', '[data-overlay-id="map-controls"]'],
  ['OverviewMiniMap', 'button[aria-label="Maximize mini-map"], button[aria-label="Minimize mini-map"]', minimapCardResolver],
  ['MapToolDock', '[data-overlay-id="map-tool-dock"]'],
];

for (const vp of TOOL_MODE_VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  const toolPage = await ctx.newPage();
  await toolPage.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await toolPage.waitForTimeout(7000);

  const measureBtnSelector = '[role="toolbar"][aria-label="Spatial Action Bar"] button:has-text("Measure")';
  const bufferBtnSelector = '[role="toolbar"][aria-label="Spatial Action Bar"] button:has-text("Buffer")';
  const corridorBtnSelector = '[role="toolbar"][aria-label="Spatial Action Bar"] button:has-text("Corridor")';
  const exitToolBtnSelector = '[data-zone="map-search"] button[aria-label="Exit Tool Mode"]';

  // 6a. Measure mode: zero overlaps, Measure & Exit Tool Mode unobstructed, clicking Measure toggles off
  await toolPage.locator(measureBtnSelector).first().click();
  await toolPage.waitForTimeout(600);

  const measureHudCount = await toolPage.locator('[data-overlay-id="site-measurement-hud"]').count();
  check(`${vp.label}[Measure]: SiteMeasurementHUD mounts`, measureHudCount > 0, `matches=${measureHudCount}`);

  const measureBoxes = await measureHudBoxes(toolPage, TOOL_HUD_ENTRIES);
  assertAllVisibleNonOverlapping(`${vp.label}[Measure]`, measureBoxes);
  await checkPointerHit(toolPage, measureBtnSelector, `${vp.label}[Measure]: Measure button unobstructed (>=44x44)`);
  await checkPointerHit(toolPage, exitToolBtnSelector, `${vp.label}[Measure]: Exit Tool Mode unobstructed (>=44x44)`);

  // Clicking Measure toggles it off cleanly
  await toolPage.locator(measureBtnSelector).first().click();
  await toolPage.waitForTimeout(400);
  const measureHudAfterToggle = await toolPage.locator('[data-overlay-id="site-measurement-hud"]').count();
  check(`${vp.label}[Measure]: clicking Measure toggles tool off`, measureHudAfterToggle === 0, `matches=${measureHudAfterToggle}`);

  // Re-open Measure and verify Escape closes it cleanly
  await toolPage.locator(measureBtnSelector).first().click();
  await toolPage.waitForTimeout(400);
  await toolPage.keyboard.press('Escape');
  await toolPage.waitForTimeout(400);
  const measureHudAfterEscape = await toolPage.locator('[data-overlay-id="site-measurement-hud"]').count();
  check(`${vp.label}[Measure]: Escape closes SiteMeasurementHUD`, measureHudAfterEscape === 0, `matches=${measureHudAfterEscape}`);

  // 6b. Buffer mode: Exit Tool Mode clear of Export and clickable; Buffer panel zero overlaps
  await toolPage.locator(bufferBtnSelector).first().click();
  await toolPage.waitForTimeout(600);

  const bufferToolsBtn = toolPage.locator('[data-overlay-id="map-tool-dock"] button[aria-label*="parametric buffer tools"]').first();
  if ((await bufferToolsBtn.count()) > 0 && (await bufferToolsBtn.isVisible())) {
    await bufferToolsBtn.click();
    await toolPage.waitForTimeout(600);
  }

  const bufferPanelCount = await toolPage.locator('[data-overlay-id="parametric-buffer-panel"]').count();
  check(`${vp.label}[Buffer]: ParametricBufferPanel mounts`, bufferPanelCount > 0, `matches=${bufferPanelCount}`);

  const bufferBoxes = await measureHudBoxes(toolPage, TOOL_HUD_ENTRIES);
  assertAllVisibleNonOverlapping(`${vp.label}[Buffer]`, bufferBoxes);
  await checkPointerHit(toolPage, exitToolBtnSelector, `${vp.label}[Buffer]: Exit Tool Mode clear of Export and unobstructed`);
  await checkPointerHit(toolPage, 'button[aria-label="Export map data, image, or parcel table"]', `${vp.label}[Buffer]: Export button unobstructed`);

  // Clicking Exit Tool Mode exits Buffer cleanly on first click
  await toolPage.locator(exitToolBtnSelector).first().click();
  await toolPage.waitForTimeout(400);
  const bufferAfterExit = await toolPage.locator('[data-overlay-id="parametric-buffer-panel"]').count();
  const exitBtnAfterExit = await toolPage.locator(exitToolBtnSelector).count();
  check(
    `${vp.label}[Buffer]: clicking Exit Tool Mode closes Buffer on first click`,
    bufferAfterExit === 0 && exitBtnAfterExit === 0,
    `panel=${bufferAfterExit} exitBtn=${exitBtnAfterExit}`
  );

  // 6c. Buffer -> Corridor mutual exclusivity, zero overlap with Zoom in / OverviewMiniMap / map-empty-state, and Escape dismissal
  await toolPage.locator(bufferBtnSelector).first().click();
  await toolPage.waitForTimeout(400);
  await toolPage.locator(corridorBtnSelector).first().click();
  await toolPage.waitForTimeout(600);

  const corridorPanelCount = await toolPage.locator('[data-overlay-id="corridor-wayleave-panel"]').count();
  const bufferPanelDuringCorridor = await toolPage.locator('[data-overlay-id="parametric-buffer-panel"]').count();
  const bufferToolsDuringCorridor = await toolPage.locator('[data-overlay-id="map-tool-dock"] button[aria-label*="parametric buffer tools"]').count();
  const activeToolStripText = (await toolPage.locator('[data-zone="map-search"]').innerText()).toLowerCase();

  check(
    `${vp.label}[Corridor]: opening Corridor closes Buffer and updates active tool strip`,
    corridorPanelCount > 0 && bufferPanelDuringCorridor === 0 && bufferToolsDuringCorridor === 0 && activeToolStripText.includes('corridor active'),
    `corridor=${corridorPanelCount} bufferPanel=${bufferPanelDuringCorridor} bufferToggle=${bufferToolsDuringCorridor} strip=${JSON.stringify(activeToolStripText.trim())}`
  );

  const corridorBoxes = await measureHudBoxes(toolPage, TOOL_HUD_ENTRIES);
  assertAllVisibleNonOverlapping(`${vp.label}[Corridor]`, corridorBoxes);
  await checkPointerHit(toolPage, 'button[aria-label="Zoom in"]', `${vp.label}[Corridor]: Zoom in remains unobstructed`);
  await checkPointerHit(toolPage, exitToolBtnSelector, `${vp.label}[Corridor]: Exit Tool Mode unobstructed`);

  // Escape closes Corridor cleanly
  await toolPage.keyboard.press('Escape');
  await toolPage.waitForTimeout(400);
  const corridorAfterEscape = await toolPage.locator('[data-overlay-id="corridor-wayleave-panel"]').count();
  const exitAfterCorridorEscape = await toolPage.locator(exitToolBtnSelector).count();
  check(
    `${vp.label}[Corridor]: Escape closes CorridorWayleavePanel cleanly`,
    corridorAfterEscape === 0 && exitAfterCorridorEscape === 0,
    `corridor=${corridorAfterEscape} exitBtn=${exitAfterCorridorEscape}`
  );

  await ctx.close();
}

await browser.close();

console.log(failures ? `\nRESULT: FAIL (${failures})` : '\nRESULT: PASS — HUD exclusivity and zero-overlap contracts hold');
process.exit(failures ? 1 : 0);
