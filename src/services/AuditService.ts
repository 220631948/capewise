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

      // Write to tenant-scoped logs: /tenants/{tenantId}/__system__/auditLogs/{logId}
      if (payload.targetTenant) {
        // Safe check to avoid empty tenant id or routing issues
        const tenantLogRef = doc(
          db,
          'tenants',
          payload.targetTenant,
          'system_internal',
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
