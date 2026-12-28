/**
 * ============================================================
 * FILE: src/legal/policyVersions.ts
 * PURPOSE:
 *   Canonical policy version registry and pure consent payload validation
 *   helpers shared by frontend UI components and Express server routes.
 *
 * RESPONSIBILITIES:
 *   - Export active version identifiers for Terms of Use, Privacy Policy,
 *     and POPIA Section 69 marketing opt-in copy.
 *   - Define shared TypeScript contracts for consent submission payloads,
 *     flow types, and validation results.
 *   - Validate required legal terms acceptance and active policy versions
 *     before server-side mutations proceed.
 *
 * ARCHITECTURE ROLE:
 *   Browser- and Node-safe shared contract module (zero Node-only imports).
 *   Consumed by src/components/legal/*, src/pages/*, src/services/consent/*,
 *   src/server/routes/*, and server.ts.
 *
 * KEY ELEMENTS:
 *   - TERMS_OF_USE_VERSION, PRIVACY_POLICY_VERSION, MARKETING_OPT_IN_VERSION
 *   - ACTIVE_POLICY_VERSION, ACTIVE_POLICY_VERSIONS
 *   - ConsentFlowType, ConsentSubmissionPayload, NormalizedConsentInput
 *   - buildConsentSubmission, validateRequiredLegalConsent, validateLeadConsent
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: client form state or raw Express req.body
 *   Output: canonical consent payload or structured validation result
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created canonical policy version registry and shared
 *     validation helpers for centralized POPIA consent ledger.
 * ============================================================
 */

export const TERMS_OF_USE_VERSION = '2026-12-01' as const;
export const PRIVACY_POLICY_VERSION = '2026-12-01' as const;
export const MARKETING_OPT_IN_VERSION = '2026-12-01' as const;
export const ACTIVE_POLICY_VERSION = '2026-12-01' as const;

export const ACTIVE_POLICY_VERSIONS = {
  policyVersion: ACTIVE_POLICY_VERSION,
  termsOfUse: TERMS_OF_USE_VERSION,
  privacyPolicy: PRIVACY_POLICY_VERSION,
  marketingOptIn: MARKETING_OPT_IN_VERSION,
} as const;

export type ConsentFlowType =
  | 'commercial_snapshot_checkout'
  | 'subscription_checkout'
  | 'pilot_lead'
  | 'account_signup'
  | 'tenant_registration'
  | 'invite_redemption';

export type ConsentEventType = 'accepted' | 'withdrawn';

export type ConsentWithdrawalScope = 'legal_terms' | 'marketing_opt_in' | 'all';

export interface ConsentSubmissionPayload {
  termsAccepted: boolean;
  policyVersion: string;
  termsVersion: string;
  privacyVersion: string;
  marketingOptIn: boolean;
  marketingOptInVersion?: string;
  termsAcceptedAt?: string;
}

export interface NormalizedConsentInput {
  termsAccepted: boolean;
  policyVersion: string;
  termsVersion: string;
  privacyVersion: string;
  marketingOptIn: boolean;
  marketingOptInVersion: string;
  acceptedAt: string;
}

export type ConsentValidationErrorCode =
  | 'CONSENT_REQUIRED'
  | 'POLICY_VERSION_REQUIRED'
  | 'OUTDATED_POLICY_VERSION'
  | 'INVALID_CONSENT_PAYLOAD';

export interface ConsentValidationResult {
  ok: boolean;
  consent?: NormalizedConsentInput;
  status?: 400;
  code?: ConsentValidationErrorCode;
  error?: string;
}

export function isActivePolicyVersion(version: unknown): boolean {
  return typeof version === 'string' && version.trim() === ACTIVE_POLICY_VERSION;
}

