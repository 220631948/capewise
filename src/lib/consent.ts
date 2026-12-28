/**
 * ============================================================
 * FILE: src/lib/consent.ts
 * PURPOSE:
 *   Shared policy version constants, Zod validation schemas, and additive
 *   consent metadata helpers consumed by frontend checkout, lead-capture,
 *   and onboarding forms as well as server.ts and route handlers.
 *
 * RESPONSIBILITIES:
 *   - Export canonical policy version constants for Terms of Use and Privacy Policy
 *   - Validate mandatory terms acceptance and current policy version for checkout
 *     and onboarding endpoints
 *   - Validate optional POPIA Section 69 marketing opt-in and privacy policy
 *     version for public lead capture (pilot_interest)
 *   - Provide a pure helper to detect whether a users/{uid} document already
 *     carries recorded acceptance for the current policy version
 *
 * ARCHITECTURE ROLE:
 *   Framework-free shared contract module under src/lib/ used by both React
 *   pages/modals and Express server routes. Never stores raw IP addresses.
 *
 * KEY ELEMENTS:
 *   - CURRENT_TERMS_VERSION, CURRENT_PRIVACY_VERSION, CONSENT_POLICY_VERSIONS
 *   - CONSENT_ERROR_CODES
 *   - EmbeddedConsentMetadata, LeadConsentMetadata
 *   - validateMandatoryConsent, parseOptionalOnboardingConsent, validateLeadConsent
 *   - hasRecordedPolicyAcceptance
 *
 * DEPENDENCIES:
 *   - zod
 *
 * DATA FLOW:
 *   Input: untrusted request body fields (termsAccepted, policyVersion,
 *     privacyPolicyVersion, marketingOptIn)
 *   Output: validated additive Firestore consent fields with server-generated
 *     ISO timestamps, or structured 400 validation error descriptors
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial shared consent schema helper and policy version constants.
 *
 * AI AGENT NOTES:
 *   - Keep embedded consent fields strictly additive so legacy Firestore documents
 *     without consent metadata continue to read cleanly without backfill.
 *   - Never record raw client IP addresses in embedded consent metadata.
 *   - Keep marketingOptIn defaulting to false and independent from mandatory terms.
 * ============================================================
 */

import { z } from 'zod';

export const CURRENT_TERMS_VERSION = '2026-12-01';
export const CURRENT_PRIVACY_VERSION = '2026-12-01';

export const CONSENT_POLICY_VERSIONS = {
  terms: CURRENT_TERMS_VERSION,
  privacy: CURRENT_PRIVACY_VERSION,
} as const;

export const CONSENT_ERROR_CODES = {
  TERMS_ACCEPTANCE_REQUIRED: 'TERMS_ACCEPTANCE_REQUIRED',
  POLICY_VERSION_INVALID: 'POLICY_VERSION_INVALID',
  CONSENT_INVALID: 'CONSENT_INVALID',
} as const;

export interface EmbeddedConsentMetadata {
  termsAcceptedAt: string;
  policyVersion: string;
  privacyPolicyVersion: string;
  marketingOptIn: boolean;
}

export interface LeadConsentMetadata {
  privacyPolicyVersion: string;
  marketingOptIn: boolean;
  consentRecordedAt: string;
}

export interface MandatoryConsentInput {
  termsAccepted: true;
  policyVersion: string;
  privacyPolicyVersion?: string;
  marketingOptIn?: boolean;
}

export interface LeadConsentInput {
  privacyPolicyVersion?: string;
  marketingOptIn?: boolean;
}

export type ConsentValidationResult<T> =
  | { ok: true; consent: T; code?: undefined; error?: undefined }
  | { ok: false; code: string; error: string; consent?: undefined };

export const mandatoryConsentInputSchema = z.object({
  termsAccepted: z.boolean(),
  policyVersion: z.string().trim().min(1),
  privacyPolicyVersion: z.string().trim().min(1).optional(),
  marketingOptIn: z.boolean().optional(),
});

export const leadConsentInputSchema = z.object({
  privacyPolicyVersion: z.string().trim().min(1).optional(),
  marketingOptIn: z.boolean().optional(),
});

/**
 * Validates mandatory terms acceptance and current policy version for paid
 * checkout and account/tenant onboarding flows.
 */
