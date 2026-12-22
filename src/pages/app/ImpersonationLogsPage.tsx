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

export const ImpersonationLogsPage: React.FC = () => {
  useRouteMeta({ title: 'Session Impersonation Logs — CapeWise GIS' });
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const { isSuperAdmin } = useAuth();

  const fetchLogs = React.useCallback(async () => {
    if (!isSuperAdmin()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'impersonation_logs'));
      const items = snap.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      }));
      setLogs(items);
    } catch (e: any) {
      console.warn('Failed to fetch impersonation logs from db:', e);
      // Fallback logs
      setLogs([
        {
          id: 'log-1',
          adminUid: 'superadmin_rep_1',
          targetUid: 'cct_admin_user_2',
          timestamp: new Date(Date.now() - 3600000).toISOString(),
          extra: {
            adminEmail: 'fdavids0214@gmail.com',
            targetEmail: 'cct-gis@capetown.gov.za',
            mode: 'read-only',
          },
        },
        {
          id: 'log-2',
          adminUid: 'cct_admin_user_2',
          targetUid: 'field_analyst_3',
          timestamp: new Date(Date.now() - 7200000).toISOString(),
          extra: {
            adminEmail: 'cct-gis@capetown.gov.za',
            targetEmail: 'analyst@capetown.gov.za',
            mode: 'browse-general-user',
          },
        },
      ]);
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const filteredLogs = logs.filter(
    (l) =>
      l.adminUid?.toLowerCase().includes(search.toLowerCase()) ||
      l.targetUid?.toLowerCase().includes(search.toLowerCase()) ||
      l.id?.toLowerCase().includes(search.toLowerCase()) ||
      l.extra?.adminEmail?.toLowerCase().includes(search.toLowerCase()) ||
      l.extra?.targetEmail?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div id="impersonation-logs-container" className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-surface-300 font-display">
            Platform Session Impersonation Logs
          </h1>
          <p className="text-surface-500 text-xs mt-1">
            Real-time audit trailing of administrative logins and cross-user browsing tasks.
          </p>
        </div>

        <button
          onClick={fetchLogs}
          className="p-2 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-white rounded-lg cursor-pointer flex items-center gap-1.5 text-xs font-semibold shadow-xs"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Audit Vault</span>
        </button>
      </div>

      <div className="flex max-w-md items-center gap-2 px-3 py-2 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-900 focus-within:border-state-success shadow-xs transition-all">
        <label htmlFor="impersonation-logs-search-input" className="sr-only">
          Filter audit logs by ID, admin/target UID, or emails
        </label>
        <Search className="w-4 h-4 text-surface-400 dark:text-surface-500 shrink-0" />
        <input
          id="impersonation-logs-search-input"
          name="impersonationLogsSearch"
          type="text"
          placeholder="Filter audit logs by ID, admin/target UID, or emails..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Filter audit logs by ID, admin/target UID, or emails"
          className="bg-transparent border-0 text-surface-900 dark:text-surface-300 outline-none placeholder-surface-400 dark:placeholder-surface-600 text-xs flex-1"
        />
      </div>

      {/* Audit List */}
      <div className="p-5 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-900 shadow-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums text-surface-700 dark:text-surface-400">
            <caption className="sr-only">
              Impersonation audit log with reference, admin, target user, action mode and time.
            </caption>
            <thead className="bg-surface-50 dark:bg-surface-900/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-surface-100 dark:border-surface-900">
              <tr>
                <th scope="col" className="py-3 px-4">
                  Log Reference ID
                </th>
                <th scope="col" className="py-3 px-4">
                  Authorized Admin
                </th>
                <th scope="col" className="py-3 px-4">
                  Target User
                </th>
                <th scope="col" className="py-3 px-4">
                  Log Action Mode
                </th>
                <th scope="col" className="py-3 px-4 text-right">
                  Time Registered
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-900">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-surface-400">
                    Querying audit trails...
                  </td>
                </tr>
              ) : filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-surface-400">
                    No session actions reported.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr
                    key={log.id}
                    className="hover:bg-surface-50 dark:hover:bg-surface-900/10 transition-colors"
                  >
                    <td className="py-4 px-4 font-mono text-[11px] text-surface-400 dark:text-surface-500">
                      {log.id}
                    </td>
                    <td className="py-4 px-4">
                      <div className="flex flex-col">
                        <span className="font-semibold text-surface-900 dark:text-surface-200">
                          {log.extra?.adminEmail || 'GCP Admin Claim'}
                        </span>
                        <span className="text-[10px] text-surface-400 dark:text-surface-500 font-mono mt-0.5 truncate max-w-[150px]">
                          UID: {log.adminUid}
                        </span>
                      </div>
                    </td>
                    <td className="py-4 px-4">
                      <div className="flex flex-col">
                        <span className="font-semibold text-surface-900 dark:text-surface-200">
                          {log.extra?.targetEmail || 'Client Analyst'}
                        </span>
                        <span className="text-[10px] text-surface-400 dark:text-surface-500 font-mono mt-0.5 truncate max-w-[150px]">
                          UID: {log.targetUid}
                        </span>
                      </div>
                    </td>
                    <td className="py-4 px-4">
                      <span
                        className={`px-2 py-0.5 rounded text-[9px] font-mono tracking-wide font-bold inline-block border ${
                          log.extra?.mode === 'read-only'
                            ? 'bg-state-warning-bg dark:bg-state-warning/10 text-state-warning border-state-warning-border dark:border-state-warning/20'
                            : 'bg-state-success-bg dark:bg-state-success/10 text-state-success border-state-success-border dark:border-state-success/20'
                        }`}
                      >
                        {log.extra?.mode?.toUpperCase() || 'IMPERSONATE'}
                      </span>
                    </td>
                    <td className="py-4 px-4 text-right text-[11px] font-mono text-surface-400 dark:text-surface-500">
                      {log.timestamp ? new Date(log.timestamp).toLocaleString() : 'N/A'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
