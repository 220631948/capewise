/**
 * ============================================================
 * FILE: src/services/AuditService.ts
 * PURPOSE:
 *   Records critical administrative and platform actions via server-side endpoint, ensuring
 *   multi-tenant isolation and global traceability. All writes go through the Admin SDK
 *   on the server because firestore.rules denies client creates on both tenant-scoped
 *   and platform-scoped auditLogs collections.
 *
 * RESPONSIBILITIES:
 *   - Require an authenticated Firebase Auth session before forwarding an entry.
 *   - POST audit entries to /api/admin/audit-log which writes via Admin SDK to both
 *     tenant-scoped (/tenants/{tenantId}/auditLogs) and platform-scoped
 *     (/platform/auditLogs/entries) collections. Actor identity and tenant scope
 *     are derived server-side from the verified token, never from this payload.
 *
 * ARCHITECTURE ROLE:
 *   Security, audit, and compliance service operating on the database layer to satisfy
 *   security logging invariants.
 *
 * KEY ELEMENTS:
 *   - AuditService: Singleton class managing administrative logging.
 *   - auditService: Exported shared instance of AuditService.
 *   - AuditLogPayload: Interface defining properties needed for audit records.
 *
 * DATA FLOW:
 *   Input:
 *     - payload: Omit<AuditLogPayload, 'actorId' | 'actorRole' | 'timestamp'> (action details, target, justification, etc.)
 *   Output:
 *     - Asynchronous HTTP POST to server endpoint which performs Admin SDK writes.
 *
 * CHANGE NOTES:
 *   - 2026-11-13 (A3 audit integrity): removed direct client writes to tenant-scoped
 *     auditLogs (rules deny create). All writes now route through /api/admin/audit-log
 *     server endpoint which uses Admin SDK. Failures are thrown, not swallowed.
 *   - 2026-11-13 (R-OPS-03 unblock): the platform twin is now POSTed to
 *     /api/admin/audit-log, which writes it with the Admin SDK. It was
 *     previously a direct client setDoc into a rules-closed collection, so it
 *     was always denied and the failure was swallowed — the platform audit
 *     trail silently stopped. Actor identity is stamped server-side.
 *   - 2026-11-14 (audit hardening): removed the client-side profile read (its
 *     role was never used — the server stamps the actor role from claims);
 *     tenant scope is now derived server-side from the verified token, never
 *     from the request body.
 *   - Fails with thrown error if invoked without an authenticated Firebase Auth session.
 *
 * AI AGENT NOTES:
 *   - Mandatory for all destructive user-management, impersonation, or data-export operations to call this service.
 *   - Callers must handle rejection; failures are no longer silently caught.
 * ============================================================
 */
import { auth } from '@/lib/firebase';

export interface AuditLogPayload {
  actorId: string;
  actorRole: string;
  targetId: string;
  targetTenant: string;
  action:
    | 'impersonation_start'
    | 'impersonation_end'
    | 'user_created'
    | 'user_soft_deleted'
    | 'user_restored'
    | 'role_changed'
    | 'map_preset_saved'
    | 'data_export'
    | 'tenant_switch'
    | 'quota_warning'
    | string;
  justification?: string; // Required for destructive actions like delete
  metadata?: Record<string, any>;
  ipAddress?: string;
}

/**
 * POST an audit entry to the server-side writer.
 *
 * The server stamps actor identity from the verified token (never from request body)
 * and writes via Admin SDK to both tenant-scoped and platform-scoped collections.
 * A missing session or a non-2xx response throws so the caller's failure path is observable.
 */
async function postAuditLog(entry: {
  action: string;
  targetId?: string;
  targetTenant?: string;
  justification?: string;
  metadata?: Record<string, any>;
  ipAddress?: string;
}): Promise<{ success: boolean; id: string }> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    throw new Error('[AuditService] audit log skipped: no authenticated session');
  }

  const response = await fetch('/api/admin/audit-log', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(entry),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`[AuditService] audit log rejected: HTTP ${response.status} ${errorText}`);
  }

  return response.json();
}

export class AuditService {
  private static instance: AuditService | null = null;

  private constructor() {}

  public static getInstance(): AuditService {
    if (!AuditService.instance) {
      AuditService.instance = new AuditService();
    }
    return AuditService.instance;
  }

  /**
   * Log an administrative action to the server-side audit writer.
   *
   * The server writes to both tenant-scoped (/tenants/{tenantId}/auditLogs)
   * and platform-scoped (/platform/auditLogs/entries) collections via Admin SDK.
   * Throws on failure — callers MUST handle rejection.
   */
  public async logAction(
    payload: Omit<AuditLogPayload, 'actorId' | 'actorRole' | 'timestamp'>
  ): Promise<{ success: boolean; id: string }> {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error(
        '[AuditService] Attempted to log action without an active authenticated session: ' +
          payload.action
      );
    }

    // Forward to server endpoint which writes via Admin SDK to both collections.
    // Actor identity and role come from the verified token server-side; a
    // client-side profile read here would be an untrusted duplicate.
    return postAuditLog({
      action: payload.action,
      targetId: payload.targetId,
      targetTenant: payload.targetTenant,
      justification: payload.justification,
      metadata: payload.metadata,
      ipAddress: payload.ipAddress,
    });
  }
}

export const auditService = AuditService.getInstance();
