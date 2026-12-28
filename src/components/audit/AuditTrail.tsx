/**
 * ============================================================
 * FILE: src/components/audit/AuditTrail.tsx
 * PURPOSE:
 *   Renders the tenant-scoped audit log for tenant_admin users,
 *   reading recent actions from Firestore. Shows who did what, when,
 *   and to which record, so tenant admins can review activity within
 *   their organization boundary.
 *
 * RESPONSIBILITIES:
 *   - Query tenants/{tenantId}/auditLogs ordered by timestamp desc (limit 50)
 *   - Render a timeline-style list of audit entries with actor, action,
 *     target, and ISO timestamp
 *   - Gate rendering on the isTenantAdmin role
 *
 * ARCHITECTURE ROLE:
 *   Embedded in TenantDashboard.tsx (admin section). Non-admins see
 *   nothing (component returns null). tenantId resolves from the user
 *   profile with a statutory fallback ('tenant_coct_statutory').
 *
 * KEY ELEMENTS:
 *   - AuditTrail (default component)
 *   - Firestore collection: tenants/{tenantId}/auditLogs
 *
 * DEPENDENCIES:
 *   - db from '@/lib/firebase'
 *   - useProfile for tenantId and role detection
 *   - Card, lucide-react icons, date formatting
 *
 * DATA FLOW:
 *   Input:
 *     Signed-in user profile (tenantId, role) resolved client-side.
 *   Output:
 *     Fetches tenant audit docs via Firestore; renders entries; nothing
 *     is written by this component.
 *
 * CHANGE NOTES:
 *   - Hard-caps at 50 entries; pagination would need query cursor work.
 *   - tenantId fallback string keeps the statutory tenant visible if a
 *     profile is incomplete.
 *
 * AI AGENT NOTES:
 *   - Respect tenancy boundaries (AGENTS.md §3): never query outside the
 *     resolved tenantId scope here.
 *   - Write operations belong in a logging utility, not this view.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { db } from '@/lib/firebase';
import { toFirestoreDate } from '@/lib/firestoreUtils';
import { collection, query, orderBy, limit, getDocs } from 'firebase/firestore';
import { useProfile } from '@/contexts/useProfile';
import { Loader2, ShieldCheck, Clock, Activity, FileText } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';

export const AuditTrail = () => {
  const { profile, isTenantAdmin } = useProfile();
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const tenantId = profile?.tenantId || 'tenant_coct_statutory';

  useEffect(() => {
    let isMounted = true;
    async function loadLogs() {
      if (!isTenantAdmin) return;
      setLoading(true);
      try {
        const logsRef = collection(db, 'tenants', tenantId, 'auditLogs');
        const q = query(logsRef, orderBy('timestamp', 'desc'), limit(50));
        const snap = await getDocs(q);
        if (isMounted) {
          setLogs(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        }
      } catch (err) {
        console.warn('[AuditTrail] Failed to load local tenant logs', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    loadLogs();
    return () => { isMounted = false; };
  }, [tenantId, isTenantAdmin]);

  if (!isTenantAdmin) return null;

  return (
    <Card className="bg-elevated border-border-default text-fg-primary">
      <CardHeader className="border-b border-border-default bg-elevated px-6 py-4">
        <div className="flex items-center gap-3">
           <div className="w-10 h-10 rounded-xl bg-state-success/10 border border-state-success/20 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-state-success" />
           </div>
           <div>
             <CardTitle className="text-fg-primary text-base">Security Audit Trail</CardTitle>
             <p className="text-xs text-fg-secondary font-mono">Tenant Immutable Operations Log</p>
           </div>
        </div>
      </CardHeader>
      <CardContent className="p-0 max-h-96 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="w-6 h-6 animate-spin text-state-success" />
          </div>
        ) : logs.length === 0 ? (
          <div className="text-center py-10 bg-muted/20 border-b border-border-default">
            <Activity className="w-6 h-6 text-fg-secondary mx-auto mb-2" />
            <p className="text-sm font-medium text-fg-secondary">No recent security events</p>
          </div>
        ) : (
          <div className="divide-y divide-border-default/50">
            {logs.map((log) => (
              <div key={log.id} className="p-4 hover:bg-muted/30 transition-colors">
                <div className="flex items-center justify-between mb-1.5">
                   <div className="flex items-center gap-2">
                     <span className="text-xs font-bold text-fg-primary uppercase tracking-wider">{log.action?.replace(/_/g, ' ')}</span>
                     <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-muted border border-border-default font-mono text-fg-secondary flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {(toFirestoreDate(log.timestamp) ?? new Date()).toLocaleString()}
                     </span>
                   </div>
                   <span className="text-[10px] uppercase font-mono text-primary-400/80 font-bold bg-primary-950/30 px-2 py-0.5 rounded">
                     {log.actorEmail} ({log.actorRole})
                   </span>
                </div>
                <div className="text-[11px] text-fg-secondary flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5 text-fg-secondary shrink-0" />
                  <span className="truncate">Target ID: {log.targetId} {log.justification ? ` | Justification: ${log.justification}` : ''}</span>
                </div>
                {log.metadata && Object.keys(log.metadata).length > 0 && (
                  <div className="mt-2 text-caption bg-elevated/50 p-2 rounded border border-border-default font-mono text-fg-secondary max-w-full overflow-hidden truncate">
                    {JSON.stringify(log.metadata)}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
