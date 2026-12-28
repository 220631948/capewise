/**
 * ============================================================
 * FILE: src/services/valuationRollReader.d.ts
 * PURPOSE:
 *   TypeScript declarations for src/services/valuationRollReader.mjs.
 * ============================================================
 */

export const VALUATION_SERVICE_URL: string;
export const VALUATION_OUT_FIELDS: string;
export const VALUATION_ORDER_BY_FIELDS: string;
export const VALUATION_PAGE_SIZE: number;
export const CURATED_SUBURB_ALIASES: Readonly<Record<string, string>>;

export function normalizeSuburbName(name: string): string;

export function resolveCanonicalSuburbName(
  name: string,
  aliases?: Readonly<Record<string, string>>,
): string;

export interface ValuationRollQueryOptions {
  offset?: number;
  pageSize?: number;
  outFields?: string;
  orderByFields?: string;
  serviceUrl?: string;
}

export interface FetchValuationRollOptions {
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
  pageSize?: number;
  outFields?: string;
  orderByFields?: string;
  serviceUrl?: string;
}

export interface ValuationRollAttributes {
  OFFICIAL_SUBURB?: string | null;
  GV2025_VAL?: number | null;
  GV2022_VAL?: number | null;
  MED_LAND_EXTENT_m2?: number | null;
  NUM_RES_PROP?: number | null;
  [key: string]: unknown;
}

export function buildValuationRollUrl(options?: ValuationRollQueryOptions): string;

export function fetchAllValuationRollRows(
  options?: FetchValuationRollOptions,
): Promise<ValuationRollAttributes[]>;
