/**
 * ============================================================
 * FILE: src/utils/siteAssemblyCalculatorUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parser and shareable link
 *   builder for the public City of Cape Town multi-erf site assembly
 *   calculator route (/site-assembly).
 *
 * RESPONSIBILITIES:
 *   - Define allowed DMS 2015 base zoning codes and default 2-erf SR1 inputs
 *   - Parse and validate 2 to 4 user-entered erven (zone + areaSqm) from ?erven=
 *   - Parse and validate shared internal boundary length (?boundary=) and
 *     optional existing built floor space override (?built=)
 *   - Build canonical URLSearchParams and /site-assembly?... shareable paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by SiteAssemblyCalculatorPage,
 *   SiteAssemblyCalculatorPanel, and unit tests.
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyZoneCode, SITE_ASSEMBLY_ALLOWED_ZONES
 *   - SiteAssemblyParcelDraft, SiteAssemblyCalculatorState
 *   - parseSiteAssemblyErven, parseSiteAssemblyBoundary, parseSiteAssemblyBuiltGfa
 *   - parseSiteAssemblyQuery, buildSiteAssemblySearchParams, buildSiteAssemblyPath
 *
 * DEPENDENCIES:
 *   - Pure TypeScript (no DOM or window dependencies)
 *
 * DATA FLOW:
 *   Input: URLSearchParams or SiteAssemblyCalculatorState
 *   Output: Validated calculator state or canonical /site-assembly?... path
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for public /site-assembly consolidation calculator launch.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 *   - Always enforce the 2..4 parcel bounds and positive finite numeric bounds.
 * ============================================================
 */

export const SITE_ASSEMBLY_ALLOWED_ZONES = [
  'SR1',
  'SR2',
  'GR1',
  'GR2',
  'GR4',
  'GB1',
  'MU1',
] as const;

export type SiteAssemblyZoneCode = (typeof SITE_ASSEMBLY_ALLOWED_ZONES)[number];

const ALLOWED_ZONE_SET: ReadonlySet<string> = new Set(SITE_ASSEMBLY_ALLOWED_ZONES);

export const MIN_SITE_ASSEMBLY_PARCELS = 2;
export const MAX_SITE_ASSEMBLY_PARCELS = 4;
export const MAX_ERF_AREA_SQM = 1_000_000;
export const MAX_SHARED_BOUNDARY_M = 5_000;
export const MAX_BUILT_GFA_SQM = 1_000_000;

export interface SiteAssemblyParcelDraft {
  id: string;
  zoningCode: SiteAssemblyZoneCode;
  areaSqm: number;
}

export interface SiteAssemblyCalculatorState {
  parcels: SiteAssemblyParcelDraft[];
  sharedBoundaryMeters: number;
  existingBuiltGfaSqm: number | null;
}

export const DEFAULT_SHARED_BOUNDARY_METERS = 25;

export const DEFAULT_SITE_ASSEMBLY_PARCELS: readonly SiteAssemblyParcelDraft[] = [
  { id: 'erf-1', zoningCode: 'SR1', areaSqm: 550 },
  { id: 'erf-2', zoningCode: 'SR1', areaSqm: 550 },
];

export function isSiteAssemblyZoneCode(value: string | null | undefined): value is SiteAssemblyZoneCode {
  if (!value) return false;
  return ALLOWED_ZONE_SET.has(value.trim().toUpperCase());
}

/**
 * Parses ?erven=ZONE:AREA,ZONE:AREA into 2..4 validated parcel drafts.
 * Returns undefined when omitted or when fewer than 2 valid parcels are parsed.
 */
