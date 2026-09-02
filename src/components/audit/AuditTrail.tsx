/**
 * ============================================================
 * FILE: src/components/audit/AuditTrail.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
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
    <Card className="bg-surface-900 border-surface-800 text-surface-200">
      <CardHeader className="border-b border-surface-800 bg-surface-950 px-6 py-4">
        <div className="flex items-center gap-3">
           <div className="w-10 h-10 rounded-xl bg-teal-500/10 border border-teal-500/20 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-teal-400" />
           </div>
           <div>
             <CardTitle className="text-white text-base">Security Audit Trail</CardTitle>
             <p className="text-xs text-surface-400 font-mono">Tenant Immutable Operations Log</p>
           </div>
        </div>
      </CardHeader>
      <CardContent className="p-0 max-h-96 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="w-6 h-6 animate-spin text-teal-500" />
          </div>
        ) : logs.length === 0 ? (
          <div className="text-center py-10 bg-surface-800/20 border-b border-surface-800">
            <Activity className="w-6 h-6 text-surface-600 mx-auto mb-2" />
            <p className="text-sm font-medium text-surface-400">No recent security events</p>
          </div>
        ) : (
          <div className="divide-y divide-surface-800/50">
            {logs.map((log) => (
              <div key={log.id} className="p-4 hover:bg-surface-800/30 transition-colors">
                <div className="flex items-center justify-between mb-1.5">
                   <div className="flex items-center gap-2">
                     <span className="text-xs font-bold text-white uppercase tracking-wider">{log.action?.replace(/_/g, ' ')}</span>
                     <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-surface-800 border border-surface-700 font-mono text-surface-400 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {log.timestamp?.toDate ? log.timestamp.toDate().toLocaleString() : new Date().toLocaleString()}
                     </span>
                   </div>
                   <span className="text-[10px] uppercase font-mono text-cyan-400/80 font-bold bg-cyan-950/30 px-2 py-0.5 rounded">
                     {log.actorEmail} ({log.actorRole})
                   </span>
                </div>
                <div className="text-[11px] text-surface-400 flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5 text-surface-500 shrink-0" />
                  <span className="truncate">Target ID: {log.targetId} {log.justification ? ` | Justification: ${log.justification}` : ''}</span>
                </div>
                {log.metadata && Object.keys(log.metadata).length > 0 && (
                  <div className="mt-2 text-[9px] bg-surface-950/50 p-2 rounded border border-surface-800 font-mono text-surface-500 max-w-full overflow-hidden truncate">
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
