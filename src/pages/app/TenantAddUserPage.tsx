/**
 * ============================================================
 * FILE: src/pages/app/TenantAddUserPage.tsx
 * PURPOSE:
 *   Tenant admin page for inviting a new organization member. Selects an
 *   email and an initial role, then calls the tenancy library to add the
 *   member, navigating back to the team page on success.
 *
 * RESPONSIBILITIES:
 *   - Load available tenant roles for the invite form
 *   - Validate permissions (owner/admin) before inviting
 *   - Invite member via addMemberToTenant
 *
 * ARCHITECTURE ROLE:
 *   Route-level page in the tenant workspace; thin UI over @/lib/tenancy.
 *
 * KEY ELEMENTS:
 *   - TenantAddUserPage component (named export)
 *   - handleInvite form submission
 *   - roles role-radio selection
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (addMemberToTenant, getTenantRoles, TenantRole)
 *   - @/contexts/useProfile
 *   - @/components/ui (Button, Input)
 *   - lucide-react icons; react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     inviteEmail, inviteRole, tenant roles list
 *   Output:
 *     addMemberToTenant write; navigation to /app/team
 *
 * CHANGE NOTES:
 *   - Only profile role 'owner' or 'admin' may invite
 *
 * AI AGENT NOTES:
 *   - TenantRole shape comes from @/lib/tenancy
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowLeft, Mail, Info, CreditCard, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useLiveAnnouncer } from '@/components/ui/LiveAnnouncer';
import { useProfile } from '@/contexts/useProfile';
import { canManageTeamMembers } from '@/lib/roles';
import {
  addMemberToTenant,
  getTenantRoles,
  SeatLimitReachedError,
  type TenantRole,
} from '@/lib/tenancy';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export const TenantAddUserPage: React.FC = () => {
  useRouteMeta({ title: 'Invite Team Member — CapeWise GIS' });
  const navigate = useNavigate();
  const { profile } = useProfile();
  const { announcePolite, announceAssertive } = useLiveAnnouncer();
  
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('standard_user');
  const [roles, setRoles] = useState<TenantRole[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seatLimitError, setSeatLimitError] = useState<{
    message: string;
    upgradeUrl: string;
    currentUsers: number;
    maxUsers: number;
  } | null>(null);
  const [inviteSentMessage, setInviteSentMessage] = useState<string | null>(null);

  useEffect(() => {
    async function loadRoles() {
      if (profile?.tenantId) {
        const r = await getTenantRoles(profile.tenantId);
        setRoles(r);
      }
    }
    loadRoles();
  }, [profile]);

  const handleInvite = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!inviteEmail) return;
    
    if (!canManageTeamMembers(profile?.role)) {
      setError('You do not have permission to invite users.');
      return;
    }

    setLoading(true);
    setError(null);
    setSeatLimitError(null);
    setInviteSentMessage(null);
    try {
      if (profile?.tenantId) {
        const result = await addMemberToTenant(profile.tenantId, inviteEmail, inviteRole);
        const sentMessage = `Invitation sent to ${inviteEmail.trim()} (code ${result.inviteCode}). An onboarding email with a single-use claim link has been dispatched.`;
        setInviteSentMessage(sentMessage);
        announcePolite(sentMessage);
        setInviteEmail('');
      }
    } catch (err: any) {
      if (err instanceof SeatLimitReachedError || err?.code === 'SEAT_LIMIT_REACHED') {
        const seatError = {
          message: err.message || 'Workspace seat limit reached. Upgrade your plan to invite more teammates.',
          upgradeUrl: err.upgradeUrl || '/app/settings?tab=billing',
          currentUsers: Number(err.currentUsers ?? 0),
          maxUsers: Number(err.maxUsers ?? 0),
        };
        setSeatLimitError(seatError);
        announceAssertive(
          seatError.maxUsers > 0
            ? `${seatError.message} Seats used: ${seatError.currentUsers} / ${seatError.maxUsers}.`
            : seatError.message,
        );
      } else {
        setError(err.message || 'Failed to invite user.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-8 max-w-2xl mx-auto space-y-8 font-sans">
      <div>
        <button 
          onClick={() => navigate('/app/team')}
          className="flex min-h-6 items-center text-sm text-surface-500 hover:text-surface-900 transition-colors mb-4"
        >
          <ArrowLeft className="w-4 h-4 mr-1" />
          Back to Team
        </button>
        <h1 className="text-3xl font-bold text-surface-900 mb-2">Invite New User</h1>
        <p className="text-surface-500">Send a single-use onboarding invitation link to add a teammate to your workspace.</p>
      </div>

      <div className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden shadow-sm">
        <form onSubmit={handleInvite} className="p-6 space-y-6">
          {inviteSentMessage && (
            <div
              className="bg-state-success-bg text-state-success p-4 rounded-xl text-sm border border-state-success-border flex items-start gap-3"
              data-testid="invite-sent-banner"
            >
              <CheckCircle2 className="w-5 h-5 text-state-success shrink-0 mt-0.5" />
              <div className="space-y-2">
                <p className="font-medium">{inviteSentMessage}</p>
                <Button type="button" size="sm" variant="outline" onClick={() => navigate('/app/team')}>
                  Return to Team Directory
                </Button>
              </div>
            </div>
          )}

          {seatLimitError && (
            <div
              className="bg-state-warning-bg text-state-warning p-4 rounded-xl text-sm border border-state-warning-border space-y-3"
              data-testid="seat-limit-upgrade-banner"
            >
              <p className="font-semibold">{seatLimitError.message}</p>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  to={seatLimitError.upgradeUrl}
                  data-testid="seat-limit-upgrade-link"
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-surface-50 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <CreditCard className="w-4 h-4" />
                  Upgrade Plan in Billing &amp; Plans
                </Link>
                {seatLimitError.maxUsers > 0 && (
                  <span className="text-xs font-mono text-state-warning">
                    Seats used: {seatLimitError.currentUsers} / {seatLimitError.maxUsers}
                  </span>
                )}
              </div>
            </div>
          )}

          {error && (
            <InlineAlert variant="error" className="p-4 text-sm">
              {error}
            </InlineAlert>
          )}
          
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-surface-700 mb-1">Email address</label>
              <div className="relative">
                <Mail className="w-5 h-5 text-surface-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  type="email"
                  placeholder="user@organization.co.za"
                  value={inviteEmail}
                  onChange={e => setInviteEmail(e.target.value)}
                  className="pl-10"
                  required
                />
              </div>
              <p className="text-xs text-surface-500 mt-2">
                We will email this address a single-use invitation link locked to their email. No placeholder account is created before they accept.
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-surface-700 mb-2">Initial Role</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {roles.map(role => (
                  <label
                    key={role.id}
                    className={`
                      relative flex cursor-pointer rounded-lg border p-4 shadow-sm focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-offset-2 focus-within:ring-offset-surface-50 
                      ${inviteRole === role.id ? 'border-primary-600 ring-1 ring-primary-600 bg-primary-50' : 'border-surface-200 bg-surface-50 hover:bg-surface-50'}
                    `}
                  >
                    <input
                      type="radio"
                      name="role"
                      value={role.id}
                      className="sr-only"
                      checked={inviteRole === role.id}
                      onChange={() => setInviteRole(role.id)}
                    />
                    <div className="flex flex-col">
                      <span className={`block text-sm font-medium ${inviteRole === role.id ? 'text-primary-900' : 'text-surface-900'}`}>
                        {role.name}
                      </span>
                      <span className={`mt-1 flex items-center text-xs ${inviteRole === role.id ? 'text-primary-700' : 'text-surface-500'}`}>
                        {role.description}
                      </span>
                      {role.permissions && role.permissions.length > 0 && (
                        <div className="mt-2 text-[10px] uppercase font-bold tracking-wider text-surface-400">
                          {role.permissions.length} Permissions
                        </div>
                      )}
                    </div>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-surface-50 -mx-6 -mb-6 p-6 mt-8 flex justify-end gap-3 border-t border-surface-200">
            <Button type="button" variant="outline" onClick={() => navigate('/app/team')}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading || !inviteEmail}>
              {loading ? 'Inviting...' : 'Send Invite'}
            </Button>
          </div>
        </form>
      </div>

      <div className="p-4 bg-primary-50 border border-primary-200 rounded-lg flex items-start gap-3">
        <Info className="w-5 h-5 text-primary-600 mt-0.5 shrink-0" />
        <div className="text-sm text-primary-800">
          <p className="font-medium">About User Invitations</p>
          <p className="mt-1">When you invite a user, they will have access immediately upon signing in with the matching email address. You can change their role at any time from the Team page.</p>
        </div>
      </div>
    </div>
  );
};
