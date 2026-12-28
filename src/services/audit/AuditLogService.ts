/**
 * ============================================================
 * FILE: src/services/audit/AuditLogService.ts
 * PURPOSE:
 *   Enterprise immutable audit logging service for CapeWise (FEAT-ENT-001 / PBI-018 / OBS-001).
 *   Provides structured, POPIA-compliant append-only event recording across tenant-scoped
 *   collections (/tenants/{tenantId}/auditLogs) and platform collections
 *   (/platform/auditLogs/entries), with salted IP hashing and PII/secret redaction.
 *
 * RESPONSIBILITIES:
 *   - Hash client IP addresses using SHA-256 + secret salt to avoid storing raw IPs.
 *   - Redact credentials, tokens, secrets, and mask email addresses in metadata.
 *   - Route tenant events to /tenants/{tenantId}/auditLogs/{logId} and platform events
 *     to /platform/auditLogs/entries/{logId}.
 *   - Enforce tenant-confinement and authorization on log querying.
 *
 * ARCHITECTURE ROLE:
 *   Centralized audit service port and adapter for server.ts and administrative compliance.
 *
 * KEY ELEMENTS:
 *   - hashIpAddress, redactAuditMetadata
 *   - AuditAction, AuditOutcome, AuditLogEntry, AuditLogInput, AuditLogQueryFilters
 *   - AuditAuthorizationError
 *   - AuditLogStore, InMemoryAuditLogStore, FirestoreAuditLogStore
 *   - AuditLogService
 *
 * DEPENDENCIES:
 *   - node:crypto (createHash, randomUUID)
 * ============================================================
 */

import { createHash, randomUUID } from 'node:crypto';
import type { AuditEventSink } from './AuditEventSink.ts';

export type { AuditEventSink } from './AuditEventSink.ts';

export type AuditOutcome = 'success' | 'denied' | 'error';

export type AuditAction =
  | 'auth.login'
  | 'auth.onboard'
  | 'auth.claims_sync'
  | 'auth.rejected'
  | 'auth.impersonate_start'
  | 'auth.impersonate_stop'
  | 'invite.create'
  | 'invite.validate'
  | 'invite.redeem'
  | 'invite.revoke'
  | 'member.add'
  | 'role.change'
  | 'tenant.create'
  | 'tenant.update'
  | 'tenant.invite.redeemed'
  | 'tenant.workspace.upgraded'
  | 'billing.checkout'
  | 'billing.webhook'
  | 'dossier.seal'
  | 'dossier.export'
  | 'system.bootstrap'
  | string;

export interface AuditActor {
  uid: string;
  email?: string;
  role?: string;
  rawIp?: string | null;
  ipHash?: string;
  userAgent?: string;
}

export interface AuditLogEntry {
  id: string;
  tenantId: string;
  scope: 'tenant' | 'platform';
  action: AuditAction;
  actor: {
    uid: string;
    email?: string;
    role?: string;
    ipHash?: string;
    userAgent?: string;
  };
  resourceType?: string;
  resourceId?: string;
  outcome: AuditOutcome;
  metadata?: Record<string, any>;
  correlationId?: string;
  timestamp: string;
}

export interface AuditLogInput {
  tenantId?: string;
  action: AuditAction;
  actor: AuditActor;
  resourceType?: string;
  resourceId?: string;
  outcome?: AuditOutcome;
  metadata?: Record<string, any>;
  correlationId?: string;
  timestamp?: string;
}

export interface AuditLogQueryFilters {
  tenantId?: string;
  scope?: 'tenant' | 'platform';
  action?: string;
  outcome?: string;
  actorUid?: string;
  limit?: number;
}

