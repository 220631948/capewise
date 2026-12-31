/**
 * ============================================================
 * FILE: src/components/admin/TenantInviteManager.tsx
 * PURPOSE:
 *   Administrative panel for minting, listing, and revoking organization
 *   invitation codes (FEAT-ADM-002 / PBI-019 / SEC-002).
 *
 * RESPONSIBILITIES:
 *   - Render invite generation form with seat quotas, role selection,
 *     and optional email lock.
 *   - Display tabular list of active and revoked invites with usage counts.
 *   - Provide one-click clipboard copy of invite codes.
 *   - Support instant revocation of unused invitations.
 *
 * ARCHITECTURE ROLE:
 *   Admin UI component mounted in TenantUsersPage and administrative views.
 *
 * KEY ELEMENTS:
 *   - TenantInviteManager — React.FC (named and default export)
 *   - data-testid="create-invite-form"
 *   - data-testid="invite-list-table"
 *   - data-testid="revoke-invite-btn"
 *   - data-testid="invite-code-display"
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/lib/firebase (auth)
 *   - @/contexts/useProfile
 *   - @/components/ui/Button
 *   - @/components/ui/useToast
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Aligned role selector with canonical and workspace custom roles
 *     via getTenantRoles and surfaced customRoleName in the invitations table.
 *   - 2026-11-29 Wave 3 token sweep (case 2): the four form controls and the
 *     invite-table card moved from bg-white to bg-surface-50 to satisfy the
 *     surface token contract. The table card sits on a bg-surface-50 wrapper,
 *     so the card border is now its only light-mode separation from that panel.
 *     Classification artifact: .antigravity/waves/PALETTE-CLASSIFICATION-2026-11-29.md
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { 
  UserPlus, 
  Copy, 
  Check, 
  Trash2, 
  RefreshCw, 
  Mail, 
  Users, 
  Key
} from 'lucide-react';
import { auth } from '@/lib/firebase';
import { useProfile } from '@/contexts/useProfile';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import { buildCanonicalSystemTenantRoles, getTenantRoles, type TenantRole } from '@/lib/tenancy';

export interface TenantInviteItem {
  code: string;
  tenantId: string;
  tenantName: string;
  role: 'standard_user' | 'tenant_admin' | 'super_admin';
  customRoleId?: string | null;
  customRoleName?: string | null;
  targetEmail?: string | null;
  email?: string | null;
  active: boolean;
  usedCount: number;
  maxUses: number;
  claimedBy?: string[];
  createdAt: string;
  expiresAt: string;
  revokedAt?: string | null;
}

export interface TenantInviteManagerProps {
  loadRoles?: (tenantId: string) => Promise<TenantRole[]>;
}

export const TenantInviteManager: React.FC<TenantInviteManagerProps> = ({
  loadRoles = getTenantRoles,
}) => {
  const { profile, isSuperAdmin } = useProfile();
  const { toast } = useToast();

  const [invites, setInvites] = useState<TenantInviteItem[]>([]);
  const [availableRoles, setAvailableRoles] = useState<TenantRole[]>(() => buildCanonicalSystemTenantRoles());
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [revokingCode, setRevokingCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Create form state
  const [role, setRole] = useState<string>('standard_user');
  const [maxUses, setMaxUses] = useState(1);
  const [expiresInHours, setExpiresInHours] = useState(72);
  const [targetEmail, setTargetEmail] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [targetTenantId, setTargetTenantId] = useState('');

  const effectiveRoleTenantId = (isSuperAdmin && targetTenantId.trim()) || profile?.tenantId || '';

  useEffect(() => {
    let active = true;
    async function fetchAvailableRoles() {
      if (!effectiveRoleTenantId || (loadRoles === getTenantRoles && !auth.currentUser)) {
        if (active) setAvailableRoles(buildCanonicalSystemTenantRoles());
        return;
      }
      try {
        const fetched = await loadRoles(effectiveRoleTenantId);
        if (active) {
          setAvailableRoles(fetched);
        }
      } catch {
        if (active) {
          setAvailableRoles(buildCanonicalSystemTenantRoles());
        }
      }
    }
    fetchAvailableRoles();
    return () => {
      active = false;
    };
  }, [effectiveRoleTenantId, loadRoles]);

  const eligibleSystemRoles = useMemo(
    () => availableRoles.filter((r) => r.isSystem && (isSuperAdmin || r.id !== 'super_admin')),
    [availableRoles, isSuperAdmin]
  );

  const eligibleCustomRoles = useMemo(
    () => availableRoles.filter((r) => !r.isSystem),
    [availableRoles]
  );

  const fetchInvites = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        setErrorMessage('Authentication token unavailable');
        setInvites([]);
        return;
      }

      const res = await fetch('/api/admin/invites', {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to fetch invites (HTTP ${res.status})`);
      }

      const data = await res.json();
      setInvites(data.invites || []);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '';
      setErrorMessage(message || 'Error fetching invitations');
      toast({
        title: 'Error loading invites',
        description: message || 'Network error fetching invitations',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchInvites();
  }, [fetchInvites]);

  const handleCreateInvite = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Authentication required');

      const payload: Record<string, unknown> = {
        role,
        maxUses: Number(maxUses),
        expiresInHours: Number(expiresInHours),
        targetEmail: targetEmail.trim() ? targetEmail.trim() : undefined,
      };

      if (isSuperAdmin && targetTenantId.trim()) {
        payload.tenantId = targetTenantId.trim();
      }
      if (tenantName.trim()) {
        payload.tenantName = tenantName.trim();
      }

      const res = await fetch('/api/admin/invites', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate invitation code');
      }

      toast({
        title: 'Invitation Code Created',
        description: `Code ${data.invite.code} created successfully for ${data.invite.tenantName}.`,
        variant: 'success'
      });

      // Reset form
      setTargetEmail('');
      setMaxUses(1);
      setRole('standard_user');
      await fetchInvites();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to create invite';
      setErrorMessage(message);
      toast({
        title: 'Invite Creation Failed',
        description: message,
        variant: 'destructive'
      });
    } finally {
      setSubmitting(false);
    }
  };

  const invitesHeadingRef = useRef<HTMLHeadingElement>(null);
  const activeInviteCodes = useMemo(
    () =>
      invites
        .filter((inv) => {
          const isExpired = new Date(inv.expiresAt).getTime() <= Date.now();
          const isRevoked = !!inv.revokedAt;
          const isExhausted = inv.usedCount >= inv.maxUses;
          return inv.active && !isExpired && !isRevoked && !isExhausted;
        })
        .map((inv) => inv.code),
    [invites],
  );
  const { registerItemRef: registerInviteRef, focusAfterDelete: focusAfterInviteRevoke } =
    useListDeletionFocus({
      itemKeys: activeInviteCodes,
      fallbackRef: invitesHeadingRef,
    });

  const handleRevoke = async (code: string) => {
    setRevokingCode(code);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Authentication required');

      const res = await fetch(`/api/admin/invites/${encodeURIComponent(code)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to revoke invite');
      }

      toast({
        title: 'Invitation Revoked',
        description: `Invitation ${code} is now permanently disabled.`,
        variant: 'success'
      });

      focusAfterInviteRevoke(code);
      await fetchInvites();
    } catch (err: unknown) {
      toast({
        title: 'Revocation Failed',
        description: err instanceof Error ? err.message : 'Failed to revoke invite',
        variant: 'destructive'
      });
    } finally {
      setRevokingCode(null);
    }
  };

  const handleCopy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      toast({
        title: 'Code Copied',
        description: `Invite code ${code} copied to clipboard.`,
        variant: 'success'
      });
      setTimeout(() => setCopiedCode(null), 2500);
    } catch {
      toast({
        title: 'Copy Failed',
        description: `Could not copy code automatically. Code is: ${code}`,
        variant: 'destructive'
      });
    }
  };

  return (
    <div id="tenant-invite-manager" className="space-y-6">
      {/* Top Banner / Heading */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-surface-200 pb-4">
        <div>
          <h2 ref={invitesHeadingRef} tabIndex={-1} className="text-xl font-bold text-surface-900 flex items-center gap-2 focus:outline-none">
            <Key className="w-5 h-5 text-primary-600" />
            Tenant Invitations & Multi-Seat Management
          </h2>
          <p className="text-surface-500 text-xs mt-1">
            Mint cryptographic invite tokens, allocate seat quotas, and enforce role ceilings.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={fetchInvites}
          disabled={loading}
          className="flex items-center gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {errorMessage && (
        <InlineAlert variant="error" className="items-center gap-2">
          <span>{errorMessage}</span>
        </InlineAlert>
      )}

      {/* Creation Form Panel */}
      <div className="bg-surface-50 rounded-2xl border border-surface-200 p-5 shadow-sm">
        <h3 className="text-sm font-bold uppercase tracking-wider text-surface-700 flex items-center gap-2 mb-4">
          <UserPlus className="w-4 h-4 text-primary-600" />
          Generate New Organization Invitation
        </h3>
        <form 
          data-testid="create-invite-form"
          onSubmit={handleCreateInvite}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          {/* Role Selection */}
          <div>
            <label htmlFor="invite-role-select" className="block text-xs font-semibold text-surface-600 mb-1">
              Assigned Role
            </label>
            <select
              id="invite-role-select"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full text-xs rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-surface-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              {eligibleSystemRoles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
              {eligibleCustomRoles.length > 0 && (
                <optgroup label="Workspace Custom Roles">
                  {eligibleCustomRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          {/* Seat Quota */}
          <div>
            <label htmlFor="invite-max-uses" className="block text-xs font-semibold text-surface-600 mb-1">
              Max Seat Quota
            </label>
            <input
              id="invite-max-uses"
              type="number"
              min="1"
              max="100"
              value={maxUses}
              onChange={(e) => setMaxUses(Math.max(1, parseInt(e.target.value, 10) || 1))}
              className="w-full text-xs rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-surface-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          {/* Expiration Hours */}
          <div>
            <label htmlFor="invite-expires-in-hours-select" className="block text-xs font-semibold text-surface-600 mb-1">
              Expires In (Hours)
            </label>
            <select
              id="invite-expires-in-hours-select"
              value={expiresInHours}
              onChange={(e) => setExpiresInHours(parseInt(e.target.value, 10))}
              className="w-full text-xs rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-surface-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              <option value="24">24 hours (1 day)</option>
              <option value="72">72 hours (3 days)</option>
              <option value="168">168 hours (7 days)</option>
              <option value="720">720 hours (30 days)</option>
            </select>
          </div>

          {/* Target Email (Optional Lock) */}
          <div>
            <label htmlFor="invite-target-email" className="block text-xs font-semibold text-surface-600 mb-1">
              Target Email Lock (Optional)
            </label>
            <input
              id="invite-target-email"
              type="email"
              autoComplete="off"
              placeholder="analyst@domain.co.za"
              value={targetEmail}
              onChange={(e) => setTargetEmail(e.target.value)}
              className="w-full text-xs rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-surface-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          {/* Super Admin tenant override */}
          {isSuperAdmin && (
            <div className="sm:col-span-2">
              <label htmlFor="invite-target-tenant-id" className="block text-xs font-semibold text-surface-600 mb-1">
                Target Tenant ID (Super Admin Override)
              </label>
              <input
                id="invite-target-tenant-id"
                type="text"
                placeholder="tenant_primary (leave blank for caller's default)"
                value={targetTenantId}
                onChange={(e) => setTargetTenantId(e.target.value)}
                className="w-full text-xs rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-surface-900 focus:outline-none focus:ring-2 focus:ring-primary-500 font-mono"
              />
            </div>
          )}

          <div className="sm:col-span-2 lg:col-span-4 flex justify-end mt-2">
            <Button
              type="submit"
              disabled={submitting}
              className="bg-primary-600 hover:bg-primary-700 text-white font-bold text-xs px-5 py-2.5 rounded-lg flex items-center gap-2"
            >
              <UserPlus className="w-4 h-4" />
              {submitting ? 'Minting Invitation...' : 'Mint Invitation Code'}
            </Button>
          </div>
        </form>
      </div>

      {/* Invites List Table */}
      <div className="bg-surface-50 rounded-2xl border border-surface-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-surface-200 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-2">
            <Users className="w-4 h-4 text-surface-500" />
            Active & Historic Invitations ({invites.length})
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table 
            data-testid="invite-list-table"
            className="w-full text-left border-collapse text-xs"
          >
            <caption className="sr-only">Active and historic organization invitations</caption>
            <thead className="bg-surface-50 border-b border-surface-200 text-surface-500 font-semibold uppercase tracking-wider text-[11px]">
              <tr>
                <th scope="col" className="px-4 py-3">Invite Code</th>
                <th scope="col" className="px-4 py-3">Tenant</th>
                <th scope="col" className="px-4 py-3">Role</th>
                <th scope="col" className="px-4 py-3">Quota</th>
                <th scope="col" className="px-4 py-3">Lock Email</th>
                <th scope="col" className="px-4 py-3">Expires At</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 font-sans">
              {invites.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-fg-secondary text-xs italic">
                    {loading ? 'Loading invitations...' : 'No invitations found for this organization.'}
                  </td>
                </tr>
              ) : (
                invites.map((inv) => {
                  const isExpired = new Date(inv.expiresAt).getTime() <= Date.now();
                  const isRevoked = !!inv.revokedAt;
                  const isExhausted = inv.usedCount >= inv.maxUses;
                  const isActive = inv.active && !isExpired && !isRevoked && !isExhausted;

                  return (
                    <tr key={inv.code} className="hover:bg-surface-50/70 transition-colors">
                      <td className="px-4 py-3 font-mono font-bold text-surface-900">
                        <span data-testid="invite-code-display" className="bg-surface-100 px-2 py-0.5 rounded border border-surface-200">
                          {inv.code}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-surface-700">
                        <div className="font-medium">{inv.tenantName}</div>
                        <div className="text-[10px] text-fg-secondary font-mono">{inv.tenantId}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn(
                          "px-2 py-0.5 rounded-full text-[10px] font-bold uppercase",
                          inv.role === 'super_admin' ? "bg-state-error-bg text-state-error" :
                          inv.role === 'tenant_admin' ? "bg-state-warning-bg text-state-warning" :
                          "bg-primary-tint-strong text-fg-primary-tint"
                        )}>
                          {inv.customRoleName || inv.role.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <span className="font-semibold text-surface-800">{inv.usedCount}</span>
                        <span className="text-fg-secondary"> / {inv.maxUses}</span>
                      </td>
                      <td className="px-4 py-3 text-surface-600">
                        {inv.targetEmail || inv.email ? (
                          <span className="flex items-center gap-1 font-mono text-[11px]">
                            <Mail className="w-3 h-3 text-surface-400" />
                            {inv.targetEmail || inv.email}
                          </span>
                        ) : (
                          <span className="text-fg-secondary italic">Open</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-surface-500 tabular-nums">
                        {new Date(inv.expiresAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3">
                        {isActive ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-state-success bg-state-success-bg px-2 py-0.5 rounded-full border border-state-success-border">
                            Active
                          </span>
                        ) : isRevoked ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-state-error bg-state-error-bg px-2 py-0.5 rounded-full border border-state-error-border">
                            Revoked
                          </span>
                        ) : isExpired ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-surface-600 bg-surface-100 px-2 py-0.5 rounded-full border border-surface-200">
                            Expired
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-state-warning bg-state-warning-bg px-2 py-0.5 rounded-full border border-state-warning-border">
                            Exhausted
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <IconButton
                            type="button"
                            size="sm"
                            variant="ghost"
                            icon={copiedCode === inv.code ? Check : Copy}
                            iconClassName={copiedCode === inv.code ? 'text-state-success' : undefined}
                            label={copiedCode === inv.code ? `Copied invitation code ${inv.code}` : `Copy invitation code ${inv.code}`}
                            title="Copy invitation code"
                            onClick={() => handleCopy(inv.code)}
                            className="hover:bg-surface-200 text-surface-600"
                          />
                          {isActive && (
                            <IconButton
                              ref={registerInviteRef(inv.code)}
                              type="button"
                              size="sm"
                              variant="ghost"
                              data-testid="revoke-invite-btn"
                              icon={Trash2}
                              label={`Revoke invitation ${inv.code}`}
                              title="Revoke invitation"
                              onClick={() => handleRevoke(inv.code)}
                              disabled={revokingCode === inv.code}
                              className="hover:bg-state-error/15 text-state-error"
                            />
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
    </div>
  );
};

export default TenantInviteManager;
