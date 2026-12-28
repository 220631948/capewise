/**
 * ============================================================
 * FILE: src/services/consent/__tests__/ConsentLedgerService.test.ts
 * PURPOSE:
 *   Unit tests for the canonical policy version registry, consent payload
 *   validators, and centralized append-only ConsentLedgerService.
 *
 * RESPONSIBILITIES:
 *   - Verify active policy version exports and validation error codes.
 *   - Verify salted IP hashing via AuditLogService (no raw IP persisted).
 *   - Verify immutable append-only ledger writes, subject history queries,
 *     and consent withdrawal without mutating prior entries.
 *   - Verify active consent status checks across acceptance, marketing-only
 *     withdrawal, legal-terms withdrawal, and policy version upgrades.
 *
 * ARCHITECTURE ROLE:
 *   Node test runner suite (tsx --test) for src/legal/policyVersions.ts and
 *   src/services/consent/ConsentLedgerService.ts.
 *
 * KEY ELEMENTS:
 *   - validateRequiredLegalConsent, validateLeadConsent
 *   - ConsentLedgerService, InMemoryConsentLedgerStore, FirestoreConsentLedgerStore
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/legal/policyVersions, @/services/consent/ConsentLedgerService
 *
 * DATA FLOW:
 *   Input: synthetic consent payloads, withdrawal requests, mock stores
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit test suite for centralized consent ledger.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_POLICY_VERSION,
  ACTIVE_POLICY_VERSIONS,
  MARKETING_OPT_IN_VERSION,
  PRIVACY_POLICY_VERSION,
  TERMS_OF_USE_VERSION,
  buildConsentSubmission,
  isActivePolicyVersion,
  validateLeadConsent,
  validateRequiredLegalConsent,
} from '@/legal/policyVersions';
import {
  ConsentLedgerService,
  FirestoreConsentLedgerStore,
  InMemoryConsentLedgerStore,
} from '@/services/consent/ConsentLedgerService';

describe('Policy version registry and consent payload validators', () => {
  it('exports active policy version identifiers', () => {
    assert.ok(ACTIVE_POLICY_VERSION.length > 0);
    assert.equal(ACTIVE_POLICY_VERSIONS.policyVersion, ACTIVE_POLICY_VERSION);
    assert.equal(ACTIVE_POLICY_VERSIONS.termsOfUse, TERMS_OF_USE_VERSION);
    assert.equal(ACTIVE_POLICY_VERSIONS.privacyPolicy, PRIVACY_POLICY_VERSION);
    assert.equal(ACTIVE_POLICY_VERSIONS.marketingOptIn, MARKETING_OPT_IN_VERSION);
    assert.equal(isActivePolicyVersion(ACTIVE_POLICY_VERSION), true);
    assert.equal(isActivePolicyVersion('1999-01-01'), false);
  });

  it('rejects missing terms acceptance with HTTP 400 CONSENT_REQUIRED', () => {
    const result = validateRequiredLegalConsent({ policyVersion: ACTIVE_POLICY_VERSION });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 400);
      assert.equal(result.code, 'CONSENT_REQUIRED');
    }
  });

  it('rejects missing policyVersion with HTTP 400 POLICY_VERSION_REQUIRED', () => {
    const result = validateRequiredLegalConsent({ termsAccepted: true });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 400);
      assert.equal(result.code, 'POLICY_VERSION_REQUIRED');
    }
  });

  it('rejects outdated policyVersion with HTTP 400 OUTDATED_POLICY_VERSION', () => {
    const result = validateRequiredLegalConsent({
      termsAccepted: true,
      policyVersion: '2024-01-01',
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 400);
      assert.equal(result.code, 'OUTDATED_POLICY_VERSION');
    }
  });

  it('accepts canonical nested consent payload built by buildConsentSubmission', () => {
    const payload = buildConsentSubmission({ termsAccepted: true, marketingOptIn: true });
    const result = validateRequiredLegalConsent({ consent: payload });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.consent.termsAccepted, true);
      assert.equal(result.consent.policyVersion, ACTIVE_POLICY_VERSION);
      assert.equal(result.consent.marketingOptIn, true);
    }
  });

  it('validates lead consent payloads and rejects outdated policy versions', () => {
    const valid = validateLeadConsent({
      policyVersion: ACTIVE_POLICY_VERSION,
      marketingOptIn: false,
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.consent.marketingOptIn, false);
      assert.equal(valid.consent.policyVersion, ACTIVE_POLICY_VERSION);
    }

    const outdated = validateLeadConsent({
      policyVersion: '2020-01-01',
      marketingOptIn: true,
    });
    assert.equal(outdated.ok, false);
    if (!outdated.ok) {
      assert.equal(outdated.status, 400);
      assert.equal(outdated.code, 'OUTDATED_POLICY_VERSION');
    }
  });
});

describe('ConsentLedgerService', () => {
  it('appends immutable records with salted IP hash and never stores raw IP', async () => {
    const store = new InMemoryConsentLedgerStore();
    const service = new ConsentLedgerService(store, { salt: 'test-consent-salt-123' });

    const rawIp = '41.13.192.77';
    const rec = await service.recordConsent({
      uid: 'user-123',
      email: 'Buyer@Example.COM',
      tenantId: 'tenant-abc',
      flow: 'commercial_snapshot_checkout',
      termsAccepted: true,
      marketingOptIn: false,
      rawIp,
      userAgent: 'CapeWiseTest/1.0',
    });

    assert.equal(rec.eventType, 'accepted');
    assert.equal(rec.uid, 'user-123');
    assert.equal(rec.email, 'buyer@example.com');
    assert.equal(rec.policyVersion, ACTIVE_POLICY_VERSION);
    assert.equal(rec.termsAccepted, true);
    assert.equal(rec.marketingOptIn, false);
    assert.notEqual(rec.ipHash, rawIp);
    assert.equal(rec.ipHash.length, 32);
    assert.equal(JSON.stringify(rec).includes(rawIp), false);
  });

  it('records withdrawal without mutating prior entries and updates active consent status', async () => {
    const store = new InMemoryConsentLedgerStore();
    const service = new ConsentLedgerService(store, { salt: 'test-consent-salt-456' });

    const initial = await service.recordConsent({
      uid: 'user-withdraw',
      email: 'user@example.com',
      flow: 'account_signup',
      termsAccepted: true,
      marketingOptIn: true,
      rawIp: '102.38.10.4',
    });

    const beforeStatus = await service.getActiveConsentStatus({ uid: 'user-withdraw' });
    assert.equal(beforeStatus.hasActiveConsent, true);
    assert.equal(beforeStatus.latestRecordId, initial.id);

    // Ensure timestamps advance slightly for deterministic ordering
    await new Promise((r) => setTimeout(r, 5));

    // Marketing-only withdrawal must not revoke active legal terms acceptance
    await service.recordWithdrawal({
      uid: 'user-withdraw',
      email: 'user@example.com',
      scope: 'marketing_opt_in',
      reason: 'Unsubscribe requested',
      rawIp: '102.38.10.4',
    });

    const afterMarketingWithdrawal = await service.getActiveConsentStatus({ uid: 'user-withdraw' });
    assert.equal(afterMarketingWithdrawal.hasActiveConsent, true);

    await new Promise((r) => setTimeout(r, 5));

    // Legal terms withdrawal revokes active legal consent without mutating prior entries
    await service.recordWithdrawal({
      uid: 'user-withdraw',
      email: 'user@example.com',
      scope: 'legal_terms',
      reason: 'Account closure',
      rawIp: '102.38.10.4',
    });

    const afterLegalWithdrawal = await service.getActiveConsentStatus({ uid: 'user-withdraw' });
    assert.equal(afterLegalWithdrawal.hasActiveConsent, false);

    const history = await service.getSubjectHistory({ uid: 'user-withdraw' });
    assert.equal(history.length, 3);
    assert.equal(history[0].eventType, 'withdrawn');
    assert.equal(history[0].withdrawalScope, 'legal_terms');
    assert.equal(history[2].id, initial.id);
    assert.equal(history[2].eventType, 'accepted');
    assert.equal(history[2].termsAccepted, true);
  });

  it('returns hasActiveConsent=false when required policy version is newer than accepted version', async () => {
    const store = new InMemoryConsentLedgerStore();
    const service = new ConsentLedgerService(store, { salt: 'test-consent-salt-789' });

    await service.recordConsent({
      uid: 'user-old-policy',
      email: 'old@example.com',
      flow: 'account_signup',
      policyVersion: '2025-01-01',
      termsAccepted: true,
    });

    const status = await service.getActiveConsentStatus({ uid: 'user-old-policy' });
    assert.equal(status.hasActiveConsent, false);
  });

  it('persists and queries records via FirestoreConsentLedgerStore using append-only create()', async () => {
    const docs = new Map<string, Record<string, any>>();
    const createCalls: string[] = [];
    const mockDb = {
      collection(name: string) {
        assert.equal(name, 'consent_ledger');
        return {
          doc(id: string) {
            return {
              async create(payload: Record<string, any>) {
                if (docs.has(id)) throw new Error('ALREADY_EXISTS');
                createCalls.push(id);
                docs.set(id, { ...payload });
              },
            };
          },
          where(field: string, _op: string, value: string) {
            return {
              limit(_n: number) {
                return {
                  async get() {
                    const matched = Array.from(docs.values()).filter((d) => d[field] === value);
                    return {
                      docs: matched.map((d) => ({ data: () => ({ ...d }) })),
                    };
                  },
                };
              },
            };
          },
        };
      },
    };

    const service = new ConsentLedgerService(new FirestoreConsentLedgerStore(mockDb), {
      salt: 'test-fs-salt',
    });

    const record = await service.recordConsent({
      email: 'lead@example.com',
      flow: 'pilot_lead',
      termsAccepted: false,
      marketingOptIn: true,
      rawIp: '196.21.45.10',
    });

    assert.equal(createCalls.length, 1);
    assert.equal(createCalls[0], record.id);

    const history = await service.getSubjectHistory({ email: 'lead@example.com' });
    assert.equal(history.length, 1);
    assert.equal(history[0].marketingOptIn, true);
    assert.equal(history[0].flow, 'pilot_lead');
  });
});