export class AuditAuthorizationError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, code = 'TENANT_MISMATCH', statusCode = 403) {
    super(message);
    this.name = 'AuditAuthorizationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const DEFAULT_AUDIT_IP_SALT = 'capewise-audit-salt-v1';

/**
 * Resolve the audit IP salt. Requires AUDIT_IP_SALT to be configured;
 * refuses to fall back to a hardcoded default so weak/silent hashing
 * cannot be introduced by misconfiguration.
 */
export function getAuditSalt(): string {
  const salt = process.env.AUDIT_IP_SALT;
  if (!salt || salt.trim() === '' || salt.trim() === DEFAULT_AUDIT_IP_SALT) {
    throw new Error(
      '[AUDIT] AUDIT_IP_SALT environment variable is required; refusing to run with a default/weak salt'
    );
  }
  return salt.trim();
}

export function hashIpAddress(rawIp?: string | null, salt: string = getAuditSalt()): string {
  if (!rawIp || typeof rawIp !== 'string' || rawIp.trim() === '') {
    return 'anonymous';
  }
  const cleanIp = rawIp.replace(/^::ffff:/, '').trim();
  if (cleanIp === '' || cleanIp === '::1' || cleanIp === '127.0.0.1') {
    return createHash('sha256').update(`127.0.0.1:${salt}`).digest('hex').slice(0, 32);
  }
  return createHash('sha256').update(`${cleanIp}:${salt}`).digest('hex').slice(0, 32);
}

const SENSITIVE_KEY_REGEX = /(?:password|token|authorization|secret|apiKey|idToken|bearer|cookie|credential)/i;

/**
 * Mask an email-shaped string to `first***@domain`.
 *
 * A value that merely contains `@` but cannot be split into exactly one local
 * part and one domain (an empty side, or more than one `@`) is masked wholesale
 * rather than passed through: this branch exists to hide PII, and a malformed
 * address is still PII. A value with no `@` is returned verbatim so ordinary
 * strings are untouched.
 */
function maskEmailValue(value: string): string {
  if (!value.includes('@')) {
    return value;
  }
  const parts = value.split('@');
  if (parts.length === 2 && parts[0] && parts[1]) {
    return `${parts[0][0]}***@${parts[1]}`;
  }
  return '[REDACTED]';
}

export function redactAuditMetadata(input: unknown): any {
  if (Array.isArray(input)) {
    // Primitive items must pass through the same masking. Recursing a bare
    // string returned it unchanged, so an email inside an array leaked.
    return input.map(item => (typeof item === 'string' ? maskEmailValue(item) : redactAuditMetadata(item)));
  }
  if (!input || typeof input !== 'object') {
    return input;
  }
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(input as Record<string, any>)) {
    if (SENSITIVE_KEY_REGEX.test(key)) {
      clean[key] = '[REDACTED]';
    } else if (typeof value === 'string') {
      clean[key] = maskEmailValue(value);
    } else if (typeof value === 'object' && value !== null) {
      clean[key] = redactAuditMetadata(value);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

export interface AuditLogStore {
  writeEntry(entry: AuditLogEntry): Promise<void>;
  queryEntries(filter: AuditLogQueryFilters): Promise<AuditLogEntry[]>;
}

export class InMemoryAuditLogStore implements AuditLogStore {
  private readonly records: AuditLogEntry[] = [];

  async writeEntry(entry: AuditLogEntry): Promise<void> {
    this.records.unshift(entry);
  }

  async queryEntries(filter: AuditLogQueryFilters): Promise<AuditLogEntry[]> {
    let results = [...this.records];
    if (filter.scope) {
      results = results.filter(r => r.scope === filter.scope);
    }
    if (filter.tenantId) {
      results = results.filter(r => r.tenantId === filter.tenantId);
    }
    if (filter.action) {
      results = results.filter(r => r.action === filter.action);
    }
    if (filter.outcome) {
      results = results.filter(r => r.outcome === filter.outcome);
    }
    if (filter.actorUid) {
      results = results.filter(r => r.actor.uid === filter.actorUid);
    }
    const limit = filter.limit && filter.limit > 0 ? filter.limit : 50;
    return results.slice(0, limit);
  }
}

export class FirestoreAuditLogStore implements AuditLogStore {
  constructor(private readonly db: any) {}

  async writeEntry(entry: AuditLogEntry): Promise<void> {
    if (!this.db) {
      // Throw rather than return silently: logEvent's strict mode must be able
      // to report the entry as not persisted.
      throw new Error('[AUDIT_STORE] No Firestore instance provided');
    }
    if (entry.scope === 'tenant' && entry.tenantId && entry.tenantId !== 'platform' && entry.tenantId !== 'default') {
      await this.db
        .collection('tenants')
        .doc(entry.tenantId)
        .collection('auditLogs')
        .doc(entry.id)
        .set(entry);
    } else {
      await this.db
        .collection('platform')
        .doc('auditLogs')
        .collection('entries')
        .doc(entry.id)
        .set(entry);
    }
  }

  async queryEntries(filter: AuditLogQueryFilters): Promise<AuditLogEntry[]> {
    if (!this.db) {
      return [];
    }
    const limitCount = filter.limit && filter.limit > 0 ? Math.min(filter.limit, 100) : 50;

    let colRef: any;
    if (filter.scope === 'tenant') {
      if (!filter.tenantId || filter.tenantId.trim() === '') {
        return [];
      }
      colRef = this.db.collection('tenants').doc(filter.tenantId).collection('auditLogs');
    } else if (filter.scope === 'platform' || !filter.tenantId) {
      colRef = this.db.collection('platform').doc('auditLogs').collection('entries');
    } else {
      colRef = this.db.collection('tenants').doc(filter.tenantId).collection('auditLogs');
    }

    let q = colRef.orderBy('timestamp', 'desc');
    if (filter.action) {
      q = q.where('action', '==', filter.action);
    }
    if (filter.outcome) {
      q = q.where('outcome', '==', filter.outcome);
    }
    if (filter.actorUid) {
      q = q.where('actor.uid', '==', filter.actorUid);
    }
    q = q.limit(limitCount);

    const snapshot = await q.get();
    return snapshot.docs.map((d: any) => ({ id: d.id, ...d.data() } as AuditLogEntry));
  }
}

export class AuditLogService {
  constructor(
    private readonly store: AuditLogStore,
    private readonly salt: string = getAuditSalt(),
    private readonly sink?: AuditEventSink
  ) {}

  private dispatchToSink(entry: AuditLogEntry): void {
    if (!this.sink) return;
    // Asynchronous fire-and-forget dispatch: downstream SIEM collector latency
    // or failure must never block Express responses or suppress Firestore writes.
    void Promise.resolve()
      .then(() => this.sink!.send(entry))
      .catch((sinkErr: unknown) => {
        const message = sinkErr instanceof Error ? sinkErr.message : String(sinkErr);
        console.error('[AUDIT_SINK_FAILURE]', {
          id: entry.id,
          action: entry.action,
          tenantId: entry.tenantId,
          correlationId: entry.correlationId,
          sink: this.sink?.name ?? 'external',
          error: message,
        });
      });
  }

  /**
   * Record an audit entry.
   *
   * `options.strict` rethrows a store write failure instead of only logging
   * it. Callers that promise persistence (e.g. the HTTP route answering 200)
   * must use it: a swallowed write failure would report an entry that was
   * never stored.
   */
  async logEvent(input: AuditLogInput, options: { strict?: boolean } = { strict: true }): Promise<AuditLogEntry> {
    const isPlatform =
      !input.tenantId ||
      input.tenantId === 'platform' ||
      input.tenantId === 'default' ||
      input.actor.role === 'super_admin' && (!input.tenantId || input.tenantId === 'platform');

    const effectiveTenantId = isPlatform ? 'platform' : input.tenantId!;
    const effectiveScope: 'tenant' | 'platform' = isPlatform ? 'platform' : 'tenant';

    const ipHash = input.actor.ipHash ?? hashIpAddress(input.actor.rawIp, this.salt);
    const maskedEmail = input.actor.email
      ? redactAuditMetadata({ email: input.actor.email }).email
      : undefined;

    const entry: AuditLogEntry = {
      id: randomUUID(),
      tenantId: effectiveTenantId,
      scope: effectiveScope,
      action: input.action,
      actor: {
        uid: input.actor.uid,
        email: maskedEmail,
        role: input.actor.role,
        ipHash,
        userAgent: input.actor.userAgent,
      },
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      outcome: input.outcome ?? 'success',
      metadata: input.metadata ? redactAuditMetadata(input.metadata) : undefined,
      correlationId: input.correlationId,
      timestamp: input.timestamp ?? new Date().toISOString(),
    };

    try {
      await this.store.writeEntry(entry);
    } catch (err: any) {
      console.error('[AUDIT_WRITE_FAILURE]', {
        id: entry.id,
        action: entry.action,
        tenantId: entry.tenantId,
        error: err?.message,
      });
      // strict: the caller asserted persistence, so a failed write must not be
      // reported back as a stored entry.
      if (options.strict) throw err;
    }

    this.dispatchToSink(entry);

    return entry;
  }

  async queryLogs(
    requester: { role?: string; tenantId?: string; isSuperAdmin?: boolean },
    filters: AuditLogQueryFilters
  ): Promise<AuditLogEntry[]> {
    const isSuperAdmin = requester.role === 'super_admin' || requester.isSuperAdmin === true;
    const isTenantAdmin = requester.role === 'tenant_admin';

    if (!isSuperAdmin && !isTenantAdmin) {
      throw new AuditAuthorizationError(
        'Access denied: audit logs require tenant_admin or super_admin privileges',
        'INSUFFICIENT_ROLE',
        403
      );
    }

    // Tenant admin can only query their own tenant
    if (!isSuperAdmin) {
      const callerTenantId = typeof requester.tenantId === 'string' ? requester.tenantId.trim() : '';
      if (!callerTenantId) {
        throw new AuditAuthorizationError(
          'Tenant administrator must be bound to a valid tenantId to query audit logs',
          'TENANT_REQUIRED',
          403
        );
      }
      if (filters.scope === 'platform') {
        throw new AuditAuthorizationError(
          'Tenant administrator cannot query platform-level audit logs',
          'TENANT_MISMATCH',
          403
        );
      }
      if (filters.tenantId && filters.tenantId !== callerTenantId) {
        throw new AuditAuthorizationError(
          `Tenant administrator cannot query cross-tenant audit logs (requested: ${filters.tenantId})`,
          'TENANT_MISMATCH',
          403
        );
      }
      return this.store.queryEntries({
        ...filters,
        scope: 'tenant',
        tenantId: callerTenantId,
      });
    }

    // Super admin can query anything
    return this.store.queryEntries(filters);
  }
}
