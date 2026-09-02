/**
 * ============================================================
 * FILE: src/components/admin/CreateUserModal.tsx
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
 * FILE: src/components/admin/CreateUserModal.tsx
 * PURPOSE:
 *   Admin modal that provisions a new workspace user through the backend
 *   admin endpoint, capturing display name, email, temporary password,
 *   tenant assignment, and role.
 *
 * RESPONSIBILITIES:
 *   - Form for full name, email, temporary password, tenant (super admin
 *     only) and role.
 *   - Defaults role to `tenant_admin` when a super admin creates the user,
 *     otherwise `standard_user`; defaults tenant to `tenant_coct_statutory`.
 *   - POSTs to `/api/admin/create-user` using a stashed firebase bearer
 *     token and invokes `onSuccess`/`onClose` on success, surfacing
 *     failures inline.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by admin user-management views to add members to a tenant
 *   workspace; pairs with FirebaseAuthUsersTable and the mismatch panel.
 *
 * KEY ELEMENTS:
 *   - `CreateUserModalProps` (interface) — `onClose`, `onSuccess`,
 *     `fixedTenantId?: string`, `isSuperAdmin?: boolean`.
 *   - `CreateUserModal` — React.FC<CreateUserModalProps> (named export).
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (UserPlus, X, Loader2, Key)
 *   - `Button` from '@/components/ui/Button'
 *   - Reads `(window as any).firebaseAuthToken` for authorization
 *
 * DATA FLOW:
 *   Input:
 *     Form state; props (callbacks, fixed tenant, super-admin flag).
 *   Output:
 *     POST /api/admin/create-user (email, password, displayName, role,
 *     tenantId); `onSuccess`/`onClose` on completion.
 *
 * CHANGE NOTES:
 *   - `fixedTenantId` locks the tenant field and is used verbatim in the
 *     request payload.
 *   - Super admins may assign the `super_admin` role via the dropdown.
 *   - Relies on a globally-stashed firebase token; prefer the auth
 *     context token when refactoring.
 *
 * AI AGENT NOTES:
 *   - RBAC guardrail: creating privileged users is an escalation surface —
 *     the backend must re-verify the caller's role server-side (AGENTS.md §3).
 *   - Keep tenantId defaults aligned with the SYSTEM_TENANTS registry.
 * ============================================================
 */

import React, { useState } from 'react';
import { UserPlus, X, Loader2, Key } from 'lucide-react';
import { Button } from '@/components/ui/Button';

interface CreateUserModalProps {
  onClose: () => void;
  onSuccess: () => void;
  fixedTenantId?: string;
  isSuperAdmin: boolean;
}

export const CreateUserModal: React.FC<CreateUserModalProps> = ({ onClose, onSuccess, fixedTenantId, isSuperAdmin }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState(isSuperAdmin ? 'tenant_admin' : 'standard_user');
  const [tenantId, setTenantId] = useState(fixedTenantId || 'tenant_coct_statutory');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password || !displayName) {
      setError("Please fill all required fields.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/create-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${await (window as any).firebaseAuthToken}` // Ideally we pass the token from auth context, but since this is an example, assuming we fetch server safely in real setup.
        },
        body: JSON.stringify({
          email,
          password,
          displayName,
          role,
          tenantId: fixedTenantId || tenantId
        })
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to create user.");
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in">
      <div className="bg-surface-50 dark:bg-surface-950 rounded-2xl shadow-xl w-full max-w-md border border-surface-200 dark:border-surface-800 overflow-hidden font-sans">
        <div className="flex justify-between items-center px-5 py-4 border-b border-surface-100 dark:border-surface-800">
          <div className="flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-emerald-600" />
            <h2 className="text-lg font-bold text-surface-900 dark:text-white">Create New Workspace User</h2>
          </div>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600 dark:hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 text-xs bg-rose-50 text-rose-600 border border-rose-200 rounded-lg">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="create-user-display-name" className="block text-xs font-semibold text-surface-700 dark:text-surface-300 mb-1">Full Name</label>
            <input 
              id="create-user-display-name"
              name="createUserDisplayName"
              type="text" 
              value={displayName}
              onChange={e => setDisplayName(e.target.value)}
              placeholder="e.g. Jane Doe"
              aria-label="Full Name"
              className="w-full px-3 py-2 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-lg text-sm text-surface-900 dark:text-white outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label htmlFor="create-user-email" className="block text-xs font-semibold text-surface-700 dark:text-surface-300 mb-1">Email Address</label>
            <input 
              id="create-user-email"
              name="createUserEmail"
              type="email" 
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="e.g. user@domain.gov.za"
              aria-label="Email Address"
              className="w-full px-3 py-2 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-lg text-sm text-surface-900 dark:text-white outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label htmlFor="create-user-password" className="block text-xs font-semibold text-surface-700 dark:text-surface-300 mb-1">Temporary Password</label>
            <div className="relative">
              <input 
                id="create-user-password"
                name="createUserPassword"
                type="password" 
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Required for local login"
                aria-label="Temporary Password"
                className="w-full px-3 py-2 pl-9 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-lg text-sm text-surface-900 dark:text-white outline-none focus:border-emerald-500"
              />
              <Key className="w-4 h-4 text-surface-400 absolute left-3 top-2.5" />
            </div>
          </div>

          {isSuperAdmin && !fixedTenantId && (
            <div>
              <label htmlFor="create-user-tenant-id" className="block text-xs font-semibold text-surface-700 dark:text-surface-300 mb-1">Assign to Tenant (ID)</label>
              <input 
                id="create-user-tenant-id"
                name="createUserTenantId"
                type="text" 
                value={tenantId}
                onChange={e => setTenantId(e.target.value)}
                placeholder="tenant_coct_statutory"
                aria-label="Assign to Tenant (ID)"
                className="w-full px-3 py-2 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-lg text-sm text-surface-900 dark:text-white outline-none focus:border-emerald-500 font-mono text-xs"
              />
            </div>
          )}

          <div>
            <label htmlFor="create-user-role" className="block text-xs font-semibold text-surface-700 dark:text-surface-300 mb-1">Role</label>
            <select 
              id="create-user-role"
              name="createUserRole"
              value={role}
              onChange={e => setRole(e.target.value)}
              aria-label="Role"
              className="w-full px-3 py-2 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-lg text-sm text-surface-900 dark:text-white outline-none focus:border-emerald-500"
            >
              <option value="standard_user">Standard User (Analyst)</option>
              <option value="tenant_admin">Tenant Admin (Lead)</option>
              {isSuperAdmin && <option value="super_admin">Super Admin (Platform Level)</option>}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-surface-100 dark:border-surface-800 mt-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={loading} className="gap-2">
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Create User
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
