/**
 * ============================================================
 * FILE: src/shared/commercialCheckoutContract.ts
 * PURPOSE:
 *   Single-source-of-truth contract shared across the commercial dossier
 *   checkout modal, cancel/success return pages, and Express order/webhook
 *   handlers. Defines canonical DossierProfile parsing, valid commercial
 *   order statuses, structured lookup error codes, profile-specific
 *   acknowledgement copy, and cancel-URL query serialization.
 *
 * RESPONSIBILITIES:
 *   - Export canonical DossierProfile union and fail-safe parseDossierProfile()
 *   - Export COMMERCIAL_ORDER_STATUSES and terminal non-paid status guards
 *   - Export structured lookup/checkout error codes shared by server and UI
 *   - Export profile-specific acknowledgement copy free of tax-simulator text
 *   - Export cancel-URL query builder and order status polling constants
 *
 * ARCHITECTURE ROLE:
 *   Framework-free shared domain contract imported by both client React
 *   surfaces (src/components/commercial/, src/pages/) and server routes
 *   (server.ts, src/server/routes/commercialOrderStatusHelpers.ts).
 *
 * KEY ELEMENTS:
 *   - DossierProfile, parseDossierProfile, DOSSIER_PROFILE_SUMMARY
 *   - CommercialOrderStatus, TerminalNonPaidOrderStatus, parseCommercialOrderStatus, isTerminalNonPaidOrderStatus
 *   - CommercialLookupErrorCode, COMMERCIAL_LOOKUP_ERROR_CODES
 *   - DOSSIER_ACKNOWLEDGEMENT_COPY
 *   - buildCommercialCancelQuery
 *   - ORDER_STATUS_POLL_INTERVAL_MS, ORDER_STATUS_MAX_POLL_ATTEMPTS
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; safe for browser and Node runtimes)
 *
 * DATA FLOW:
 *   Input: Raw query params, webhook payloads, Firestore status fields
 *   Output: Normalized profile/status values, acknowledgement copy, and query strings
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for end-to-end commercial checkout resilience and
 *     terminal webhook status handling.
 *
 * AI AGENT NOTES:
 *   - Never import Node-only or DOM-only modules here.
 *   - Keep user-facing acknowledgement copy free of governance markers and
 *     internal engineering jargon.
 * ============================================================
 */

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';

export const DOSSIER_PROFILES = ['TIER_1_FACTUAL', 'TIER_2_FEASIBILITY'] as const;

export const DOSSIER_PROFILE_SUMMARY: Record<
  DossierProfile,
  { shortLabel: string; title: string; priceZar: number }
> = {
  TIER_1_FACTUAL: {
    shortLabel: 'Tier 1 (R199)',
    title: 'Tier 1 — Official Property & Valuation Fact Pack',
    priceZar: 199,
  },
  TIER_2_FEASIBILITY: {
    shortLabel: 'Tier 2 (R450)',
    title: 'Tier 2 — PermitWise Development Feasibility & Sealed Report',
    priceZar: 450,
  },
};

/**
 * Parse any unknown input into a canonical DossierProfile.
 * Defaults safely to TIER_1_FACTUAL when absent or unrecognized.
 */
export function parseDossierProfile(value: unknown): DossierProfile {
  if (typeof value !== 'string') {
    return 'TIER_1_FACTUAL';
  }
  const normalized = value.trim().toUpperCase();
  if (normalized === 'TIER_2_FEASIBILITY') {
    return 'TIER_2_FEASIBILITY';
  }
  return 'TIER_1_FACTUAL';
}

export const COMMERCIAL_ORDER_STATUSES = [
  'PENDING',
  'PROCESSING',
  'PAID',
  'FAILED',
  'CANCELLED',
] as const;

export type CommercialOrderStatus = (typeof COMMERCIAL_ORDER_STATUSES)[number];

export const TERMINAL_NON_PAID_ORDER_STATUSES = ['FAILED', 'CANCELLED'] as const;

export type TerminalNonPaidOrderStatus = (typeof TERMINAL_NON_PAID_ORDER_STATUSES)[number];

/**
 * Parse an unknown order status value into a canonical CommercialOrderStatus.
 * Defaults to PENDING when absent or unrecognized.
 */
