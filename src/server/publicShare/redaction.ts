/**
 * ============================================================
 * FILE: src/server/publicShare/redaction.ts
 * PURPOSE:
 *   Centralized POPIA and City of Cape Town commercial-clearance redaction
 *   guards for all public parcel scorecards (/p/:sg26), shared compare
 *   snapshots (/share/compare/:token), agency embeds (/embed/parcel/:sg26),
 *   and server-rendered OpenGraph/Twitter meta tags.
 *
 * RESPONSIBILITIES:
 *   - Evaluate COCT_COMMERCIAL_CLEARANCE_APPROVED and WD_STAT_01_NO_PI_CLEARED
 *     compliance flags (src/config/complianceFlags.ts + runtime env override)
 *   - Strip owner PII (names, SA ID numbers, emails, phone numbers) and private
 *     workspace metadata (notes, annotations, bookmarks, deals, tenant/user IDs)
 *   - Strip restricted CoCT commercial-clearance datasets and municipal valuation
 *     roll fields whenever COCT_COMMERCIAL_CLEARANCE_APPROVED is false
 *   - Provide text redaction helpers safe for OpenGraph/Twitter meta tags
 *
 * ARCHITECTURE ROLE:
 *   Compliance boundary enforced by publicShareRoutes, parcelTeaserService,
 *   compareSnapshotStore, and socialMetaHtml before any data leaves the server.
 *
 * KEY ELEMENTS:
 *   - isCommercialClearanceApproved
 *   - isNoPiCleared
 *   - redactPublicText
 *   - stripRestrictedAndPiiFields
 *   - RESTRICTED_VALUATION_KEYS
 *   - PII_AND_PRIVATE_KEYS
 *
 * DEPENDENCIES:
 *   - ../../config/complianceFlags
 *
 * DATA FLOW:
 *   Input: Raw parcel/snapshot objects or user-facing strings
 *   Output: Redacted public-safe payloads and strings with zero owner PII
 * ============================================================
 */

import { WD_STAT_01_NO_PI_CLEARED } from '../../config/complianceFlags.js';

export const PII_AND_PRIVATE_KEYS = new Set<string>([
  'owner',
  'ownerName',
  'owner_name',
  'registeredOwner',
  'registered_owner',
  'ownerId',
  'owner_id',
  'idNumber',
  'id_number',
  'identityNumber',
  'contactName',
  'contactEmail',
  'contactPhone',
  'buyerEmail',
  'email',
  'phone',
  'telephone',
  'mobile',
  'cellphone',
  'notes',
  'privateNotes',
  'workspaceNotes',
  'annotations',
  'bookmarks',
  'deals',
  'dealId',
  'tenantId',
  'userId',
  'createdBy',
  'uid',
  'memberUid',
  'internalComment',
]);

export const RESTRICTED_VALUATION_KEYS = new Set<string>([
  'marketValueZar',
  'marketValue',
  'market_value',
  'municipalValuationZar',
  'municipalValuation',
  'municipal_valuation',
  'valuationZar',
  'valuation',
  'gv2022Zar',
  'gv2025Zar',
  'gv2022',
  'gv2025',
  'propertyValue',
  'rateableValue',
  'valuationRoll',
  'restrictedDatasets',
  'commercialClearanceDatasets',
  'annualRatesZar',
  'monthlyRatesZar',
  'estimatedMonthlyRatesZar',
  'estimatedAnnualRatesZar',
  'zarPerSqm',
]);

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const SA_ID_RE = /\b\d{13}\b/g;
const PHONE_RE = /(?:\+27|0)\s*\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/g;
const OWNER_LABEL_RE = /\b(?:owner|registered owner|proprietor)\s*[:=-]\s*[^,;|.\n]+/gi;

export function isCommercialClearanceApproved(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  // Compile-time COCT_COMMERCIAL_CLEARANCE_APPROVED is false in src/config/complianceFlags.ts;
  // allow explicit runtime opt-in via environment variable when clearance is granted.
  return process.env.COCT_COMMERCIAL_CLEARANCE_APPROVED === 'true';
}

export function isNoPiCleared(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  return Boolean(WD_STAT_01_NO_PI_CLEARED);
}

/**
 * Strips emails, 13-digit SA ID numbers, South African phone numbers, and
 * explicit "Owner: ..." fragments from free text intended for public display
 * or OpenGraph/Twitter meta tags.
 */
export function redactPublicText(raw: unknown, maxLength = 240): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(OWNER_LABEL_RE, '')
    .replace(EMAIL_RE, '')
    .replace(SA_ID_RE, '')
    .replace(PHONE_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

/**
 * Recursively strips PII/private workspace keys (always) and restricted CoCT
 * commercial-clearance valuation keys (when commercialClearanceApproved is false).
 * Protects against prototype pollution keys as well.
 */
export function stripRestrictedAndPiiFields<T>(
  input: T,
  options?: { commercialClearanceApproved?: boolean },
): T {
  const cleared = isCommercialClearanceApproved(options?.commercialClearanceApproved);

  const visit = (value: unknown, depth: number): unknown => {
    if (depth > 8 || value === null || value === undefined) {
      return value;
    }
    if (typeof value === 'string') {
      return redactPublicText(value, 500);
    }
    if (Array.isArray(value)) {
      return value.map((item) => visit(item, depth + 1));
    }
    if (typeof value === 'object') {
      const source = value as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(source)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          continue;
        }
        if (PII_AND_PRIVATE_KEYS.has(key)) {
          continue;
        }
        if (!cleared && RESTRICTED_VALUATION_KEYS.has(key)) {
          continue;
        }
        if (val === undefined) {
          continue;
        }
        out[key] = visit(val, depth + 1);
      }
      return out;
    }
    return value;
  };

  return visit(input, 0) as T;
}
