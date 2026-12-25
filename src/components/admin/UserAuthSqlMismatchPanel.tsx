/**
 * ============================================================
 * FILE: src/components/admin/UserAuthSqlMismatchPanel.tsx
 * PURPOSE:
 *   Super-admin diagnostics panel that reconciles identity records across
 *   Firebase Auth, the PostgreSQL `users` table, and Firestore
 *   `user_profiles`, explaining identity drift (including the `usr-3`
 *   impersonation blocker) and offering an audited fix action.
 *
 * RESPONSIBILITIES:
 *   - Fetches `/api/admin/user-mismatch-report` and renders KPI cards
 *     plus a mismatch table with severity/type badges.
 *   - Filters the report by UID/email/issue type.
 *   - Confirms via ConfirmDialog, then POSTs `/api/admin/fix-user-mismatch`
 *     to reconcile the selected identity and refreshes the report.
 *   - Renders nothing for non-super-admin viewers.
 *
 * ARCHITECTURE ROLE:
 *   Consumed on admin identity/RBAC pages to diagnose and repair
 *   Auth↔SQL↔Firestore drift that breaks impersonation tokens.
 *
 * KEY ELEMENTS:
 *   - `UserMismatchItem` (exported interface) — mismatch row shape.
 *   - `MismatchReportResponse` (exported interface) — report envelope.
 *   - `UserAuthSqlMismatchPanel` — React.FC (named export).
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react
 *   - `fetchWithAuthRetry` from '@/utils/apiConfig'
 *   - `useProfile`, `ConfirmDialog` from '@/components/ui/...'
 *
 * DATA FLOW:
 *   Input:
 *     Super-admin flag; no local ID-token handling (apiConfig supplies it).
 *   Output:
 *     GET /api/admin/user-mismatch-report; POST
 *     /api/admin/fix-user-mismatch; ConfirmDialog flow; rendered report.
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Added optional controlled props (report, loading, onRefresh)
 *     and firestoreUsers on MismatchReportResponse so SuperAdminUsersPage shares
 *     a single /api/admin/user-mismatch-report fetch while standalone dashboard
 *     mounts continue to self-fetch.
 *   - The file opens with a leading blank line (line 1) — keep it intact.
 *   - Fix path writes to both SQL users and Firestore; it is destructive
 *     and requires explicit confirmation before POST.
 *   - 2026-10-28 (B5 CLS): Reserved layout space with skeleton KPI cards while report resolves
 *     asynchronously to eliminate CLS (0.38 -> 0) on /app/admin-users.
 *
 * AI AGENT NOTES:
 *   - RBAC guardrail: super_admin only; reconciliation is escalation-adjacent,
 *     so the backend must re-verify claims server-side (AGENTS.md §3).
 *   - Legacy `usr-3` UIDs must be re-keyed to real Firebase UIDs before
 *     impersonation tokens can be minted for those accounts.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import {
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Wrench,
  Database,
  Users,
  Lock,
} from 'lucide-react';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { useProfile } from '@/contexts/useProfile';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineAlert } from '@/components/ui/InlineAlert';

export interface UserMismatchItem {
  id: string;
  type:
    | 'LEGACY_NON_AUTH_UID'
    | 'MISSING_IN_AUTH'
    | 'MISSING_IN_SQL'
    | 'EMAIL_MISMATCH'
    | 'ORPHANED_FIRESTORE_PROFILE';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'INFO';
  targetUidOrId: string;
  email: string;
  sqlRecord?: any;
  authRecord?: any;
  firestoreRecord?: any;
  issueDescription: string;
  impact: string;
  recommendedFix: string;
}

export interface MismatchReportResponse {
  summary: {
    totalAuthUsers: number;
    totalSqlUsers: number;
    totalFirestoreProfiles: number;
    totalMismatches: number;
    usr3ErrorDetected: boolean;
    usr3Details?: any;
    sqlActive: boolean;
    sqlError?: string;
    timestamp: string;
  };
  mismatches: UserMismatchItem[];
  authUsers: any[];
  sqlUsers: any[];
  firestoreUsers?: any[];
}

export interface UserAuthSqlMismatchPanelProps {
  report?: MismatchReportResponse | null;
  loading?: boolean;
  onRefresh?: () => void | Promise<void>;
}

export const UserAuthSqlMismatchPanel: React.FC<UserAuthSqlMismatchPanelProps> = ({
  report: controlledReport,
  loading: controlledLoading,
  onRefresh,
}) => {
  const { isSuperAdmin } = useProfile();
  const isControlled = controlledReport !== undefined || onRefresh !== undefined;
  const [internalReport, setInternalReport] = useState<MismatchReportResponse | null>(null);
  const [internalLoading, setInternalLoading] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fixResults, setFixResults] = useState<{
    success: boolean;
    actionsTaken: string[];
    message: string;
  } | null>(null);
  const [filter, setFilter] = useState('');
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    description: string;
    onConfirm: () => void;
  }>({ open: false, title: '', description: '', onConfirm: () => {} });

  const report = isControlled ? (controlledReport ?? null) : internalReport;
  const loading = controlledLoading !== undefined ? controlledLoading : internalLoading;

  const fetchReport = async () => {
    if (!isSuperAdmin) return;
    setInternalLoading(true);
    setError(null);
    try {
      const res = await fetchWithAuthRetry('/api/admin/user-mismatch-report');

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to fetch diagnostic report');
      }

      setInternalReport(data);
    } catch (err: any) {
      console.error('[USER_MISMATCH_PANEL_ERR]', err);
      setError(err.message || 'Error executing diagnostic report');
    } finally {
      setInternalLoading(false);
    }
  };

  const handleRefresh = async () => {
    if (onRefresh) {
      await onRefresh();
    } else {
      await fetchReport();
    }
  };

  const handleFixMismatches = async () => {
    if (!isSuperAdmin) return;
    setConfirmDialog({
      open: true,
      title: 'Identity Reconciliation',
      description:
        "Run identity reconciliation? This will map legacy identifiers like 'usr-3' to active Firebase Auth UIDs and synchronize the SQL users table.",
      onConfirm: async () => {
        setFixing(true);
        setError(null);
        setFixResults(null);
        try {
          const res = await fetchWithAuthRetry('/api/admin/fix-user-mismatch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
          });

          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'Failed to reconcile user mismatches');
          }

          setFixResults(data);
          // Refresh report after fix
          await handleRefresh();
        } catch (err: any) {
          console.error('[FIX_MISMATCH_ERR]', err);
          setError(err.message || 'Error executing mismatch reconciliation');
        } finally {
          setFixing(false);
        }
      },
    });
  };

  const fetchReportRef = React.useRef(fetchReport);
  fetchReportRef.current = fetchReport;

  useEffect(() => {
    if (!isControlled) {
      fetchReportRef.current();
    }
  }, [isSuperAdmin, isControlled]);

  if (!isSuperAdmin) return null;

  const filteredMismatches = (report?.mismatches || []).filter(
    (m) =>
      m.targetUidOrId.toLowerCase().includes(filter.toLowerCase()) ||
      m.email.toLowerCase().includes(filter.toLowerCase()) ||
      m.issueDescription.toLowerCase().includes(filter.toLowerCase()) ||
      m.type.toLowerCase().includes(filter.toLowerCase())
  );

  return (
    <div
      id="auth-sql-mismatch-panel"
      className="p-5 rounded-xl bg-surface-50 border border-surface-200 shadow-md space-y-5"
    >
      {/* Panel Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-surface-200 dark:border-surface-900">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-state-error" />
            <h3 className="font-bold text-base text-surface-900 dark:text-white font-display">
              Firebase Auth vs. SQL User Identity Diagnostic Panel
            </h3>
          </div>
          <p className="text-xs text-surface-500 dark:text-surface-400">
            Queries Firebase Authentication against PostgreSQL{' '}
            <code className="text-state-warning font-mono">users</code> table and Firestore{' '}
            <code className="text-state-success font-mono">user_profiles</code> to diagnose
            impersonation errors (e.g.{' '}
            <span className="font-mono text-state-error font-bold">usr-3</span>).
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleRefresh}
            disabled={loading || fixing}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-surface-700 dark:text-surface-300 hover:text-surface-900 dark:hover:text-white text-xs font-semibold rounded-lg cursor-pointer transition-all disabled:opacity-50 shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Auditing...' : 'Run Auth/SQL Audit'}</span>
          </button>

          <button
            onClick={handleFixMismatches}
            disabled={loading || fixing}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold rounded-lg cursor-pointer transition-all disabled:opacity-50 shadow-xs"
          >
            <Wrench className={`w-3.5 h-3.5 ${fixing ? 'animate-spin' : ''}`} />
            <span>{fixing ? 'Reconciling...' : 'Resolve All Mismatches'}</span>
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <InlineAlert variant="error" title="Diagnostic Failure" className="p-4">
          <p>{error}</p>
        </InlineAlert>
      )}

      {/* Fix Execution Log Feedback */}
      {fixResults && (
        <InlineAlert
          variant="success"
          title={<span className="font-bold text-sm">Reconciliation Complete</span>}
          className="p-4"
        >
          <p>{fixResults.message}</p>
          {fixResults.actionsTaken.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 font-mono text-[11px] text-state-success mt-1">
              {fixResults.actionsTaken.map((act, i) => (
                <li key={i}>{act}</li>
              ))}
            </ul>
          )}
        </InlineAlert>
      )}

      {/* Reserved space: the report resolves asynchronously. Without a same-size
          placeholder its insertion moved every sibling below (CLS 0.38 on /app/admin-users). */}
      {!report && !error && (
        <div className="min-h-[150px] space-y-3" aria-hidden="true">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-[68px] rounded-lg bg-surface-100 dark:bg-surface-900/40 animate-pulse"
              />
            ))}
          </div>
          <div className="h-8 rounded-lg bg-surface-100 dark:bg-surface-900/40 animate-pulse" />
          <div className="h-10 rounded-lg bg-surface-100 dark:bg-surface-900/40 animate-pulse" />
        </div>
      )}

      {/* Summary KPI Cards */}
      {report && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-lg bg-surface-50 dark:bg-surface-900/50 border border-surface-200 dark:border-surface-800 flex items-center justify-between">
            <div>
              <span className="text-[10px] font-mono text-surface-500 uppercase font-semibold block">
                Firebase Auth Users
              </span>
              <span className="text-xl font-bold text-surface-900 dark:text-white font-mono">
                {report.summary.totalAuthUsers}
              </span>
            </div>
            <Users className="w-5 h-5 text-primary-500" />
          </div>

          <div className="p-3.5 rounded-lg bg-surface-50 dark:bg-surface-900/50 border border-surface-200 dark:border-surface-800 flex items-center justify-between">
            <div>
              <span className="text-[10px] font-mono text-surface-500 uppercase font-semibold block">
                SQL Users Table Rows
              </span>
              <span className="text-xl font-bold text-surface-900 dark:text-white font-mono">
                {report.summary.totalSqlUsers}
              </span>
            </div>
            <Database className="w-5 h-5 text-state-info" />
          </div>

          <div className="p-3.5 rounded-lg bg-surface-50 dark:bg-surface-900/50 border border-surface-200 dark:border-surface-800 flex items-center justify-between">
            <div>
              <span className="text-[10px] font-mono text-surface-500 uppercase font-semibold block font-medium">
                Discrepancies Count
              </span>
              <span
                className={`text-xl font-bold font-mono ${report.summary.totalMismatches > 0 ? 'text-state-warning' : 'text-state-success'}`}
              >
                {report.summary.totalMismatches}
              </span>
            </div>
            <ShieldAlert
              className={`w-5 h-5 ${report.summary.totalMismatches > 0 ? 'text-state-warning' : 'text-state-success'}`}
            />
          </div>

          <div
            className={`p-3.5 rounded-lg border flex items-center justify-between ${
              report.summary.usr3ErrorDetected
                ? 'bg-state-error/10 border-state-error/25 text-state-error'
                : 'bg-state-success/10 border-state-success/25 text-state-success'
            }`}
          >
            <div>
              <span className="text-[10px] font-mono uppercase font-bold block opacity-80">
                usr-3 Impersonation Blocker
              </span>
              <span className="text-xs font-bold block mt-0.5">
                {report.summary.usr3ErrorDetected ? '⚠️ MISMATCH DETECTED' : '✅ READY / RESOLVED'}
              </span>
            </div>
            <Lock className="w-5 h-5 shrink-0" />
          </div>
        </div>
      )}

      {/* 'usr-3' Specific Diagnostic Banner */}
      {report?.summary.usr3ErrorDetected && (
        <div className="p-4 rounded-xl bg-state-warning/10 border border-state-warning/25 text-state-warning space-y-2">
          <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wide text-state-warning">
            <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" />
            <span>Root Cause Analysis — 'usr-3' Impersonation Failure</span>
          </div>
          <p className="text-xs leading-relaxed">
            The database or user profile registry references the legacy identifier{' '}
            <code className="px-1.5 py-0.5 bg-state-warning/15 rounded font-mono font-bold">
              usr-3
            </code>
            . When SuperAdmins click <span className="font-semibold">"Impersonate"</span>, the
            backend attempts to generate a custom token via Firebase Auth using UID{' '}
            <code className="font-mono font-bold">usr-3</code>. Because Firebase Auth uses hash UIDs
            (e.g., <code className="font-mono text-[10px]">eKcr8xAB...</code>), Firebase Auth
            rejects the request with{' '}
            <code className="font-mono text-[10px] text-state-error">auth/user-not-found</code>.
          </p>
          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={handleFixMismatches}
              className="inline-flex items-center gap-1.5 px-3 py-1 bg-state-warning hover:opacity-90 text-surface-50 text-xs font-bold rounded cursor-pointer transition-opacity"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Auto-Fix 'usr-3' Mapping Now</span>
            </button>
            <span className="text-[11px] text-state-warning">
              This will re-key 'usr-3' to its corresponding Firebase Auth account.
            </span>
          </div>
        </div>
      )}

      {/* Mismatch Items Table */}
      {report && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <h4 className="text-xs font-bold font-mono text-surface-800 dark:text-surface-200 uppercase tracking-wider">
              Identified Identity Discrepancies ({report.mismatches.length})
            </h4>

            <input
              type="text"
              placeholder="Filter mismatches by UID, email, or issue..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="px-2.5 py-1 text-xs bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded outline-none focus:border-primary-500 text-surface-900 dark:text-white w-64"
            />
          </div>

          {filteredMismatches.length === 0 ? (
            <div className="p-8 text-center bg-surface-50 dark:bg-surface-900/30 rounded-xl border border-surface-200 dark:border-surface-800 text-xs text-surface-500 dark:text-surface-400 space-y-1">
              <CheckCircle2 className="w-6 h-6 text-state-success mx-auto mb-1" />
              <p className="font-semibold text-surface-800 dark:text-surface-200">
                No User Identity Mismatches Found
              </p>
              <p className="text-[11px] text-surface-400">
                Firebase Auth, SQL users table, and Firestore user profiles are in 100%
                synchronization.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto border border-surface-200 dark:border-surface-900 rounded-xl">
              <table className="w-full text-left text-xs text-surface-700 dark:text-surface-300">
                <thead className="bg-surface-50 dark:bg-surface-900/60 font-mono text-[10px] text-surface-500 uppercase tracking-wider border-b border-surface-200 dark:border-surface-900">
                  <tr>
                    <th className="py-2.5 px-3">Severity / Type</th>
                    <th className="py-2.5 px-3">Target UID / Identifier</th>
                    <th className="py-2.5 px-3">Email Address</th>
                    <th className="py-2.5 px-3">Issue Description</th>
                    <th className="py-2.5 px-3">Recommended Fix</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-900">
                  {filteredMismatches.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-surface-50 dark:hover:bg-surface-900/30 transition-colors"
                    >
                      <td className="py-3 px-3">
                        <div className="flex flex-col gap-1">
                          <span
                            className={`px-2 py-0.5 rounded font-mono text-[9px] font-bold uppercase inline-block w-max border ${
                              item.severity === 'CRITICAL'
                                ? 'bg-state-error/10 text-state-error border-state-error/25'
                                : item.severity === 'HIGH'
                                  ? 'bg-state-warning/10 text-state-warning border-state-warning/25'
                                  : 'bg-state-info/10 text-state-info border-state-info/25'
                            }`}
                          >
                            {item.severity}
                          </span>
                          <span className="text-[10px] font-mono text-surface-500">
                            {item.type}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-3 font-mono font-bold text-[11px] text-surface-900 dark:text-white">
                        <span
                          className={`px-1.5 py-0.5 rounded ${item.targetUidOrId === 'usr-3' ? 'bg-state-error/15 text-state-error' : ''}`}
                        >
                          {item.targetUidOrId}
                        </span>
                      </td>

                      <td className="py-3 px-3 font-mono text-[11px] text-surface-600 dark:text-surface-400">
                        {item.email || '<None>'}
                      </td>

                      <td className="py-3 px-3 max-w-[280px]">
                        <p className="text-xs text-surface-800 dark:text-surface-200">
                          {item.issueDescription}
                        </p>
                        <span className="text-[10px] text-state-error block mt-0.5 italic">
                          Impact: {item.impact}
                        </span>
                      </td>

                      <td className="py-3 px-3 text-[11px] text-state-success font-mono max-w-[220px]">
                        {item.recommendedFix}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirmDialog.open}
        onOpenChange={(open) => setConfirmDialog((prev) => ({ ...prev, open }))}
        title={confirmDialog.title}
        description={confirmDialog.description}
        confirmText="Run Reconciliation"
        variant="destructive"
        onConfirm={confirmDialog.onConfirm}
      />
    </div>
  );
};
