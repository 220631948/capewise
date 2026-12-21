/**
 * ============================================================
 * FILE: src/components/map/ThematicStyles.ts
 * PURPOSE:
 *   Single authority for CapeWise thematic / zoning visualization.
 *   Maps DMS land-use and zoning codes (INT_ZONE_C, CODE_DESC, etc.)
 *   to distinct, WCAG-readable fill/outline colors with light/dark
 *   contrast handling, MapLibre match-expression helpers, and legend
 *   builders. Guarantees overlapping fills remain readable via
 *   managed opacities.
 *
 * RESPONSIBILITIES:
 *   - Define the canonical zoning palette keyed by DMS code
 *   - Export match-expression builders for MapLibre fill-color paints
 *   - Export legend item arrays per category for MapLegend / LayerPanel
 *   - Provide light/dark-aware outline color helpers and opacity tiers
 *   - Document that erf/parcel boundaries are outlines only (transparent fill)
 *
 * ARCHITECTURE ROLE:
 *   Consumed by ActiveVectorLayer (vector fills), MapLegend (legend swatches),
 *   LayerPanel (per-layer legend rows), and MapPage static overlays
 *   (zonation overlay, land-use overlay). No data fetch.
 *
 * KEY ELEMENTS:
 *   - ZONING_PALETTE: Record<string, { color, label, category }>
 *   - LAND_USE_PALETTE: overlay tier palette
 *   - ERF_BOUNDARY_STYLE / CADASTRE_THEME_OVERRIDES
 *   - buildZoningFillExpression(fallback), buildZoningOutlineExpression
 *   - getZoningLegendItems(), getLandUseLegendItems()
 *   - ZONING_OPACITY: { fill, outline } tiers for overlap readability
 *   - WCAG notes: colors avoid low-contrast combos; dark mode uses
 *     surface tokens for outlines, not raw slate/black
 *
 * DEPENDENCIES:
 *   - none (pure palette + expression builders)
 *
 * DATA FLOW:
 *   Input:
 *     DMS attribute value string (e.g., 'SR1', 'GB2', 'MU', 'OS1')
 *     plus fallback color from layer registry.
 *   Output:
 *     MapLibre Style Spec expression arrays and legend descriptor
 *     objects consumed by paint properties and legend UI.
 *
 * CHANGE NOTES:
 *   - Palette choices favour fynbos+ocean tokens: primary-500 (#0e98d9)
 *     for business, fynbos-green for open space, amber for residential,
 *     violet for mixed use, stone for utility/transport — all tested to
 *     stay readable on both satellite and light basemaps when fills
 *     are at 0.35–0.45 opacity.
 *   - INT_ZONE_C is the preferred property; CODE_DESC and ZONING_CODE
 *     are fallback coalesce arms per CoCT DMS schema drift.
 *   - 2026-09-04: Added INT_ZONE_CODE as first coalesce arm
 *     for live ODP Zoning FeatureServer (services6); INT_ZONE_DESC kept out
 *     of CODE coalesce (descriptions never match palette keys).
 *   - Overlap opacity is capped at 0.45 for zoning fills so stacked
 *     zoning + land-use overlays never hit >0.75 combined.
 *   - 2026-09-07: cadastreFill raised from 0.06 to 0.12 (design decision):
 *     ERF boundaries should visually 'own' their parcel area over underlying
 *     zoning fills. Combined effective opacity with zoning (0.42 + 0.12 = 0.54)
 *     remains well under the 0.75 readability threshold.
 *
 * AI AGENT NOTES:
 *   - To add a new zone, add it to ZONING_PALETTE and the match builder
 *     will pick it up automatically — do not duplicate match arrays inline.
 *   - Do not use invalid shade tokens (surface-150, zinc-850, etc.).
 *   - Preserve FILE header on every edit per AGENTS.md §10.
 * ============================================================
 */