export function parseSiteAssemblyErven(raw: string | null): SiteAssemblyParcelDraft[] | undefined {
  if (!raw || raw.trim() === '') return undefined;

  const tokens = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  const parsed: SiteAssemblyParcelDraft[] = [];

  for (const token of tokens) {
    if (parsed.length >= MAX_SITE_ASSEMBLY_PARCELS) break;
    const [rawZone, rawArea] = token.split(':');
    if (!rawZone || !rawArea) continue;
    const cleanedZone = rawZone.trim().toUpperCase();
    if (!isSiteAssemblyZoneCode(cleanedZone)) continue;
    const areaNum = Number(rawArea.trim());
    if (!Number.isFinite(areaNum) || areaNum <= 0 || areaNum > MAX_ERF_AREA_SQM) continue;

    parsed.push({
      id: `erf-${parsed.length + 1}`,
      zoningCode: cleanedZone,
      areaSqm: Math.round(areaNum),
    });
  }

  if (parsed.length < MIN_SITE_ASSEMBLY_PARCELS) {
    return undefined;
  }

  return parsed;
}

/**
 * Parses shared internal boundary length in metres (0..5000).
 */
export function parseSiteAssemblyBoundary(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_SHARED_BOUNDARY_M) {
    return undefined;
  }
  return Math.round(parsed * 10) / 10;
}

/**
 * Parses optional existing built floor space override in m² (0..1,000,000).
 */
export function parseSiteAssemblyBuiltGfa(raw: string | null): number | null | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_BUILT_GFA_SQM) {
    return undefined;
  }
  return Math.round(parsed);
}

/**
 * Parses a URLSearchParams instance into a complete, validated SiteAssemblyCalculatorState.
 */
export function parseSiteAssemblyQuery(searchParams: URLSearchParams): SiteAssemblyCalculatorState {
  const parsedParcels = parseSiteAssemblyErven(searchParams.get('erven'));
  const parsedBoundary = parseSiteAssemblyBoundary(searchParams.get('boundary'));
  const parsedBuilt = parseSiteAssemblyBuiltGfa(searchParams.get('built'));

  return {
    parcels: parsedParcels ?? DEFAULT_SITE_ASSEMBLY_PARCELS.map((p) => ({ ...p })),
    sharedBoundaryMeters: parsedBoundary ?? DEFAULT_SHARED_BOUNDARY_METERS,
    existingBuiltGfaSqm: parsedBuilt === undefined ? null : parsedBuilt,
  };
}

/**
 * Builds canonical URLSearchParams for bookmarking or sharing a site assembly scenario.
 */
export function buildSiteAssemblySearchParams(
  state: SiteAssemblyCalculatorState
): URLSearchParams {
  const params = new URLSearchParams();

  const validParcels = state.parcels
    .filter(
      (p) =>
        isSiteAssemblyZoneCode(p.zoningCode) &&
        Number.isFinite(p.areaSqm) &&
        p.areaSqm > 0 &&
        p.areaSqm <= MAX_ERF_AREA_SQM
    )
    .slice(0, MAX_SITE_ASSEMBLY_PARCELS);

  if (validParcels.length >= MIN_SITE_ASSEMBLY_PARCELS) {
    const encoded = validParcels
      .map((p) => `${p.zoningCode}:${Math.round(p.areaSqm)}`)
      .join(',');
    params.set('erven', encoded);
  }

  if (
    Number.isFinite(state.sharedBoundaryMeters) &&
    state.sharedBoundaryMeters >= 0 &&
    state.sharedBoundaryMeters <= MAX_SHARED_BOUNDARY_M
  ) {
    params.set('boundary', String(Math.round(state.sharedBoundaryMeters * 10) / 10));
  }

  if (
    typeof state.existingBuiltGfaSqm === 'number' &&
    Number.isFinite(state.existingBuiltGfaSqm) &&
    state.existingBuiltGfaSqm >= 0 &&
    state.existingBuiltGfaSqm <= MAX_BUILT_GFA_SQM
  ) {
    params.set('built', String(Math.round(state.existingBuiltGfaSqm)));
  }

  return params;
}

/**
 * Builds a canonical shareable /site-assembly?... path.
 */
export function buildSiteAssemblyPath(state: SiteAssemblyCalculatorState): string {
  const query = buildSiteAssemblySearchParams(state).toString();
  return query ? `/site-assembly?${query}` : '/site-assembly';
}
