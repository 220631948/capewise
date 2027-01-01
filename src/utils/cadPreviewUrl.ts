/**
 * ============================================================
 * FILE: src/utils/cadPreviewUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsers and canonical shareable link
 *   builders for the public Cape Town CAD / DXF Setback Preview route
 *   (/cad-preview).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate erf, suburb, zone, mode, lo19, and sg26 query params
 *   - Resolve municipal zoning strings strictly against DMS_ZONING_DATABASE via
 *     resolveExactDmsZoningParams() (supporting compact codes and descriptive CoCT labels)
 *   - Reject malformed or disallowed inputs safely without throwing
 *   - Build canonical URLSearchParams and /cad-preview?... paths (omitting zone when null
 *     and lo19 when mode is not georeferenced_lo19)
 *
 * ARCHITECTURE ROLE:
 *   Pure leaf utility consumed by CadPreviewPage and its unit tests.
 *   Zero React, DOM, or server runtime dependencies.
 *
 * KEY ELEMENTS:
 *   - CAD_PREVIEW_COORDINATE_MODES, CadPreviewCoordinateMode
 *   - CAD_PREVIEW_LO19_ORIENTATIONS, CadPreviewLo19AxisOrientation
 *   - CAD_PREVIEW_ZONING_OPTIONS
 *   - parseCadPreviewCoordinateMode, parseCadPreviewLo19Orientation,
 *     parseCadPreviewZone, parseCadPreviewErf, parseCadPreviewSuburb,
 *     parseCadPreviewSg26
 *   - buildCadPreviewSearchParams, buildCadPreviewPath
 *
 * DEPENDENCIES:
 *   - @/services/ZoningEnvelopeMassingService (DMS_ZONING_DATABASE, resolveExactDmsZoningParams)
 *
 * DATA FLOW:
 *   Input: Raw query param strings or structured CadPreviewUrlState
 *   Output: Validated values or canonical /cad-preview URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for public /cad-preview route URL hydration.
 *   - 2027-01-01: Replaced regex-only zoning parser with resolveExactDmsZoningParams()
 *     verified against DMS_ZONING_DATABASE, and added lo19AxisOrientation URL support.
 * ============================================================
 */

import {
  DMS_ZONING_DATABASE,
  resolveExactDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService';

export const CAD_PREVIEW_COORDINATE_MODES = [
  'local_metric',
  'georeferenced_lo19',
  'utm_34s',
] as const;

export type CadPreviewCoordinateMode = (typeof CAD_PREVIEW_COORDINATE_MODES)[number];

export const CAD_PREVIEW_LO19_ORIENTATIONS = [
  'south_oriented',
  'cad_right_handed',
] as const;

export type CadPreviewLo19AxisOrientation = (typeof CAD_PREVIEW_LO19_ORIENTATIONS)[number];

export const CAD_PREVIEW_ZONING_OPTIONS = [
  { code: 'SR1', label: 'SR1 — Single Residential 1' },
  { code: 'SR2', label: 'SR2 — Single Residential 2' },
  { code: 'GR2', label: 'GR2 — General Residential 2' },
  { code: 'GR4', label: 'GR4 — General Residential 4' },
  { code: 'GB1', label: 'GB1 — General Business 1' },
  { code: 'GB4', label: 'GB4 — General Business 4' },
  { code: 'MU1', label: 'MU1 — Mixed Use 1' },
  { code: 'MU2', label: 'MU2 — Mixed Use 2' },
  { code: 'LB1', label: 'LB1 — Local Business 1' },
  { code: 'GI1', label: 'GI1 — General Industrial 1' },
] as const;

const VALID_ERF_RE = /^[A-Za-z0-9\-/ ]{1,32}$/;
const VALID_SUBURB_RE = /^[A-Za-z0-9 '&.,\-()]{1,80}$/;
const VALID_SG26_RE = /^[A-Z0-9]{10,32}$/;

export function parseCadPreviewCoordinateMode(
  raw: string | null | undefined,
): CadPreviewCoordinateMode | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if ((CAD_PREVIEW_COORDINATE_MODES as readonly string[]).includes(normalized)) {
    return normalized as CadPreviewCoordinateMode;
  }
  return undefined;
}

export function parseCadPreviewLo19Orientation(
  raw: string | null | undefined,
): CadPreviewLo19AxisOrientation | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if ((CAD_PREVIEW_LO19_ORIENTATIONS as readonly string[]).includes(normalized)) {
    return normalized as CadPreviewLo19AxisOrientation;
  }
  return undefined;
}

export function parseCadPreviewZone(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const matched = resolveExactDmsZoningParams(trimmed);
  if (!matched || !DMS_ZONING_DATABASE[matched.code]) return undefined;
  return matched.code;
}

export function parseCadPreviewErf(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !VALID_ERF_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function parseCadPreviewSuburb(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !VALID_SUBURB_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function parseCadPreviewSg26(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toUpperCase();
  if (!normalized || !VALID_SG26_RE.test(normalized)) return undefined;
  return normalized;
}

export interface CadPreviewUrlState {
  erf?: string | null;
  suburb?: string | null;
  zone?: string | null;
  mode?: CadPreviewCoordinateMode | string | null;
  lo19?: CadPreviewLo19AxisOrientation | string | null;
  sg26?: string | null;
}

export function buildCadPreviewSearchParams(state: CadPreviewUrlState): URLSearchParams {
  const params = new URLSearchParams();
  const erf = parseCadPreviewErf(state.erf);
  const suburb = parseCadPreviewSuburb(state.suburb);
  const zone = parseCadPreviewZone(state.zone);
  const mode = parseCadPreviewCoordinateMode(state.mode);
  const lo19 = parseCadPreviewLo19Orientation(state.lo19);
  const sg26 = parseCadPreviewSg26(state.sg26);

  if (erf) params.set('erf', erf);
  if (suburb) params.set('suburb', suburb);
  if (zone) params.set('zone', zone);
  if (mode) params.set('mode', mode);
  if (mode === 'georeferenced_lo19' && lo19) params.set('lo19', lo19);
  if (sg26) params.set('sg26', sg26);

  return params;
}

export function buildCadPreviewPath(state: CadPreviewUrlState): string {
  const query = buildCadPreviewSearchParams(state).toString();
  return query ? `/cad-preview?${query}` : '/cad-preview';
}