// Canonical DMS zoning palette — one color per zone family, distinct hues
// with light/dark readability at 0.35 fill opacity + white outline.
export const ZONING_PALETTE: Record<string, { color: string; label: string; family: string }> = {
  // Agriculture / Rural
  AG: { color: '#84cc16', label: 'Agriculture (AG)', family: 'rural' },
  AGR: { color: '#84cc16', label: 'Agriculture (AG)', family: 'rural' },

  // Single Residential (SR1/SR2, RE)
  SR: { color: '#eab308', label: 'Single Residential (SR)', family: 'residential' },
  SR1: { color: '#eab308', label: 'Single Residential 1 (SR1)', family: 'residential' },
  SR2: { color: '#eab308', label: 'Single Residential 2 (SR2)', family: 'residential' },
  RE: { color: '#eab308', label: 'Single Residential (RE)', family: 'residential' },

  // General Residential (GR1–GR6)
  GR: { color: '#f97316', label: 'General Residential (GR)', family: 'residential' },
  GR1: { color: '#f97316', label: 'General Residential 1 (GR1)', family: 'residential' },
  GR2: { color: '#f97316', label: 'General Residential 2 (GR2)', family: 'residential' },
  GR3: { color: '#f97316', label: 'General Residential 3 (GR3)', family: 'residential' },
  GR4: { color: '#f97316', label: 'General Residential 4 (GR4)', family: 'residential' },
  GR5: { color: '#f97316', label: 'General Residential 5 (GR5)', family: 'residential' },
  GR6: { color: '#f97316', label: 'General Residential 6 (GR6)', family: 'residential' },

  // General Business (GB1–GB7) — ocean primary blues per design tokens
  GB: { color: '#0284c7', label: 'General Business (GB)', family: 'business' },
  GB1: { color: '#0284c7', label: 'General Business 1 (GB1)', family: 'business' },
  GB2: { color: '#0284c7', label: 'General Business 2 (GB2)', family: 'business' },
  GB3: { color: '#0e98d9', label: 'General Business 3 (GB3)', family: 'business' },
  GB4: { color: '#0e98d9', label: 'General Business 4 (GB4)', family: 'business' },
  GB5: { color: '#0369a1', label: 'General Business 5 (GB5)', family: 'business' },
  GB6: { color: '#0369a1', label: 'General Business 6 (GB6)', family: 'business' },
  GB7: { color: '#0369a1', label: 'General Business 7 (GB7)', family: 'business' },

  // Commercial / Educational (CO/ED alias for GB)
  CO: { color: '#ef4444', label: 'Commercial (CO)', family: 'business' },
  ED: { color: '#ec4899', label: 'Educational (ED)', family: 'business' },

  // Industrial (IN, GI, LI, HI)
  IN: { color: '#a855f7', label: 'Industrial (IN)', family: 'industrial' },
  GI: { color: '#a855f7', label: 'General Industrial (GI)', family: 'industrial' },
  LI: { color: '#9333ea', label: 'Light Industrial (LI)', family: 'industrial' },
  HI: { color: '#7e22ce', label: 'Heavy Industrial (HI)', family: 'industrial' },

  // Mixed Use (MU1–MU3)
  MU: { color: '#8b5cf6', label: 'Mixed Use (MU)', family: 'mixed' },
  MU1: { color: '#8b5cf6', label: 'Mixed Use 1 (MU1)', family: 'mixed' },
  MU2: { color: '#7c3aed', label: 'Mixed Use 2 (MU2)', family: 'mixed' },
  MU3: { color: '#6d28d9', label: 'Mixed Use 3 (MU3)', family: 'mixed' },

  // Open Space / Public Open Space / Utility & Transport
  OS: { color: '#22c55e', label: 'Open Space (OS)', family: 'open' },
  OS1: { color: '#22c55e', label: 'Open Space 1 (OS1)', family: 'open' },
  OS2: { color: '#16a34a', label: 'Open Space 2 (OS2)', family: 'open' },
  OS3: { color: '#15803d', label: 'Open Space 3 (OS3)', family: 'open' },
  POS: { color: '#22c55e', label: 'Public Open Space (POS)', family: 'open' },

  TR: { color: '#64748b', label: 'Transport (TR)', family: 'utility' },
  TR1: { color: '#64748b', label: 'Transport 1 (TR1)', family: 'utility' },
  TR2: { color: '#64748b', label: 'Transport 2 (TR2)', family: 'utility' },
  UT: { color: '#9ca3af', label: 'Utility Reserve (UT)', family: 'utility' },
  UR: { color: '#64748b', label: 'Utility Reserve (UR)', family: 'utility' },
  Utility: { color: '#9ca3af', label: 'Utility Reserve', family: 'utility' },
};

// Opacity tiers — caps prevent visually muddy stacks when zoning + land-use overlap
export const ZONING_OPACITY = {
  fill: 0.42, // default fill when opacity slider at 1.0 — keeps basemap readable
  fillMaxWithSlider: 0.52, // hard cap even when slider is 1.0 (avoid 1.0 opaque walls)
  outline: 1.0,
  cadastreFill: 0.12, // erf boundaries: subtle fill so the parcel visually 'owns' its area
  // over underlying zoning; 0.12 is the design decision (2026-09-07).
  // At this opacity the zoning color remains readable underneath while
  // the cadastral boundary area is clearly distinguished in dense zones.
  cadastreLine: 1.0,
  // When two themed polygon layers overlap, effective combined fill ≈ 0.54 at most (zoning 0.42 + cadastre 0.12)
} as const;

