/**
 * ============================================================
 * FILE: src/utils/businessZoningUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing, scale extraction, quick-select
 *   presets, and shareable link builder for the public Cape Town
 *   Business Zoning & Consent Use Screener (/business-zoning).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate erf, suburb, use, and scale query params
 *     (children, sqm, rooms, occupants)
 *   - Build clean /business-zoning?... paths for broker sharing
 *   - Provide curated small-business screening presets aligned with
 *     City of Cape Town DMS 2015 statutory use categories
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by BusinessZoningScreenerPage and
 *   RatesCalculatorPage cross-links.
 *
 * KEY ELEMENTS:
 *   - BUSINESS_ZONING_PRESETS
 *   - parsePositiveNumberParam
 *   - parseBusinessZoningSearchParams
 *   - buildBusinessZoningSearchParams
 *   - buildBusinessZoningPath
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript, SSR-safe)
 *
 * DATA FLOW:
 *   Input: URLSearchParams or screener form values
 *   Output: validated screener inputs or canonical /business-zoning path
 * ============================================================
 */

export interface BusinessZoningScaleInputs {
  children?: number;
  floor_area_sqm?: number;
  guest_rooms?: number;
  occupants?: number;
}

export interface BusinessZoningQueryState {
  erf: string;
  suburb: string;
  use: string;
  children: string;
  sqm: string;
  rooms: string;
  occupants: string;
}

export interface BusinessZoningPreset {
  id: string;
  label: string;
  shortHint: string;
  useQuery: string;
  children?: string;
  sqm?: string;
  rooms?: string;
  occupants?: string;
}

export const BUSINESS_ZONING_PRESETS: readonly BusinessZoningPreset[] = [
  {
    id: 'creche',
    label: 'Crèche / Preschool',
    shortHint: '20 children',
    useQuery: 'creche for 20 children',
    children: '20',
  },
  {
    id: 'home-child-care',
    label: 'Home Child Care',
    shortHint: 'Up to 6 children',
    useQuery: 'Home child care',
    children: '6',
  },
  {
    id: 'home-occupation',
    label: 'Home Occupation',
    shortHint: 'Home office / studio',
    useQuery: 'Home occupation',
  },
  {
    id: 'house-shop',
    label: 'House Shop',
    shortHint: 'Spaza / tuck shop',
    useQuery: 'House shop',
  },
  {
    id: 'business-premises',
    label: 'Business Premises',
    shortHint: 'Retail / commercial office',
    useQuery: 'Business premises',
  },
] as const;

export function parsePositiveNumberParam(raw: string | null): number | null {
  if (!raw || raw.trim() === '') return null;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export function parseBusinessZoningSearchParams(
  params: URLSearchParams
): BusinessZoningQueryState {
  const erf = (params.get('erf') || '').trim();
  const suburb = (params.get('suburb') || '').trim();
  const use = (params.get('use') || '').trim();

  const childrenNum = parsePositiveNumberParam(params.get('children'));
  const sqmNum = parsePositiveNumberParam(params.get('sqm') ?? params.get('floor_area_sqm'));
  const roomsNum = parsePositiveNumberParam(params.get('rooms') ?? params.get('guest_rooms'));
  const occupantsNum = parsePositiveNumberParam(params.get('occupants'));

  return {
    erf,
    suburb,
    use,
    children: childrenNum !== null ? String(Math.round(childrenNum)) : '',
    sqm: sqmNum !== null ? String(sqmNum) : '',
    rooms: roomsNum !== null ? String(Math.round(roomsNum)) : '',
    occupants: occupantsNum !== null ? String(Math.round(occupantsNum)) : '',
  };
}

export function buildScalePayload(state: {
  children: string;
  sqm: string;
  rooms: string;
  occupants: string;
}): BusinessZoningScaleInputs | null {
  const scale: BusinessZoningScaleInputs = {};
  const children = parsePositiveNumberParam(state.children);
  const sqm = parsePositiveNumberParam(state.sqm);
  const rooms = parsePositiveNumberParam(state.rooms);
  const occupants = parsePositiveNumberParam(state.occupants);

  if (children !== null) scale.children = Math.round(children);
  if (sqm !== null) scale.floor_area_sqm = sqm;
  if (rooms !== null) scale.guest_rooms = Math.round(rooms);
  if (occupants !== null) scale.occupants = Math.round(occupants);

  return Object.keys(scale).length > 0 ? scale : null;
}

export function buildBusinessZoningSearchParams(
  state: Partial<BusinessZoningQueryState>
): URLSearchParams {
  const params = new URLSearchParams();
  const erf = (state.erf || '').trim();
  const suburb = (state.suburb || '').trim();
  const use = (state.use || '').trim();

  if (erf) params.set('erf', erf);
  if (suburb) params.set('suburb', suburb);
  if (use) params.set('use', use);

  const children = parsePositiveNumberParam(state.children ?? null);
  const sqm = parsePositiveNumberParam(state.sqm ?? null);
  const rooms = parsePositiveNumberParam(state.rooms ?? null);
  const occupants = parsePositiveNumberParam(state.occupants ?? null);

  if (children !== null) params.set('children', String(Math.round(children)));
  if (sqm !== null) params.set('sqm', String(sqm));
  if (rooms !== null) params.set('rooms', String(Math.round(rooms)));
  if (occupants !== null) params.set('occupants', String(Math.round(occupants)));

  return params;
}

export function buildBusinessZoningPath(state: Partial<BusinessZoningQueryState>): string {
  const query = buildBusinessZoningSearchParams(state).toString();
  return query ? `/business-zoning?${query}` : '/business-zoning';
}
