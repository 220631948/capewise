/**
 * ============================================================
 * FILE: src/utils/publicParcelHandoff.ts
 * PURPOSE:
 *   Pure, SSR-safe URL handoff builders for preserving active parcel
 *   context (erf, suburb, sg26, and live municipal valuation) across
 *   CapeWise's public acquisition tools (/second-dwelling, /str-screener,
 *   /rates) and the live planning map (/app/map).
 *
 * RESPONSIBILITIES:
 *   - Compose canonical /app/map planning handoff links carrying erf, allotmentArea,
 *     sg26, and tab=planning when parcel context exists, falling back to /app/map
 *   - Compose canonical cross-tool links via existing URL builders in
 *     ratesCalculatorUrl.ts, strScreenerUrl.ts, and secondDwellingScreenerUrl.ts
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by SecondDwellingScreenerPanel,
 *   SecondDwellingScreenerPage, StrScreenerPage, and RatesCalculatorPage.
 *
 * KEY ELEMENTS:
 *   - PublicParcelContext
 *   - MapPlanningHandoffOptions
 *   - buildMapPlanningHandoffPath
 *   - buildRatesHandoffPath
 *   - buildStrScreenerHandoffPath
 *   - buildSecondDwellingHandoffPath
 *
 * DEPENDENCIES:
 *   - ./ratesCalculatorUrl (buildRatesCalculatorPath, RatesCalculatorQueryInput)
 *   - ./strScreenerUrl (buildStrScreenerPath, StrScreenerQueryInput)
 *   - ./secondDwellingScreenerUrl (buildSecondDwellingPath, SecondDwellingQueryInput)
 *
 * DATA FLOW:
 *   Input: active parcel context fields (erf, suburb, sg26, val) and optional route params
 *   Output: canonical internal URL path string
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Normalized /app/map suburb handoff param to canonical `allotmentArea`
 *     to match PR #2075 (`useMapFilters` / `MapPage` allotmentArea normalization).
 *   - 2026-12-30: Created shared SSR-safe public parcel handoff URL builder module.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document/storage access).
 * ============================================================
 */

import {
  buildRatesCalculatorPath,
  type RatesCalculatorQueryInput,
} from './ratesCalculatorUrl';
import {
  buildStrScreenerPath,
  type StrScreenerQueryInput,
} from './strScreenerUrl';
import {
  buildSecondDwellingPath,
  type SecondDwellingQueryInput,
} from './secondDwellingScreenerUrl';

export interface PublicParcelContext {
  erf?: string | null;
  suburb?: string | null;
  sg26?: string | null;
  val?: number | null;
}

export interface MapPlanningHandoffOptions {
  alwaysIncludePlanningTab?: boolean;
}

function normalizeTrimmed(value?: string | null): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Builds a canonical `/app/map` planning handoff URL carrying active `erf`,
 * `allotmentArea` (from `suburb`), `sg26`, and `tab=planning` when parcel context is active.
 * Falls back to `/app/map` when no parcel context is present unless
 * `alwaysIncludePlanningTab` is true.
 */
export function buildMapPlanningHandoffPath(
  context: PublicParcelContext = {},
  options: MapPlanningHandoffOptions = {}
): string {
  const erf = normalizeTrimmed(context.erf);
  const suburb = normalizeTrimmed(context.suburb);
  const sg26 = normalizeTrimmed(context.sg26).toUpperCase();
  const hasParcelContext = Boolean(erf || suburb || sg26);

  if (!hasParcelContext && !options.alwaysIncludePlanningTab) {
    return '/app/map';
  }

  const params = new URLSearchParams();
  if (erf) {
    params.set('erf', erf);
  }
  if (suburb) {
    params.set('allotmentArea', suburb);
  }
  if (sg26) {
    params.set('sg26', sg26);
  }
  params.set('tab', 'planning');
  return `/app/map?${params.toString()}`;
}

/**
 * Builds a canonical `/rates` handoff path preserving valuation and parcel context.
 */
export function buildRatesHandoffPath(
  context: PublicParcelContext & Omit<RatesCalculatorQueryInput, 'erf' | 'suburb' | 'sg26' | 'val'> = {}
): string {
  return buildRatesCalculatorPath({
    val: context.val,
    cat: context.cat,
    meter: context.meter,
    erf: context.erf,
    suburb: context.suburb,
    sg26: context.sg26,
  });
}

/**
 * Builds a canonical `/str-screener` handoff path preserving valuation and parcel context.
 */
export function buildStrScreenerHandoffPath(
  context: PublicParcelContext & Omit<StrScreenerQueryInput, 'erf' | 'suburb' | 'sg26' | 'val'> = {}
): string {
  return buildStrScreenerPath({
    val: context.val,
    rooms: context.rooms,
    resident: context.resident,
    zone: context.zone,
    erf: context.erf,
    suburb: context.suburb,
    sg26: context.sg26,
  });
}

/**
 * Builds a canonical `/second-dwelling` handoff path preserving parcel context.
 */
export function buildSecondDwellingHandoffPath(
  context: PublicParcelContext & Omit<SecondDwellingQueryInput, 'erf' | 'suburb' | 'sg26'> = {}
): string {
  return buildSecondDwellingPath({
    zone: context.zone,
    area: context.area,
    gfa: context.gfa,
    parking: context.parking,
    sg26: context.sg26,
    erf: context.erf,
    suburb: context.suburb,
  });
}
