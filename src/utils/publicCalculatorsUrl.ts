/**
 * ============================================================
 * FILE: src/utils/publicCalculatorsUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parsers, shareable link builders,
 *   and DMS 2015 second-dwelling verdict derivation for the public
 *   statutory calculators suite (/zoning, /solar, /udz).
 *
 * RESPONSIBILITIES:
 *   - Parse and build shareable query strings for /zoning (?erf=&suburb=),
 *     /solar (?suburb=&plan=), and /udz (?erf=&suburb=)
 *   - Derive an honest, indicative DMS 2015 second-dwelling summary from a
 *     parcel's base zoning code without exposing gated consent-use tables
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by ZoningCalculatorPage, SolarCalculatorPage,
 *   UdzCalculatorPage, and their unit tests.
 *
 * KEY ELEMENTS:
 *   - parseErfSuburbParams / buildErfSuburbSearchParams
 *   - parseSolarQueryParams / buildSolarSearchParams
 *   - deriveSecondDwellingVerdict
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; SSR-safe with zero DOM/window access)
 *
 * DATA FLOW:
 *   Input: URLSearchParams or normalized calculator state
 *   Output: Validated query values, URLSearchParams, or second-dwelling verdict
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public statutory calculators suite (/zoning, /solar, /udz).
 *
 * AI AGENT NOTES:
 *   - Keep strictly pure and free of window/document references.
 *   - Never fabricate zoning codes when baseZoneCode is empty or undetermined.
 * ============================================================
 */

export interface ErfSuburbQueryState {
  erf: string;
  suburb: string;
}

export interface SolarQueryState {
  suburb: string;
  plan: string;
}

export type SecondDwellingEligibility =
  | 'permitted_additional_right'
  | 'residential_multi_unit'
  | 'requires_consent_or_rezoning'
  | 'undetermined';

export interface SecondDwellingVerdict {
  eligibility: SecondDwellingEligibility;
  headline: string;
  summary: string;
  statutoryReference: string;
}

export function sanitizeQueryToken(raw: string | null | undefined, maxLength = 80): string {
  if (!raw) return '';
  return raw.trim().slice(0, maxLength);
}

export function parseErfSuburbParams(params: URLSearchParams): ErfSuburbQueryState {
  return {
    erf: sanitizeQueryToken(params.get('erf'), 40),
    suburb: sanitizeQueryToken(params.get('suburb'), 80),
  };
}

export function buildErfSuburbSearchParams(state: Partial<ErfSuburbQueryState>): URLSearchParams {
  const next = new URLSearchParams();
  const erf = sanitizeQueryToken(state.erf, 40);
  const suburb = sanitizeQueryToken(state.suburb, 80);
  if (erf) next.set('erf', erf);
  if (suburb) next.set('suburb', suburb);
  return next;
}

export function parseSolarQueryParams(params: URLSearchParams): SolarQueryState {
  return {
    suburb: sanitizeQueryToken(params.get('suburb'), 80),
    plan: sanitizeQueryToken(params.get('plan'), 80),
  };
}

export function buildSolarSearchParams(state: Partial<SolarQueryState>): URLSearchParams {
  const next = new URLSearchParams();
  const suburb = sanitizeQueryToken(state.suburb, 80);
  const plan = sanitizeQueryToken(state.plan, 80);
  if (suburb) next.set('suburb', suburb);
  if (plan) next.set('plan', plan);
  return next;
}

/**
 * Derives an instant, indicative second-dwelling (granny flat) verdict under
 * the City of Cape Town Development Management Scheme (DMS 2015) from the
 * resolved base zoning code. Does not leak full consent or departure matrices.
 */
export function deriveSecondDwellingVerdict(baseZoneCode: string | null | undefined): SecondDwellingVerdict {
  const normalized = (baseZoneCode || '').trim().toUpperCase();
  if (!normalized || normalized === 'UNDETERMINED') {
    return {
      eligibility: 'undetermined',
      headline: 'Base zone could not be verified',
      summary:
        'A verified DMS 2015 zoning code is required to assess second-dwelling eligibility. Confirm the parcel zoning certificate with the City of Cape Town.',
      statutoryReference: 'City of Cape Town DMS 2015',
    };
  }

  if (normalized === 'SR1' || normalized.startsWith('SR1:')) {
    return {
      eligibility: 'permitted_additional_right',
      headline: 'Second dwelling permitted as an additional use right',
      summary:
        'Under Single Residential 1 (SR1), a second dwelling (granny flat) is generally permitted as an additional use right subject to DMS 2015 floor-space limits, building lines, parking, and architectural harmony rules.',
      statutoryReference: 'CoCT MPBL Item 21(b) & DMS 2015',
    };
  }

  if (normalized === 'SR2' || /^GR[1-6]$/.test(normalized)) {
    return {
      eligibility: 'residential_multi_unit',
      headline: 'Multiple residential dwellings supported by base zone',
      summary:
        `${normalized} permits higher-density residential configurations under DMS 2015 development parameters. Verify site coverage, floor factor, and parking ratios before submitting building plans.`,
      statutoryReference: 'CoCT DMS 2015 Residential Zones',
    };
  }

  if (/^(MU[1-3]|LB[1-2]|GB[1-7])$/.test(normalized)) {
    return {
      eligibility: 'residential_multi_unit',
      headline: 'Residential units subject to mixed-use or business rules',
      summary:
        `${normalized} is a business or mixed-use zone where flats or dwelling units may be accommodated subject to ground-floor interface, floor factor, and parking rules rather than a standard SR1 second-dwelling allowance.`,
      statutoryReference: 'CoCT DMS 2015 Business & Mixed-Use Zones',
    };
  }

  return {
    eligibility: 'requires_consent_or_rezoning',
    headline: 'Standard SR1 second-dwelling right does not apply',
    summary:
      `Zone ${normalized} is not a conventional Single Residential 1 zone. Adding a second dwelling typically requires a consent use, departure, or rezoning review under the Municipal Planning By-Law.`,
    statutoryReference: 'CoCT Municipal Planning By-Law (DMS 2015)',
  };
}
