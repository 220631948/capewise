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
      <div className="bg-white dark:bg-zinc-950 rounded-2xl shadow-xl w-full max-w-md border border-surface-200 dark:border-zinc-800 overflow-hidden font-sans">
        <div className="flex justify-between items-center px-5 py-4 border-b border-surface-150 dark:border-zinc-800">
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
            <label className="block text-xs font-semibold text-surface-700 dark:text-zinc-300 mb-1">Full Name</label>
            <input 
              type="text" 
              value={displayName}
              onChange={e => setDisplayName(e.target.value)}
              placeholder="e.g. Jane Doe"
              className="w-full px-3 py-2 bg-surface-50 dark:bg-zinc-900 border border-surface-200 dark:border-zinc-800 rounded-lg text-sm text-surface-900 dark:text-white outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-surface-700 dark:text-zinc-300 mb-1">Email Address</label>
            <input 
              type="email" 
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="e.g. user@domain.gov.za"
              className="w-full px-3 py-2 bg-surface-50 dark:bg-zinc-900 border border-surface-200 dark:border-zinc-800 rounded-lg text-sm text-surface-900 dark:text-white outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-surface-700 dark:text-zinc-300 mb-1">Temporary Password</label>
            <div className="relative">
              <input 
                type="password" 
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Required for local login"
                className="w-full px-3 py-2 pl-9 bg-surface-50 dark:bg-zinc-900 border border-surface-200 dark:border-zinc-800 rounded-lg text-sm text-surface-900 dark:text-white outline-none focus:border-emerald-500"
              />
              <Key className="w-4 h-4 text-surface-400 absolute left-3 top-2.5" />
            </div>
          </div>

          {isSuperAdmin && !fixedTenantId && (
            <div>
              <label className="block text-xs font-semibold text-surface-700 dark:text-zinc-300 mb-1">Assign to Tenant (ID)</label>
              <input 
                type="text" 
                value={tenantId}
                onChange={e => setTenantId(e.target.value)}
                placeholder="tenant_coct_statutory"
                className="w-full px-3 py-2 bg-surface-50 dark:bg-zinc-900 border border-surface-200 dark:border-zinc-800 rounded-lg text-sm text-surface-900 dark:text-white outline-none focus:border-emerald-500 font-mono text-xs"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-surface-700 dark:text-zinc-300 mb-1">Role</label>
            <select 
              value={role}
              onChange={e => setRole(e.target.value)}
              className="w-full px-3 py-2 bg-surface-50 dark:bg-zinc-900 border border-surface-200 dark:border-zinc-800 rounded-lg text-sm text-surface-900 dark:text-white outline-none focus:border-emerald-500"
            >
              <option value="standard_user">Standard User (Analyst)</option>
              <option value="tenant_admin">Tenant Admin (Lead)</option>
              {isSuperAdmin && <option value="super_admin">Super Admin (Platform Level)</option>}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-surface-150 dark:border-zinc-800 mt-2">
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
