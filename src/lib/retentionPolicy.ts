/**
 * ============================================================
 * FILE: src/lib/retentionPolicy.ts
 * PURPOSE:
 *   Canonical data retention windows and DSR security thresholds
 *   shared across server routes, retention purge jobs, and privacy
 *   disclosures so published windows match runtime enforcement.
 *
 * RESPONSIBILITIES:
 *   - Define retention windows in days for transient collections and blobs
 *   - Define fresh-authentication max age for self-service account deletion
 *   - Provide deterministic expiry timestamp calculation helper
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth imported by server.ts, dsrService.ts,
 *   importRoutes.ts, TenantInviteService.ts, and PrivacyPage.tsx.
 *
 * KEY ELEMENTS:
 *   - RETENTION_WINDOWS_DAYS
 *   - FRESH_AUTH_MAX_AGE_SECONDS
 *   - computeExpiryDate
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript constants and date math)
 *
 * DATA FLOW:
 *   Input: Retention window in days and optional base Date
 *   Output: Future Date representing the TTL expiry instant
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified multi-store DSR and automated
 *     data retention platform.
 *
 * AI AGENT NOTES:
 *   - Keep values aligned with firestore.indexes.json TTL overrides,
 *     scripts/azure-blob-lifecycle-policy.json, and src/pages/PrivacyPage.tsx.
 * ============================================================
 */

export const RETENTION_WINDOWS_DAYS = {
  supportTickets: 90,
  tenantInvitesGrace: 30,
  importJobs: 30,
  placeCache: 30,
  diagnostics: 30,
  transientBlobs: 30,
  deletedBlobStaging: 90,
  fieldImportBatches: 365,
} as const;

/**
 * Maximum age (in seconds) of the Firebase ID token `auth_time` claim
 * allowed for destructive self-service account deletion.
 */
export const FRESH_AUTH_MAX_AGE_SECONDS = 300; // 5 minutes

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Compute an expiry Date `days` after `baseDate` (default: now).
 */
export function computeExpiryDate(days: number, baseDate: Date = new Date()): Date {
  return new Date(baseDate.getTime() + days * MS_PER_DAY);
}
