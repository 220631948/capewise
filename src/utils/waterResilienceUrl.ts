/**
 * ============================================================
 * FILE: src/utils/waterResilienceUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parsers and shareable link builders
 *   for the public Cape Town & Western Cape Water Resilience & Borehole
 *   Screener (/water-resilience).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate suburb, kl, water, capex, meter, erf, and scope
 *     query parameters
 *   - Build canonical URLSearchParams and /water-resilience?... shareable paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by WaterResilienceScreenerPage and unit tests.
 *
 * KEY ELEMENTS:
 *   - WaterResilienceQueryInput
 *   - parseWaterResilienceKl
 *   - parseWaterResilienceCapex
 *   - parseWaterResilienceMeterSize
 *   - parseWaterResilienceWaterSource
 *   - parseWaterResilienceScope
 *   - buildWaterResilienceSearchParams
 *   - buildWaterResiliencePath
 *
 * DEPENDENCIES:
 *   - @/services/waterResilienceScreenerService (SUPPORTED_WATER_METER_SIZES_MM, CoctWaterMeterSizeMm, SellerWaterSupplyType, WaterResilienceScope)
 *
 * DATA FLOW:
 *   Input:  URL query strings or screener state fields
 *   Output: Validated screener inputs or canonical /water-resilience URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for /water-resilience shareable query parameter sync.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (zero window/document access).
 * ============================================================
 */

import {
  SUPPORTED_WATER_METER_SIZES_MM,
  type CoctWaterMeterSizeMm,
  type SellerWaterSupplyType,
  type WaterResilienceScope,
} from '@/services/waterResilienceScreenerService';

export const WATER_RESILIENCE_MAX_MONTHLY_KL = 500;
export const WATER_RESILIENCE_MAX_CAPEX_ZAR = 10_000_000;

export interface WaterResilienceQueryInput {
  suburb?: string | null;
  kl?: number | null;
  water?: SellerWaterSupplyType | null;
  capex?: number | null;
  meter?: CoctWaterMeterSizeMm | number | null;
  erf?: string | null;
  scope?: WaterResilienceScope | null;
}

export function parseWaterResilienceKl(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > WATER_RESILIENCE_MAX_MONTHLY_KL) {
    return undefined;
  }
  return Math.round(parsed * 10) / 10;
}

export function parseWaterResilienceCapex(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > WATER_RESILIENCE_MAX_CAPEX_ZAR) {
    return undefined;
  }
  return Math.round(parsed);
}

export function parseWaterResilienceMeterSize(
  raw: string | null
): CoctWaterMeterSizeMm | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) return undefined;
  const matched = SUPPORTED_WATER_METER_SIZES_MM.find((size) => size === parsed);
  return matched;
}

export function parseWaterResilienceWaterSource(
  raw: string | null
): SellerWaterSupplyType | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'municipal' || normalized === 'borehole' || normalized === 'both') {
    return normalized;
  }
  return undefined;
}

export function parseWaterResilienceScope(
  raw: string | null
): WaterResilienceScope | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'coct' || normalized === 'provincial') {
    return normalized;
  }
  return undefined;
}

export function buildWaterResilienceSearchParams(
  input: WaterResilienceQueryInput
): URLSearchParams {
  const params = new URLSearchParams();

  const suburb = typeof input.suburb === 'string' ? input.suburb.trim() : '';
  if (suburb) {
    params.set('suburb', suburb);
  }

  if (
    typeof input.kl === 'number' &&
    Number.isFinite(input.kl) &&
    input.kl >= 0 &&
    input.kl <= WATER_RESILIENCE_MAX_MONTHLY_KL
  ) {
    params.set('kl', String(Math.round(input.kl * 10) / 10));
  }

  if (input.water && parseWaterResilienceWaterSource(input.water)) {
    params.set('water', input.water);
  }

  if (
    typeof input.capex === 'number' &&
    Number.isFinite(input.capex) &&
    input.capex > 0 &&
    input.capex <= WATER_RESILIENCE_MAX_CAPEX_ZAR
  ) {
    params.set('capex', String(Math.round(input.capex)));
  }

  if (typeof input.meter === 'number') {
    const validMeter = parseWaterResilienceMeterSize(String(input.meter));
    if (validMeter !== undefined) {
      params.set('meter', String(validMeter));
    }
  }

  const erf = typeof input.erf === 'string' ? input.erf.trim() : '';
  if (erf) {
    params.set('erf', erf);
  }

  if (input.scope && parseWaterResilienceScope(input.scope)) {
    params.set('scope', input.scope);
  }

  return params;
}

export function buildWaterResiliencePath(input: WaterResilienceQueryInput): string {
  const query = buildWaterResilienceSearchParams(input).toString();
  return query ? `/water-resilience?${query}` : '/water-resilience';
}
