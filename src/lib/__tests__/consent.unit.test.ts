/**
 * ============================================================
 * FILE: src/lib/__tests__/consent.unit.test.ts
 * PURPOSE:
 *   Unit tests for shared consent schema validation, policy version checks,
 *   POPIA Section 69 lead consent defaults, and user acceptance checks.
 *
 * RESPONSIBILITIES:
 *   - Verify validateMandatoryConsent rejects false termsAccepted, missing or
 *     outdated policyVersion, and outdated privacyPolicyVersion.
 *   - Verify validateMandatoryConsent produces additive EmbeddedConsentMetadata
 *     with marketingOptIn defaulting to false and no IP fields.
 *   - Verify parseOptionalOnboardingConsent returns null when omitted and
 *     validates strictly when consent fields are present.
 *   - Verify validateLeadConsent defaults marketingOptIn to false, requires
 *     current privacyPolicyVersion when provided, and stamps consentRecordedAt.
 *   - Verify hasRecordedPolicyAcceptance checks current policyVersion + termsAcceptedAt.
 *
 * ARCHITECTURE ROLE:
 *   Pure unit test suite (node:test via tsx --test).
 *
 * KEY ELEMENTS:
 *   - validateMandatoryConsent, parseOptionalOnboardingConsent,
 *     validateLeadConsent, hasRecordedPolicyAcceptance
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../consent.ts
 *
 * DATA FLOW:
 *   Input: Synthetic request body payloads and user document snapshots
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for shared consent metadata helpers.
 *
 * AI AGENT NOTES:
 *   - Pure in-memory tests; no network or Firestore credentials required.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  CONSENT_ERROR_CODES,
  buildMandatoryConsentPayload,
  hasRecordedPolicyAcceptance,
  parseOptionalOnboardingConsent,
  validateLeadConsent,
  validateMandatoryConsent,
} from '../consent.ts';

describe('consent helpers', () => {
  it('accepts valid mandatory consent and defaults marketingOptIn to false', () => {
    const now = new Date('2026-12-28T10:00:00.000Z');
    const result = validateMandatoryConsent(
      {
        termsAccepted: true,
        policyVersion: CURRENT_TERMS_VERSION,
        privacyPolicyVersion: CURRENT_PRIVACY_VERSION,
      },
      now
    );

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.consent, {
      termsAcceptedAt: '2026-12-28T10:00:00.000Z',
      policyVersion: CURRENT_TERMS_VERSION,
      privacyPolicyVersion: CURRENT_PRIVACY_VERSION,
      marketingOptIn: false,
    });
    assert.equal('ip' in result.consent, false);
    assert.equal('ipAddress' in result.consent, false);
  });

  it('rejects mandatory consent when termsAccepted is false or missing', () => {
    const missing = validateMandatoryConsent({
      policyVersion: CURRENT_TERMS_VERSION,
    });
    assert.equal(missing.ok, false);
    if (!missing.ok) {
      assert.equal(missing.code, CONSENT_ERROR_CODES.TERMS_ACCEPTANCE_REQUIRED);
    }

    const rejected = validateMandatoryConsent({
      termsAccepted: false,
      policyVersion: CURRENT_TERMS_VERSION,
    });
    assert.equal(rejected.ok, false);
    if (!rejected.ok) {
      assert.equal(rejected.code, CONSENT_ERROR_CODES.TERMS_ACCEPTANCE_REQUIRED);
    }
  });

  it('rejects mandatory consent when policyVersion is missing or outdated', () => {
    const missingVersion = validateMandatoryConsent({
      termsAccepted: true,
    });
    assert.equal(missingVersion.ok, false);
    if (!missingVersion.ok) {
      assert.equal(missingVersion.code, CONSENT_ERROR_CODES.POLICY_VERSION_INVALID);
    }

    const outdatedVersion = validateMandatoryConsent({
      termsAccepted: true,
      policyVersion: '2024-01-01',
    });
    assert.equal(outdatedVersion.ok, false);
    if (!outdatedVersion.ok) {
      assert.equal(outdatedVersion.code, CONSENT_ERROR_CODES.POLICY_VERSION_INVALID);
    }

    const outdatedPrivacy = validateMandatoryConsent({
      termsAccepted: true,
      policyVersion: CURRENT_TERMS_VERSION,
      privacyPolicyVersion: '2024-01-01',
    });
    assert.equal(outdatedPrivacy.ok, false);
    if (!outdatedPrivacy.ok) {
      assert.equal(outdatedPrivacy.code, CONSENT_ERROR_CODES.POLICY_VERSION_INVALID);
    }
  });

  it('parseOptionalOnboardingConsent returns null when omitted and validates when provided', () => {
    const omitted = parseOptionalOnboardingConsent({});
    assert.equal(omitted.ok, true);
    if (omitted.ok) {
      assert.equal(omitted.consent, null);
    }

    const valid = parseOptionalOnboardingConsent(buildMandatoryConsentPayload());
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.consent?.policyVersion, CURRENT_TERMS_VERSION);
      assert.equal(valid.consent?.privacyPolicyVersion, CURRENT_PRIVACY_VERSION);
      assert.equal(valid.consent?.marketingOptIn, false);
    }

    const invalid = parseOptionalOnboardingConsent({
      termsAccepted: false,
      policyVersion: CURRENT_TERMS_VERSION,
    });
    assert.equal(invalid.ok, false);
  });

  it('validateLeadConsent defaults marketingOptIn to false and records privacyPolicyVersion + consentRecordedAt', () => {
    const now = new Date('2026-12-28T11:30:00.000Z');
    const defaultsResult = validateLeadConsent({}, now);
    assert.equal(defaultsResult.ok, true);
    if (defaultsResult.ok) {
      assert.deepEqual(defaultsResult.consent, {
        privacyPolicyVersion: CURRENT_PRIVACY_VERSION,
        marketingOptIn: false,
        consentRecordedAt: '2026-12-28T11:30:00.000Z',
      });
    }

    const optedInResult = validateLeadConsent(
      {
        privacyPolicyVersion: CURRENT_PRIVACY_VERSION,
        marketingOptIn: true,
      },
      now
    );
    assert.equal(optedInResult.ok, true);
    if (optedInResult.ok) {
      assert.equal(optedInResult.consent.marketingOptIn, true);
      assert.equal(optedInResult.consent.privacyPolicyVersion, CURRENT_PRIVACY_VERSION);
    }

    const outdatedLead = validateLeadConsent({
      privacyPolicyVersion: '2023-05-01',
      marketingOptIn: false,
    });
    assert.equal(outdatedLead.ok, false);
    if (!outdatedLead.ok) {
      assert.equal(outdatedLead.code, CONSENT_ERROR_CODES.POLICY_VERSION_INVALID);
    }
  });

  it('hasRecordedPolicyAcceptance detects current vs missing/outdated user acceptance', () => {
    assert.equal(hasRecordedPolicyAcceptance(null), false);
    assert.equal(hasRecordedPolicyAcceptance({}), false);
    assert.equal(
      hasRecordedPolicyAcceptance({
        termsAcceptedAt: '2026-12-28T00:00:00.000Z',
        policyVersion: '2025-01-01',
      }),
      false
    );
    assert.equal(
      hasRecordedPolicyAcceptance({
        termsAcceptedAt: '2026-12-28T00:00:00.000Z',
        policyVersion: CURRENT_TERMS_VERSION,
      }),
      true
    );
  });
});
