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
const STUDIO_SELECTOR = '[aria-label^="Spatial Suitability Studio"], [role="dialog"]:has-text("Spatial Suitability Studio")';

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
check('rail closes when Suitability Studio expands', railAfterStudio === 0, `matches=${railAfterStudio}`);

// 3. open the studio directly, then the rail expands → studio must close
const studioOpened = await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent('capewise:open-suitability-studio', {
    detail: { selectedParcel: { erf: '123456', ward: 'Test', areaSqm: 400 }, coordinates: [18.42, -33.92] },
  }));
  return true;
});
await page.waitForTimeout(1200);
const studioCount = await page.locator(STUDIO_SELECTOR).count();
check('studio region mounts on open event', studioOpened && studioCount > 0, `matches=${studioCount}`);

await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'gis-agent' } }));
});
await page.waitForTimeout(800);
const studioAfterRail = await page.locator(STUDIO_SELECTOR).count();
check('studio closes when agent/chat rail expands', studioAfterRail === 0, `matches=${studioAfterRail}`);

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

// 5. Expanded 5-viewport HUD collision & yield matrix across 2D, 3D, and control-stack flyouts
const MATRIX_VIEWPORTS = [
  { label: 'desktop-1280x800', width: 1280, height: 800, hasDesktopLegend: true, hasMiniMap: true, hasMobileDock: false },
  { label: 'compact-1024x768', width: 1024, height: 768, hasDesktopLegend: true, hasMiniMap: true, hasMobileDock: false },
  { label: 'tablet-768x1024', width: 768, height: 1024, hasDesktopLegend: true, hasMiniMap: false, hasMobileDock: true },
  { label: 'mobile-480x844', width: 480, height: 844, hasDesktopLegend: false, hasMiniMap: false, hasMobileDock: true },
  { label: 'mobile-390x844', width: 390, height: 844, hasDesktopLegend: false, hasMiniMap: false, hasMobileDock: true },
];

const MATRIX_HUD_ENTRIES = [
  ['MapSearchZone', '[data-zone="map-search"]'],
  ['MapWorkbenchActions', '[data-zone="map-workbench-actions"]'],
  ['SpatialActionPill', '[data-zone="map-tools"] [role="toolbar"], [data-zone="map-tools"] > div:first-child'],
  ['OrientationTelemetry', '[data-overlay-id="map-orientation-telemetry"]'],
  ['GeographicScopeBar', '[data-overlay-id="geographic-scope-bar"]'],
  ['MapEmptyState', '[data-overlay-id="map-empty-state"]'],
  ['MapLegend', '[data-overlay-id="map-legend"]'],
  ['GuestMapTip', '[data-overlay-id="guest-map-tip"]'],
  ['MobileReopenDock', '[data-overlay-id="mobile-reopen-dock"]'],
  ['OverviewMiniMap', 'button[aria-label="Maximize mini-map"], button[aria-label="Minimize mini-map"]', minimapCardResolver],
  ['UnifiedMapControlStack', '[data-overlay-id="map-controls"]'],
  ['BasemapFlyout', '[data-overlay-id="basemap-flyout"]'],
  ['ViewpointsFlyout', '[data-overlay-id="viewpoints-3d-flyout"]'],
  ['MapLibreAttribution', '.maplibregl-ctrl-bottom-right'],
];

const assertAllVisiblePairsNonOverlapping = (stateLabel, boxes) => {
  const visibleKeys = Object.keys(boxes).filter((k) => Boolean(boxes[k]));
  const collisions = [];
  for (let i = 0; i < visibleKeys.length; i++) {
    for (let j = i + 1; j < visibleKeys.length; j++) {
      const aName = visibleKeys[i];
      const bName = visibleKeys[j];
      // Flyouts are anchored children of UnifiedMapControlStack positioned adjacent to it
      if (
        (aName === 'UnifiedMapControlStack' && (bName === 'BasemapFlyout' || bName === 'ViewpointsFlyout')) ||
        (bName === 'UnifiedMapControlStack' && (aName === 'BasemapFlyout' || aName === 'ViewpointsFlyout'))
      ) {
        continue;
      }
      if (rectsOverlap(boxes[aName], boxes[bName])) {
        collisions.push(`${aName} x ${bName} (${JSON.stringify(boxes[aName])} vs ${JSON.stringify(boxes[bName])})`);
      }
    }
  }
  check(
    `${stateLabel}: zero pairwise HUD bounding-box overlaps`,
    collisions.length === 0,
    collisions.length === 0 ? `checked ${visibleKeys.length} visible overlays` : collisions.join('; ')
  );
};

