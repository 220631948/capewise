/**
 * ============================================================
 * FILE: src/types/analytics.ts
 * PURPOSE:
 *   Shared domain contracts for CapeWise product analytics (GA4):
 *   the closed event-name catalog, event parameter shapes, the
 *   server-held parcel-salt wire format, and consent state.
 *
 * RESPONSIBILITIES:
 *   - Own the GA4EventName union (closed catalog, no ad-hoc strings).
 *   - Describe event params, salt responses, and consent states.
 *   - Publish endpoint, cache-key, and env-var contract constants.
 *
 * ARCHITECTURE ROLE:
 *   Canonical types module consumed by src/services/analytics/* and
 *   any UI reading consent state. No runtime logic, no imports.
 *
 * KEY ELEMENTS:
 *   - GA4EventName, GA4EventParams, ParcelEventParams
 *   - ParcelSaltResponse, CachedParcelSalt, QuarterId, GetIdToken
 *   - AnalyticsConsentState, PARCEL_SALT_ENDPOINT and cache keys
 *
 * DEPENDENCIES:
 *   - None (pure type module; VITE_GA4_MEASUREMENT_ID read by helper).
 *
 * DATA FLOW:
 *   Input: compile-time imports by analytics services and UI.
 *   Output: typed guarantees for catalog-closed, PII-free payloads.
 *
 * CHANGE NOTES:
 *   - Catalog is closed: new events need GA4EventName + catalog entry.
 *   - Raw parcel identifiers never enter event params; hashed refs only.
 *   - QuarterId is YYYY-QN; rotation happens server-side each quarter.
 *
 * AI AGENT NOTES:
 *   - Keep this file import-free to avoid dependency cycles.
 *   - Never add raw-PII fields (erf, address, coords) to params types.
 * ============================================================
 */

/** Calendar quarter identifier, e.g. "2026-Q3". Rotation is server-side. */
export type QuarterId = `${number}-Q${1 | 2 | 3 | 4}`;

/** Consent gate: analytics never fires while 'unknown' or 'denied'. */
export type AnalyticsConsentState = 'unknown' | 'granted' | 'denied';

/** Closed GA4 event catalog. No ad-hoc event strings elsewhere. */
export type GA4EventName =
  | 'app_open'
  | 'sign_in'
  | 'sign_out'
  | 'map_view_change'
  | 'parcel_inspect'
  | 'buffer_run'
  | 'zoning_lookup'
  | 'valuation_view'
  | 'comparables_view'
  | 'report_generate'
  | 'dossier_verify'
  | 'project_create'
  | 'workspace_save'
  | 'drawing_save'
  | 'search_query'
  | 'ai_agent_run'
  | 'export_download'
  | 'landing_entry'
  | 'parcel_lookup'
  | 'paywall_view'
  | 'checkout_start'
  | 'payment_complete'
  | 'dossier_download'
  | 'signup_handoff';

/** Flat GA4-safe params. Values stay primitives; no nested objects. */
export interface GA4EventParams {
  [key: string]: string | number | boolean | undefined;
}

/** Params for parcel-linked events: salted hash plus issuing quarter. */
export interface ParcelEventParams extends GA4EventParams {
  parcel_hash: string;
  salt_quarter: QuarterId;
}

/**
 * Server-held salt response (GET /api/analytics/parcel-salt).
 * The raw salt never persists beyond the cached quarter window.
 */
export interface ParcelSaltResponse {
  salt: string;
  quarter: QuarterId;
  validFrom: string;
  validTo: string;
}

/** Salt cached client-side, keyed by quarter for rotation detection. */
export interface CachedParcelSalt extends ParcelSaltResponse {
  fetchedAt: string;
}

/** Optional Firebase ID-token supplier for the salt endpoint call. */
export type GetIdToken = () => Promise<string | null>;

/** Client env var carrying the GA4 measurement ID (G-XXXXXXXXXX). */
export const GA4_MEASUREMENT_ID_ENV = 'VITE_GA4_MEASUREMENT_ID';

/** Salt endpoint (server-owned; Express route, Firebase ID-token gated). */
export const PARCEL_SALT_ENDPOINT = '/api/analytics/parcel-salt';

/** localStorage keys for the cached salt and the consent choice. */
export const PARCEL_SALT_CACHE_KEY = 'capewise_parcel_salt';
export const ANALYTICS_CONSENT_CACHE_KEY = 'capewise_analytics_consent';
