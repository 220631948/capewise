/**
 * ============================================================
 * FILE: src/components/admin/UserAuthSqlMismatchPanel.tsx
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
 *   - `auth` from '@/lib/firebase'
 *   - `useProfile`, `ConfirmDialog` from '@/components/ui/...'
 *
 * DATA FLOW:
 *   Input:
 *     Super-admin flag; auth token for the admin requests.
 *   Output:
 *     GET /api/admin/user-mismatch-report; POST
 *     /api/admin/fix-user-mismatch; ConfirmDialog flow; rendered report.
 *
 * CHANGE NOTES:
 *   - The file opens with a leading blank line (line 1) — keep it intact.
 *   - Fix path writes to both SQL users and Firestore; it is destructive
 *     and requires explicit confirmation before POST.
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
  Lock
} from 'lucide-react';
import { auth } from '@/lib/firebase';
import { useProfile } from '@/contexts/useProfile';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

export interface UserMismatchItem {
  id: string;
  type: 'LEGACY_NON_AUTH_UID' | 'MISSING_IN_AUTH' | 'MISSING_IN_SQL' | 'EMAIL_MISMATCH' | 'ORPHANED_FIRESTORE_PROFILE';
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
}

export const UserAuthSqlMismatchPanel: React.FC = () => {
  const { isSuperAdmin } = useProfile();
  const [report, setReport] = useState<MismatchReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fixResults, setFixResults] = useState<{ success: boolean; actionsTaken: string[]; message: string } | null>(null);
  const [filter, setFilter] = useState('');
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    description: string;
    onConfirm: () => void;
  }>({ open: false, title: '', description: '', onConfirm: () => {} });

  const fetchReport = async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) throw new Error("Authentication required");
      const idToken = await currentUser.getIdToken();

      const res = await fetch('/api/admin/user-mismatch-report', {
        headers: {
          'Authorization': `Bearer ${idToken}`
        }
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to fetch diagnostic report');
      }

      setReport(data);
    } catch (err: any) {
      console.error("[USER_MISMATCH_PANEL_ERR]", err);
      setError(err.message || 'Error executing diagnostic report');
    } finally {
      setLoading(false);
    }
  };

  const handleFixMismatches = async () => {
    if (!isSuperAdmin) return;
    setConfirmDialog({
      open: true,
      title: 'Identity Reconciliation',
      description: "Run identity reconciliation? This will map legacy identifiers like 'usr-3' to active Firebase Auth UIDs and synchronize the SQL users table.",
      onConfirm: async () => {
        setFixing(true);
        setError(null);
        setFixResults(null);
        try {
          const currentUser = auth.currentUser;
          if (!currentUser) throw new Error("Authentication required");
          const idToken = await currentUser.getIdToken();

          const res = await fetch('/api/admin/fix-user-mismatch', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${idToken}`,
              'Content-Type': 'application/json'
            }
          });

          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'Failed to reconcile user mismatches');
          }

          setFixResults(data);
          // Refresh report after fix
          await fetchReport();
        } catch (err: any) {
          console.error("[FIX_MISMATCH_ERR]", err);
          setError(err.message || 'Error executing mismatch reconciliation');
        } finally {
          setFixing(false);
        }
      },
    });
  };

  useEffect(() => {
    fetchReport();
  }, [isSuperAdmin]);

  if (!isSuperAdmin) return null;

  const filteredMismatches = (report?.mismatches || []).filter(m => 
    m.targetUidOrId.toLowerCase().includes(filter.toLowerCase()) ||
    m.email.toLowerCase().includes(filter.toLowerCase()) ||
    m.issueDescription.toLowerCase().includes(filter.toLowerCase()) ||
    m.type.toLowerCase().includes(filter.toLowerCase())
  );

  return (
    <div id="auth-sql-mismatch-panel" className="p-5 rounded-xl bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-900 shadow-md space-y-5">
      {/* Panel Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-surface-200 dark:border-surface-900">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-rose-500" />
            <h3 className="font-bold text-base text-surface-900 dark:text-white font-display">
              Firebase Auth vs. SQL User Identity Diagnostic Panel
            </h3>
          </div>
          <p className="text-xs text-surface-500 dark:text-surface-400">
            Queries Firebase Authentication against PostgreSQL <code className="text-amber-600 dark:text-amber-400 font-mono">users</code> table and Firestore <code className="text-emerald-600 dark:text-emerald-400 font-mono">user_profiles</code> to diagnose impersonation errors (e.g. <span className="font-mono text-rose-600 dark:text-rose-400 font-bold">usr-3</span>).
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={fetchReport}
            disabled={loading || fixing}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-surface-700 dark:text-surface-300 hover:text-surface-900 dark:hover:text-white text-xs font-semibold rounded-lg cursor-pointer transition-all disabled:opacity-50 shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Auditing...' : 'Run Auth/SQL Audit'}</span>
          </button>

          <button
            onClick={handleFixMismatches}
            disabled={loading || fixing}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg cursor-pointer transition-all disabled:opacity-50 shadow-xs"
          >
            <Wrench className={`w-3.5 h-3.5 ${fixing ? 'animate-spin' : ''}`} />
            <span>{fixing ? 'Reconciling...' : 'Resolve All Mismatches'}</span>
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="p-4 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs rounded-lg border border-rose-200 dark:border-rose-900 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold block">Diagnostic Failure</span>
            <p>{error}</p>
          </div>
        </div>
      )}

      {/* Fix Execution Log Feedback */}
      {fixResults && (
        <div className="p-4 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 text-xs rounded-lg border border-emerald-200 dark:border-emerald-900/50 space-y-2">
          <div className="flex items-center gap-2 font-bold text-sm">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>Reconciliation Complete</span>
          </div>
          <p>{fixResults.message}</p>
          {fixResults.actionsTaken.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
              {fixResults.actionsTaken.map((act, i) => (
                <li key={i}>{act}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Summary KPI Cards */}
      {report && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-lg bg-surface-50 dark:bg-surface-900/50 border border-surface-200 dark:border-surface-800 flex items-center justify-between">
            <div>
              <span className="text-[10px] font-mono text-surface-500 uppercase font-semibold block">Firebase Auth Users</span>
              <span className="text-xl font-bold text-surface-900 dark:text-white font-mono">{report.summary.totalAuthUsers}</span>
            </div>
            <Users className="w-5 h-5 text-primary-500" />
          </div>

          <div className="p-3.5 rounded-lg bg-surface-50 dark:bg-surface-900/50 border border-surface-200 dark:border-surface-800 flex items-center justify-between">
            <div>
              <span className="text-[10px] font-mono text-surface-500 uppercase font-semibold block">SQL Users Table Rows</span>
              <span className="text-xl font-bold text-surface-900 dark:text-white font-mono">{report.summary.totalSqlUsers}</span>
            </div>
            <Database className="w-5 h-5 text-cyan-500" />
          </div>

          <div className="p-3.5 rounded-lg bg-surface-50 dark:bg-surface-900/50 border border-surface-200 dark:border-surface-800 flex items-center justify-between">
            <div>
              <span className="text-[10px] font-mono text-surface-500 uppercase font-semibold block font-medium">Discrepancies Count</span>
              <span className={`text-xl font-bold font-mono ${report.summary.totalMismatches > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {report.summary.totalMismatches}
              </span>
            </div>
            <ShieldAlert className={`w-5 h-5 ${report.summary.totalMismatches > 0 ? 'text-amber-500' : 'text-emerald-500'}`} />
          </div>

          <div className={`p-3.5 rounded-lg border flex items-center justify-between ${
            report.summary.usr3ErrorDetected 
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-300' 
              : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
          }`}>
            <div>
              <span className="text-[10px] font-mono uppercase font-bold block opacity-80">usr-3 Impersonation Blocker</span>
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
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200 space-y-2">
          <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wide text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>Root Cause Analysis — 'usr-3' Impersonation Failure</span>
          </div>
          <p className="text-xs leading-relaxed">
            The database or user profile registry references the legacy identifier <code className="px-1.5 py-0.5 bg-amber-100 dark:bg-amber-900/60 rounded font-mono font-bold">usr-3</code>. When SuperAdmins click <span className="font-semibold">"Impersonate"</span>, the backend attempts to generate a custom token via Firebase Auth using UID <code className="font-mono font-bold">usr-3</code>. Because Firebase Auth uses hash UIDs (e.g., <code className="font-mono text-[10px]">eKcr8xAB...</code>), Firebase Auth rejects the request with <code className="font-mono text-[10px] text-rose-700 dark:text-rose-400">auth/user-not-found</code>.
          </p>
          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={handleFixMismatches}
              className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded cursor-pointer transition-colors"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Auto-Fix 'usr-3' Mapping Now</span>
            </button>
            <span className="text-[11px] text-amber-700 dark:text-amber-400">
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
              onChange={e => setFilter(e.target.value)}
              className="px-2.5 py-1 text-xs bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded outline-none focus:border-emerald-500 text-surface-900 dark:text-white w-64"
            />
          </div>

          {filteredMismatches.length === 0 ? (
            <div className="p-8 text-center bg-surface-50 dark:bg-surface-900/30 rounded-xl border border-surface-200 dark:border-surface-800 text-xs text-surface-500 dark:text-surface-400 space-y-1">
              <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto mb-1" />
              <p className="font-semibold text-surface-800 dark:text-surface-200">No User Identity Mismatches Found</p>
              <p className="text-[11px] text-surface-400">Firebase Auth, SQL users table, and Firestore user profiles are in 100% synchronization.</p>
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
                    <tr key={item.id} className="hover:bg-surface-50 dark:hover:bg-surface-900/30 transition-colors">
                      <td className="py-3 px-3">
                        <div className="flex flex-col gap-1">
                          <span className={`px-2 py-0.5 rounded font-mono text-[9px] font-bold uppercase inline-block w-max border ${
                            item.severity === 'CRITICAL' 
                              ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-900'
                              : item.severity === 'HIGH'
                              ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-900'
                              : 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/40 dark:text-cyan-400 dark:border-cyan-900'
                          }`}>
                            {item.severity}
                          </span>
                          <span className="text-[10px] font-mono text-surface-500">
                            {item.type}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-3 font-mono font-bold text-[11px] text-surface-900 dark:text-white">
                        <span className={`px-1.5 py-0.5 rounded ${item.targetUidOrId === 'usr-3' ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300' : ''}`}>
                          {item.targetUidOrId}
                        </span>
                      </td>

                      <td className="py-3 px-3 font-mono text-[11px] text-surface-600 dark:text-surface-400">
                        {item.email || '<None>'}
                      </td>

                      <td className="py-3 px-3 max-w-[280px]">
                        <p className="text-xs text-surface-800 dark:text-surface-200">{item.issueDescription}</p>
                        <span className="text-[10px] text-rose-600 dark:text-rose-400 block mt-0.5 italic">
                          Impact: {item.impact}
                        </span>
                      </td>

                      <td className="py-3 px-3 text-[11px] text-emerald-700 dark:text-emerald-400 font-mono max-w-[220px]">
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
        onOpenChange={(open) => setConfirmDialog(prev => ({ ...prev, open }))}
        title={confirmDialog.title}
        description={confirmDialog.description}
        confirmText="Run Reconciliation"
        variant="destructive"
        onConfirm={confirmDialog.onConfirm}
      />
    </div>
  );
};
