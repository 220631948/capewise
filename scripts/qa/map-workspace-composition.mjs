#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/map-workspace-composition.mjs
 * PURPOSE:
 *   Headless composition probe for the MapPage GIS workstation. It enumerates
 *   every positioned overlay surface in the rendered DOM, measures its real
 *   bounding box, and reports pairwise collisions plus map-canvas occlusion.
 *   Exists because the MapPage overlap problem is a geometry problem that
 *   cannot be verified by reading component code.
 *
 * RESPONSIBILITIES:
 *   - Drive /app/map into a named workspace state (S0..S12)
 *   - Enumerate positioned surfaces with rect / z-index / pointer-events
 *   - Compute pairwise overlap area and canvas occlusion percentage
 *   - Emit JSON evidence + a screenshot per state
 *
 * ARCHITECTURE ROLE:
 *   QA-only harness under scripts/qa/. Consumes the running dev server
 *   (`npx tsx server.ts`, http://localhost:3000). Never imported by src/.
 *
 * KEY ELEMENTS:
 *   - STATES driver map, activateControl(), waitForMarker(), matchGroups(),
 *     reachState(), collectSurfaces(), intersect(), occlusion(), analyze()
 *
 * DEPENDENCIES:
 *   - @playwright/test (chromium, channel: 'chrome')
 *
 * DATA FLOW:
 *   Input:  --state=S0 --viewport=1920x1080 --out=<dir> --label=<tag>
 *   Output: <out>/<state>-<viewport>-<label>.{json,png} carrying surfaceCount,
 *     collisions, canvasOcclusionPct, interactionLock, stateReached /
 *     stateEvidence / stateActions; plus a stdout summary.
 *
 * CHANGE NOTES:
 *   - Surface identity prefers data-overlay-id once the workspace composition
 *     contract lands; it falls back to aria-label/text/class so the SAME script
 *     produces comparable evidence before and after the refactor.
 *   - A "surface" is positioned + visible + >= 400px2 + not a full-bleed
 *     pointer-events-none wrapper, which is what keeps the report readable.
 *   - 2026-10-02 stateReached honesty fix: drivers now return the real
 *     dispatch outcome. S11 previously returned undefined (always reported
 *     false) and array-wrapped returns always reported true even when every
 *     click missed — both violated the "never lie" contract below.
 *   - 2026-10-02 modal-lock semantics: a surface carrying (or descended from)
 *     data-overlay-modal-lock is an intentional interaction lock, so it is
 *     excluded from collisions and from canvasOcclusionPct, and reported under
 *     interactionLock { present, ids, overlays, rect, scopedSurfaceCount,
 *     lockCanvasOcclusionPct, surfaces } instead. Lock scoping only exempts
 *     lock surfaces — two ordinary overlapping surfaces still collide exactly
 *     as before, and the scrim's own coverage stays visible.
 *   - 2026-10-02 state drivers: each state now declares DOM evidence groups
 *     (AND of OR-of-markers) that are re-read after the interaction, and the
 *     clicker escalates accessible-name -> attribute selector -> coordinate ->
 *     DOM click because Playwright's actionability wait stalls on this app's
 *     continuously animating map chrome. Unregistered states report
 *     stateReached=false rather than defaulting to true.
 *
 * AI AGENT NOTES:
 *   - Do not weaken thresholds to make a state pass; fix the layout instead.
 *   - Evidence is only valid against a running server; check /api/health first.
 *   - stateReached is measured from the DOM after the interaction; a driver
 *     that clicks without proving a marker changed must report false.
 *   - Never mark a lock surface as colliding: that hides real regressions
 *     behind the omni-search scrim; never mark a real surface as locked either.
 * ============================================================
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  })
);

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const STATE = argv.state || 'S0';
const [VW, VH] = (argv.viewport || '1920x1080').split('x').map(Number);
const OUT = resolve(argv.out || 'artifacts/composition');
const LABEL = argv.label || (argv.before ? 'before' : 'after');
mkdirSync(OUT, { recursive: true });

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Candidate locators for one intended control, ordered: accessible name first,
 * then explicit data / aria / title attribute selectors, then visible text.
 * `label` is only used in the action log so a BLOCKED cell stays explainable.
 */