export function buildConsentSubmission(options: {
  termsAccepted: boolean;
  marketingOptIn?: boolean;
}): ConsentSubmissionPayload {
  const acceptedAt = new Date().toISOString();
  return {
    termsAccepted: Boolean(options.termsAccepted),
    policyVersion: ACTIVE_POLICY_VERSION,
    termsVersion: TERMS_OF_USE_VERSION,
    privacyVersion: PRIVACY_POLICY_VERSION,
    marketingOptIn: Boolean(options.marketingOptIn),
    marketingOptInVersion: MARKETING_OPT_IN_VERSION,
    ...(options.termsAccepted ? { termsAcceptedAt: acceptedAt } : {}),
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function normalizeIsoTimestamp(value: unknown): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

function extractConsentSource(body: unknown): Record<string, unknown> {
  const root = asRecord(body);
  const nested = asRecord(root.consent);
  return {
    termsAccepted: nested.termsAccepted ?? root.termsAccepted,
    policyVersion: nested.policyVersion ?? root.policyVersion,
    termsVersion: nested.termsVersion ?? root.termsVersion,
    privacyVersion:
      nested.privacyVersion ??
      nested.privacyPolicyVersion ??
      root.privacyVersion ??
      root.privacyPolicyVersion,
    marketingOptIn: nested.marketingOptIn ?? root.marketingOptIn,
    marketingOptInVersion: nested.marketingOptInVersion ?? root.marketingOptInVersion,
    termsAcceptedAt: nested.termsAcceptedAt ?? nested.acceptedAt ?? root.termsAcceptedAt ?? root.acceptedAt,
  };
}

/**
 * Validates mandatory legal terms acceptance and active policy versions for
 * paid checkout, account signup, workspace creation, and invite redemption.
 */
export function validateRequiredLegalConsent(body: unknown): ConsentValidationResult {
  const src = extractConsentSource(body);

  if (src.termsAccepted !== true) {
    return {
      ok: false,
      status: 400,
      code: 'CONSENT_REQUIRED',
      error: 'You must accept the current Terms of Use and Privacy Policy to continue.',
    };
  }

  const rawPolicyVersion = typeof src.policyVersion === 'string' ? src.policyVersion.trim() : '';
  if (!rawPolicyVersion) {
    return {
      ok: false,
      status: 400,
      code: 'POLICY_VERSION_REQUIRED',
      error: 'Policy version is required to record legal consent.',
    };
  }

  if (rawPolicyVersion !== ACTIVE_POLICY_VERSION) {
    return {
      ok: false,
      status: 400,
      code: 'OUTDATED_POLICY_VERSION',
      error: `Policy version '${rawPolicyVersion}' is outdated. Please review and accept policy version ${ACTIVE_POLICY_VERSION}.`,
    };
  }

  if (
    src.termsVersion !== undefined &&
    (typeof src.termsVersion !== 'string' || src.termsVersion.trim() !== TERMS_OF_USE_VERSION)
  ) {
    return {
      ok: false,
      status: 400,
      code: 'OUTDATED_POLICY_VERSION',
      error: `Terms of Use version must match active version ${TERMS_OF_USE_VERSION}.`,
    };
  }

  if (
    src.privacyVersion !== undefined &&
    (typeof src.privacyVersion !== 'string' || src.privacyVersion.trim() !== PRIVACY_POLICY_VERSION)
  ) {
    return {
      ok: false,
      status: 400,
      code: 'OUTDATED_POLICY_VERSION',
      error: `Privacy Policy version must match active version ${PRIVACY_POLICY_VERSION}.`,
    };
  }

  if (src.marketingOptIn !== undefined && typeof src.marketingOptIn !== 'boolean') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_CONSENT_PAYLOAD',
      error: 'Marketing opt-in preference must be a boolean value.',
    };
  }

  if (
    src.marketingOptInVersion !== undefined &&
    (typeof src.marketingOptInVersion !== 'string' ||
      src.marketingOptInVersion.trim() !== MARKETING_OPT_IN_VERSION)
  ) {
    return {
      ok: false,
      status: 400,
      code: 'OUTDATED_POLICY_VERSION',
      error: `Marketing opt-in version must match active version ${MARKETING_OPT_IN_VERSION}.`,
    };
  }

  return {
    ok: true,
    consent: {
      termsAccepted: true,
      policyVersion: ACTIVE_POLICY_VERSION,
      termsVersion: TERMS_OF_USE_VERSION,
      privacyVersion: PRIVACY_POLICY_VERSION,
      marketingOptIn: src.marketingOptIn === true,
      marketingOptInVersion: MARKETING_OPT_IN_VERSION,
      acceptedAt: normalizeIsoTimestamp(src.termsAcceptedAt),
    },
  };
}

/**
 * Validates public lead capture consent metadata (POST /api/leads/interest).
 * Requires active policy version if provided (or defaults to active policy when
 * omitted only if requirePolicyVersion is false) and strictly validates explicit
 * POPIA Section 69 marketingOptIn boolean state (never pre-checked).
 */
export function validateLeadConsent(
  body: unknown,
  options: { requirePolicyVersion?: boolean } = {},
): ConsentValidationResult {
  const src = extractConsentSource(body);
  const rawPolicyVersion = typeof src.policyVersion === 'string' ? src.policyVersion.trim() : '';

  if (options.requirePolicyVersion && !rawPolicyVersion) {
    return {
      ok: false,
      status: 400,
      code: 'POLICY_VERSION_REQUIRED',
      error: 'Policy version is required for lead submission.',
    };
  }

  if (rawPolicyVersion && rawPolicyVersion !== ACTIVE_POLICY_VERSION) {
    return {
      ok: false,
      status: 400,
      code: 'OUTDATED_POLICY_VERSION',
      error: `Policy version '${rawPolicyVersion}' is outdated. Active policy version is ${ACTIVE_POLICY_VERSION}.`,
    };
  }

  if (
    src.privacyVersion !== undefined &&
    (typeof src.privacyVersion !== 'string' || src.privacyVersion.trim() !== PRIVACY_POLICY_VERSION)
  ) {
    return {
      ok: false,
      status: 400,
      code: 'OUTDATED_POLICY_VERSION',
      error: `Privacy Policy version must match active version ${PRIVACY_POLICY_VERSION}.`,
    };
  }

  if (src.marketingOptIn !== undefined && typeof src.marketingOptIn !== 'boolean') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_CONSENT_PAYLOAD',
      error: 'Marketing opt-in preference must be a boolean value.',
    };
  }

  if (
    src.marketingOptInVersion !== undefined &&
    (typeof src.marketingOptInVersion !== 'string' ||
      src.marketingOptInVersion.trim() !== MARKETING_OPT_IN_VERSION)
  ) {
    return {
      ok: false,
      status: 400,
      code: 'OUTDATED_POLICY_VERSION',
      error: `Marketing opt-in version must match active version ${MARKETING_OPT_IN_VERSION}.`,
    };
  }

  return {
    ok: true,
    consent: {
      termsAccepted: src.termsAccepted === true,
      policyVersion: ACTIVE_POLICY_VERSION,
      termsVersion: TERMS_OF_USE_VERSION,
      privacyVersion: PRIVACY_POLICY_VERSION,
      marketingOptIn: src.marketingOptIn === true,
      marketingOptInVersion: MARKETING_OPT_IN_VERSION,
      acceptedAt: normalizeIsoTimestamp(src.termsAcceptedAt),
    },
  };
}
