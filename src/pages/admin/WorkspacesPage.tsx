/**
 * ============================================================
 * FILE: src/pages/admin/WorkspacesPage.tsx
 * PURPOSE:
 *   Live workspace directory and seat-capacity governance console
 *   backed by `GET /api/workspaces` and `PATCH /api/workspaces/:tenantId/seats`.
 *
 * RESPONSIBILITIES:
 *   - Load live workspace records, active member counts (`currentUsers`),
 *     billing-synced limits (`maxUsers`), and plan tiers from the server.
 *   - Enforce role-scoped actions:
 *       * super_admin: View all customer workspaces and apply audited
 *         `maxUsers` overrides directly via `PATCH /api/workspaces/:tenantId/seats`.
 *       * tenant_admin: View administered workspaces and upgrade seat
 *         capacity through `/app/settings?tab=billing`.
 *       * standard_user: Access restricted notice.
 *   - Handle loading, empty, error + retry, and mutation error states
 *     without fabricated organizations or fake local saves.
 *
 * ARCHITECTURE ROLE:
 *   Admin page mounted under `/app/workspaces` and `/app/admin-workspaces`.
 *
 * KEY ELEMENTS:
 *   - `WorkspaceRecord` — live workspace directory record shape
 *   - `WorkspacesPage` — React.FC
 *
 * DEPENDENCIES:
 *   - react, react-router, lucide-react
 *   - useAuth, useProfile, useToast, useRouteMeta
 *   - Button, Dialog, Table primitives
 *
 * DATA FLOW:
 *   Input: `GET /api/workspaces` (Bearer token authenticated)
 *   Output: `PATCH /api/workspaces/:tenantId/seats` (super_admin) or
 *           navigation to `/app/settings?tab=billing` (tenant_admin)
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Removed three hardcoded fictional organizations, direct
 *     client Firestore queries, `maxSeats` field drift, and fake local seat
 *     save fallback. Backed with `GET /api/workspaces` and audited
 *     `PATCH /api/workspaces/:tenantId/seats`.
 *
 * AI AGENT NOTES:
 *   - Never add fabricated default workspaces or fake local persistence.
 *   - Keep seat upgrades for workspace administrators routed to
 *     `/app/settings?tab=billing`.
 * ============================================================
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router';
import {
  Building2,
  Users,
  CreditCard,
  Search,
  CheckCircle2,
  Lock,
  AlertTriangle,
  RefreshCw,
  ArrowUpRight,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { Button } from '@/components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/Dialog';
import { Table, TableHead } from '@/components/ui/Table';
import { useToast } from '@/components/ui/useToast';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface WorkspaceRecord {
  id: string;
  name: string;
  planId: 'free' | 'pro' | 'team' | 'enterprise';
  planName: string;
  tier: string;
  currentUsers: number;
  maxUsers: number;
  adminEmail: string;
  createdAt: string;
  status: 'active' | 'suspended' | 'trial';
  workspaceType: 'personal' | 'organization';
  canOverrideSeats: boolean;
}

export const WorkspacesPage: React.FC = () => {
  useRouteMeta({ title: 'Workspace Management — CapeWise GIS' });
  const { user, isSuperAdmin } = useAuth();
  const { profile } = useProfile();
  const { toast } = useToast();

  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [selectedWorkspace, setSelectedWorkspace] = useState<WorkspaceRecord | null>(null);
  const [editingMaxUsers, setEditingMaxUsers] = useState<number>(1);
  const [overrideReason, setOverrideReason] = useState('');
  const [savingSeats, setSavingSeats] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const role = profile?.role ?? 'standard_user';
  const isTenantAdmin = role === 'tenant_admin';
  const canAdminister = isSuperAdmin || isTenantAdmin;

  const loadWorkspaces = useCallback(async () => {
    if (!user || !canAdminister) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const idToken = await user.getIdToken();
      const response = await fetch('/api/workspaces', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || 'Could not load workspaces.');
      }
      setWorkspaces(Array.isArray(data.workspaces) ? data.workspaces : []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load workspaces.');
      setWorkspaces([]);
    } finally {
      setLoading(false);
    }
  }, [user, canAdminister]);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  const handleOpenSeatModal = (ws: WorkspaceRecord) => {
    setSelectedWorkspace(ws);
    setEditingMaxUsers(ws.maxUsers);
    setOverrideReason('');
    setSaveError(null);
  };

  const handleSaveSeatOverride = async () => {
    if (!selectedWorkspace || !user) return;
    if (editingMaxUsers < selectedWorkspace.currentUsers) {
      setSaveError(
        `Cannot allocate fewer seats (${editingMaxUsers}) than currently active members (${selectedWorkspace.currentUsers}).`
      );
      return;
    }

    setSavingSeats(true);
    setSaveError(null);
    try {
      const idToken = await user.getIdToken(true);
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(selectedWorkspace.id)}/seats`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            maxUsers: editingMaxUsers,
            reason: overrideReason.trim() || undefined,
          }),
        }
      );

      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to save seat limit override.');
      }

      const persistedMax =
        typeof data.maxUsers === 'number' ? data.maxUsers : editingMaxUsers;
      setWorkspaces((prev) =>
        prev.map((w) =>
          w.id === selectedWorkspace.id ? { ...w, maxUsers: persistedMax } : w
        )
      );

      toast({
        title: 'Seat limit updated',
        description: `${selectedWorkspace.name} now allows up to ${persistedMax} seats.`,
      });
      setSelectedWorkspace(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update seat limit.';
      setSaveError(msg);
      toast({
        title: 'Seat update failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setSavingSeats(false);
    }
  };

  const filtered = workspaces.filter((w) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      w.name.toLowerCase().includes(q) ||
      w.adminEmail.toLowerCase().includes(q) ||
      w.planName.toLowerCase().includes(q)
    );
  });

  if (!canAdminister) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] p-6 text-center">
        <div className="p-4 rounded-full bg-state-warning/10 text-state-warning mb-4">
          <Lock className="w-10 h-10" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold text-surface-900 dark:text-surface-100 mb-2">
          Workspace Administration Restricted
        </h1>
        <p className="text-sm text-surface-600 dark:text-surface-400 max-w-md">
          Access to workspace directory management and seat capacity settings requires
          Workspace Administrator or Platform Administrator privileges.
        </p>
      </div>
    );
  }

  const totalActiveSeats = workspaces.reduce((acc, w) => acc + w.currentUsers, 0);
  const totalSeatCapacity = workspaces.reduce((acc, w) => acc + w.maxUsers, 0);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-surface-200 dark:border-surface-800 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Building2 className="w-6 h-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-surface-100 font-display">
              Workspaces & Seat Capacity
            </h1>
          </div>
          <p className="text-sm text-surface-600 dark:text-surface-400">
            Review live organization workspaces, active seat utilization, and subscription plan limits.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadWorkspaces()}
            disabled={loading}
            className="min-h-[44px] text-xs font-semibold cursor-pointer gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
          {!isSuperAdmin && (
            <Link
              to="/app/settings?tab=billing"
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-primary-600 hover:bg-primary-700 text-surface-50 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Manage Billing & Plans
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>

      {/* Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
              Active Workspaces
            </span>
            <span className="text-2xl font-bold text-surface-900 dark:text-surface-100 mt-1 block">
              {loading ? '—' : workspaces.length}
            </span>
          </div>
          <Building2 className="w-8 h-8 text-surface-400/50" aria-hidden="true" />
        </div>

        <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
              Active Seats
            </span>
            <span className="text-2xl font-bold text-state-success mt-1 block">
              {loading ? '—' : totalActiveSeats}
            </span>
          </div>
          <Users className="w-8 h-8 text-surface-400/50" aria-hidden="true" />
        </div>

        <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
              Licensed Capacity
            </span>
            <span className="text-2xl font-bold text-primary-600 dark:text-primary-400 mt-1 block">
              {loading ? '—' : totalSeatCapacity}
            </span>
          </div>
          <CreditCard className="w-8 h-8 text-surface-400/50" aria-hidden="true" />
        </div>
      </div>

      {/* Search Bar */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search workspaces"
            placeholder="Search workspaces by name, plan, or email..."
            className="w-full pl-9 pr-4 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-focus-ring"
          />
        </div>
      </div>

      {/* Error State */}
      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-state-error">Unable to load workspaces</p>
              <p className="text-xs text-surface-700 dark:text-surface-300 mt-0.5">{loadError}</p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadWorkspaces()}
            className="min-h-[44px] text-xs font-semibold cursor-pointer shrink-0"
          >
            Try Again
          </Button>
        </div>
      )}

      {/* Workspaces Table */}
      <div className="rounded-xl border border-surface-200 dark:border-surface-800 overflow-x-auto bg-surface-50 dark:bg-surface-900 shadow-2xs">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-surface-500">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>Loading live workspaces...</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-2">
            <Building2 className="w-8 h-8 text-surface-400 mx-auto" aria-hidden="true" />
            <p className="text-sm font-semibold text-surface-900 dark:text-surface-100">
              {workspaces.length === 0
                ? 'No workspaces available for your account'
                : 'No workspaces match your search'}
            </p>
            <p className="text-xs text-surface-600 dark:text-surface-400">
              {workspaces.length === 0
                ? 'Verified workspaces appear here once provisioned or assigned to your account.'
                : 'Try adjusting or clearing your search filter.'}
            </p>
          </div>
        ) : (
          <Table
            disableWrapper
            caption="Organization workspaces and seat utilization"
            className="w-full text-left text-sm border-collapse"
          >
            <thead className="bg-surface-100 dark:bg-surface-800/60 text-xs font-semibold uppercase text-surface-600 dark:text-surface-400 border-b border-surface-200 dark:border-surface-800">
              <tr>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Workspace
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Plan Tier
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Seat Utilization
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Admin Contact
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Status
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit text-right">
                  Actions
                </TableHead>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-200 dark:divide-surface-800">
              {filtered.map((ws) => {
                const safeMax = Math.max(1, ws.maxUsers);
                const utilPercent = Math.round((ws.currentUsers / safeMax) * 100);
                const isAtLimit = ws.currentUsers >= safeMax;
                return (
                  <tr
                    key={ws.id}
                    className="hover:bg-surface-100/50 dark:hover:bg-surface-800/40 transition-colors"
                  >
                    <td className="px-4 py-3.5 font-medium text-surface-900 dark:text-surface-100">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
                        <span>{ws.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-surface-700 dark:text-surface-300">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-surface-200 dark:bg-surface-700 text-surface-800 dark:text-surface-200">
                        {ws.planName}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-surface-700 dark:text-surface-300">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-3">
                          <span>
                            {ws.currentUsers} / {ws.maxUsers} seats
                          </span>
                          <span
                            className={`font-semibold ${
                              isAtLimit ? 'text-state-warning' : 'text-surface-500'
                            }`}
                          >
                            {utilPercent}%
                          </span>
                        </div>
                        <div className="w-32 h-1.5 rounded-full bg-surface-200 dark:bg-surface-700 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              isAtLimit ? 'bg-state-warning' : 'bg-primary-600'
                            }`}
                            style={{ width: `${Math.min(utilPercent, 100)}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-surface-600 dark:text-surface-400 font-mono text-xs">
                      {ws.adminEmail || '—'}
                    </td>
                    <td className="px-4 py-3.5">
                      {ws.status === 'suspended' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-state-error">
                          <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                          Suspended
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-state-success capitalize">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          {ws.status}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      {isSuperAdmin && ws.canOverrideSeats ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleOpenSeatModal(ws)}
                          className="min-h-[44px] min-w-[44px] text-xs font-semibold cursor-pointer"
                        >
                          Override Seats
                        </Button>
                      ) : (
                        <Link
                          to="/app/settings?tab=billing"
                          className="inline-flex items-center justify-center gap-1 min-h-[44px] px-3 rounded-lg border border-surface-200 dark:border-surface-700 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          Upgrade Plan
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </div>

      {/* Super-Admin Audited Seat Override Dialog */}
      <Dialog
        open={Boolean(selectedWorkspace)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedWorkspace(null);
            setSaveError(null);
          }
        }}
      >
        <DialogContent
          size="md"
          className="bg-surface-50 dark:bg-surface-900 rounded-2xl p-6 shadow-xl border-surface-200 dark:border-surface-800 space-y-4 gap-0"
        >
          {selectedWorkspace && (
            <>
              <DialogTitle className="text-lg font-bold text-surface-900 dark:text-surface-100">
                Override Seat Capacity
              </DialogTitle>
              <DialogDescription className="text-xs text-surface-600 dark:text-surface-400">
                Apply an audited seat limit override for <strong>{selectedWorkspace.name}</strong>{' '}
                (currently on {selectedWorkspace.planName}).
              </DialogDescription>

              {saveError && (
                <div
                  role="alert"
                  className="rounded-lg border border-state-error/40 bg-state-error/10 px-3 py-2 text-xs text-state-error"
                >
                  {saveError}
                </div>
              )}

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="seat-count-input"
                    className="text-xs font-semibold text-surface-700 dark:text-surface-300 block"
                  >
                    Maximum Licensed Seats (Minimum {selectedWorkspace.currentUsers})
                  </label>
                  <input
                    id="seat-count-input"
                    type="number"
                    min={selectedWorkspace.currentUsers}
                    max={5000}
                    value={editingMaxUsers}
                    onChange={(e) =>
                      setEditingMaxUsers(
                        parseInt(e.target.value, 10) || selectedWorkspace.currentUsers
                      )
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-focus-ring"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="seat-override-reason"
                    className="text-xs font-semibold text-surface-700 dark:text-surface-300 block"
                  >
                    Audit Reason (Optional)
                  </label>
                  <input
                    id="seat-override-reason"
                    type="text"
                    maxLength={240}
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="e.g. Enterprise contract expansion"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-focus-ring"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3">
                <Button
                  variant="ghost"
                  onClick={() => setSelectedWorkspace(null)}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  variant="default"
                  disabled={savingSeats}
                  onClick={() => void handleSaveSeatOverride()}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer"
                >
                  {savingSeats ? 'Saving...' : 'Apply Override'}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
