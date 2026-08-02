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
        const logsRef = collection(db, 'tenants', tenantId, 'system_internal', 'auditLogs');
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
    <Card className="bg-slate-900 border-slate-800 text-slate-200">
      <CardHeader className="border-b border-slate-800 bg-slate-950 px-6 py-4">
        <div className="flex items-center gap-3">
           <div className="w-10 h-10 rounded-xl bg-teal-500/10 border border-teal-500/20 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-teal-400" />
           </div>
           <div>
             <CardTitle className="text-white text-base">Security Audit Trail</CardTitle>
             <p className="text-xs text-slate-400 font-mono">Tenant Immutable Operations Log</p>
           </div>
        </div>
      </CardHeader>
      <CardContent className="p-0 max-h-96 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="w-6 h-6 animate-spin text-teal-500" />
          </div>
        ) : logs.length === 0 ? (
          <div className="text-center py-10 bg-slate-800/20 border-b border-slate-800">
            <Activity className="w-6 h-6 text-slate-600 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-400">No recent security events</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/50">
            {logs.map((log) => (
              <div key={log.id} className="p-4 hover:bg-slate-800/30 transition-colors">
                <div className="flex items-center justify-between mb-1.5">
                   <div className="flex items-center gap-2">
                     <span className="text-xs font-bold text-white uppercase tracking-wider">{log.action?.replace(/_/g, ' ')}</span>
                     <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-slate-800 border border-slate-700 font-mono text-slate-400 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {log.timestamp?.toDate ? log.timestamp.toDate().toLocaleString() : new Date().toLocaleString()}
                     </span>
                   </div>
                   <span className="text-[10px] uppercase font-mono text-cyan-400/80 font-bold bg-cyan-950/30 px-2 py-0.5 rounded">
                     {log.actorEmail} ({log.actorRole})
                   </span>
                </div>
                <div className="text-[11px] text-slate-400 flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="truncate">Target ID: {log.targetId} {log.justification ? ` | Justification: ${log.justification}` : ''}</span>
                </div>
                {log.metadata && Object.keys(log.metadata).length > 0 && (
                  <div className="mt-2 text-[9px] bg-slate-950/50 p-2 rounded border border-slate-800 font-mono text-slate-500 max-w-full overflow-hidden truncate">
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
