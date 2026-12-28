/**
 * ============================================================
 * FILE: src/services/consent/ConsentLedgerService.ts
 * PURPOSE:
 *   Centralized, append-only POPIA Consent Ledger service for CapeWise.
 *   Records immutable consent acceptance and withdrawal events with user
 *   or email identifiers, flow type, active policy versions, timestamps,
 *   POPIA Section 69 marketing opt-in state, and salted SHA-256 IP hashes.
 *
 * RESPONSIBILITIES:
 *   - Append immutable consent acceptance records to the consent_ledger collection.
 *   - Append immutable consent withdrawal records without mutating prior entries.
 *   - Reuse hashIpAddress from AuditLogService so raw IP addresses are never persisted.
 *   - Query a subject's chronological consent history by uid and/or email.
 *   - Determine whether a subject has an active, non-withdrawn legal consent
 *     for the current policy version.
 *
 * ARCHITECTURE ROLE:
 *   Centralized compliance ledger service consumed by Express routes in
 *   server.ts and src/server/routes/workspaceProvisioningRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - ConsentLedgerRecord, RecordConsentInput, RecordWithdrawalInput
 *   - ConsentLedgerStore, InMemoryConsentLedgerStore, FirestoreConsentLedgerStore
 *   - ConsentLedgerService
 *
 * DEPENDENCIES:
 *   - node:crypto (randomBytes, randomUUID)
 *   - ../audit/AuditLogService.ts (hashIpAddress)
 *   - ../../legal/policyVersions.ts
 *
 * DATA FLOW:
 *   Input: verified subject identity, flow type, validated consent payload, raw IP
 *   Output: immutable ConsentLedgerRecord persisted in append-only store
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created centralized ConsentLedgerService with Firestore
 *     and in-memory stores, withdrawal support, and active-consent queries.
 * ============================================================
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { hashIpAddress } from '../audit/AuditLogService.ts';
import {
  ACTIVE_POLICY_VERSION,
  MARKETING_OPT_IN_VERSION,
  PRIVACY_POLICY_VERSION,
  TERMS_OF_USE_VERSION,
  type ConsentEventType,
  type ConsentFlowType,
  type ConsentWithdrawalScope,
} from '../../legal/policyVersions.ts';

export const CONSENT_LEDGER_COLLECTION = 'consent_ledger' as const;

export interface ConsentLedgerRecord {
  id: string;
  eventType: ConsentEventType;
  subjectId: string;
  uid: string | null;
  email: string | null;
  tenantId: string | null;
  flow: ConsentFlowType;
  policyVersion: string;
  termsVersion: string;
  privacyVersion: string;
  termsAccepted: boolean;
  marketingOptIn: boolean;
  marketingOptInVersion: string;
  withdrawalScope?: ConsentWithdrawalScope;
  withdrawalReason?: string;
  acceptedAt: string;
  recordedAt: string;
  ipHash: string;
  userAgent: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface RecordConsentInput {
  uid?: string | null;
  email?: string | null;
  tenantId?: string | null;
  flow: ConsentFlowType;
  policyVersion?: string;
  termsVersion?: string;
  privacyVersion?: string;
  termsAccepted: boolean;
  marketingOptIn?: boolean;
  marketingOptInVersion?: string;
  acceptedAt?: string;
  rawIp?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface RecordWithdrawalInput {
  uid?: string | null;
  email?: string | null;
  tenantId?: string | null;
  flow?: ConsentFlowType;
  scope: ConsentWithdrawalScope;
  reason?: string;
  rawIp?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface SubjectConsentQuery {
  uid?: string | null;
  email?: string | null;
  flow?: ConsentFlowType;
  limit?: number;
}

export interface ActiveConsentStatus {
  hasActiveConsent: boolean;
  activePolicyVersion: string;
  latestAcceptedAt: string | null;
  latestRecordId: string | null;
}

export interface ConsentLedgerStore {
  appendRecord(record: ConsentLedgerRecord): Promise<void>;
  listBySubject(query: SubjectConsentQuery): Promise<ConsentLedgerRecord[]>;
}

let ephemeralNonProdSalt: string | null = null;

function resolveConsentIpSalt(explicitSalt?: string): string {
  if (explicitSalt && explicitSalt.trim().length > 0) {
    return explicitSalt;
  }
  const envSalt = process.env.AUDIT_IP_SALT;
  if (envSalt && envSalt.trim().length > 0) {
    return envSalt;
  }
  if (process.env.NODE_ENV === 'production') {
    // Delegate to AuditLogService's strict production check (throws if unset/weak).
    return hashIpAddress('127.0.0.1');
  }
  if (!ephemeralNonProdSalt) {
    ephemeralNonProdSalt = randomBytes(16).toString('hex');
  }
  return ephemeralNonProdSalt;
}

function normalizeEmail(email?: string | null): string | null {
  if (typeof email !== 'string') return null;
  const trimmed = email.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeId(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function deriveSubjectId(uid: string | null, email: string | null): string {
  if (uid) return `uid:${uid}`;
  if (email) return `email:${email}`;
  throw new Error('[CONSENT_LEDGER] Either uid or email is required to record consent.');
}

function compareDesc(a: ConsentLedgerRecord, b: ConsentLedgerRecord): number {
  const timeDiff = Date.parse(b.recordedAt) - Date.parse(a.recordedAt);
  if (timeDiff !== 0) return timeDiff;
  return b.id.localeCompare(a.id);
}

export class InMemoryConsentLedgerStore implements ConsentLedgerStore {
  private readonly records: ConsentLedgerRecord[] = [];

  async appendRecord(record: ConsentLedgerRecord): Promise<void> {
    // Freeze shallow copy to enforce immutability of prior entries.
    this.records.push(Object.freeze({ ...record }));
  }

  async listBySubject(query: SubjectConsentQuery): Promise<ConsentLedgerRecord[]> {
    const uid = normalizeId(query.uid);
    const email = normalizeEmail(query.email);
    if (!uid && !email) return [];

    const filtered = this.records.filter((r) => {
      const subjectMatch =
        (uid !== null && r.uid === uid) ||
        (email !== null && r.email === email);
      if (!subjectMatch) return false;
      if (query.flow && r.flow !== query.flow) return false;
      return true;
    });

    const sorted = [...filtered].sort(compareDesc);
    const limit = query.limit && query.limit > 0 ? query.limit : 100;
    return sorted.slice(0, limit).map((r) => ({ ...r }));
  }

  getAllRecords(): readonly ConsentLedgerRecord[] {
    return this.records.map((r) => ({ ...r }));
  }
}

export class FirestoreConsentLedgerStore implements ConsentLedgerStore {
  constructor(private readonly db: any) {}

  async appendRecord(record: ConsentLedgerRecord): Promise<void> {
    if (!this.db) {
      throw new Error('[CONSENT_LEDGER] Firestore instance is not initialized.');
    }
    const docRef = this.db.collection(CONSENT_LEDGER_COLLECTION).doc(record.id);
    // Prefer create() when available on Firestore DocumentReference so existing records can never be overwritten.
    if (typeof docRef.create === 'function') {
      await docRef.create(record);
    } else {
      await docRef.set(record);
    }
  }

  async listBySubject(query: SubjectConsentQuery): Promise<ConsentLedgerRecord[]> {
    if (!this.db) {
      throw new Error('[CONSENT_LEDGER] Firestore instance is not initialized.');
    }
    const uid = normalizeId(query.uid);
    const email = normalizeEmail(query.email);
    if (!uid && !email) return [];

    const limit = query.limit && query.limit > 0 ? query.limit : 100;
    const collection = this.db.collection(CONSENT_LEDGER_COLLECTION);
    const seen = new Map<string, ConsentLedgerRecord>();

    const runQuery = async (field: 'uid' | 'email', value: string) => {
      if (typeof collection.where !== 'function') return;
      const snap = await collection.where(field, '==', value).limit(limit).get();
      if (!snap || !Array.isArray(snap.docs)) return;
      for (const doc of snap.docs) {
        const data = typeof doc.data === 'function' ? doc.data() : doc;
        if (data && typeof data.id === 'string') {
          seen.set(data.id, data as ConsentLedgerRecord);
        }
      }
    };

    if (uid) {
      await runQuery('uid', uid);
    }
    if (email) {
      await runQuery('email', email);
    }

    let results = Array.from(seen.values());
    if (query.flow) {
      results = results.filter((r) => r.flow === query.flow);
    }
    results.sort(compareDesc);
    return results.slice(0, limit);
  }
}

export class ConsentLedgerService {
  private readonly store: ConsentLedgerStore;
  private readonly explicitSalt?: string;

  constructor(store: ConsentLedgerStore, options: { salt?: string } = {}) {
    this.store = store;
    this.explicitSalt = options.salt;
  }

  private hashIp(rawIp?: string | null): string {
    if (!rawIp || typeof rawIp !== 'string' || rawIp.trim() === '') {
      return 'anonymous';
    }
    if (this.explicitSalt) {
      return hashIpAddress(rawIp, this.explicitSalt);
    }
    if (process.env.AUDIT_IP_SALT) {
      return hashIpAddress(rawIp, process.env.AUDIT_IP_SALT);
    }
    if (process.env.NODE_ENV === 'production') {
      return hashIpAddress(rawIp);
    }
    return hashIpAddress(rawIp, resolveConsentIpSalt());
  }

  async recordConsent(input: RecordConsentInput): Promise<ConsentLedgerRecord> {
    const uid = normalizeId(input.uid);
    const email = normalizeEmail(input.email);
    const subjectId = deriveSubjectId(uid, email);
    const nowIso = new Date().toISOString();

    const record: ConsentLedgerRecord = {
      id: randomUUID(),
      eventType: 'accepted',
      subjectId,
      uid,
      email,
      tenantId: normalizeId(input.tenantId),
      flow: input.flow,
      policyVersion: input.policyVersion || ACTIVE_POLICY_VERSION,
      termsVersion: input.termsVersion || TERMS_OF_USE_VERSION,
      privacyVersion: input.privacyVersion || PRIVACY_POLICY_VERSION,
      termsAccepted: Boolean(input.termsAccepted),
      marketingOptIn: Boolean(input.marketingOptIn),
      marketingOptInVersion: input.marketingOptInVersion || MARKETING_OPT_IN_VERSION,
      acceptedAt: input.acceptedAt || nowIso,
      recordedAt: nowIso,
      ipHash: this.hashIp(input.rawIp),
      userAgent: typeof input.userAgent === 'string' ? input.userAgent.slice(0, 256) : null,
      ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
    };

    await this.store.appendRecord(record);
    return record;
  }

  async recordWithdrawal(input: RecordWithdrawalInput): Promise<ConsentLedgerRecord> {
    const uid = normalizeId(input.uid);
    const email = normalizeEmail(input.email);
    const subjectId = deriveSubjectId(uid, email);
    const nowIso = new Date().toISOString();

    const record: ConsentLedgerRecord = {
      id: randomUUID(),
      eventType: 'withdrawn',
      subjectId,
      uid,
      email,
      tenantId: normalizeId(input.tenantId),
      flow: input.flow || 'account_signup',
      policyVersion: ACTIVE_POLICY_VERSION,
      termsVersion: TERMS_OF_USE_VERSION,
      privacyVersion: PRIVACY_POLICY_VERSION,
      termsAccepted: false,
      marketingOptIn: false,
      marketingOptInVersion: MARKETING_OPT_IN_VERSION,
      withdrawalScope: input.scope,
      ...(input.reason ? { withdrawalReason: input.reason.slice(0, 300) } : {}),
      acceptedAt: nowIso,
      recordedAt: nowIso,
      ipHash: this.hashIp(input.rawIp),
      userAgent: typeof input.userAgent === 'string' ? input.userAgent.slice(0, 256) : null,
      ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
    };

    await this.store.appendRecord(record);
    return record;
  }

  async getSubjectHistory(query: SubjectConsentQuery): Promise<ConsentLedgerRecord[]> {
    return this.store.listBySubject(query);
  }

  async getActiveConsentStatus(
    subject: { uid?: string | null; email?: string | null },
    requiredPolicyVersion: string = ACTIVE_POLICY_VERSION,
  ): Promise<ActiveConsentStatus> {
    const history = await this.store.listBySubject({
      uid: subject.uid,
      email: subject.email,
      limit: 100,
    });

    // History is newest-first. Find the most recent event affecting legal terms.
    for (const entry of history) {
      if (entry.eventType === 'withdrawn') {
        if (entry.withdrawalScope === 'legal_terms' || entry.withdrawalScope === 'all') {
          return {
            hasActiveConsent: false,
            activePolicyVersion: requiredPolicyVersion,
            latestAcceptedAt: null,
            latestRecordId: null,
          };
        }
        // Marketing-only withdrawal does not revoke legal terms acceptance.
        continue;
      }

      if (entry.eventType === 'accepted' && entry.termsAccepted === true) {
        const matchesVersion =
          entry.policyVersion === requiredPolicyVersion &&
          entry.termsVersion === TERMS_OF_USE_VERSION &&
          entry.privacyVersion === PRIVACY_POLICY_VERSION;
        return {
          hasActiveConsent: matchesVersion,
          activePolicyVersion: requiredPolicyVersion,
          latestAcceptedAt: matchesVersion ? entry.acceptedAt : null,
          latestRecordId: matchesVersion ? entry.id : null,
        };
      }
    }

    return {
      hasActiveConsent: false,
      activePolicyVersion: requiredPolicyVersion,
      latestAcceptedAt: null,
      latestRecordId: null,
    };
  }
}
