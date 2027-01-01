/**
 * ============================================================
 * FILE: src/services/dossierPrivacyMode.ts
 * PURPOSE:
 *   Pure, zero-dependency privacy mode types, fail-closed normalization, and
 *   POPIA owner-attribute redaction helpers shared across commercial checkout,
 *   webhook fulfillment, dossier compilation, PDF rendering, and seal records.
 *
 * RESPONSIBILITIES:
 *   - Define canonical DossierPrivacyMode ('no_pi' | 'standard') and fail-closed default ('no_pi')
 *   - Normalize arbitrary untrusted inputs to 'no_pi' | 'standard' (always failing closed to 'no_pi')
 *   - Enforce POPIA owner redaction in 'no_pi' mode and explicit non-PII availability
 *     notices in 'standard' mode when verified public owner records are unavailable
 *   - Provide consistent user-facing privacy mode labels for PDF headers and provenance panels
 *
 * ARCHITECTURE ROLE:
 *   Browser- and Node-safe domain utility with zero external imports so client
 *   chunks, server routes, and PDF engines share identical privacy semantics.
 *
 * KEY ELEMENTS:
 *   - DossierPrivacyMode
 *   - DEFAULT_DOSSIER_PRIVACY_MODE
 *   - POPIA_REDACTED_OWNER_LABEL
 *   - STANDARD_OWNER_UNAVAILABLE_NOTICE
 *   - normalizeDossierPrivacyMode
 *   - resolveDossierRegisteredOwner
 *   - formatDossierPrivacyModeLabel
 *
 * DEPENDENCIES:
 *   - None
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to centralize fail-closed dossier privacy mode handling
 *     from checkout through webhook fulfillment, dossier compilation, and PDF sealing.
 * ============================================================
 */

export type DossierPrivacyMode = 'no_pi' | 'standard';

export const DEFAULT_DOSSIER_PRIVACY_MODE: DossierPrivacyMode = 'no_pi';

export const POPIA_REDACTED_OWNER_LABEL = 'Private Individual (POPIA Protected)';

export const STANDARD_OWNER_UNAVAILABLE_NOTICE =
  'Public owner record unavailable (not included in open municipal feeds)';

const MAX_PUBLIC_OWNER_LENGTH = 160;

/**
 * Normalizes any untrusted privacyMode input, failing closed to `'no_pi'`
 * whenever the value is missing, unrecognized, or non-string.
 */
export function normalizeDossierPrivacyMode(raw: unknown): DossierPrivacyMode {
  return raw === 'standard' ? 'standard' : 'no_pi';
}

/**
 * Resolves the registered owner display value for a dossier payload or PDF.
 * - `'no_pi'` ALWAYS returns `'Private Individual (POPIA Protected)'`, stripping
 *   any supplied personal owner identifier.
 * - `'standard'` returns the verified public owner attribute when supplied and
 *   non-empty, or an explicit non-PII availability notice otherwise.
 */
export function resolveDossierRegisteredOwner(
  privacyMode: unknown,
  verifiedPublicOwner?: unknown
): string {
  const mode = normalizeDossierPrivacyMode(privacyMode);
  if (mode === 'no_pi') {
    return POPIA_REDACTED_OWNER_LABEL;
  }

  if (typeof verifiedPublicOwner === 'string') {
    const cleaned = verifiedPublicOwner.replace(/\s+/g, ' ').trim().slice(0, MAX_PUBLIC_OWNER_LENGTH);
    if (
      cleaned.length > 0 &&
      cleaned !== POPIA_REDACTED_OWNER_LABEL &&
      cleaned !== STANDARD_OWNER_UNAVAILABLE_NOTICE
    ) {
      return cleaned;
    }
  }

  return STANDARD_OWNER_UNAVAILABLE_NOTICE;
}

/**
 * Formats the applied privacy mode for PDF headers and provenance blocks.
 */
export function formatDossierPrivacyModeLabel(
  privacyMode: unknown,
  variant: 'header' | 'panel' = 'panel'
): string {
  const mode = normalizeDossierPrivacyMode(privacyMode);
  if (variant === 'header') {
    return mode === 'standard' ? 'STANDARD' : 'NO PI (REDACTED)';
  }
  return mode === 'standard' ? 'Standard (Public Attributes)' : 'NO PI (POPIA Redacted)';
}
