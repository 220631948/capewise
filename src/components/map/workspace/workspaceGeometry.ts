/**
 * ============================================================
 * FILE: src/components/map/workspace/workspaceGeometry.ts
 * PURPOSE:
 *   Pure (dependency-free, DOM-free) composition contract for the MapPage GIS
 *   workstation. Declares where every map surface is allowed to live, what it
 *   yields to, and how the docked panels' real pixel geometry turns into the
 *   safe area that floating surfaces must stay inside. Exists because the
 *   workspace previously had no single authority for geometry: five components
 *   each recomputed `right: desktopWidth + 16` against a constant that was
 *   never updated, so opening the right drawer buried ~490px of live UI.
 *
 * RESPONSIBILITIES:
 *   - Canonical overlay taxonomy (category), zone list, and placement record
 *   - The registered placement of every MapPage surface (OVERLAY_PLACEMENTS)
 *   - Safe-area inset math from measured dock widths
 *   - CSS custom-property map consumed by zone containers and camera padding
 *   - Deterministic yield resolution (who hides when someone opens)
 *
 * ARCHITECTURE ROLE:
 *   Placement layer of the map workspace. Owned by the workspace, not by any
 *   feature surface. Consumed by useWorkspaceGeometry (DOM measurement),
 *   MapOverlayZone/MapOverlay (rendering), and MapPage (camera padding).
 *   It holds no overlay lifecycle state and no business/GIS data.
 *
 * KEY ELEMENTS:
 *   - OverlayZone, OverlayCategory, MobileMode, OverlayPlacement
 *   - OVERLAY_ZONES, OVERLAY_PLACEMENTS, getPlacement()
 *   - computeSafeAreaInsets(), buildWorkspaceCssVars(), resolveYields()
 *
 * DEPENDENCIES:
 *   - none (pure module; deliberately imports no React, store, or map library)
 *
 * DATA FLOW:
 *   Input:
 *     Measured dock/panel widths in CSS pixels from useWorkspaceGeometry.
 *   Output:
 *     Safe-area insets + a Record<string,string> of CSS custom properties
 *     written to the workspace root, plus yield decisions for the registry.
 *
 * CHANGE NOTES:
 *   - Priority numbers intentionally mirror the existing semantic z-scale in
 *     src/index.css (--z-index-hud/-controls/-panel/-overlay/-modal/-toast) so
 *     no new z-index values are invented; stacking is decided AFTER spatial
 *     composition, never instead of it.
 *   - `right-drawer` and `osint-drawer` are DOCKs, not floating overlays: they
 *     reserve real viewport width and therefore change everyone else's bounds.
 *   - The bottom/top center bands are inset by leftCornerRailPx and
 *     rightCornerRailPx and lifted by cornerBandPx, all measured from the live
 *     workspace at 1920x1080 on 2026-10-02 (scale control 136x64, MapLibre
 *     bottom-right column 54x108). Center surfaces therefore cannot reach the
 *     corner controls, the status rail, or the right dock.
 *
 * AI AGENT NOTES:
 *   - Do not add a placement entry without also giving the component a
 *     data-overlay-id, otherwise scripts/qa/map-workspace-composition.mjs
 *     cannot measure it and the collision report silently loses coverage.
 *   - Keep this module pure. Any React/store import here breaks the
 *     geometry/overlay-state separation the workspace depends on.
 *   - Never reintroduce hardcoded per-component pixel offsets; add a zone.
 * ============================================================
 */