function controlCandidates(page, spec) {
  const list = [];
  if (spec.name) {
    for (const role of ['button', 'link', 'tab', 'switch']) {
      list.push(page.getByRole(role, { name: spec.name }).first());
    }
  }
  for (const sel of spec.selectors || []) list.push(page.locator(sel).first());
  if (spec.text) list.push(page.getByText(spec.text, { exact: false }).first());
  return list;
}

/**
 * Activate the first candidate that exists, escalating the mechanism instead of
 * giving up: accessibility click, then a synthetic pointer/mouse press on the
 * element itself (works for controls parked below the fold inside the scrollable
 * discovery dock), then a real coordinate click when the control is on screen.
 * Playwright's actionability wait stalls on this workspace because the map chrome
 * animates continuously, which is why the old name-only driver reported states
 * as unreached. Returns true when some mechanism ran; the state is still verified
 * afterwards by its own DOM markers.
 *
 * `effect` is the caller's marker group. Playwright can time out *after* it has
 * already delivered the input, so the escalation re-reads the effect before
 * trying the next mechanism — otherwise a toggling control (the legend pill)
 * would be opened by the failed click and closed again by the press.
 */
async function activateControl(page, spec, notes, effect = null) {
  const effectSeen = async () => (effect ? Boolean(await readMarkers(page, effect)) : false);
  let probed = 0;
  for (const loc of controlCandidates(page, spec)) {
    let count = 0;
    try {
      count = await loc.count();
    } catch (err) {
      notes.push(`${spec.label}: count failed (${String(err).slice(0, 60)})`);
    }
    if (!count) continue;
    probed += 1;
    try {
      await loc.click({ timeout: 1200 });
      notes.push(`${spec.label}: accessibility-click`);
      return true;
    } catch (err) {
      notes.push(
        `${spec.label}: accessibility-click not actionable (${String(err).split('\n')[0].slice(0, 60)})`
      );
      if (await effectSeen()) {
        notes.push(
          `${spec.label}: effect already present after the timed-out click — not repeating it`
        );
        return true;
      }
    }
    try {
      await loc.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const init = {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: Math.round(r.x + r.width / 2),
          clientY: Math.round(r.y + r.height / 2),
          pointerId: 1,
        };
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
          const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
          el.dispatchEvent(new Ctor(type, init));
        }
      });
      notes.push(
        (await effectSeen())
          ? `${spec.label}: synthetic-press (effect visible)`
          : `${spec.label}: synthetic-press (no effect yet)`
      );
      return true;
    } catch (err) {
      notes.push(
        `${spec.label}: synthetic-press failed (${String(err).split('\n')[0].slice(0, 60)})`
      );
    }
    let box = null;
    try {
      box = await loc.boundingBox();
    } catch (err) {
      notes.push(`${spec.label}: no bounding box (${String(err).split('\n')[0].slice(0, 60)})`);
    }
    if (box) {
      const cx = Math.round(box.x + box.width / 2);
      const cy = Math.round(box.y + box.height / 2);
      if (cx < 0 || cy < 0 || cx > VW || cy > VH) {
        notes.push(`${spec.label}: off-screen at ${cx},${cy} — coordinate click skipped`);
        continue;
      }
      try {
        await page.mouse.click(cx, cy);
        notes.push(`${spec.label}: coordinate-click@${cx},${cy}`);
        return true;
      } catch (err) {
        notes.push(
          `${spec.label}: coordinate-click failed (${String(err).split('\n')[0].slice(0, 60)})`
        );
      }
    }
  }
  notes.push(`${spec.label}: no candidate matched (${probed} probed)`);
  return false;
}

/**
 * Read one marker group in the live DOM. A marker is an overlay id, an
 * attribute selector, or a pressed toggle whose accessible name contains a
 * pattern; areaMin and text refine the match. Patterns are strings because
 * page.evaluate serialises its argument.
 */
