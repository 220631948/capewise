import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { useProfile } from '@/contexts/useProfile';
import { useAuth } from '@/contexts/AuthContext';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs } from 'firebase/firestore';
import { Search, Play, Building, Mail, RefreshCw, AlertTriangle, ShieldCheck, CheckCircle2, ShieldAlert } from 'lucide-react';
import { RBACDiagnosticView } from '@/components/admin/RBACDiagnosticView';
import { FirebaseAuthUsersTable } from '@/components/admin/FirebaseAuthUsersTable';
import { UserAuthSqlMismatchPanel, MismatchReportResponse } from '@/components/admin/UserAuthSqlMismatchPanel';

export const SuperAdminUsersPage: React.FC = () => {
  const navigate = useNavigate();
  const { impersonateUser, isImpersonating } = useImpersonation();
  const { profile } = useProfile();
  const { isSuperAdmin } = useAuth();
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
      // 1. Fetch Firestore user profiles
      const snap = await getDocs(collection(db, 'user_profiles'));
      const items = snap.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setUsers(items);

      // 2. Fetch diagnostic mismatch report
      const currentUser = auth.currentUser;
      if (currentUser) {
        const idToken = await currentUser.getIdToken();
        const res = await fetch('/api/admin/user-mismatch-report', {
          headers: { 'Authorization': `Bearer ${idToken}` }
        });
        if (res.ok) {
          const reportData = await res.json();
          setMismatchReport(reportData);
        }
      }
    } catch (err: any) {
      console.warn("Failed to fetch user directory or diagnostics:", err);
    } finally {
      setLoading(false);
    }
  };

  const handleSyncUserRole = async (targetUid: string) => {
    setSyncingUid(targetUid);
    setSyncMessage(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) throw new Error("Authentication required");
      const idToken = await currentUser.getIdToken();

      const res = await fetch('/api/admin/sync-user-roles', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${idToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ targetUid })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to sync roles');

      setSyncMessage(data.message || `Successfully synced role for user ${targetUid}`);
      await fetchUsersAndDiagnostics();
    } catch (err: any) {
      alert(`Role sync error: ${err.message}`);
    } finally {
      setSyncingUid(null);
    }
  };

  const handleSyncAllUserRoles = async () => {
    setSyncingAll(true);
    setSyncMessage(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) throw new Error("Authentication required");
      const idToken = await currentUser.getIdToken();

      const res = await fetch('/api/admin/sync-user-roles', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${idToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({})
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to sync all user roles');

      setSyncMessage(data.message || 'Successfully synchronized all user roles across Auth, SQL, and Firestore.');
      await fetchUsersAndDiagnostics();
    } catch (err: any) {
      alert(`Sync error: ${err.message}`);
    } finally {
      setSyncingAll(false);
    }
  };

  const startImpersonating = async (targetUid: string, targetEmail: string) => {
    if (isImpersonating) {
      alert("You are already impersonating a user. Stop current impersonation first.");
      return;
    }
    setImpingUid(targetUid);
    try {
      await impersonateUser(targetUid);
      navigate('/app/tenant-dashboard');
    } catch (err: any) {
      alert(`Could not impersonate ${targetEmail}: ` + err.message);
    } finally {
      setImpingUid(null);
    }
  };

  useEffect(() => {
    fetchUsersAndDiagnostics();
  }, []);

  const filteredUsers = users.filter(u => 
    u.fullName?.toLowerCase().includes(search.toLowerCase()) ||
    u.email?.toLowerCase().includes(search.toLowerCase()) ||
    u.role?.toLowerCase().includes(search.toLowerCase()) ||
    u.tenantName?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div id="superadmin-users-page-container" className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-white font-display">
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
            className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg cursor-pointer flex items-center gap-1.5 text-xs font-bold shadow-xs transition-all disabled:opacity-50"
            title="Sync all roles between Firebase Auth, SQL database, and Firestore"
          >
            <ShieldCheck className={`w-4 h-4 ${syncingAll ? 'animate-spin' : ''}`} />
            <span>{syncingAll ? 'Syncing All Roles...' : 'Sync All Roles'}</span>
          </button>

          <button
            onClick={fetchUsersAndDiagnostics}
            disabled={loading}
            className="p-2 bg-white dark:bg-zinc-900 border border-surface-200 dark:border-zinc-800 text-surface-600 dark:text-zinc-400 hover:text-surface-900 dark:hover:text-white rounded-lg cursor-pointer flex items-center gap-1.5 text-xs font-semibold shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Sync Profiles</span>
          </button>
        </div>
      </div>

      {syncMessage && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-300 text-xs rounded-lg flex items-center justify-between">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{syncMessage}</span>
          </div>
          <button onClick={() => setSyncMessage(null)} className="text-xs text-emerald-600 hover:underline">Dismiss</button>
        </div>
      )}

      {/* Control Panel */}
      <div className="flex max-w-md items-center gap-2 px-3 py-2 rounded-lg bg-white dark:bg-zinc-950 border border-surface-200 dark:border-zinc-900 focus-within:border-emerald-500 shadow-xs transition-all">
        <Search className="w-4 h-4 text-surface-400 dark:text-zinc-500 shrink-0" />
        <input
          type="text"
          placeholder="Filter platform users by name, email, tenant, or role..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="bg-transparent border-0 text-surface-900 dark:text-white outline-none placeholder-surface-400 dark:placeholder-zinc-600 text-xs flex-1"
        />
      </div>

      {/* Users table */}
      <div className="p-5 rounded-xl bg-white dark:bg-zinc-950 border border-surface-200 dark:border-zinc-900 shadow-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-surface-700 dark:text-zinc-400">
            <thead className="bg-surface-50 dark:bg-zinc-900/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-surface-150 dark:border-zinc-900">
              <tr>
                <th className="py-3 px-4">User Details</th>
                <th className="py-3 px-4">Organization / Tenant</th>
                <th className="py-3 px-4">Role & Identity Integrity</th>
                <th className="py-3 px-4 text-right">Administrative Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-150 dark:divide-zinc-900">
              {loading ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-surface-400">
                    Pulling user directory and running role integrity checks...
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-surface-400">
                    No users match search filters
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => {
                  const isSelf = user.id === profile?.uid;
                  const isImpEligible = user.role === 'tenant_admin' || user.role === 'admin' || user.role === 'super_admin';

                  // Cross-reference with mismatch report & Auth users
                  const authUserMatch = mismatchReport?.authUsers?.find(a => 
                    a.uid === user.id || (a.email && user.email && a.email.toLowerCase() === user.email.toLowerCase())
                  );
                  const sqlUserMatch = mismatchReport?.sqlUsers?.find(s => 
                    s.uid === user.id || (s.email && user.email && s.email.toLowerCase() === user.email.toLowerCase())
                  );
                  const specificMismatches = mismatchReport?.mismatches?.filter(m => 
                    m.targetUidOrId === user.id || (m.email && user.email && m.email.toLowerCase() === user.email.toLowerCase())
                  ) || [];

                  const authRole = authUserMatch?.role;
                  const firestoreRole = user.role;
                  const missingInSql = mismatchReport?.summary?.sqlActive && !sqlUserMatch;
                  const missingInAuth = !authUserMatch;
                  const roleMismatch = authRole && firestoreRole && authRole !== firestoreRole;

                  const hasInconsistency = roleMismatch || missingInSql || missingInAuth || specificMismatches.length > 0;

                  return (
                    <tr 
                      key={user.id} 
                      className={`transition-colors ${
                        hasInconsistency 
                          ? 'bg-amber-500/5 dark:bg-amber-500/10 hover:bg-amber-500/10 border-l-4 border-l-amber-500' 
                          : 'hover:bg-surface-50 dark:hover:bg-zinc-900/10'
                      }`}
                    >
                      <td className="py-4 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-8 h-8 rounded-full border flex items-center justify-center font-bold shrink-0 uppercase text-xs ${
                            hasInconsistency
                              ? 'bg-amber-100 dark:bg-amber-900/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                              : 'bg-surface-50 dark:bg-zinc-900 border-surface-200 dark:border-zinc-800 text-surface-605 dark:text-zinc-400'
                          }`}>
                            {user.fullName?.charAt(0) || user.email?.charAt(0) || 'U'}
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="font-semibold text-surface-900 dark:text-white truncate text-xs flex items-center gap-1.5">
                              {user.fullName}
                              {hasInconsistency && (
                                <span title="Role or identity mismatch detected across stores">
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                </span>
                              )}
                            </span>
                            <span className="text-[10px] text-surface-400 dark:text-zinc-500 lowercase font-mono mt-0.5 truncate flex items-center gap-1">
                              <Mail className="w-3 h-3 shrink-0" />
                              {user.email}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-4 px-4 text-surface-700 dark:text-zinc-300">
                        <div className="flex items-center gap-1.5">
                          <Building className="w-3.5 h-3.5 text-surface-400 dark:text-zinc-650 shrink-0" />
                          <span className="font-medium text-xs truncate max-w-[200px]" title={user.tenantName || user.tenantId}>
                            {user.tenantName || user.tenantId || 'Standalone Workspace'}
                          </span>
                        </div>
                      </td>
                      <td className="py-4 px-4">
                        <div className="flex flex-col gap-1 items-start">
                          <span className={`px-2 py-0.5 rounded text-[9px] font-mono tracking-wide font-bold inline-block border ${
                            user.role === 'super_admin'
                              ? "bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-100 dark:border-rose-500/20"
                              : user.role === 'tenant_admin'
                              ? "bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-100 dark:border-amber-500/20"
                              : "bg-cyan-50 dark:bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border-cyan-100 dark:border-cyan-500/20"
                          }`}>
                            {user.role?.toUpperCase()}
                          </span>

                          {/* Role status indicator badges */}
                          {hasInconsistency ? (
                            <div className="flex flex-col gap-0.5 text-[9px] font-mono">
                              {roleMismatch && (
                                <span className="text-amber-700 dark:text-amber-400 font-bold flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3 shrink-0 text-amber-500" />
                                  Role Mismatch: Auth({authRole}) vs Firestore({firestoreRole})
                                </span>
                              )}
                              {missingInSql && (
                                <span className="text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-1">
                                  <ShieldAlert className="w-3 h-3 shrink-0" />
                                  Missing in SQL user table
                                </span>
                              )}
                              {missingInAuth && (
                                <span className="text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-1">
                                  <ShieldAlert className="w-3 h-3 shrink-0" />
                                  Missing in Firebase Auth
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-[9px] text-emerald-600 dark:text-emerald-400 font-mono font-medium flex items-center gap-1">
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
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-bold rounded-md cursor-pointer transition-all border ${
                              hasInconsistency
                                ? 'bg-amber-500 hover:bg-amber-600 text-white border-amber-600 shadow-xs'
                                : 'bg-surface-50 dark:bg-zinc-900 hover:bg-surface-100 dark:hover:bg-zinc-800 text-surface-700 dark:text-zinc-300 border-surface-200 dark:border-zinc-800'
                            }`}
                            title="Synchronize user roles and identity between Auth custom claims, SQL users, and Firestore"
                          >
                            <ShieldCheck className={`w-3 h-3 ${syncingUid === user.id ? 'animate-spin' : ''}`} />
                            <span>{syncingUid === user.id ? 'Syncing...' : 'Sync Roles'}</span>
                          </button>

                          {/* Impersonate Button */}
                          {isSelf ? (
                            <span className="text-[10px] text-surface-400 dark:text-zinc-650 font-mono">Self</span>
                          ) : isImpEligible ? (
                            <button
                              onClick={() => startImpersonating(user.id, user.email)}
                              disabled={impingUid === user.id}
                              className="inline-flex items-center gap-1.5 px-3 py-1 bg-white dark:bg-zinc-900 border border-surface-200 dark:border-zinc-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-600 dark:hover:text-emerald-400 hover:border-emerald-250 dark:hover:border-emerald-900/60 text-[11px] font-semibold text-surface-700 dark:text-zinc-300 rounded-lg cursor-pointer transition-all disabled:opacity-40 shadow-xs"
                            >
                              <Play className="w-3 h-3 fill-current shrink-0" />
                              <span>{impingUid === user.id ? 'Loading...' : 'Impersonate'}</span>
                            </button>
                          ) : (
                            <span className="text-[10px] text-surface-400 dark:text-zinc-650" title="SuperAdmins can impersonate Tenant Admins cleanly">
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
      <UserAuthSqlMismatchPanel />
      <RBACDiagnosticView />
      <FirebaseAuthUsersTable />
    </div>
  );
};

