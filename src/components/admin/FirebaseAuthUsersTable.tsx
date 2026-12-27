/**
 * ============================================================
 * FILE: src/components/admin/FirebaseAuthUsersTable.tsx
 * PURPOSE:
 *   Super-admin-only table listing Firebase Auth user records with their
 *   custom claims (role/tenant), disabled status, and creation metadata,
 *   backed by the admin API.
 *
 * RESPONSIBILITIES:
 *   - Fetches `/api/admin/firebase-auth-users` using the current user's
 *     token, but only when `profile?.role === 'super_admin'`.
 *   - Renders a table of UIDs, emails, disabled status, custom-claim
 *     role/tenant, and created timestamps.
 *   - Returns null (renders nothing) for non-super-admin viewers.
 *
 * ARCHITECTURE ROLE:
 *   Consumed on admin identity/RBAC pages alongside RBACDiagnosticView
 *   and UserAuthSqlMismatchPanel to give a raw Auth-side view.
 *
 * KEY ELEMENTS:
 *   - `FirebaseAuthUsersTable` — React.FC (named export).
 *
 * DEPENDENCIES:
 *   - react (useEffect, useState)
 *   - lucide-react (Shield, Clock, AlertTriangle)
 *   - `useProfile` from '@/contexts/useProfile'
 *   - `auth` from '@/lib/firebase'
 *
 * DATA FLOW:
 *   Input:
 *     `profile.role` (guard); `auth.currentUser` token for the request.
 *   Output:
 *     GET /api/admin/firebase-auth-users; rendered table rows.
 *
 * CHANGE NOTES:
 *   - Fetch is keyed on `profile?.role`, re-fetching only on role change.
 *   - Guard returns null before any fetch happens for non-super admins.
 *
 * AI AGENT NOTES:
 *   - RBAC guardrail: this panel must only render/fetch for `super_admin`;
 *     the API must enforce the same check server-side (AGENTS.md §3).
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { Table, TableHead } from '@/components/ui/Table';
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
    <div className="p-5 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-900 shadow-md overflow-hidden mt-6">
      <div className="flex items-center justify-between pb-4 border-b border-surface-200 dark:border-surface-900 mb-4">
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-primary-500" />
          <h3 className="font-semibold text-surface-900 dark:text-white">Active Firebase Auth Contexts</h3>
        </div>
        <button 
          onClick={fetchAuthUsers}
          className="text-xs px-3 py-1.5 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-400 font-semibold rounded-md hover:bg-primary-100 border border-primary-200 dark:border-primary-800/50"
        >
          Refresh Auth Store
        </button>
      </div>

      {error ? (
        <div className="p-4 bg-state-error-bg text-state-error text-xs rounded-lg flex items-center gap-2 border border-state-error-border">
          <AlertTriangle className="w-4 h-4" />
          {error}
        </div>
      ) : loading ? (
        <div className="py-8 text-center text-fg-secondary text-xs">
          Querying Firebase Authentication Engine...
        </div>
      ) : (
        <Table
          caption="Authentication user accounts"
          className="w-full text-left text-xs text-surface-700 dark:text-surface-400"
        >
          <thead className="bg-surface-50 dark:bg-surface-900/40 text-[10px] font-mono text-fg-secondary uppercase tracking-wider border-b border-surface-100 dark:border-surface-900">
            <tr>
              <TableHead className="h-auto py-3 px-4 font-bold text-inherit">UID / Email</TableHead>
              <TableHead className="h-auto py-3 px-4 font-bold text-inherit">Status & Login</TableHead>
              <TableHead className="h-auto py-3 px-4 font-bold text-inherit">Context Role</TableHead>
              <TableHead className="h-auto py-3 px-4 font-bold text-inherit">Context Tenant</TableHead>
              <TableHead className="h-auto py-3 px-4 font-bold text-inherit text-right">Created</TableHead>
            </tr>
          </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-900">
              {authUsers.map(user => (
                <tr key={user.uid} className="hover:bg-surface-50 dark:hover:bg-surface-900/10 transition-colors">
                  <td className="py-3 px-4">
                    <div className="flex flex-col min-w-0">
                      <span className="font-mono font-bold text-surface-900 dark:text-white text-[11px]">{user.uid}</span>
                      <span className="text-[10px] text-fg-secondary mt-0.5">{user.email}</span>
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex flex-col gap-1 text-[10px]">
                      <span className={`inline-flex items-center gap-1 w-max px-2 py-0.5 rounded-sm font-bold tracking-wide uppercase border ${user.disabled ? 'bg-state-error-bg text-state-error border-state-error-border' : 'bg-state-success-bg text-state-success border-state-success-border'}`}>
                        {user.disabled ? 'Disabled' : 'Active'}
                      </span>
                      <span className="text-fg-secondary flex items-center gap-1 mt-0.5">
                        <Clock className="w-3 h-3" />
                        {user.lastSignInTime ? new Date(user.lastSignInTime).toLocaleDateString() : 'Never'}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded text-[10px] font-mono font-bold text-surface-700 dark:text-surface-300">
                      {user.customClaims?.role || 'user'}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    {user.customClaims?.tenantId ? (
                      <span className="px-2 py-0.5 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-400 border border-primary-200 dark:border-primary-800/50 rounded text-[10px] font-mono font-bold">
                        {user.customClaims.tenantId}
                      </span>
                    ) : (
                      <span className="text-fg-secondary text-[10px] italic">Global / None</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right text-[10px] text-fg-secondary font-mono">
                    {user.creationTime ? new Date(user.creationTime).toLocaleDateString() : 'Unknown'}
                  </td>
                </tr>
              ))}
              {authUsers.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-fg-secondary text-xs">
                    No active auth profiles found.
                  </td>
                </tr>
              )}
            </tbody>
          </Table>
      )}
    </div>
  );
};
