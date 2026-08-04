import React, { useState, useEffect } from 'react';
import { Shield, Clock, AlertTriangle } from 'lucide-react';
import { useProfile } from '@/contexts/useProfile';
import { auth } from '@/lib/firebase';

export const FirebaseAuthUsersTable: React.FC = () => {
  const [authUsers, setAuthUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  const { profile } = useProfile();

  const fetchAuthUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Not authenticated");
      const token = await user.getIdToken();
      
      const res = await fetch('/api/admin/firebase-auth-users', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to fetch");
      }
      setAuthUsers(data.users || []);
    } catch (e: any) {
      console.error('Failed to fetch auth users', e);
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (profile?.role === 'super_admin') {
      fetchAuthUsers();
    }
  }, [profile?.role]);

  if (profile?.role !== 'super_admin') return null;

  return (
    <div className="p-5 rounded-xl bg-white dark:bg-zinc-950 border border-surface-200 dark:border-zinc-900 shadow-md overflow-hidden mt-6">
      <div className="flex items-center justify-between pb-4 border-b border-surface-200 dark:border-zinc-900 mb-4">
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-indigo-500" />
          <h3 className="font-semibold text-surface-900 dark:text-white">Active Firebase Auth Contexts</h3>
        </div>
        <button 
          onClick={fetchAuthUsers}
          className="text-xs px-3 py-1.5 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-400 font-semibold rounded-md hover:bg-indigo-100 border border-indigo-200 dark:border-indigo-800/50"
        >
          Refresh Auth Store
        </button>
      </div>

      {error ? (
        <div className="p-4 bg-red-50 text-red-700 text-xs rounded-lg flex items-center gap-2 border border-red-200">
          <AlertTriangle className="w-4 h-4" />
          {error}
        </div>
      ) : loading ? (
        <div className="py-8 text-center text-surface-400 text-xs">
          Querying Firebase Authentication Engine...
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-surface-700 dark:text-zinc-400">
            <thead className="bg-surface-50 dark:bg-zinc-900/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-surface-150 dark:border-zinc-900">
              <tr>
                <th className="py-3 px-4">UID / Email</th>
                <th className="py-3 px-4">Status & Login</th>
                <th className="py-3 px-4">Context Role</th>
                <th className="py-3 px-4">Context Tenant</th>
                <th className="py-3 px-4 text-right">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-150 dark:divide-zinc-900">
              {authUsers.map(user => (
                <tr key={user.uid} className="hover:bg-surface-50 dark:hover:bg-zinc-900/10 transition-colors">
                  <td className="py-3 px-4">
                    <div className="flex flex-col min-w-0">
                      <span className="font-mono font-bold text-surface-900 dark:text-white text-[11px]">{user.uid}</span>
                      <span className="text-[10px] text-surface-500 mt-0.5">{user.email}</span>
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex flex-col gap-1 text-[10px]">
                      <span className={`inline-flex items-center gap-1 w-max px-2 py-0.5 rounded-sm font-bold tracking-wide uppercase border ${user.disabled ? 'bg-red-50 text-red-700 border-red-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                        {user.disabled ? 'Disabled' : 'Active'}
                      </span>
                      <span className="text-surface-400 flex items-center gap-1 mt-0.5">
                        <Clock className="w-3 h-3" />
                        {user.lastSignInTime ? new Date(user.lastSignInTime).toLocaleDateString() : 'Never'}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 bg-surface-100 dark:bg-zinc-800 border border-surface-200 dark:border-zinc-700 rounded text-[10px] font-mono font-bold text-surface-700 dark:text-zinc-300">
                      {user.customClaims?.role || 'user'}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    {user.customClaims?.tenantId ? (
                      <span className="px-2 py-0.5 bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800/50 rounded text-[10px] font-mono font-bold">
                        {user.customClaims.tenantId}
                      </span>
                    ) : (
                      <span className="text-surface-400 text-[10px] italic">Global / None</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right text-[10px] text-surface-500 font-mono">
                    {user.creationTime ? new Date(user.creationTime).toLocaleDateString() : 'Unknown'}
                  </td>
                </tr>
              ))}
              {authUsers.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-surface-400 text-xs">
                    No active auth profiles found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