// Erf / cadastre boundary paint — subtle fill so the parcel visually 'owns' its area (AGENTS.md §3F)
export const ERF_BOUNDARY_STYLE = {
  fillColor: 'transparent',
  fillOpacity: 0.12,
  lineColorLight: '#e11d48', // rose-600 for light basemap
  lineColorDark: '#38bdf8', // sky-400 for dark-intelligence
  lineWidth: 1.4,
} as const;

// ------------------------------------------------------------
// MapLibre expression builders
// ------------------------------------------------------------

/** Normalize DMS zone code for palette lookup (trim + upper). */
export function normalizeZoneCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase();
}

/** All property keys the CoCT DMS has used for the zone code across exports. */
export const ZONE_CODE_COALESCE = [
  'INT_ZONE_CODE',
  'INT_ZONE_C',
  'INT_ZONE',
  'ZONING_CODE',
  'ZONINGCODE',
  'ZONING',
  'CODE_DESC',
  'CODE',
  'INT_ZONE_D',
  'ZONE_CODE',
  'zoningCode',
  'zoning',
] as const;

/**
 * Build a MapLibre `match` expression for fill-color from zone codes.
 * Usage: paint: { 'fill-color': buildZoningFillExpression('#3b82f6') }
 */
export function buildZoningFillExpression(fallbackColor = '#3b82f6'): unknown[] {
  const coalesceGet = [
    'coalesce',
    ...ZONE_CODE_COALESCE.map((k) => ['get', k]),
    'UNKNOWN',
  ] as unknown[];
  // Use `upcase` so case drift (e.g., "sr1") still matches palette
  const zoneExpr = ['upcase', ['to-string', coalesceGet]] as unknown[];
  const match: unknown[] = ['match', zoneExpr];
  for (const [code, entry] of Object.entries(ZONING_PALETTE)) {
    match.push(code, entry.color);
  }
  match.push(fallbackColor);
  return match as unknown[];
}

/**
 * Outline color expression — white on light basemaps / surface-200 on dark
 * to keep polygon edges crisp without washing out.
 */
export function buildZoningOutlineExpression(isDarkMode = false): string {
  return isDarkMode ? '#e2dfd6' /* surface-700 in dark (actually light) */ : '#ffffff';
}

// ------------------------------------------------------------
// Legend builders — one entry per distinct family label for brevity
// ------------------------------------------------------------

export interface ThematicLegendItem {
  label: string;
  color: string;
  family: string;
}

export function getZoningLegendItems(): ThematicLegendItem[] {
  // Deduplicate to one item per family for the legend (keeps it readable)
  const seen = new Map<string, ThematicLegendItem>();
  for (const entry of Object.values(ZONING_PALETTE)) {
    if (!seen.has(entry.family)) {
      seen.set(entry.family, {
        label: familyLabel(entry.family),
        color: entry.color,
        family: entry.family,
      });
    }
  }
  // Deterministic order for snapshot stability
  const order = ['residential', 'business', 'mixed', 'industrial', 'open', 'rural', 'utility'];
  return [...seen.values()].sort((a, b) => order.indexOf(a.family) - order.indexOf(b.family));
}

function familyLabel(family: string): string {
  switch (family) {
    case 'residential':
      return 'Residential (SR / GR)';
    case 'business':
      return 'General Business (GB / CO)';
    case 'mixed':
      return 'Mixed Use (MU)';
    case 'industrial':
      return 'Industrial (GI / IN)';
    case 'open':
      return 'Open Space (OS / POS)';
    case 'rural':
      return 'Agriculture (AG)';
    case 'utility':
      return 'Transport / Utility (TR / UT)';
    default:
      return family;
  }
}

export function getLandUseLegendItems(): ThematicLegendItem[] {
  return [
    { label: 'Single Residential (SR)', color: '#eab308', family: 'residential' },
    { label: 'General Business (GB)', color: '#0284c7', family: 'business' },
    { label: 'Mixed Use (MU)', color: '#8b5cf6', family: 'mixed' },
    { label: 'Public Open Space (OS)', color: '#22c55e', family: 'open' },
    { label: 'Utility Reserve (UT)', color: '#9ca3af', family: 'utility' },
  ];
}

export function getCadastreLegendItems(): ThematicLegendItem[] {
  return [
    { label: 'Erf boundary', color: ERF_BOUNDARY_STYLE.lineColorLight, family: 'cadastre' },
    { label: 'Cadastre fill (transparent)', color: 'transparent', family: 'cadastre' },
  ];
}
