/**
 * ============================================================
 * FILE: src/pages/app/SuperAdminUsersPage.tsx
 * PURPOSE:
 *   Super-admin user directory with impersonation, role synchronization
 *   (Auth/SQL/Firestore), user profile listing, and RBAC diagnostics.
 *   Fetches user profiles from Firestore and calls admin API endpoints.
 *
 * RESPONSIBILITIES:
 *   - List Firestore user_profiles with search
 *   - Fetch and display the Auth/SQL/Firestore mismatch report
 *   - Sync individual or all user roles via /api/admin endpoints
 *   - Trigger super-admin impersonation sessions
 *
 * ARCHITECTURE ROLE:
 *   Super-admin console page; consumes shared /api/admin/user-mismatch-report
 *   payload and invokes admin REST endpoints.
 *
 * KEY ELEMENTS:
 *   - SuperAdminUsersPage component (named export)
 *   - fetchUsersAndDiagnostics loader
 *   - handleSyncUserRole / handleSyncAllUserRoles
 *   - startImpersonating flow
 *
 * DEPENDENCIES:
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/contexts/AuthContext, useProfile, ImpersonationContext
 *   - @/components/admin/RBACDiagnosticView, FirebaseAuthUsersTable,
 *     UserAuthSqlMismatchPanel
 *   - lucide-react icons; react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     GET /api/admin/user-mismatch-report (firestoreUsers, authUsers, sqlUsers,
 *     mismatches); no local ID-token handling (apiConfig supplies it)
 *   Output:
 *     User directory UI; role sync POSTs; impersonation sessions
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Removed redundant client-side getDocs(collection(db, 'user_profiles'))
 *     scan; now populates directory from reportData.firestoreUsers and passes
 *     shared report/loading/onRefresh props to UserAuthSqlMismatchPanel.
 *   - Admin endpoints get their Bearer token via fetchWithAuthRetry, which force-refreshes
 *     once on 401/403 (ADM-002); do not reintroduce auth.currentUser.getIdToken() here
 *   - fetchUsersAndDiagnostics is gated on isAuthReady to prevent permission-denied
 *     errors caused by calling Firestore/admin APIs before auth.currentUser resolves
 *   - 2026-09-04 UI/UX: users table gains sr-only caption, scope=col, tabular-nums;
 *     role/status badges minimum 11px.
 *   - 2026-10-28: Added explicit aria-label and title attributes to sync and impersonation
 *     buttons for WCAG 2.2 AA name/role compliance (DEFECT-A11Y-004); replaced surface-950
 *     with surface-900 per AGENTS.md §7 design token contract.
 *   - 2026-10-28 (B5 perf/CLS): Replaced single loading row with dimension-stable skeleton rows
 *     matching the 4-column layout to prevent Cumulative Layout Shift on directory load.
 *
 * AI AGENT NOTES:
 *   - Role-sync error feedback via useToast (no native alert()).
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { useProfile } from '@/contexts/useProfile';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import {
  Search,
  Play,
  Building,
  Mail,
  RefreshCw,
  AlertTriangle,
  ShieldCheck,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import { RBACDiagnosticView } from '@/components/admin/RBACDiagnosticView';
import { FirebaseAuthUsersTable } from '@/components/admin/FirebaseAuthUsersTable';
import {
  UserAuthSqlMismatchPanel,
  MismatchReportResponse,
} from '@/components/admin/UserAuthSqlMismatchPanel';
import { useToast } from '@/components/ui/useToast';
import { Skeleton } from '@/components/ui/Skeleton';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export const SuperAdminUsersPage: React.FC = () => {
  useRouteMeta({ title: 'Global User Management — CapeWise GIS' });
  const navigate = useNavigate();
  const { impersonateUser, isImpersonating } = useImpersonation();
  const { profile } = useProfile();
  const { isSuperAdmin, isAuthReady } = useAuth();
  const { toast } = useToast();
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [impingUid, setImpingUid] = useState<string | null>(null);
  const [mismatchReport, setMismatchReport] = useState<MismatchReportResponse | null>(null);
  const [syncingUid, setSyncingUid] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const fetchUsersAndDiagnostics = async () => {
    if (!isSuperAdmin()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      // Single diagnostic report fetch supplies Firestore profiles, Auth users, SQL users, and mismatches
      const res = await fetchWithAuthRetry('/api/admin/user-mismatch-report');
      if (res.ok) {
        const reportData: MismatchReportResponse = await res.json();
        setMismatchReport(reportData);
        const items = Array.isArray(reportData.firestoreUsers) ? reportData.firestoreUsers : [];
        // Deduplicate by ID
        const uniqueItems = Array.from(new Map(items.map((item: any) => [item.id, item])).values());
        setUsers(uniqueItems);
      }
    } catch (err: any) {
      console.warn('Failed to fetch user directory or diagnostics:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSyncUserRole = async (targetUid: string) => {
    setSyncingUid(targetUid);
    setSyncMessage(null);
    try {
      const res = await fetchWithAuthRetry('/api/admin/sync-user-roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUid }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to sync roles');

      setSyncMessage(data.message || `Successfully synced role for user ${targetUid}`);
      await fetchUsersAndDiagnostics();
    } catch (err: any) {
      toast({
        title: 'Role Sync Error',
        description: err.message,
        variant: 'destructive',
      });
    } finally {
      setSyncingUid(null);
    }
  };

  const handleSyncAllUserRoles = async () => {
    setSyncingAll(true);
    setSyncMessage(null);
    try {
      const res = await fetchWithAuthRetry('/api/admin/sync-user-roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to sync all user roles');

      setSyncMessage(
        data.message || 'Successfully synchronized all user roles across Auth, SQL, and Firestore.'
      );
      await fetchUsersAndDiagnostics();
    } catch (err: any) {
      toast({
        title: 'Sync Error',
        description: err.message,
        variant: 'destructive',
      });
    } finally {
      setSyncingAll(false);
    }
  };

  const startImpersonating = async (targetUid: string, targetEmail: string) => {
    if (isImpersonating) {
      toast({
        title: 'Impersonation Blocked',
        description: 'You are already impersonating a user. Stop current impersonation first.',
        variant: 'warning',
      });
      return;
    }
    setImpingUid(targetUid);
    try {
      await impersonateUser(targetUid);
      navigate('/app/tenant-dashboard');
    } catch (err: any) {
      toast({
        title: 'Impersonation Error',
        description: `Could not impersonate ${targetEmail}: ${err.message}`,
        variant: 'destructive',
      });
    } finally {
      setImpingUid(null);
    }
  };

  const fetchUsersAndDiagnosticsRef = React.useRef(fetchUsersAndDiagnostics);
  fetchUsersAndDiagnosticsRef.current = fetchUsersAndDiagnostics;

  useEffect(() => {
    if (isAuthReady) {
      fetchUsersAndDiagnosticsRef.current();
    }
  }, [isAuthReady]);

  const filteredUsers = users.filter(
    (u) =>
      u.fullName?.toLowerCase().includes(search.toLowerCase()) ||
      u.email?.toLowerCase().includes(search.toLowerCase()) ||
      u.role?.toLowerCase().includes(search.toLowerCase()) ||
      u.tenantName?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div id="superadmin-users-page-container" className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-surface-300 font-display">
            CapeWise User Identity & Access (Global View)
          </h1>
          <p className="text-surface-500 text-xs mt-1">
            Global directories, role delegations, and administrative session impersonation portals.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleSyncAllUserRoles}
            disabled={syncingAll || loading}
            className="px-3 py-2 bg-state-success-solid hover:bg-state-success-solid/90 text-white rounded-lg cursor-pointer flex items-center gap-1.5 text-xs font-bold shadow-xs transition-all disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            title="Sync all roles between Firebase Auth, SQL database, and Firestore"
            aria-label={
              syncingAll
                ? 'Syncing All Roles...'
                : 'Sync All Roles: reconcile Firebase Auth, SQL database, and Firestore'
            }
          >
            <ShieldCheck
              className={`w-4 h-4 ${syncingAll ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{syncingAll ? 'Syncing All Roles...' : 'Sync All Roles'}</span>
          </button>

          <button
            onClick={fetchUsersAndDiagnostics}
            disabled={loading}
            className="p-2 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-white rounded-lg cursor-pointer flex items-center gap-1.5 text-xs font-semibold shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            title="Sync Profiles: reload users and diagnostics"
            aria-label="Sync Profiles: reload users and diagnostics"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Sync Profiles</span>
          </button>
        </div>
      </div>

      {syncMessage && (
        <div className="p-3 bg-state-success-bg border border-state-success-border text-state-success text-xs rounded-lg flex items-center justify-between">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" />
            <span>{syncMessage}</span>
          </div>
          <button
            onClick={() => setSyncMessage(null)}
            className="text-xs text-state-success hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Control Panel */}
      <div className="flex max-w-md items-center gap-2 px-3 py-2 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 focus-within:border-state-success shadow-xs transition-all">
        <label htmlFor="admin-users-search-input" className="sr-only">
          Filter platform users by name, email, tenant, or role
        </label>
        <Search className="w-4 h-4 text-surface-400 dark:text-surface-500 shrink-0" />
        <input
          id="admin-users-search-input"
          name="adminUsersSearch"
          type="text"
          placeholder="Filter platform users by name, email, tenant, or role..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Filter platform users by name, email, tenant, or role"
          className="bg-transparent border-0 text-surface-900 dark:text-surface-300 outline-none placeholder-surface-400 dark:placeholder-surface-600 text-xs flex-1"
        />
      </div>

      {/* Users table — fixed-height scroll region: rows arrive async (16 today), and an
          unbounded table pushed every panel below it down by ~1.3k px (CLS 0.84). */}
      <div className="p-5 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 shadow-md overflow-hidden">
        <div
          className="overflow-auto h-[min(60vh,520px)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
          tabIndex={0}
          role="region"
          aria-label="Platform users directory, scrollable"
        >
          <table className="w-full text-left text-xs tabular-nums text-surface-700 dark:text-surface-400">
            <caption className="sr-only">
              Platform users with organization, role integrity status and administrative actions.
            </caption>
            <thead className="bg-surface-50 dark:bg-surface-900/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-surface-100 dark:border-surface-900">
              <tr>
                <th scope="col" className="py-3 px-4">
                  User Details
                </th>
                <th scope="col" className="py-3 px-4">
                  Organization / Tenant
                </th>
                <th scope="col" className="py-3 px-4">
                  Role & Identity Integrity
                </th>
                <th scope="col" className="py-3 px-4 text-right">
                  Administrative Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-900">
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr
                    key={`loading-skeleton-${i}`}
                    className="border-b border-surface-100 dark:border-surface-900"
                  >
                    <td className="py-4 px-4">
                      <div className="flex items-center gap-2.5">
                        <Skeleton className="w-8 h-8 rounded-full shrink-0" />
                        <div className="space-y-1.5 flex-1 max-w-[200px]">
                          <Skeleton className="h-3.5 w-28" />
                          <Skeleton className="h-3 w-40" />
                        </div>
                      </div>
                    </td>
                    <td className="py-4 px-4">
                      <div className="flex items-center gap-1.5">
                        <Skeleton className="w-3.5 h-3.5 rounded-sm shrink-0" />
                        <Skeleton className="h-3.5 w-32" />
                      </div>
                    </td>
                    <td className="py-4 px-4">
                      <div className="flex items-center gap-2">
                        <Skeleton className="h-5 w-20 rounded-md" />
                        <Skeleton className="h-5 w-16 rounded-md" />
                      </div>
                    </td>
                    <td className="py-4 px-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Skeleton className="h-7 w-20 rounded-lg" />
                        <Skeleton className="h-7 w-24 rounded-lg" />
                      </div>
                    </td>
                  </tr>
                ))
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-surface-400">
                    No users match search filters
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user, index) => {
                  const isSelf = user.id === profile?.uid;
                  const isImpEligible =
                    user.role === 'tenant_admin' ||
                    user.role === 'admin' ||
                    user.role === 'super_admin';

                  // Cross-reference with mismatch report & Auth users
                  const authUserMatch = mismatchReport?.authUsers?.find(
                    (a) =>
                      a.uid === user.id ||
                      (a.email && user.email && a.email.toLowerCase() === user.email.toLowerCase())
                  );
                  const sqlUserMatch = mismatchReport?.sqlUsers?.find(
                    (s) =>
                      s.uid === user.id ||
                      (s.email && user.email && s.email.toLowerCase() === user.email.toLowerCase())
                  );
                  const specificMismatches =
                    mismatchReport?.mismatches?.filter(
                      (m) =>
                        m.targetUidOrId === user.id ||
                        (m.email &&
                          user.email &&
                          m.email.toLowerCase() === user.email.toLowerCase())
                    ) || [];

                  const authRole = authUserMatch?.role;
                  const firestoreRole = user.role;
                  const missingInSql = mismatchReport?.summary?.sqlActive && !sqlUserMatch;
                  const missingInAuth = !authUserMatch;
                  const roleMismatch = authRole && firestoreRole && authRole !== firestoreRole;

                  const hasInconsistency =
                    roleMismatch || missingInSql || missingInAuth || specificMismatches.length > 0;

                  return (
                    <tr
                      key={`${user.id || user.uid || 'user'}-${index}`}
                      className={`transition-colors ${
                        hasInconsistency
                          ? 'bg-state-warning/5 dark:bg-state-warning/10 hover:bg-state-warning/10 border-l-4 border-l-state-warning'
                          : 'hover:bg-surface-50 dark:hover:bg-surface-900/10'
                      }`}
                    >
                      <td className="py-4 px-4">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-8 h-8 rounded-full border flex items-center justify-center font-bold shrink-0 uppercase text-xs ${
                              hasInconsistency
                                ? 'bg-state-warning-bg border-state-warning-border text-state-warning'
                                : 'bg-surface-50 dark:bg-surface-900 border-surface-200 dark:border-surface-800 text-surface-600 dark:text-surface-400'
                            }`}
                          >
                            {user.fullName?.charAt(0) || user.email?.charAt(0) || 'U'}
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="font-semibold text-surface-900 dark:text-surface-300 truncate text-xs flex items-center gap-1.5">
                              {user.fullName}
                              {hasInconsistency && (
                                <span title="Role or identity mismatch detected across stores">
                                  <AlertTriangle className="w-3.5 h-3.5 text-state-warning shrink-0" />
                                </span>
                              )}
                            </span>
                            <span className="text-[10px] text-surface-400 dark:text-surface-500 lowercase font-mono mt-0.5 truncate flex items-center gap-1">
                              <Mail className="w-3 h-3 shrink-0" />
                              {user.email}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-4 px-4 text-surface-700 dark:text-surface-300">
                        <div className="flex items-center gap-1.5">
                          <Building className="w-3.5 h-3.5 text-surface-400 dark:text-surface-600 shrink-0" />
                          <span
                            className="font-medium text-xs truncate max-w-[200px]"
                            title={user.tenantName || user.tenantId}
                          >
                            {user.tenantName || user.tenantId || 'Standalone Workspace'}
                          </span>
                        </div>
                      </td>
                      <td className="py-4 px-4">
                        <div className="flex flex-col gap-1 items-start">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-mono tracking-wide font-bold inline-block border ${
                              user.role === 'super_admin'
                                ? 'bg-state-error-bg dark:bg-state-error/10 text-state-error border-state-error-border dark:border-state-error/20'
                                : user.role === 'tenant_admin'
                                  ? 'bg-state-warning-bg dark:bg-state-warning/10 text-state-warning border-state-warning-border dark:border-state-warning/20'
                                  : 'bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-400 border-primary-100 dark:border-primary-500/20'
                            }`}
                          >
                            {user.role?.toUpperCase()}
                          </span>

                          {/* Role status indicator badges */}
                          {hasInconsistency ? (
                            <div className="flex flex-col gap-0.5 text-[11px] font-mono">
                              {roleMismatch && (
                                <span className="text-state-warning font-bold flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3 shrink-0 text-state-warning" />
                                  Role Mismatch: Auth({authRole}) vs Firestore({firestoreRole})
                                </span>
                              )}
                              {missingInSql && (
                                <span className="text-state-error font-semibold flex items-center gap-1">
                                  <ShieldAlert className="w-3 h-3 shrink-0" />
                                  Missing in SQL user table
                                </span>
                              )}
                              {missingInAuth && (
                                <span className="text-state-error font-semibold flex items-center gap-1">
                                  <ShieldAlert className="w-3 h-3 shrink-0" />
                                  Missing in Firebase Auth
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-state-success font-mono font-medium flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              Auth & SQL Synced
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-4 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {/* Sync Roles Button */}
                          <button
                            onClick={() => handleSyncUserRole(user.id)}
                            disabled={syncingUid === user.id}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-bold rounded-md cursor-pointer transition-all border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
                              hasInconsistency
                                ? 'bg-state-warning-solid hover:bg-state-warning-solid/90 text-white border-state-warning shadow-xs'
                                : 'bg-surface-50 dark:bg-surface-900 hover:bg-surface-100 dark:hover:bg-surface-800 text-surface-700 dark:text-surface-300 border-surface-200 dark:border-surface-800'
                            }`}
                            title={`Sync roles for ${user.email}: reconcile Auth custom claims, SQL users, and Firestore`}
                            aria-label={
                              syncingUid === user.id
                                ? `Syncing... roles for ${user.email}`
                                : `Sync Roles for ${user.email}`
                            }
                          >
                            <ShieldCheck
                              className={`w-3 h-3 ${syncingUid === user.id ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            <span>{syncingUid === user.id ? 'Syncing...' : 'Sync Roles'}</span>
                          </button>

                          {/* Impersonate Button */}
                          {isSelf ? (
                            <span className="text-[10px] text-surface-400 dark:text-surface-600 font-mono">
                              Self
                            </span>
                          ) : isImpEligible ? (
                            <button
                              onClick={() => startImpersonating(user.id, user.email)}
                              disabled={impingUid === user.id}
                              className="inline-flex items-center gap-1.5 px-3 py-1 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 hover:bg-state-success/15 dark:hover:bg-state-success-bg hover:text-state-success hover:border-state-success-border text-[11px] font-semibold text-surface-700 dark:text-surface-300 rounded-lg cursor-pointer transition-all disabled:opacity-40 shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                              title={`Impersonate user ${user.email}`}
                              aria-label={
                                impingUid === user.id
                                  ? `Loading... impersonate ${user.email}`
                                  : `Impersonate user ${user.email}`
                              }
                            >
                              <Play className="w-3 h-3 fill-current shrink-0" aria-hidden="true" />
                              <span>{impingUid === user.id ? 'Loading...' : 'Impersonate'}</span>
                            </button>
                          ) : (
                            <span
                              className="text-[10px] text-surface-400 dark:text-surface-600"
                              title="SuperAdmins can impersonate Tenant Admins cleanly"
                            >
                              Restricted
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      <UserAuthSqlMismatchPanel
        report={mismatchReport}
        loading={loading}
        onRefresh={fetchUsersAndDiagnostics}
      />
      <RBACDiagnosticView />
      <FirebaseAuthUsersTable />
    </div>
  );
};