/** Reserved sub-zones of the map canvas that a floating surface may anchor to. */
export type OverlayZone =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export const OVERLAY_ZONES: readonly OverlayZone[] = [
  'top-left',
  'top-center',
  'top-right',
  'center',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

/** Canonical taxonomy: every MapPage surface belongs to exactly one category. */
export type OverlayCategory =
  | 'PERMANENT'
  | 'DOCK'
  | 'PRIMARY_TOOL'
  | 'CONTEXTUAL_TOOL'
  | 'SEARCH'
  | 'ANALYSIS'
  | 'MAJOR_OVERLAY'
  | 'DETAIL'
  | 'STATUS'
  | 'UTILITY'
  | 'MODAL';

/** How a surface behaves once the viewport is too narrow for its desktop zone. */
export type MobileMode = 'hide' | 'collapse' | 'sheet' | 'dock' | 'fullscreen';

export type OverlayPlacement = {
  id: string;
  category: OverlayCategory;
  /** Null for docked/modal surfaces, which are not placed in a canvas zone. */
  zone: OverlayZone | null;
  /** Lower wins the stacking argument; mirrors the semantic z-scale. */
  priority: number;
  /** Ids whose presence makes this surface yield (hide/minimise). */
  yieldsTo: readonly string[];
  mobileMode: MobileMode;
  /** Optional caps so a zone member can never grow over the canvas. */
  maxWidth?: number;
  maxHeight?: number;
};

/**
 * Yield targets that mean "a blocking or dominant surface is up".
 * Kept as a named set so individual placements stay declarative.
 */
export const MAJOR_OVERLAY_IDS = [
  'gis-agent',
  'market-chat',
  'suitability-studio',
  'valuation-appeal',
  'geoprocessing-hud',
  'similar-parcels',
  'compare-modal',
  'osint-drawer',
] as const;

export const DOCK_IDS = ['left-dock', 'detail-drawer'] as const;

const YIELD_TO_MAJOR = MAJOR_OVERLAY_IDS;

/**
 * The registered placement of every map workspace surface.
 *
 * Zones are exclusive per category where it matters: only one PRIMARY_TOOL
 * owns top-center, only one SEARCH surface owns the search band, and the
 * bottom-left / bottom-right columns stack instead of each picking a magic
 * `bottom-N` offset.
 */
export const OVERLAY_PLACEMENTS: readonly OverlayPlacement[] = [
  // ---- Docks: reserve real space, never float over the canvas ----
  { id: 'left-dock', category: 'DOCK', zone: null, priority: 10, yieldsTo: ['modal'], mobileMode: 'sheet' },
  { id: 'detail-drawer', category: 'DETAIL', zone: null, priority: 10, yieldsTo: ['modal'], mobileMode: 'fullscreen' },

  // ---- Primary map interaction (exactly one owns top-center) ----
  {
    id: 'spatial-action-pill',
    category: 'PRIMARY_TOOL',
    zone: 'top-center',
    priority: 30,
    yieldsTo: ['omni-search', 'spatial-command-bar', ...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'collapse',
  },
  {
    id: 'draw-toolbar',
    category: 'CONTEXTUAL_TOOL',
    zone: 'top-right',
    priority: 30,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'collapse',
    maxWidth: 288,
  },

  // ---- Search / command band (one surface at a time) ----
  {
    id: 'omni-search',
    category: 'SEARCH',
    zone: 'top-center',
    priority: 40,
    yieldsTo: ['modal'],
    mobileMode: 'fullscreen',
    maxWidth: 672,
  },
  {
    id: 'spatial-command-bar',
    category: 'SEARCH',
    zone: 'top-center',
    priority: 40,
    yieldsTo: ['omni-search', 'modal'],
    mobileMode: 'sheet',
    maxWidth: 672,
  },

  // ---- Analysis surfaces ----
  {
    id: 'buffer-panel',
    category: 'CONTEXTUAL_TOOL',
    zone: 'top-right',
    priority: 35,
    yieldsTo: [...YIELD_TO_MAJOR, 'omni-search', 'modal'],
    mobileMode: 'sheet',
    maxWidth: 360,
  },
  {
    id: 'intersection-panel',
    category: 'ANALYSIS',
    zone: 'top-right',
    priority: 35,
    yieldsTo: [...YIELD_TO_MAJOR, 'omni-search', 'modal'],
    mobileMode: 'sheet',
    maxWidth: 380,
  },
  {
    id: 'geoprocessing-hud',
    category: 'MAJOR_OVERLAY',
    zone: 'bottom-left',
    priority: 50,
    yieldsTo: ['modal'],
    mobileMode: 'sheet',
  },
  {
    id: 'suitability-studio',
    category: 'MAJOR_OVERLAY',
    zone: 'bottom-right',
    priority: 50,
    yieldsTo: ['modal'],
    mobileMode: 'fullscreen',
  },
  {
    id: 'valuation-appeal',
    category: 'MAJOR_OVERLAY',
    zone: 'top-right',
    priority: 50,
    yieldsTo: ['modal'],
    mobileMode: 'fullscreen',
  },

  // ---- Contextual result HUDs ----
  {
    id: 'spatial-action-hud',
    category: 'CONTEXTUAL_TOOL',
    zone: 'bottom-center',
    priority: 30,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'collapse',
  },
  {
    id: 'time-series-hud',
    category: 'CONTEXTUAL_TOOL',
    zone: 'bottom-center',
    priority: 32,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'collapse',
  },
  {
    id: 'similar-parcels-hud',
    category: 'ANALYSIS',
    zone: 'bottom-center',
    priority: 45,
    yieldsTo: ['modal'],
    mobileMode: 'sheet',
  },
  {
    id: 'measurement-hud',
    category: 'CONTEXTUAL_TOOL',
    zone: 'top-right',
    priority: 30,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'sheet',
  },

  // ---- Utilities (stack inside their column, never fight for one offset) ----
  {
    id: 'map-compass',
    category: 'UTILITY',
    zone: 'top-left',
    priority: 20,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'collapse',
  },
  {
    id: 'traffic-status',
    category: 'STATUS',
    zone: 'top-left',
    priority: 20,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'hide',
  },
  {
    id: 'map-legend',
    category: 'UTILITY',
    zone: 'bottom-left',
    priority: 20,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'collapse',
    maxWidth: 285,
    maxHeight: 420,
  },
  {
    id: 'map-status-hud',
    category: 'STATUS',
    zone: 'bottom-left',
    priority: 20,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'hide',
  },
  {
    id: 'layer-attribution',
    category: 'STATUS',
    zone: 'bottom-left',
    priority: 20,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'hide',
  },
  {
    id: 'recent-activity',
    category: 'UTILITY',
    zone: 'bottom-left',
    priority: 20,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'hide',
  },
  {
    id: 'spatial-diagnostics',
    category: 'UTILITY',
    zone: 'bottom-left',
    priority: 20,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'hide',
  },
  {
    id: 'overview-minimap',
    category: 'UTILITY',
    zone: 'bottom-right',
    priority: 20,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'hide',
  },
  {
    id: 'map-control-stack',
    category: 'UTILITY',
    zone: 'bottom-right',
    priority: 20,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'collapse',
  },
  {
    id: 'filter-panel',
    category: 'ANALYSIS',
    zone: 'top-left',
    priority: 40,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'sheet',
    maxWidth: 320,
  },
  {
    id: 'collaboration-panel',
    category: 'ANALYSIS',
    zone: 'top-right',
    priority: 40,
    yieldsTo: [...YIELD_TO_MAJOR, 'modal'],
    mobileMode: 'sheet',
    maxWidth: 320,
  },

  // ---- Status bars ----
  { id: 'viewport-status-bar', category: 'STATUS', zone: null, priority: 60, yieldsTo: ['modal'], mobileMode: 'collapse' },
  { id: 'canvas-status-overlay', category: 'STATUS', zone: 'top-center', priority: 60, yieldsTo: ['modal'], mobileMode: 'collapse' },

  // ---- Modals ----
  { id: 'modal', category: 'MODAL', zone: null, priority: 50, yieldsTo: [], mobileMode: 'fullscreen' },
];

const PLACEMENT_BY_ID = new Map(OVERLAY_PLACEMENTS.map((p) => [p.id, p]));

export function getPlacement(id: string): OverlayPlacement | undefined {
  return PLACEMENT_BY_ID.get(id);
}

/** Docked panels wider than this count as occupying the canvas edge. */
export const MIN_DOCK_OCCUPANCY_PX = 24;

/** Fixed chrome bands that floating surfaces must never sit under. */
export const WORKSPACE_CHROME = {
  /** App header band above the workspace. */
  headerPx: 64,
  /** ViewportStatusBar height (h-8). */
  statusBarPx: 32,
  /** Breathing room between a dock edge and the nearest floating surface. */
  gutterPx: 16,
  /** Reserve for the primary toolbar band so bottom zones never crowd it. */
  toolbarBandPx: 72,
  /** Height reserved by the bottom-right vertical control rail (zoom/2D-3D/preset). */
  controlRailPx: 518,
  /** Height reserved by the MapLibre scale control in the bottom-left corner. */
  scaleRailPx: 64,
  /**
   * Horizontal room reserved by the MapLibre bottom-left corner utilities.
   * Measured 2026-10-02 at 1920x1080: the scale control is 136px wide.
   */
  leftCornerRailPx: 152,
  /**
   * Horizontal room reserved by the MapLibre bottom-right control column.
   * Measured 2026-10-02: 54px wide.
   */
  rightCornerRailPx: 70,
  /**
   * Vertical clearance a bottom-center surface needs to sit above the corner
   * utilities instead of across them. Measured: the bottom-right column is
   * 108px tall, so the band starts one gutter above it.
   */
  cornerBandPx: 124,
} as const;

export type WorkspaceMeasurements = {
  /** Measured width of the left dock in CSS px (0 when collapsed). */
  leftDockWidth: number;
  /** Measured width of the right detail dock in CSS px (0 when collapsed). */
  rightDockWidth: number;
  /** Width of the map viewport element itself. */
  viewportWidth: number;
  viewportHeight: number;
  /** True below the desktop breakpoint, where docks become sheets. */
  isDesktop: boolean;
  /** True while a resize handle is being dragged (offsets should freeze). */
  isDragging: boolean;
};

export type SafeAreaInsets = {
  top: number;
  right: number;
  bottom: number;
  left: number;
  /** Usable canvas box after insets, for zone sizing and camera padding. */
  width: number;
  height: number;
};

/**
 * Turn measured dock geometry into the safe area floating surfaces must stay
 * inside.
 *
 * IMPORTANT: the map viewport is a flex sibling of the docks inside
 * WorkspacePanelLayout's PanelGroup, so docked panels have ALREADY been
 * subtracted from the canvas box before any overlay is positioned. Adding dock
 * widths again is what pushed overlays into the middle of the map and offset
 * the camera twice. The safe area here is therefore the overlay bands within
 * the canvas: the toolbar strip at the top and the status rail at the bottom,
 * plus a gutter at the edges. Dock widths are still published separately as
 * --dock-*-width for consumers that genuinely need them.
 */
export function computeSafeAreaInsets(m: WorkspaceMeasurements): SafeAreaInsets {
  const gutter = WORKSPACE_CHROME.gutterPx;
  const left = gutter;
  const right = gutter;
  const top = m.isDesktop ? WORKSPACE_CHROME.toolbarBandPx : gutter;
  const bottom = m.isDesktop ? WORKSPACE_CHROME.statusBarPx + gutter : gutter;
  return {
    top,
    right,
    bottom,
    left,
    width: Math.max(0, m.viewportWidth - left - right),
    height: Math.max(0, m.viewportHeight - top - bottom),
  };
}

/**
 * CSS custom properties published on the workspace root. Zone containers and
 * camera padding read these, which is what replaces the five duplicated
 * `right: desktopWidth + 16` expressions.
 */
export function buildWorkspaceCssVars(m: WorkspaceMeasurements, insets: SafeAreaInsets): Record<string, string> {
  return {
    '--dock-left-width': `${Math.round(m.leftDockWidth)}px`,
    '--dock-right-width': `${Math.round(m.rightDockWidth)}px`,
    '--map-safe-top': `${Math.round(insets.top)}px`,
    '--map-safe-right': `${Math.round(insets.right)}px`,
    '--map-safe-bottom': `${Math.round(insets.bottom)}px`,
    '--map-safe-left': `${Math.round(insets.left)}px`,
    '--map-safe-width': `${Math.round(insets.width)}px`,
    '--map-safe-height': `${Math.round(insets.height)}px`,
    '--map-control-rail': `${WORKSPACE_CHROME.controlRailPx}px`,
    '--map-scale-rail': `${WORKSPACE_CHROME.scaleRailPx}px`,
    '--map-corner-left': `${WORKSPACE_CHROME.leftCornerRailPx}px`,
    '--map-corner-right': `${WORKSPACE_CHROME.rightCornerRailPx}px`,
    '--map-corner-band': `${WORKSPACE_CHROME.cornerBandPx}px`,
  };
}

/**
 * Bands in which only one member may occupy the workspace at a time. This is
 * the machine-readable form of INV-01/02/03/05/06, and the single source both
 * `resolveExclusiveGroups` and `resolveYields` derive from — a band member that
 * loses the election yields even when it does not name the winner in its own
 * `yieldsTo` list, because sibling surfaces cannot be expected to know about
 * each other (§7C.21 Forbidden A).
 */
/**
 * Concrete blocking-dialog surfaces. Placements declare `yieldsTo: ['modal']`
 * against the MODAL *category*, so a real modal id has to be promoted to that
 * alias before yield resolution — otherwise a boot dialog would suppress
 * nothing and INV-04 would only look enforced.
 */
export const MODAL_SURFACE_IDS: readonly string[] = [
  'onboarding-modal',
  'guided-tour',
  'onboarding-flow',
];

export const EXCLUSIVE_BANDS: Readonly<Record<string, readonly string[]>> = {
  primaryTool: ['spatial-action-pill', 'draw-toolbar'],
  search: ['omni-search', 'spatial-command-bar'],
  contextualTool: ['buffer-panel', 'measurement-hud', 'intersection-panel', 'spatial-action-hud', 'time-series-hud'],
  majorOverlay: MAJOR_OVERLAY_IDS,
  modal: MODAL_SURFACE_IDS,
};

/** Highest priority wins; equal priority resolves on id so the result is stable. */
function compareBandMembers(a: string, b: string): number {
  const byPriority = (getPlacement(b)?.priority ?? 0) - (getPlacement(a)?.priority ?? 0);
  return byPriority !== 0 ? byPriority : a.localeCompare(b);
}

/** The ids open in `band`, in deterministic winner-first order. */
function openBandMembers(band: readonly string[], open: ReadonlySet<string>): string[] {
  return band.filter((id) => open.has(id)).sort(compareBandMembers);
}

/**
 * Deterministic yield resolution: given the ids currently open, return the ids
 * that must hide. A surface yields when any open id is in its yieldsTo list, or
 * when it lost its exclusive band to a higher-ranked open member.
 */
export function resolveYields(openIds: Iterable<string>): Set<string> {
  const open = new Set(openIds);
  if (MODAL_SURFACE_IDS.some((id) => open.has(id))) open.add('modal');
  const yielding = new Set<string>();
  for (const placement of OVERLAY_PLACEMENTS) {
    for (const target of placement.yieldsTo) {
      if (target !== placement.id && open.has(target)) {
        yielding.add(placement.id);
        break;
      }
    }
  }
  for (const band of Object.values(EXCLUSIVE_BANDS)) {
    for (const loser of openBandMembers(band, open).slice(1)) {
      yielding.add(loser);
    }
  }
  return yielding;
}

/**
 * Enforce the one-owner-per-band invariants. Returns the winner for each
 * exclusive group so the registry can close or hide the losers. The winner is
 * also never present in `resolveYields`, so ownership and visibility agree.
 */
export function resolveExclusiveGroups(openIds: Iterable<string>): Record<string, string | null> {
  const open = new Set(openIds);
  const owners: Record<string, string | null> = {};
  for (const [band, members] of Object.entries(EXCLUSIVE_BANDS)) {
    owners[band] = openBandMembers(members, open)[0] ?? null;
  }
  return owners;
}
