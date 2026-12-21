/**
 * ============================================================
 * FILE: src/components/admin/RBACDiagnosticView.tsx
 * PURPOSE:
 *   Admin diagnostics grid that surfaces active impersonation sessions
 *   (from `audit_logs`) and recent failed/blocked RBAC events (from the
 *   `diagnostics` collection) so operators can trace 403s and
 *   impersonation problems.
 *
 * RESPONSIBILITIES:
 *   - Queries `diagnostics` for `status >= 400` (ordered by status desc,
 *     limited to 5) and `audit_logs` for `IMPERSONATE_START` events
 *     (limited to 5).
 *   - Falls back to curated mock log rows when a query fails.
 *   - Shows the current impersonation state and a "Stop Session" action.
 *
 * ARCHITECTURE ROLE:
 *   Consumed on admin RBAC/diagnostics pages, typically mounted alongside
 *   FirebaseAuthUsersTable and UserAuthSqlMismatchPanel.
 *
 * KEY ELEMENTS:
 *   - `RBACDiagnosticView` — React.FC (named export).
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (ShieldAlert, Activity, Users, FileWarning, Clock,
 *     StopCircle)
 *   - `db` from '@/lib/firebase'; firebase/firestore (collection,
 *     getDocs, query, orderBy, limit, where)
 *   - `useImpersonation`, `useProfile`
 *
 * DATA FLOW:
 *   Input:
 *     Firestore `diagnostics` and `audit_logs` snapshots; impersonation
 *     and profile context.
 *   Output:
 *     Two-panel diagnostics grid; `stopImpersonation` action.
 *
 * CHANGE NOTES:
 *   - `where('status', '>=', 400)` with orderBy status desc requires a
 *     composite Firestore index on `diagnostics`.
 *   - Any query error swaps in fallback rows, which can mask live data.
 *
 * AI AGENT NOTES:
 *   - Impersonation start records are audit data; keep the view read-only
 *     and treat rows as sensitive (AGENTS.md §3).
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { ShieldAlert, Activity, Users, FileWarning, Clock, StopCircle } from 'lucide-react';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs, query, orderBy, limit } from 'firebase/firestore';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { useProfile } from '@/contexts/useProfile';

export const RBACDiagnosticView: React.FC = () => {
  const [logs, setLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [activeSessions, setActiveSessions] = useState<any[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const { isImpersonating, impersonatingAdminUid, stopImpersonation } = useImpersonation();
  const { profile } = useProfile();

  const fetchDiagnostics = async () => {
    setLoadingLogs(true);
    try {
      // Look for failed tasks / RBAC events in diagnostics
      const q = query(collection(db, 'diagnostics'), orderBy('timestamp', 'desc'), limit(20));
      const snap = await getDocs(q);
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const failedLogs = items
        .filter((d: any) => typeof d.status === 'number' && d.status >= 400)
        .slice(0, 5);
      setLogs(failedLogs);
    } catch {
      setLogs([]);
    } finally {
      setLoadingLogs(false);
    }
  };

  const fetchActiveSessions = async () => {
    setLoadingSessions(true);
    setSessionError(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        setSessionError('Authentication required to view audit logs');
        setActiveSessions([]);
        return;
      }
      const res = await fetch('/api/admin/audit-logs?limit=50', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        setSessionError(`Audit log service returned HTTP ${res.status}`);
        setActiveSessions([]);
        return;
      }
      const data = await res.json();
      const sessions = (data.logs || []).map((d: any) => ({
        id: d.id,
        actorUid: d.actor?.uid || 'Unknown',
        targetId: d.resourceId || d.actor?.email || d.tenantId || 'N/A',
        action: d.action,
        timestamp: d.timestamp,
        status: d.outcome === 'success' ? 'Logged' : d.outcome,
      }));
      setActiveSessions(sessions);
    } catch (err: any) {
      setSessionError(err?.message || 'Failed to fetch audit records');
      setActiveSessions([]);
    } finally {
      setLoadingSessions(false);
    }
  };

  useEffect(() => {
    fetchDiagnostics();
    fetchActiveSessions();
  }, []);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
      {/* Active User Sessions & Impersonation States */}
      <div className="p-5 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-900 shadow-md">
        <div className="flex items-center justify-between pb-4 border-b border-surface-200 dark:border-surface-900">
          <div className="flex items-center gap-2">
            <Users className="w-4.5 h-4.5 text-blue-500" />
            <h2 className="font-semibold text-sm text-surface-900 dark:text-white">
              Active Sessions & Impersonation States
            </h2>
          </div>
          {isImpersonating && (
            <button
              onClick={stopImpersonation}
              className="flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-bold tracking-wider uppercase text-rose-600 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 transition-colors"
            >
              <StopCircle className="w-3.5 h-3.5" /> Stop Session
            </button>
          )}
        </div>

        <div className="mt-4 space-y-3">
          {loadingSessions ? (
            <p className="text-xs text-surface-400">Loading sessions...</p>
          ) : sessionError ? (
            <div
              data-testid="audit-log-error"
              className="p-3 rounded-lg border border-red-200 dark:border-red-900/30 bg-red-50/50 dark:bg-red-900/10 text-xs text-red-600 dark:text-red-400"
            >
              {sessionError}
            </div>
          ) : activeSessions.length === 0 && !isImpersonating ? (
            <p data-testid="audit-log-empty" className="text-xs text-surface-400">
              No active audit log records tracked.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-surface-700 dark:text-surface-400">
                <thead className="bg-surface-50 dark:bg-surface-900/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-surface-100 dark:border-surface-900">
                  <tr>
                    <th className="py-2.5 px-3">Administrator</th>
                    <th className="py-2.5 px-3">Target UID</th>
                    <th className="py-2.5 px-3">Time</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-900">
                  {isImpersonating && (
                    <tr className="bg-emerald-50/50 dark:bg-emerald-900/10">
                      <td className="py-3 px-3 font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                        {impersonatingAdminUid || 'You'}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px]">{profile?.uid}</td>
                      <td className="py-3 px-3">
                        <span className="flex items-center gap-1 text-[10px]">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                          Now
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <span className="px-2 py-0.5 rounded text-[9px] font-bold uppercase border bg-emerald-100 text-emerald-700 border-emerald-200">
                          Active (Current)
                        </span>
                      </td>
                    </tr>
                  )}
                  {activeSessions.map((session) => (
                    <tr
                      key={session.id}
                      className="hover:bg-surface-50 dark:hover:bg-surface-900/20 transition-colors"
                    >
                      <td className="py-3 px-3 max-w-[120px] truncate" title={session.actorUid}>
                        <span className="font-mono text-[11px] text-surface-800 dark:text-surface-300">
                          {session.actorUid}
                        </span>
                      </td>
                      <td
                        className="py-3 px-3 max-w-[120px] truncate font-mono text-[11px]"
                        title={session.targetId}
                      >
                        {session.targetId}
                      </td>
                      <td className="py-3 px-3 text-[11px] text-surface-500 flex items-center gap-1.5">
                        <Clock className="w-3 h-3" />
                        {new Date(session.timestamp).toLocaleTimeString()}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <span className="px-2 py-0.5 rounded text-[9px] font-bold uppercase border bg-surface-100 text-surface-600 border-surface-200">
                          Logged
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* RBAC Diagnostic Logging View */}
      <div className="p-5 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-900 shadow-md">
        <div className="flex items-center justify-between pb-4 border-b border-surface-200 dark:border-surface-900">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4.5 h-4.5 text-amber-500" />
            <h2 className="font-semibold text-sm text-surface-900 dark:text-white">
              RBAC Diagnostic Logs & Failures
            </h2>
          </div>
          <span className="text-[9px] font-mono bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 px-2 py-0.5 rounded text-amber-600 dark:text-amber-400 uppercase tracking-widest font-bold">
            events-tracker
          </span>
        </div>

        <div className="mt-4 space-y-3">
          {loadingLogs ? (
            <p className="text-xs text-surface-400">Loading diagnostics...</p>
          ) : logs.length === 0 ? (
            <p className="text-xs text-surface-400">
              No failed events found. System RBAC is healthy.
            </p>
          ) : (
            <div className="space-y-3">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="p-3 rounded-lg border border-red-200 dark:border-red-900/30 bg-red-50/50 dark:bg-red-900/10 flex gap-3"
                >
                  <div className="shrink-0 mt-0.5">
                    <FileWarning className="w-4 h-4 text-red-500 dark:text-red-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-start mb-1">
                      <span className="text-[11px] font-mono font-bold text-red-700 dark:text-red-400 uppercase tracking-wide">
                        [HTTP {log.status}] {log.method}
                      </span>
                      <span className="text-[10px] text-surface-400 flex items-center gap-1">
                        <Activity className="w-3 h-3" />
                        {new Date(log.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <p
                      className="text-xs font-medium text-surface-900 dark:text-surface-200 truncate mb-1"
                      title={log.url}
                    >
                      {log.url}
                    </p>
                    <p className="text-[11px] text-red-600 dark:text-red-300 italic font-mono bg-surface-50 dark:bg-surface-900 p-1.5 rounded border border-red-100 dark:border-red-900/20 max-w-full overflow-hidden text-ellipsis whitespace-nowrap">
                      {log.error || 'Unknown authentication/authorization error'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