function readMarkers(page, markers) {
  return page.evaluate((ms) => {
    const acc = (el) =>
      `${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''} ${(el.innerText || el.textContent || '').replace(/\s+/g, ' ')}`
        .trim()
        .toLowerCase();
    for (const m of ms) {
      let els = [];
      if (m.overlay) els = [...document.querySelectorAll(`[data-overlay-id="${m.overlay}"]`)];
      else if (m.sel) els = [...document.querySelectorAll(m.sel)];
      else if (m.pressed)
        els = [...document.querySelectorAll('button,[role="button"]')].filter(
          (el) =>
            el.getAttribute('aria-pressed') === 'true' && acc(el).includes(m.pressed.toLowerCase())
        );
      else throw new Error(`state marker needs overlay, sel or pressed: ${JSON.stringify(m)}`);
      for (const el of els) {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (
          r.width < 2 ||
          r.height < 2 ||
          cs.display === 'none' ||
          cs.visibility === 'hidden' ||
          Number(cs.opacity) === 0
        )
          continue;
        if (m.areaMin && r.width * r.height < m.areaMin) continue;
        if (m.text && !new RegExp(m.text, 'i').test(el.innerText || el.textContent || '')) continue;
        return {
          marker: m.overlay || m.pressed || m.sel,
          w: Math.round(r.width),
          h: Math.round(r.height),
          area: Math.round(r.width * r.height),
        };
      }
    }
    return null;
  }, markers);
}

function describeMarkers(markers) {
  return markers.map((m) => m.overlay || m.pressed || m.sel).join(' | ');
}

/** Poll a marker group until it matches or the budget runs out. */
async function waitForMarker(page, markers, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const hit = await readMarkers(page, markers);
    if (hit) return hit;
    if (Date.now() >= deadline) return null;
    await wait(250);
  }
}

/**
 * A state's evidence is a list of groups: every group must match (AND) and a
 * group matches when any of its markers does (OR). Two-surface states therefore
 * cannot be reported as reached on the strength of one surface.
 */
async function matchGroups(page, groups, timeoutMs = 3000) {
  const matched = [];
  for (const group of groups) {
    const hit = await waitForMarker(page, group, timeoutMs);
    if (!hit) return { reached: false, matched, missing: describeMarkers(group) };
    matched.push(hit);
  }
  return { reached: true, matched, missing: null };
}

const evidenceText = (res) =>
  res.reached
    ? res.matched.map((m) => `${m.marker}=${m.w}x${m.h} (${m.area}px2)`).join(' + ')
    : `missing marker: ${res.missing}`;

const DRAWER_MARKER = [
  {
    sel: '[data-panel-id="detail-drawer"]',
    areaMin: 20000,
    text: 'ERF|Property Intelligence|Overview',
  },
];
const OMNI_MARKER = [{ overlay: 'omni-search', areaMin: 400 }];
const SPATIAL_QUERY_MARKER = [
  { sel: 'input[placeholder^="e.g. Show me commercial properties"]', areaMin: 100 },
];
const BUFFER_MARKER = [{ overlay: 'buffer-panel', areaMin: 400 }, { pressed: 'buffer' }];
const DRAW_MARKER = [
  { overlay: 'draw-toolbar', areaMin: 400 },
  { sel: '[aria-label="ArcGIS Pro Geoprocessing & Spatial Analysis"]' },
  { pressed: 'draw' },
];
const LEGEND_MARKER = [{ overlay: 'map-legend', areaMin: 20000 }];
const GEOPROCESSING_MARKER = [
  { overlay: 'geoprocessing-hud', areaMin: 5000 },
  { sel: '[aria-label="ArcGIS Pro Spatial Selection and Geoprocessing Engine"]', areaMin: 5000 },
];
const IS_3D_MARKER = [
  {
    sel: 'button[aria-pressed="true"][aria-label*="3D" i], button[aria-pressed="true"][aria-label*="2D" i]',
  },
];

