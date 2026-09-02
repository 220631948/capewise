/**
 * ============================================================
 * FILE: src/services/AuditService.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/services/AuditService.ts
 * PURPOSE:
 *   Records critical administrative and platform actions to Firestore, ensuring multi-tenant isolation
 *   and global traceability of sensitive operations.
 *
 * RESPONSIBILITIES:
 *   - Fetch current user profile details to authenticate identity and determine actor roles.
 *   - Write detailed audit entries into tenant-scoped sub-collections (/tenants/{tenantId}/system_internal/auditLogs/{logId}).
 *   - Write synchronized audit logs globally into the superadmin platform space (/__platform__/superadmin/auditLogs/{logId}).
 *
 * ARCHITECTURE ROLE:
 *   Security, audit, and compliance service operating on the database layer to satisfy security logging invariants.
 *
 * KEY ELEMENTS:
 *   - AuditService: Singleton class managing administrative logging.
 *   - auditService: Exported shared instance of AuditService.
 *   - AuditLogPayload: Interface defining properties needed for audit records.
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (db, auth)
 *   - firebase/firestore (doc, serverTimestamp, getDoc)
 *   - @/lib/safeFirestore (setDoc)
 *
 * DATA FLOW:
 *   Input:
 *     - payload: Omit<AuditLogPayload, 'actorId' | 'actorRole' | 'timestamp'> (action details, target, justification, etc.)
 *   Output:
 *     - Asynchronous Firestore write operations writing twin logs to tenant-scoped and platform-scoped paths.
 *
 * CHANGE NOTES:
 *   - Fails silently with console warnings if invoked without an authenticated Firebase Auth session.
 *   - Includes try-catch wrappers around profile-fetching to fall back safely to standard user roles.
 *
 * AI AGENT NOTES:
 *   - Mandatory for all destructive user-management, impersonation, or data-export operations to call this service.
 * ============================================================
 */
import { db, auth } from '@/lib/firebase';
import { doc, serverTimestamp, getDoc } from 'firebase/firestore';
import { setDoc } from '@/lib/safeFirestore';

export interface AuditLogPayload {
  actorId: string;
  actorRole: string;
  targetId: string;
  targetTenant: string;
  action: 'impersonation_start' | 'impersonation_end' | 'user_created' | 'user_soft_deleted' | 'user_restored' | 'role_changed' | 'map_preset_saved' | 'data_export' | 'tenant_switch' | 'quota_warning' | string;
  justification?: string; // Required for destructive actions like delete
  metadata?: Record<string, any>;
  ipAddress?: string;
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
   * Log an administrative action to both the specific tenant's internal audit collection
   * and the global superadmin platform audit database.
   */
  public async logAction(payload: Omit<AuditLogPayload, 'actorId' | 'actorRole' | 'timestamp'>) {
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        console.warn('[AuditService] Attempted to log action without an active authenticated session:', payload.action);
        return;
      }

      // Fetch user profile role to ensure we have the most accurate role
      let actorRole = 'user';
      try {
        const profileSnap = await getDoc(doc(db, 'user_profiles', currentUser.uid));
        if (profileSnap.exists()) {
          actorRole = profileSnap.data().role || 'user';
        }
      } catch (err) {
        console.warn('[AuditService] Could not retrieve role from user profile during audit log; using default.', err);
      }

      const logId = `log_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const timestamp = serverTimestamp();

      const fullLog = {
        actorId: currentUser.uid,
        actorEmail: currentUser.email || 'unknown',
        actorRole,
        action: payload.action,
        targetId: payload.targetId || '',
        targetTenant: payload.targetTenant || '',
        justification: payload.justification || '',
        metadata: payload.metadata || {},
        ipAddress: payload.ipAddress || '127.0.0.1',
        timestamp,
      };

      // Write to tenant-scoped logs: /tenants/{tenantId}/auditLogs/{logId}
      if (payload.targetTenant && payload.targetTenant !== 'system' && payload.targetTenant !== 'none') {
        // Safe check to avoid empty tenant id or routing issues
        const tenantLogRef = doc(
          db,
          'tenants',
          payload.targetTenant,
          'auditLogs',
          logId
        );
        await setDoc(tenantLogRef, fullLog);
      }

      // Write to global platform logs: /__platform__/superadmin/auditLogs/{logId}
      const globalLogRef = doc(
        db,
        '__platform__',
        'superadmin',
        'auditLogs',
        logId
      );
      await setDoc(globalLogRef, fullLog);

      console.log(`[AuditService] Successfully recorded audit log [Action: ${payload.action}] [ID: ${logId}]`);
    } catch (err) {
      console.error('[AuditService] Failed to record and write administrative audit log:', err);
    }
  }
}

export const auditService = AuditService.getInstance();
