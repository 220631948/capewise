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

/** Commercial dossier product tier (non-PII categorical dimension). */
export type DossierTier = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY' | 'unknown';

/** Origin of a recorded funnel milestone. */
export type FunnelEventSource = 'client' | 'server';

/** Closed 7-stage conversion funnel event catalog. */
export type FunnelStageName =
  | 'funnel_landing_entry'
  | 'funnel_parcel_lookup'
  | 'funnel_paywall_view'
  | 'funnel_checkout_start'
  | 'funnel_payment_complete'
  | 'funnel_dossier_download'
  | 'funnel_signup_handoff';

/** Closed GA4 event catalog. No ad-hoc event strings elsewhere. */
export type GA4EventName =
  | FunnelStageName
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
  | 'export_download';

/** Flat GA4-safe params. Values stay primitives; no nested objects. */
export interface GA4EventParams {
  [key: string]: string | number | boolean | undefined;
}

/** Client-to-server first-party funnel event ingestion payload. */
export interface FunnelEventPayload {
  event: FunnelStageName;
  params?: GA4EventParams;
}

/** Non-PII append-only funnel record persisted server-side. */
export interface StoredFunnelRecord {
  event: FunnelStageName;
  source: FunnelEventSource;
  recordedAt: string;
  quarter: QuarterId;
  dossier_tier?: DossierTier;
  entry_point?: string;
  surface?: string;
  lookup_status?: string;
  handoff_source?: string;
  parcel_hash?: string;
  salt_quarter?: QuarterId;
  parcel_linked?: boolean;
}

/** Aggregated counts and conversion rate for a single funnel stage. */
export interface FunnelStageSummary {
  stage: FunnelStageName;
  total: number;
  clientCount: number;
  serverCount: number;
  byTier: Record<DossierTier, number>;
  conversionFromPreviousPct: number | null;
}

/** Aggregated funnel conversion report by stage and dossier tier. */
export interface FunnelConversionSummary {
  generatedAt: string;
  totalEvents: number;
  stages: FunnelStageSummary[];
  tierTotals: Record<DossierTier, Record<FunnelStageName, number>>;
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

/** Salt endpoint (server-owned; Express route, rate-limited). */
export const PARCEL_SALT_ENDPOINT = '/api/analytics/parcel-salt';

/** First-party conversion funnel ingestion endpoint (server-owned; rate-limited). */
export const FUNNEL_EVENT_ENDPOINT = '/api/analytics/funnel-event';

/** localStorage keys for the cached salt and the consent choice. */
export const PARCEL_SALT_CACHE_KEY = 'capewise_parcel_salt';
export const ANALYTICS_CONSENT_CACHE_KEY = 'capewise_analytics_consent';