/**
 * Drive the app the way a user would: zoom until the cadastre is legible, then
 * click candidate points until a parcel selects and the right dock opens.
 */
async function openRightDrawer(page, notes) {
  const box = await page.evaluate(() => {
    const el =
      document.getElementById('map-canvas') || document.querySelector('.maplibregl-canvas');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  if (!box) {
    notes.push('no map canvas to click');
    return null;
  }
  await activateControl(
    page,
    { label: 'zoom in', name: /^zoom in$/i, selectors: ['[aria-label="Zoom in"]'] },
    notes
  );
  await wait(700);
  for (const fy of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    for (const fx of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      await page.mouse.click(Math.round(box.x + box.w * fx), Math.round(box.y + box.h * fy));
      await wait(1200);
      const hit = await waitForMarker(page, DRAWER_MARKER, 1500);
      if (hit) {
        notes.push(`parcel selected at ${fx},${fy} of canvas`);
        return hit;
      }
    }
  }
  notes.push('no parcel selected the right dock');
  return null;
}

/** Open the omni-search palette: keyboard shortcut first, then the trigger. */
async function openSearch(page, notes) {
  for (const combo of ['ControlOrMeta+k', 'Control+k', 'Meta+k']) {
    try {
      await page.keyboard.press(combo);
      notes.push(`pressed ${combo}`);
    } catch (err) {
      notes.push(`${combo} press failed (${String(err).split('\n')[0].slice(0, 60)})`);
    }
    await wait(400);
    const hit = await waitForMarker(page, OMNI_MARKER, 1200);
    if (hit) return hit;
  }
  await activateControl(
    page,
    {
      label: 'omni search trigger',
      name: /search address, erf, ai spatial query/i,
      selectors: ['[aria-label="Search address, erf, AI spatial query, layers..."]'],
      text: 'Search address, erf, AI spatial query, layers...',
    },
    notes,
    OMNI_MARKER
  );
  return waitForMarker(page, OMNI_MARKER, 2500);
}

/** Expand the left dock "System & Intelligence" accordion and open a tool in it. */
async function openDockTool(page, toolLabel, notes, effect) {
  // A closed accordion does not render its payload at all, so the tool's own
  // label appearing in the body text is the accordion's effect.
  await activateControl(
    page,
    {
      label: 'system and intelligence accordion',
      name: /system & intelligence/i,
      selectors: ['[title="System & Intelligence"]', '[aria-label="System & Intelligence"]'],
      text: /system & intelligence/i,
    },
    notes,
    [{ sel: 'body', text: toolLabel }]
  );
  await wait(500);
  await activateControl(
    page,
    {
      label: toolLabel,
      name: new RegExp(toolLabel, 'i'),
      selectors: [`[title="${toolLabel}"]`, `[aria-label="${toolLabel}"]`],
    },
    notes,
    effect
  );
  await wait(600);
}

const STATES = {
  S0: {
    label: 'baseline chrome',
    groups: [[{ sel: '#map-canvas', areaMin: 10000 }]],
    drive: async () => 'no interaction required',
  },
  S1: {
    label: 'left dock / Property Intelligence',
    groups: [
      [{ sel: '[data-panel-id="left-discovery"]', areaMin: 30000, text: 'Property Intelligence' }],
    ],
    drive: async (page, notes) => {
      await activateControl(
        page,
        {
          label: 'expand property intelligence panel',
          name: /expand property intelligence panel/i,
          selectors: [
            '[aria-label="Expand Property Intelligence Panel"]',
            '[title="Expand Property Intelligence Panel"]',
          ],
        },
        notes
      );
      return 'clicked the expand-panel control if present';
    },
  },
  S2: {
    label: 'right dock / selected property',
    groups: [DRAWER_MARKER],
    drive: async (page, notes) => {
      const hit = await openRightDrawer(page, notes);
      return hit ? 'canvas click selected a parcel' : 'no parcel selection';
    },
  },
  S4: {
    label: 'omni search open',
    groups: [OMNI_MARKER],
    drive: async (page, notes) =>
      (await openSearch(page, notes)) ? 'search palette mounted' : 'search palette never mounted',
  },
  S5: {
    label: 'spatial query bar (AI Command)',
    groups: [SPATIAL_QUERY_MARKER],
    drive: async (page, notes) => {
      await openDockTool(page, 'AI Command', notes);
      return 'opened the System & Intelligence accordion and clicked AI Command';
    },
  },
  S6: {
    label: 'buffer engaged',
    groups: [BUFFER_MARKER],
    drive: async (page, notes) => {
      await activateControl(
        page,
        {
          label: 'buffer toggle',
          name: /^buffer$/i,
          selectors: [
            '[title="Open parametric buffer panel"]',
            '[title="Close parametric buffer panel"]',
            '[aria-label="Open parametric buffer panel"]',
          ],
        },
        notes
      );
      return 'toggled the buffer control';
    },
  },
  S7: {
    label: 'draw / measure tools',
    groups: [DRAW_MARKER],
    drive: async (page, notes) => {
      await activateControl(
        page,
        {
          label: 'draw toggle',
          name: /^draw$/i,
          selectors: ['[title="Drawing tools"]', '[aria-label="Drawing tools"]'],
        },
        notes
      );
      await wait(600);
      if (!(await waitForMarker(page, DRAW_MARKER, 1200))) {
        await activateControl(
          page,
          {
            label: 'gis tools',
            name: /gis tools/i,
            selectors: [
              '[aria-label="GIS Tools — Draw and Measure"]',
              '[title="Open GIS Drawing & Measure Tools"]',
            ],
          },
          notes
        );
      }
      return 'toggled draw, then the GIS tools panel as fallback';
    },
  },
  S8: {
    label: 'legend expanded',
    groups: [LEGEND_MARKER],
    drive: async (page, notes) => {
      await activateControl(
        page,
        {
          label: 'map legend expand',
          name: /expand map legend panel|legend/i,
          selectors: [
            '[aria-label="Expand map legend panel"]',
            '[title="Toggle active layer legend"]',
          ],
        },
        notes
      );
      return 'clicked the legend control';
    },
  },
  S9: {
    label: 'major overlay (geoprocessing HUD)',
    groups: [GEOPROCESSING_MARKER],
    drive: async (page, notes) => {
      (await waitForMarker(page, DRAW_MARKER, 1500)) ||
        (await activateControl(
          page,
          {
            label: 'gis tools',
            name: /gis tools/i,
            selectors: [
              '[aria-label="GIS Tools — Draw and Measure"]',
              '[title="Open GIS Drawing & Measure Tools"]',
            ],
          },
          notes
        ));
      await wait(700);
      await activateControl(
        page,
        {
          label: 'geoprocessing toggle',
          name: /arcgis geoprocessing|geoprocessing & spatial analysis/i,
          selectors: [
            '[aria-label="ArcGIS Pro Geoprocessing & Spatial Analysis"]',
            '[title="ArcGIS Pro Geoprocessing & Spatial Analysis"]',
          ],
        },
        notes
      );
      if (!(await waitForMarker(page, GEOPROCESSING_MARKER, 2500))) {
        // Last resort, and it is still only the app's own documented contract
        // (MapPage listens for capewise:open-geoprocessing), not a DOM fake-out.
        notes.push('dispatched capewise:open-geoprocessing (app event contract)');
        await page.evaluate(() =>
          window.dispatchEvent(new CustomEvent('capewise:open-geoprocessing'))
        );
      }
      return 'opened draw tools then the geoprocessing HUD';
    },
  },
  S10: {
    label: '3D camera plus spatial query',
    groups: [IS_3D_MARKER, SPATIAL_QUERY_MARKER],
    drive: async (page, notes) => {
      await activateControl(
        page,
        {
          label: '3d toggle',
          name: /switch to 3d view|3d perspective/i,
          selectors: ['[aria-label="Switch to 3D view"]', '[title="Switch to 3D perspective"]'],
        },
        notes
      );
      await wait(900);
      await openDockTool(page, 'AI Command', notes);
      return 'toggled 3D then opened the spatial query bar';
    },
  },
  S11: {
    label: 'buffer plus legend',
    groups: [BUFFER_MARKER, LEGEND_MARKER],
    drive: async (page, notes) => {
      await STATES.S6.drive(page, notes);
      await wait(600);
      await STATES.S8.drive(page, notes);
      return 'opened buffer, then legend';
    },
  },
};

/**
 * Put the page into a named state and prove it from the DOM. A state already
 * active at boot (the left dock is expanded by default on wide viewports) is
 * reported as reached with its measured evidence; a state whose markers never
 * appear is reported BLOCKED with the missing marker named.
 */
async function reachState(page, key) {
  const st = STATES[key];
  if (!st) {
    return { reached: false, evidence: `no driver registered for ${key}`, actions: [], label: key };
  }
  const notes = [];
  const first = await matchGroups(page, st.groups, 1500);
  if (first.reached) {
    return {
      reached: true,
      evidence: `already active at boot: ${evidenceText(first)}`,
      actions: notes,
      label: st.label,
    };
  }
  const action = await st.drive(page, notes);
  await wait(1000);
  const after = await matchGroups(page, st.groups, 3500);
  notes.push(String(action));
  return { reached: after.reached, evidence: evidenceText(after), actions: notes, label: st.label };
}

/**
 * Enumerate positioned, visible surfaces inside the map workspace.
 * Identity prefers the composition contract attributes so before/after runs
 * stay joinable across the refactor.
 */
async function collectSurfaces(page) {
  return page.evaluate(() => {
    const MIN_AREA = 400;
    const panelIds = ['left-discovery', 'detail-drawer', 'map-viewport'];
    const panelEl = (id) => document.querySelector(`[data-panel-id="${id}"]`);
    const inPanel = (el, id) => !!panelEl(id)?.contains(el);
    const regionOf = (el) => {
      for (const id of panelIds) if (inPanel(el, id)) return id;
      return 'chrome';
    };
    const rectOf = (el) => {
      const r = el?.getBoundingClientRect();
      return r
        ? {
            x: Math.round(r.x),
            y: Math.round(r.y),
            w: Math.round(r.width),
            h: Math.round(r.height),
          }
        : null;
    };
    const identityOf = (el) =>
      el.dataset?.overlayId ||
      el.id ||
      el.getAttribute('data-overlay') ||
      el.getAttribute('aria-label') ||
      (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28) ||
      (typeof el.className === 'string' ? el.className : '')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 3)
        .join('.');
    // Declared modal interaction locks (e.g. the omni-search scrim) are an
    // intentional pointer lock over the workspace, not a competing surface.
    const locks = [...document.querySelectorAll('[data-overlay-modal-lock]')].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        id: identityOf(el),
        innerOverlayIds: [...el.querySelectorAll('[data-overlay-id]')].map(
          (c) => c.dataset.overlayId
        ),
        rect: {
          x: Math.round(r.x),
          y: Math.round(r.y),
          w: Math.round(r.width),
          h: Math.round(r.height),
        },
      };
    });
    const out = [];
    const nodeToken = new WeakMap();
    let tokenSeq = 0;
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.position !== 'absolute' && cs.position !== 'fixed') continue;
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 14 || r.height < 14 || r.width * r.height < MIN_AREA) continue;
      if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue;
      const cls = typeof el.className === 'string' ? el.className : '';
      if (/mapboxgl-canvas|maplibregl-canvas/.test(cls)) continue;
      // Full-bleed non-interactive shells are layout scaffolding, not surfaces.
      const fullBleed = r.width > innerWidth * 0.98 && r.height > innerHeight * 0.9;
      if (fullBleed && cs.pointerEvents === 'none') continue;
      const tok = 'n' + tokenSeq++;
      nodeToken.set(el, tok);
      const anc = [];
      for (let pa = el.parentElement; pa; pa = pa.parentElement) {
        const t = nodeToken.get(pa);
        if (t) anc.push(t);
      }
      out.push({
        tok,
        anc,
        id: identityOf(el),
        zone: el.dataset?.overlayZone || null,
        locked: !!el.closest('[data-overlay-modal-lock]'),
        region: regionOf(el),
        cls: cls.slice(0, 120),
        rect: {
          x: Math.round(r.x),
          y: Math.round(r.y),
          w: Math.round(r.width),
          h: Math.round(r.height),
        },
        z: cs.zIndex,
        position: cs.position,
        pointerEvents: cs.pointerEvents,
        area: Math.round(r.width * r.height),
      });
    }
    return {
      surfaces: out,
      locks,
      viewport: { w: innerWidth, h: innerHeight },
      panels: Object.fromEntries(panelIds.map((id) => [id, rectOf(document.getElementById(id))])),
      canvas: rectOf(document.querySelector('#map-canvas')),
    };
  });
}