export function validateMandatoryConsent(
  raw: unknown,
  now: Date = new Date(),
): ConsentValidationResult<EmbeddedConsentMetadata> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  if (input.termsAccepted !== true) {
    return {
      ok: false,
      code: CONSENT_ERROR_CODES.TERMS_ACCEPTANCE_REQUIRED,
      error: 'You must accept the Terms of Use and Privacy Policy to continue.',
    };
  }

  const rawPolicyVersion = typeof input.policyVersion === 'string' ? input.policyVersion.trim() : '';
  if (!rawPolicyVersion || rawPolicyVersion !== CURRENT_TERMS_VERSION) {
    return {
      ok: false,
      code: CONSENT_ERROR_CODES.POLICY_VERSION_INVALID,
      error: `Please review and accept the current Terms of Use (version ${CURRENT_TERMS_VERSION}).`,
    };
  }

  if (input.privacyPolicyVersion !== undefined) {
    const rawPrivacyVersion =
      typeof input.privacyPolicyVersion === 'string' ? input.privacyPolicyVersion.trim() : '';
    if (!rawPrivacyVersion || rawPrivacyVersion !== CURRENT_PRIVACY_VERSION) {
      return {
        ok: false,
        code: CONSENT_ERROR_CODES.POLICY_VERSION_INVALID,
        error: `Please review and accept the current Privacy Policy (version ${CURRENT_PRIVACY_VERSION}).`,
      };
    }
  }

  if (input.marketingOptIn !== undefined && typeof input.marketingOptIn !== 'boolean') {
    return {
      ok: false,
      code: CONSENT_ERROR_CODES.CONSENT_INVALID,
      error: 'Marketing opt-in preference must be a boolean value.',
    };
  }

  const parsed = mandatoryConsentInputSchema.safeParse({
    termsAccepted: input.termsAccepted,
    policyVersion: rawPolicyVersion,
    ...(input.privacyPolicyVersion !== undefined
      ? { privacyPolicyVersion: String(input.privacyPolicyVersion).trim() }
      : {}),
    ...(input.marketingOptIn !== undefined ? { marketingOptIn: input.marketingOptIn } : {}),
  });

  if (!parsed.success) {
    return {
      ok: false,
      code: CONSENT_ERROR_CODES.CONSENT_INVALID,
      error: 'Invalid policy acceptance details.',
    };
  }

  return {
    ok: true,
    consent: {
      termsAcceptedAt: now.toISOString(),
      policyVersion: parsed.data.policyVersion,
      privacyPolicyVersion: parsed.data.privacyPolicyVersion ?? CURRENT_PRIVACY_VERSION,
      marketingOptIn: parsed.data.marketingOptIn ?? false,
    },
  };
}

/**
 * Parses optional onboarding consent fields on workspace provisioning, tenant
 * registration, and invite validation routes.
 * - If any consent field is present, validates strictly (returning ok: false on
 *   termsAccepted !== true or outdated policyVersion).
 * - If no consent fields are present, returns { ok: true, consent: null } so
 *   existing server-side callers and additive reads remain backward compatible.
 */
export function parseOptionalOnboardingConsent(
  raw: unknown,
  now: Date = new Date(),
): ConsentValidationResult<EmbeddedConsentMetadata | null> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const hasAnyConsentField =
    input.termsAccepted !== undefined ||
    input.policyVersion !== undefined ||
    input.privacyPolicyVersion !== undefined ||
    input.marketingOptIn !== undefined;

  if (!hasAnyConsentField) {
    return { ok: true, consent: null };
  }

  return validateMandatoryConsent(input, now);
}

/**
 * Validates consent metadata for public lead capture (POST /api/leads/interest).
 * Marketing opt-in is optional and strictly defaults to false.
 */
export function validateLeadConsent(
  raw: unknown,
  now: Date = new Date(),
): ConsentValidationResult<LeadConsentMetadata> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  if (input.marketingOptIn !== undefined && typeof input.marketingOptIn !== 'boolean') {
    return {
      ok: false,
      code: CONSENT_ERROR_CODES.CONSENT_INVALID,
      error: 'Marketing opt-in preference must be a boolean value.',
    };
  }

  let privacyPolicyVersion = CURRENT_PRIVACY_VERSION;
  if (input.privacyPolicyVersion !== undefined) {
    const trimmed =
      typeof input.privacyPolicyVersion === 'string' ? input.privacyPolicyVersion.trim() : '';
    if (!trimmed || trimmed !== CURRENT_PRIVACY_VERSION) {
      return {
        ok: false,
        code: CONSENT_ERROR_CODES.POLICY_VERSION_INVALID,
        error: `Please review the current Privacy Policy (version ${CURRENT_PRIVACY_VERSION}).`,
      };
    }
    privacyPolicyVersion = trimmed;
  }

  const parsed = leadConsentInputSchema.safeParse({
    privacyPolicyVersion,
    ...(input.marketingOptIn !== undefined ? { marketingOptIn: input.marketingOptIn } : {}),
  });

  if (!parsed.success) {
    return {
      ok: false,
      code: CONSENT_ERROR_CODES.CONSENT_INVALID,
      error: 'Invalid privacy consent details.',
    };
  }

  return {
    ok: true,
    consent: {
      privacyPolicyVersion: parsed.data.privacyPolicyVersion ?? CURRENT_PRIVACY_VERSION,
      marketingOptIn: parsed.data.marketingOptIn ?? false,
      consentRecordedAt: now.toISOString(),
    },
  };
}

/**
 * Checks whether a Firestore user document already records acceptance of the
 * current Terms of Use policy version.
 */
export function hasRecordedPolicyAcceptance(userDoc: unknown): boolean {
  if (!userDoc || typeof userDoc !== 'object') return false;
  const data = userDoc as Record<string, unknown>;
  const acceptedAt = typeof data.termsAcceptedAt === 'string' ? data.termsAcceptedAt.trim() : '';
  const policyVersion = typeof data.policyVersion === 'string' ? data.policyVersion.trim() : '';
  return acceptedAt.length > 0 && policyVersion === CURRENT_TERMS_VERSION;
}

/**
 * Builds the canonical client payload for mandatory terms & privacy acceptance.
 */
export function buildMandatoryConsentPayload(marketingOptIn = false): MandatoryConsentInput {
  return {
    termsAccepted: true,
    policyVersion: CURRENT_TERMS_VERSION,
    privacyPolicyVersion: CURRENT_PRIVACY_VERSION,
    marketingOptIn,
  };
}