for (const vp of MATRIX_VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  const p = await ctx.newPage();
  await p.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(7000);

  // 5a. 2D state
  const boxes2d = await measureHudBoxes(p, MATRIX_HUD_ENTRIES);
  assertAllVisiblePairsNonOverlapping(`${vp.label} [2D]`, boxes2d);

  if (vp.hasDesktopLegend) {
    check(
      `${vp.label} [2D]: MapLegend yields while GuestMapTip is visible`,
      Boolean(boxes2d.GuestMapTip) && !boxes2d.MapLegend,
      `GuestMapTip=${Boolean(boxes2d.GuestMapTip)} MapLegend=${Boolean(boxes2d.MapLegend)}`
    );
  }

  // 5b. 3D state
  await p.locator('button[aria-label^="Switch to 3D"]').click();
  await p.waitForTimeout(600);
  const boxes3d = await measureHudBoxes(p, MATRIX_HUD_ENTRIES);
  assertAllVisiblePairsNonOverlapping(`${vp.label} [3D]`, boxes3d);

  if (vp.width === 1024 || vp.width === 768) {
    check(
      `${vp.label} [3D]: OrientationTelemetry visible below SpatialActionPill without overlap`,
      Boolean(boxes3d.OrientationTelemetry) &&
        Boolean(boxes3d.SpatialActionPill) &&
        !rectsOverlap(boxes3d.OrientationTelemetry, boxes3d.SpatialActionPill),
      `telemetry=${JSON.stringify(boxes3d.OrientationTelemetry)} pill=${JSON.stringify(boxes3d.SpatialActionPill)}`
    );
    check(
      `${vp.label} [3D]: idle citywide GeographicScopeBar collapsed below 1280px`,
      !boxes3d.GeographicScopeBar,
      `GeographicScopeBar=${Boolean(boxes3d.GeographicScopeBar)}`
    );
  }

  // 5c. 3D + viewpoints flyout
  await p.locator('button[aria-label="3D Viewpoints"]').click();
  await p.waitForTimeout(400);
  const boxesViewpoints = await measureHudBoxes(p, MATRIX_HUD_ENTRIES);
  check(
    `${vp.label} [3D+viewpoints]: viewpoints-3d-flyout opens and yields competing surfaces`,
    Boolean(boxesViewpoints.ViewpointsFlyout) &&
      !boxesViewpoints.GuestMapTip &&
      !boxesViewpoints.OverviewMiniMap &&
      !boxesViewpoints.MobileReopenDock,
    `flyout=${Boolean(boxesViewpoints.ViewpointsFlyout)} tip=${Boolean(boxesViewpoints.GuestMapTip)} minimap=${Boolean(boxesViewpoints.OverviewMiniMap)} dock=${Boolean(boxesViewpoints.MobileReopenDock)}`
  );
  assertAllVisiblePairsNonOverlapping(`${vp.label} [3D+viewpoints]`, boxesViewpoints);

  // 5d. 3D + basemap flyout (switches cleanly from viewpoints flyout)
  await p.locator('button[aria-label="Toggle Basemap and Overlays menu"]').click();
  await p.waitForTimeout(400);
  const boxesBasemap = await measureHudBoxes(p, MATRIX_HUD_ENTRIES);
  check(
    `${vp.label} [3D+basemap]: basemap-flyout opens, closes viewpoints flyout, and yields competing surfaces`,
    Boolean(boxesBasemap.BasemapFlyout) &&
      !boxesBasemap.ViewpointsFlyout &&
      !boxesBasemap.GuestMapTip &&
      !boxesBasemap.OverviewMiniMap &&
      !boxesBasemap.MobileReopenDock,
    `basemap=${Boolean(boxesBasemap.BasemapFlyout)} viewpoints=${Boolean(boxesBasemap.ViewpointsFlyout)} tip=${Boolean(boxesBasemap.GuestMapTip)} minimap=${Boolean(boxesBasemap.OverviewMiniMap)} dock=${Boolean(boxesBasemap.MobileReopenDock)}`
  );
  assertAllVisiblePairsNonOverlapping(`${vp.label} [3D+basemap]`, boxesBasemap);

  // Escape closes flyout and restores yielded surfaces
  await p.keyboard.press('Escape');
  await p.waitForTimeout(400);
  const boxesAfterEscape = await measureHudBoxes(p, MATRIX_HUD_ENTRIES);
  check(
    `${vp.label} [3D+escape]: flyout closes and restores GuestMapTip`,
    !boxesAfterEscape.BasemapFlyout && Boolean(boxesAfterEscape.GuestMapTip),
    `basemap=${Boolean(boxesAfterEscape.BasemapFlyout)} tip=${Boolean(boxesAfterEscape.GuestMapTip)}`
  );

  // 5e. Dismissing GuestMapTip restores MapLegend cleanly on tablet & compact desktop
  if (vp.width === 1024 || vp.width === 768) {
    await p.locator('button[aria-label="Dismiss map tip"]').click();
    await p.waitForTimeout(400);
    const boxesAfterDismiss = await measureHudBoxes(p, MATRIX_HUD_ENTRIES);
    check(
      `${vp.label} [post-dismiss]: MapLegend restores after GuestMapTip is dismissed`,
      !boxesAfterDismiss.GuestMapTip && Boolean(boxesAfterDismiss.MapLegend),
      `GuestMapTip=${Boolean(boxesAfterDismiss.GuestMapTip)} MapLegend=${Boolean(boxesAfterDismiss.MapLegend)}`
    );
    assertAllVisiblePairsNonOverlapping(`${vp.label} [post-dismiss]`, boxesAfterDismiss);
  }

  await ctx.close();
}

await browser.close();

console.log(failures ? `\nRESULT: FAIL (${failures})` : '\nRESULT: PASS — HUD exclusivity and zero-overlap contracts hold');
process.exit(failures ? 1 : 0);