function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const t = Math.min(a.y + a.h, b.y + b.h);
  const w = r - x;
  const h = t - y;
  return w > 0 && h > 0 ? { x, y, w, h, area: w * h } : null;
}

/**
 * Grid-sample the canvas coverage of a surface list (8px cells => 64px2 each).
 * Returns null when there is no measurable canvas rect: the 3D camera path hides
 * the MapLibre canvas, and 0/0 would otherwise publish NaN as an occlusion
 * percentage.
 */
function occlusion(canvas, list) {
  if (!canvas || canvas.w < 1 || canvas.h < 1) return null;
  const covered = new Set();
  for (const s of list) {
    if (s.pointerEvents === 'none') continue;
    const hit = intersect(canvas, s.rect);
    if (!hit) continue;
    for (let x = hit.x; x < hit.x + hit.w; x += 8)
      for (let y = hit.y; y < hit.y + hit.h; y += 8) covered.add(`${x},${y}`);
  }
  return Math.min(Math.round((covered.size * 64 * 100) / (canvas.w * canvas.h)), 100);
}

function analyze({ surfaces, locks, canvas }) {
  // A declared modal interaction lock is measured, not trusted away: its rect is
  // removed from collision/occlusion accounting and reported explicitly, so an
  // intentional scrim cannot mask a real regression and cannot fake a clean cell.
  const lockScoped = surfaces.filter((s) => s.locked);
  const candidates = surfaces.filter((s) => !s.locked);
  // Drop pure ancestors whose rect is ~identical to a descendant (wrapper noise).
  const keep = candidates.filter(
    (s) =>
      !candidates.some(
        (o) =>
          o !== s &&
          o.rect.x === s.rect.x &&
          o.rect.y === s.rect.y &&
          o.rect.w === s.rect.w &&
          o.rect.h === s.rect.h
      )
  );
  const collisions = [];
  for (let i = 0; i < keep.length; i++) {
    for (let j = i + 1; j < keep.length; j++) {
      // A surface never collides with its own ancestor/descendant shell.
      if (keep[i].anc?.includes(keep[j].tok) || keep[j].anc?.includes(keep[i].tok)) continue;
      const hit = intersect(keep[i].rect, keep[j].rect);
      if (!hit || hit.area < 200) continue;
      const smaller = Math.min(keep[i].area, keep[j].area);
      collisions.push({
        a: keep[i].id,
        b: keep[j].id,
        az: keep[i].z,
        bz: keep[j].z,
        overlap: hit.area,
        pctOfSmaller: Math.round((hit.area / smaller) * 100),
      });
    }
  }
  collisions.sort((a, b) => b.overlap - a.overlap);
  return {
    surfaceCount: keep.length,
    collisions: collisions.slice(0, 60),
    canvasOcclusionPct: occlusion(canvas, keep),
    interactionLock: {
      present: locks.length > 0,
      ids: locks.map((l) => l.id),
      // Additive evidence: what the lock covers and what rides inside it.
      overlays: locks.flatMap((l) => l.innerOverlayIds),
      rect: locks[0]?.rect ?? null,
      scopedSurfaceCount: lockScoped.length,
      lockCanvasOcclusionPct: occlusion(canvas, lockScoped),
      surfaces: lockScoped.map((s) => ({
        id: s.id,
        zone: s.zone,
        ...s.rect,
        z: s.z,
        pe: s.pointerEvents,
      })),
    },
  };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const consoleErrors = [];
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 200)}`));

await page.addInitScript(() => {
  const devUser = {
    uid: 'o2U7PpFq2ofuPvVXNtxF9foxZdw1',
    email: 'fdavids0214@gmail.com',
    displayName: 'Super Admin',
    role: 'super_admin',
    tenantId: null,
    isSuperAdmin: true,
  };
  localStorage.setItem('capewise_dev_user', JSON.stringify(devUser));
  localStorage.setItem(
    'capewise_mock_user',
    JSON.stringify({
      uid: devUser.uid,
      email: devUser.email,
      displayName: devUser.displayName,
      photoURL: null,
      emailVerified: true,
    })
  );
  localStorage.setItem(
    'capewise_mock_profile',
    JSON.stringify({
      uid: devUser.uid,
      email: devUser.email,
      displayName: devUser.displayName,
      role: 'super_admin',
      tenantId: null,
      organizationName: 'CapeWise Platform',
      activeTenantId: null,
      permissions: ['*'],
    })
  );
  localStorage.setItem('capewise_active_role', 'super_admin');
  localStorage.setItem('capewise_force_bypass_errors', 'true');
  localStorage.setItem('capewise_browse_mode', 'general');
  localStorage.setItem('capewise_onboarding_completed', 'true');
  localStorage.setItem(`capewise_onboarded_${devUser.uid}`, 'true');
  localStorage.setItem('capewise_tour_completed', 'true');
  localStorage.setItem('vite-ui-theme', 'light');
});
await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
try {
  await page.waitForSelector('#map-canvas', { timeout: 25000 });
} catch {
  console.log(`[${STATE}] #map-canvas never appeared — auth redirect or boot failure`);
}
await wait(4500);
const reached = await reachState(page, STATE);
await wait(1200);