export function parseCommercialOrderStatus(value: unknown): CommercialOrderStatus {
  if (typeof value !== 'string') {
    return 'PENDING';
  }
  const normalized = value.trim().toUpperCase();
  if ((COMMERCIAL_ORDER_STATUSES as readonly string[]).includes(normalized)) {
    return normalized as CommercialOrderStatus;
  }
  return 'PENDING';
}

/**
 * Type guard for verified terminal non-paid webhook / order statuses.
 */
export function isTerminalNonPaidOrderStatus(
  value: unknown
): value is TerminalNonPaidOrderStatus {
  if (typeof value !== 'string') {
    return false;
  }
  const normalized = value.trim().toUpperCase();
  return normalized === 'FAILED' || normalized === 'CANCELLED';
}

export const COMMERCIAL_LOOKUP_ERROR_CODES = [
  'ERF_NOT_FOUND_IN_SUBURB',
  'ERF_NOT_FOUND',
  'COCT_CADASTRE_UNAVAILABLE',
  'INVALID_BUYER_EMAIL',
  'LOOKUP_FAILED',
  'CHECKOUT_FAILED',
  'TOKEN_EXPIRED',
  'TOKEN_INVALID_OR_EXPIRED',
  'DOWNLOAD_FAILED',
] as const;

export type CommercialLookupErrorCode = (typeof COMMERCIAL_LOOKUP_ERROR_CODES)[number];

export interface DossierAcknowledgementCopy {
  label: string;
  ariaLabel: string;
}

export const DOSSIER_ACKNOWLEDGEMENT_COPY: Record<DossierProfile, DossierAcknowledgementCopy> = {
  TIER_1_FACTUAL: {
    label: `I acknowledge that ${DOSSIER_PROFILE_SUMMARY.TIER_1_FACTUAL.title} (${DOSSIER_PROFILE_SUMMARY.TIER_1_FACTUAL.shortLabel}) is an indicative cadastral and municipal valuation record compiled from public City of Cape Town data and should be verified against the official Deeds Office and Surveyor-General records.`,
    ariaLabel: `I acknowledge that ${DOSSIER_PROFILE_SUMMARY.TIER_1_FACTUAL.title} (${DOSSIER_PROFILE_SUMMARY.TIER_1_FACTUAL.shortLabel}) is an indicative cadastral and municipal valuation record compiled from public City of Cape Town data and should be verified against the official Deeds Office and Surveyor-General records.`,
  },
  TIER_2_FEASIBILITY: {
    label: `I acknowledge that ${DOSSIER_PROFILE_SUMMARY.TIER_2_FEASIBILITY.title} (${DOSSIER_PROFILE_SUMMARY.TIER_2_FEASIBILITY.shortLabel}) is a mathematical pre-feasibility screening based on indicative municipal data and requires independent verification by a registered town planner, architect, or conveyancer before relying on it for development or investment decisions.`,
    ariaLabel: `I acknowledge that ${DOSSIER_PROFILE_SUMMARY.TIER_2_FEASIBILITY.title} (${DOSSIER_PROFILE_SUMMARY.TIER_2_FEASIBILITY.shortLabel}) is a mathematical pre-feasibility screening based on indicative municipal data and requires independent verification by a registered town planner, architect, or conveyancer before relying on it for development or investment decisions.`,
  },
};

export interface CommercialCancelQueryParams {
  erfNumber?: string;
  suburb?: string;
  profile?: DossierProfile;
}

/**
 * Build the query string for /commercial/cancel preserving parcel context and selected tier.
 */
export function buildCommercialCancelQuery(params: CommercialCancelQueryParams): string {
  const search = new URLSearchParams();
  const erfNumber = params.erfNumber?.trim();
  const suburb = params.suburb?.trim();
  if (erfNumber) {
    search.set('erfNumber', erfNumber);
  }
  if (suburb) {
    search.set('suburb', suburb);
  }
  if (params.profile) {
    search.set('profile', parseDossierProfile(params.profile));
  }
  return search.toString();
}

export const ORDER_STATUS_POLL_INTERVAL_MS = 3000;
export const ORDER_STATUS_MAX_POLL_ATTEMPTS = 20;
