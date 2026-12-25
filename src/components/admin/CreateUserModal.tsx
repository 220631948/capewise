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
 *   - 2026-09-07: Fixed dark mode surface tokens so modal, inputs, and text
 *     adapt cleanly without inverted white backgrounds.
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
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';

interface CreateUserModalProps {
  onClose: () => void;
  onSuccess: () => void;
  fixedTenantId?: string;
  isSuperAdmin: boolean;
}

export const CreateUserModal: React.FC<CreateUserModalProps> = ({
  onClose,
  onSuccess,
  fixedTenantId,
  isSuperAdmin,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState(isSuperAdmin ? 'tenant_admin' : 'standard_user');
  const [tenantId, setTenantId] = useState(fixedTenantId || 'tenant_coct_statutory');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!email || !password || !displayName) {
      setError('Please fill all required fields.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/create-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${await (window as any).firebaseAuthToken}`, // Ideally we pass the token from auth context, but since this is an example, assuming we fetch server safely in real setup.
        },
        body: JSON.stringify({
          email,
          password,
          displayName,
          role,
          tenantId: fixedTenantId || tenantId,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to create user.');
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
    <Dialog
      open={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        size="md"
        hideCloseButton
        className="bg-surface-50 rounded-2xl shadow-xl border-surface-200 overflow-hidden font-sans p-0 gap-0"
      >
        <div className="flex justify-between items-center px-5 py-4 border-b border-surface-200">
          <div className="flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-state-success" />
            <DialogTitle className="text-lg font-bold text-surface-900">
              Create New Workspace User
            </DialogTitle>
            <DialogDescription className="sr-only">
              Create a new user account and assign a workspace role.
            </DialogDescription>
          </div>
          <button
            onClick={onClose}
            aria-label="Close dialog"
            className="text-surface-400 hover:text-surface-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && <InlineAlert variant="error">{error}</InlineAlert>}

          <div>
            <label
              htmlFor="create-user-display-name"
              className="block text-xs font-semibold text-surface-700 mb-1"
            >
              Full Name
            </label>
            <input
              id="create-user-display-name"
              name="createUserDisplayName"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Jane Doe"
              aria-label="Full Name"
              className="w-full px-3 py-2 bg-surface-100 border border-surface-200 rounded-lg text-sm text-surface-900 outline-none focus:border-state-success"
            />
          </div>

          <div>
            <label
              htmlFor="create-user-email"
              className="block text-xs font-semibold text-surface-700 mb-1"
            >
              Email Address
            </label>
            <input
              id="create-user-email"
              name="createUserEmail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. user@domain.gov.za"
              aria-label="Email Address"
              className="w-full px-3 py-2 bg-surface-100 border border-surface-200 rounded-lg text-sm text-surface-900 outline-none focus:border-state-success"
            />
          </div>

          <div>
            <label
              htmlFor="create-user-password"
              className="block text-xs font-semibold text-surface-700 mb-1"
            >
              Temporary Password
            </label>
            <div className="relative">
              <input
                id="create-user-password"
                name="createUserPassword"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Required for local login"
                aria-label="Temporary Password"
                className="w-full px-3 py-2 pl-9 bg-surface-100 border border-surface-200 rounded-lg text-sm text-surface-900 outline-none focus:border-state-success"
              />
              <Key className="w-4 h-4 text-surface-400 absolute left-3 top-2.5" />
            </div>
          </div>

          {isSuperAdmin && !fixedTenantId && (
            <div>
              <label
                htmlFor="create-user-tenant-id"
                className="block text-xs font-semibold text-surface-700 mb-1"
              >
                Assign to Tenant (ID)
              </label>
              <input
                id="create-user-tenant-id"
                name="createUserTenantId"
                type="text"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                placeholder="tenant_coct_statutory"
                aria-label="Assign to Tenant (ID)"
                className="w-full px-3 py-2 bg-surface-100 border border-surface-200 rounded-lg text-sm text-surface-900 outline-none focus:border-state-success font-mono text-xs"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="create-user-role"
              className="block text-xs font-semibold text-surface-700 mb-1"
            >
              Role
            </label>
            <select
              id="create-user-role"
              name="createUserRole"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              aria-label="Role"
              className="w-full px-3 py-2 bg-surface-100 border border-surface-200 rounded-lg text-sm text-surface-900 outline-none focus:border-state-success"
            >
              <option value="standard_user">Standard User (Analyst)</option>
              <option value="tenant_admin">Tenant Admin (Lead)</option>
              {isSuperAdmin && <option value="super_admin">Super Admin (Platform Level)</option>}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-surface-200 mt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="gap-2">
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Create User
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
