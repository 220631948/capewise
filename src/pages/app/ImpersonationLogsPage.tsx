/**
 * ============================================================
 * FILE: src/pages/app/ImpersonationLogsPage.tsx
 * PURPOSE:
 *   Super-admin audit trail viewer for platform session impersonation events.
 *   Fetches impersonation_logs from Firestore, supports search across admin/
 *   target UIDs and emails, and provides a refresh action.
 *
 * RESPONSIBILITIES:
 *   - Load impersonation logs from Firestore (super-admin gated)
 *   - Fall back to sample logs when Firestore is unavailable
 *   - Filter logs by search query and render an audit table
 *
 * ARCHITECTURE ROLE:
 *   Super-admin console page in the /app section; direct Firestore read.
 *
 * KEY ELEMENTS:
 *   - ImpersonationLogsPage component (named export)
 *   - fetchLogs load/fallback routine
 *   - filteredLogs search derivation
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (db), firebase/firestore (collection, getDocs)
 *   - @/contexts/AuthContext (isSuperAdmin)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     Firestore impersonation_logs documents
 *   Output:
 *     Audit table UI with searchable log rows
 *
 * CHANGE NOTES:
 *   - Access restricted by isSuperAdmin check
 *   - Fallback logs are hardcoded sample data
 *   - 2026-09-04 UI/UX: audit table gains sr-only caption, scope=col, tabular-nums.
 *
 * AI AGENT NOTES:
 *   - Keep log field names consistent with whatever writes impersonation_logs
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { db } from '@/lib/firebase';
import { collection, getDocs } from 'firebase/firestore';
import { Search, RefreshCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface ImpersonationLogItem {
  id: string;
  eventType?: 'impersonation_start' | 'impersonation_stop' | string;
  adminUid: string;
  targetUid: string;
  sessionId?: string | null;
  justification?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  durationMs?: number | null;
  timestamp?: unknown;
  createdAt?: string | null;
  extra?: {
    adminEmail?: string | null;
    targetEmail?: string | null;
    mode?: string | null;
  };
}

export function formatImpersonationDuration(durationMs?: number | null): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return '—';
  }
  const totalSec = Math.round(durationMs / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

export function resolveImpersonationLogDate(log: Pick<ImpersonationLogItem, 'timestamp' | 'createdAt'>): Date | null {
  const ts = log.timestamp as { toDate?: () => Date; seconds?: number; _seconds?: number } | string | number | Date | null | undefined;
  if (ts instanceof Date) {
    return Number.isNaN(ts.getTime()) ? null : ts;
  }
  if (ts && typeof ts === 'object') {
    if (typeof ts.toDate === 'function') {
      const d = ts.toDate();
      if (d instanceof Date && !Number.isNaN(d.getTime())) return d;
    }
    const sec = typeof ts.seconds === 'number' ? ts.seconds : typeof ts._seconds === 'number' ? ts._seconds : null;
    if (sec !== null) return new Date(sec * 1000);
  }
  if (typeof ts === 'string' || typeof ts === 'number') {
    const d = new Date(ts);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof log.createdAt === 'string' && log.createdAt) {
    const d = new Date(log.createdAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

export interface ImpersonationLogsPageProps {
  logsLoader?: () => Promise<ImpersonationLogItem[]>;
}

export const ImpersonationLogsPage: React.FC<ImpersonationLogsPageProps> = ({ logsLoader }) => {
  useRouteMeta({ title: 'Session Impersonation Logs — CapeWise GIS' });
  const [logs, setLogs] = useState<ImpersonationLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const { isSuperAdmin } = useAuth();

  const fetchLogs = React.useCallback(async () => {
    if (!isSuperAdmin()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      let items: ImpersonationLogItem[];
      if (logsLoader) {
        items = await logsLoader();
      } else {
        const snap = await getDocs(collection(db, 'impersonation_logs'));
        items = snap.docs.map(doc => ({
          id: doc.id,
          ...(doc.data() as Omit<ImpersonationLogItem, 'id'>),
        }));
      }
      items.sort((a, b) => {
        const ta = resolveImpersonationLogDate(a)?.getTime() ?? 0;
        const tb = resolveImpersonationLogDate(b)?.getTime() ?? 0;
        return tb - ta;
      });
      setLogs(items);
    } catch (e: any) {
      console.warn("Failed to fetch impersonation logs from db:", e);
      setLoadError(e?.message || 'Unable to load impersonation audit logs.');
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, logsLoader]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const query = search.trim().toLowerCase();
  const filteredLogs = logs.filter(l => {
    if (!query) return true;
    return (
      l.adminUid?.toLowerCase().includes(query) ||
      l.targetUid?.toLowerCase().includes(query) ||
      l.id?.toLowerCase().includes(query) ||
      l.sessionId?.toLowerCase().includes(query) ||
      l.eventType?.toLowerCase().includes(query) ||
      l.justification?.toLowerCase().includes(query) ||
      l.ip?.toLowerCase().includes(query) ||
      l.extra?.adminEmail?.toLowerCase().includes(query) ||
      l.extra?.targetEmail?.toLowerCase().includes(query)
    );
  });

  return (
    <div id="impersonation-logs-container" className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-fg-primary font-display">
            Platform Session Impersonation Logs
          </h1>
          <p className="text-surface-500 text-xs mt-1">
            Server-recorded audit trail of administrative impersonation start and stop events.
          </p>
        </div>

        <button
          onClick={fetchLogs}
          className="p-2 bg-elevated border border-border-default text-fg-secondary hover:text-surface-900 rounded-lg cursor-pointer flex items-center gap-1.5 text-xs font-semibold shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Refresh Audit Vault</span>
        </button>
      </div>

      <div className="flex max-w-md items-center gap-2 px-3 py-2 rounded-lg bg-elevated border border-border-default focus-within:border-state-success shadow-xs transition-all">
        <label htmlFor="impersonation-logs-search-input" className="sr-only">Filter audit logs by ID, admin/target UID, email, justification, or IP</label>
        <Search className="w-4 h-4 text-surface-400 shrink-0" aria-hidden="true" />
        <input
          id="impersonation-logs-search-input"
          name="impersonationLogsSearch"
          type="text"
          placeholder="Filter by admin, target, justification, IP, or event..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          aria-label="Filter audit logs by ID, admin/target UID, email, justification, or IP"
          className="bg-transparent border-0 text-fg-primary outline-none placeholder-surface-400 text-xs flex-1"
        />
      </div>

      {loadError && (
        <div role="alert" className="p-3 rounded-lg bg-state-error-bg border border-state-error-border text-state-error text-xs font-medium">
          {loadError}
        </div>
      )}

      {/* Audit List */}
      <div className="p-5 rounded-xl bg-elevated border border-border-default shadow-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums text-fg-secondary">
            <caption className="sr-only">Impersonation audit log with event type, admin, target user, mode, justification, IP address, duration, and time.</caption>
            <thead className="bg-elevated/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-border-default">
              <tr>
                <th scope="col" className="py-3 px-4">Event</th>
                <th scope="col" className="py-3 px-4">Authorized Admin</th>
                <th scope="col" className="py-3 px-4">Target User</th>
                <th scope="col" className="py-3 px-4">Mode</th>
                <th scope="col" className="py-3 px-4">Justification</th>
                <th scope="col" className="py-3 px-4">IP Address</th>
                <th scope="col" className="py-3 px-4">Duration</th>
                <th scope="col" className="py-3 px-4 text-right">Time Registered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-surface-400">
                    Querying audit trails...
                  </td>
                </tr>
              ) : filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-surface-400">
                    No session actions reported.
                  </td>
                </tr>
              ) : (
                filteredLogs.map(log => {
                  const isStop = log.eventType === 'impersonation_stop';
                  const eventLabel = isStop
                    ? 'STOP'
                    : log.eventType === 'impersonation_start'
                      ? 'START'
                      : (log.eventType || 'START').toUpperCase();
                  const modeLabel = (log.extra?.mode || 'read-only').toUpperCase();
                  const timestampDate = resolveImpersonationLogDate(log);

                  return (
                    <tr key={log.id} className="hover:bg-muted/10 transition-colors">
                      <td className="py-4 px-4">
                        <div className="flex flex-col gap-1">
                          <span className={`px-2 py-0.5 rounded text-caption font-mono tracking-wide font-bold inline-block w-fit border ${
                            isStop
                              ? 'bg-primary-50 text-primary-700 border-primary-200'
                              : 'bg-state-warning-bg text-state-warning border-state-warning-border'
                          }`}>
                            {eventLabel}
                          </span>
                          <span className="font-mono text-[10px] text-surface-400 truncate max-w-[120px]" title={log.sessionId || log.id}>
                            {log.sessionId || log.id}
                          </span>
                        </div>
                      </td>
                      <td className="py-4 px-4">
                        <div className="flex flex-col">
                          <span className="font-semibold text-fg-primary">
                            {log.extra?.adminEmail || log.adminUid}
                          </span>
                          <span className="text-[10px] text-surface-400 font-mono mt-0.5 truncate max-w-[150px]">
                            UID: {log.adminUid}
                          </span>
                        </div>
                      </td>
                      <td className="py-4 px-4">
                        <div className="flex flex-col">
                          <span className="font-semibold text-fg-primary">
                            {log.extra?.targetEmail || log.targetUid}
                          </span>
                          <span className="text-[10px] text-surface-400 font-mono mt-0.5 truncate max-w-[150px]">
                            UID: {log.targetUid}
                          </span>
                        </div>
                      </td>
                      <td className="py-4 px-4">
                        <span className="px-2 py-0.5 rounded text-caption font-mono tracking-wide font-bold inline-block border bg-state-warning-bg text-state-warning border-state-warning-border">
                          {modeLabel}
                        </span>
                      </td>
                      <td className="py-4 px-4 max-w-[220px]">
                        <span className="text-fg-primary break-words" title={log.justification || undefined}>
                          {log.justification || '—'}
                        </span>
                      </td>
                      <td className="py-4 px-4 font-mono text-[11px] text-surface-500">
                        {log.ip || '—'}
                      </td>
                      <td className="py-4 px-4 font-mono text-[11px] text-fg-primary">
                        {formatImpersonationDuration(log.durationMs)}
                      </td>
                      <td className="py-4 px-4 text-right text-[11px] font-mono text-surface-400">
                        {timestampDate ? timestampDate.toLocaleString() : 'N/A'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