const snap = await collectSurfaces(page);
const report = {
  state: STATE,
  stateReached: reached.reached,
  stateLabel: reached.label,
  stateEvidence: reached.evidence,
  stateActions: reached.actions,
  label: LABEL,
  viewport: `${VW}x${VH}`,
  url: page.url(),
  title: await page.title(),
  generatedAt: new Date().toISOString(),
  canvasOcclusionPct: null,
  ...analyze(snap),
  surfaces: snap.surfaces.map((s) => ({
    id: s.id,
    zone: s.zone,
    ...s.rect,
    z: s.z,
    pe: s.pointerEvents,
    locked: s.locked,
  })),
  consoleErrors: consoleErrors.slice(0, 12),
};
const file = `${OUT}/${STATE}-${VW}x${VH}-${LABEL}.json`;
writeFileSync(file, JSON.stringify(report, null, 2));
await page.screenshot({ path: `${OUT}/${STATE}-${VW}x${VH}-${LABEL}.png`, fullPage: false });
await browser.close();

const lock = report.interactionLock;
console.log(
  `${STATE} @${VW}x${VH} [${LABEL}] reached=${report.stateReached} surfaces=${report.surfaceCount} collisions=${report.collisions.length} occlusion=${report.canvasOcclusionPct}% modalLock=${lock.present ? `yes(${lock.ids.join(',')}) scoped=${lock.scopedSurfaceCount} lockOcclusion=${lock.lockCanvasOcclusionPct}%` : 'no'} errors=${report.consoleErrors.length}`
);
console.log(`  state: ${report.stateLabel} — ${report.stateEvidence}`);
for (const a of report.stateActions) console.log(`  action: ${a}`);
for (const c of report.collisions.slice(0, 14))
  console.log(
    `  OVERLAP ${c.overlap}px2 (${c.pctOfSmaller}% of smaller) z${c.az} "${c.a}"  x  z${c.bz} "${c.b}"`
  );
console.log(`  wrote ${file}`);
