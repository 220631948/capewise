/**
 * ============================================================
 * FILE: src/pages/admin/WorkspacesPage.tsx
 * PURPOSE:
 *   Workspace administration console scoped to live tenant subscriptions.
 *   Displays verified seat utilization against live maxUsers limits and
 *   PLAN_CATALOG tiers without fabricated demo organizations.
 *
 * RESPONSIBILITIES:
 *   - Enforce three-role tenancy matrix:
 *       * super_admin: List live platform workspaces and persist audited
 *         maxUsers overrides via PATCH /api/admin/workspaces/:tenantId/seats.
 *       * tenant_admin: Fetch only the admin's own tenants/{tenantId} document
 *         and route seat upgrades to /app/settings?tab=billing.
 *       * standard_user: Render access restricted notice with zero DB reads.
 *   - Align seat counts and capacity with tenants/{tenantId}.maxUsers,
 *     currentUsers, and PLAN_CATALOG from src/services/billing/planCatalog.ts.
 *   - Render real loading, empty, error (with retry), and restricted states.
 *   - Comply with WCAG 2.2 AA touch targets (44px) and Tailwind CSS 4 tokens.
 *
 * ARCHITECTURE ROLE:
 *   Admin workspace mounted under /app/workspaces.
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
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { Table, TableHead } from '@/components/ui/Table';
import { useToast } from '@/components/ui/useToast';
import { db } from '@/lib/firebase';
import { collection, getDocs, doc, getDoc } from 'firebase/firestore';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  PLAN_CATALOG,
  getPlanDefinition,
  type SubscriptionPlanDefinition,
} from '@/services/billing/planCatalog';
import type { PlanTier } from '@/services/billing/types';

export interface WorkspaceRecord {
  id: string;
  name: string;
  planId: PlanTier;
  planName: string;
  currentUsers: number;
  maxUsers: number;
  adminEmail: string;
  createdAt: string;
  status: 'active' | 'suspended' | 'trial';
}

export interface WorkspacesPageProps {
  /** Optional single-tenant loader override for deterministic unit tests. */
  fetchWorkspaceById?: (tenantId: string) => Promise<WorkspaceRecord | null>;
  /** Optional platform-wide loader override for deterministic unit tests. */
  fetchAllWorkspaces?: () => Promise<WorkspaceRecord[]>;
  /** Optional seat-override mutation for deterministic unit tests. */
  saveWorkspaceSeatLimit?: (
    tenantId: string,
    maxUsers: number,
  ) => Promise<{ maxUsers: number; currentUsers?: number }>;
}

export function resolveWorkspacePlan(data: Record<string, any>): SubscriptionPlanDefinition {
  const candidates = [data.planId, data.planTier, data.tier];
  for (const candidate of candidates) {
    const def = getPlanDefinition(candidate);
    if (def) return def;
  }

  const numericMax = Number(data.maxUsers);
  if (Number.isFinite(numericMax) && numericMax > 0) {
    if (numericMax >= PLAN_CATALOG.enterprise.maxUsers) return PLAN_CATALOG.enterprise;
    if (numericMax >= PLAN_CATALOG.team.maxUsers) return PLAN_CATALOG.team;
    if (numericMax >= PLAN_CATALOG.pro.maxUsers) return PLAN_CATALOG.pro;
  }

  return PLAN_CATALOG.free;
}

export function normalizeWorkspaceDoc(id: string, data: Record<string, any>): WorkspaceRecord {
  const plan = resolveWorkspacePlan(data);
  const rawMaxUsers = Number(data.maxUsers);
  const maxUsers = Number.isFinite(rawMaxUsers) && rawMaxUsers > 0 ? Math.floor(rawMaxUsers) : plan.maxUsers;
  const rawCurrentUsers = Number(data.currentUsers);
  const currentUsers = Number.isFinite(rawCurrentUsers) && rawCurrentUsers >= 0 ? Math.floor(rawCurrentUsers) : 1;

  const createdAt =
    typeof data.createdAt?.toDate === 'function'
      ? data.createdAt.toDate().toISOString()
      : typeof data.createdAt === 'string' && data.createdAt
        ? data.createdAt
        : '';

  const rawStatus = typeof data.status === 'string' ? data.status.toLowerCase() : 'active';
  const status: WorkspaceRecord['status'] =
    rawStatus === 'suspended' || rawStatus === 'trial' ? rawStatus : 'active';

  return {
    id,
    name:
      (typeof data.name === 'string' && data.name.trim()) ||
      (typeof data.tenantName === 'string' && data.tenantName.trim()) ||
      id,
    planId: plan.id,
    planName: plan.name,
    currentUsers,
    maxUsers,
    adminEmail:
      (typeof data.adminEmail === 'string' && data.adminEmail.trim()) ||
      (typeof data.ownerEmail === 'string' && data.ownerEmail.trim()) ||
      '—',
    createdAt,
    status,
  };
}

export const WorkspacesPage: React.FC<WorkspacesPageProps> = ({
  fetchWorkspaceById,
  fetchAllWorkspaces,
  saveWorkspaceSeatLimit,
}) => {
  useRouteMeta({ title: 'Workspace Management — CapeWise GIS' });
  const { user, claims, isSuperAdmin: authIsSuperAdmin } = useAuth();
  const {
    profile,
    isSuperAdmin: profileIsSuperAdmin,
    isTenantAdmin: profileIsTenantAdmin,
  } = useProfile();
  const { toast } = useToast();

  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedWorkspace, setSelectedWorkspace] = useState<WorkspaceRecord | null>(null);
  const [editingMaxUsers, setEditingMaxUsers] = useState<number>(1);
  const [savingSeats, setSavingSeats] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // RBAC permissions check (claims-first with profile fallback)
  const isSuperAdmin = Boolean(
    (typeof authIsSuperAdmin === 'function' ? authIsSuperAdmin() : authIsSuperAdmin) ||
      profileIsSuperAdmin,
  );
  const isTenantAdmin =
    !isSuperAdmin &&
    (claims?.role === 'tenant_admin' ||
      profileIsTenantAdmin ||
      profile?.role === 'tenant_admin');
  const canAdminister = isSuperAdmin || isTenantAdmin;

  const activeTenantId =
    (typeof claims?.tenantId === 'string' && claims.tenantId.trim()) ||
    (typeof profile?.tenantId === 'string' && profile.tenantId.trim()) ||
    '';

  const loadWorkspaces = useCallback(async () => {
    if (!canAdminister) {
      setWorkspaces([]);
      setLoading(false);
      setLoadError(null);
      return;
    }

    setLoading(true);
    setLoadError(null);

    try {
      if (isSuperAdmin) {
        if (fetchAllWorkspaces) {
          const loaded = await fetchAllWorkspaces();
          setWorkspaces(loaded);
        } else {
          const snap = await getDocs(collection(db, 'tenants'));
          const loaded = snap.docs.map((d) => normalizeWorkspaceDoc(d.id, d.data() || {}));
          setWorkspaces(loaded);
        }
      } else {
        if (!activeTenantId) {
          setWorkspaces([]);
          setLoading(false);
          return;
        }

        if (fetchWorkspaceById) {
          const ws = await fetchWorkspaceById(activeTenantId);
          setWorkspaces(ws ? [ws] : []);
        } else {
          const snap = await getDoc(doc(db, 'tenants', activeTenantId));
          if (snap.exists()) {
            setWorkspaces([normalizeWorkspaceDoc(snap.id, snap.data() || {})]);
          } else {
            setWorkspaces([]);
          }
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to load workspace subscription details right now.';
      setWorkspaces([]);
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [canAdminister, isSuperAdmin, activeTenantId, fetchAllWorkspaces, fetchWorkspaceById]);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  const handleOpenSeatModal = (ws: WorkspaceRecord) => {
    if (!isSuperAdmin) return;
    setSelectedWorkspace(ws);
    setEditingMaxUsers(ws.maxUsers);
    setSaveError(null);
  };

  const handleSaveSeatAllocation = async () => {
    if (!selectedWorkspace || !isSuperAdmin) return;
    setSaveError(null);

    if (!Number.isInteger(editingMaxUsers) || editingMaxUsers < selectedWorkspace.currentUsers) {
      const msg = `Cannot set seat limit (${editingMaxUsers}) below currently active members (${selectedWorkspace.currentUsers}).`;
      setSaveError(msg);
      toast({
        title: 'Invalid Seat Limit',
        description: msg,
        variant: 'destructive',
      });
      return;
    }

    setSavingSeats(true);
    try {
      let persistedMaxUsers = editingMaxUsers;

      if (saveWorkspaceSeatLimit) {
        const result = await saveWorkspaceSeatLimit(selectedWorkspace.id, editingMaxUsers);
        persistedMaxUsers = result.maxUsers;
      } else {
        if (!user) {
          throw new Error('You must be signed in to update seat limits.');
        }
        const idToken = await user.getIdToken(true);
        const response = await fetch(
          `/api/admin/workspaces/${encodeURIComponent(selectedWorkspace.id)}/seats`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ maxUsers: editingMaxUsers }),
          },
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data?.success) {
          throw new Error(data?.error || 'Failed to update workspace seat limit.');
        }
        persistedMaxUsers = typeof data.maxUsers === 'number' ? data.maxUsers : editingMaxUsers;
      }

      setWorkspaces((prev) =>
        prev.map((w) =>
          w.id === selectedWorkspace.id ? { ...w, maxUsers: persistedMaxUsers } : w,
        ),
      );

      toast({
        title: 'Seat Limit Updated',
        description: `${selectedWorkspace.name} now allows up to ${persistedMaxUsers} active seats.`,
      });
      setSelectedWorkspace(null);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to update workspace seat limit.';
      setSaveError(msg);
      toast({
        title: 'Seat Limit Update Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setSavingSeats(false);
    }
  };

  const filtered = workspaces.filter((w) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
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
          Access to workspace governance and seat licensing requires Workspace Administrator or
          Platform Administrator privileges.
        </p>
      </div>
    );
  }

  const totalCurrentUsers = workspaces.reduce((acc, w) => acc + w.currentUsers, 0);
  const totalMaxUsers = workspaces.reduce((acc, w) => acc + w.maxUsers, 0);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-surface-200 dark:border-surface-800 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Building2 className="w-6 h-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-surface-100 font-display">
              {isSuperAdmin ? 'Platform Workspaces & Governance' : 'Workspace & Seat Capacity'}
            </h1>
          </div>
          <p className="text-sm text-surface-600 dark:text-surface-400">
            {isSuperAdmin
              ? 'Audit live customer workspaces, subscription plans, and enterprise seat limits.'
              : 'Review your organization subscription plan, active team seats, and upgrade capacity.'}
          </p>
        </div>

        {!isSuperAdmin && (
          <Link
            to="/app/settings?tab=billing"
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-surface-50 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <span>Manage Plan & Billing</span>
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        )}
      </div>

      {/* Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
              {isSuperAdmin ? 'Total Workspaces' : 'Active Plan'}
            </span>
            <span className="text-2xl font-bold text-surface-900 dark:text-surface-100 mt-1 block">
              {loading
                ? '—'
                : isSuperAdmin
                  ? workspaces.length
                  : workspaces[0]?.planName || '—'}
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
              {loading ? '—' : totalCurrentUsers}
            </span>
          </div>
          <Users className="w-8 h-8 text-surface-400/50" aria-hidden="true" />
        </div>

        <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
              Seat Capacity
            </span>
            <span className="text-2xl font-bold text-primary-600 dark:text-primary-400 mt-1 block">
              {loading ? '—' : totalMaxUsers}
            </span>
          </div>
          <CreditCard className="w-8 h-8 text-surface-400/50" aria-hidden="true" />
        </div>
      </div>

      {/* Search Bar (super_admin multi-workspace view) */}
      {isSuperAdmin && (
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
              placeholder="Search workspaces by name, plan, or admin email..."
              aria-label="Search workspaces"
              className="w-full pl-9 pr-4 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-focus-ring"
            />
          </div>
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 p-8 flex items-center justify-center gap-3 text-sm text-surface-600 dark:text-surface-400"
        >
          <Loader2 className="w-5 h-5 animate-spin text-primary-600" aria-hidden="true" />
          <span>Loading live workspace subscription data...</span>
        </div>
      )}

      {/* Error State */}
      {!loading && loadError && (
        <div
          role="alert"
          className="rounded-xl border border-state-error/40 bg-state-error/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-bold text-state-error">Failed to load workspaces</h2>
              <p className="text-xs text-surface-700 dark:text-surface-300 mt-1">{loadError}</p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadWorkspaces()}
            className="min-h-[44px] text-xs font-semibold cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      )}

      {/* Empty State */}
      {!loading && !loadError && filtered.length === 0 && (
        <div className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 p-8 text-center space-y-2">
          <Building2 className="w-8 h-8 text-surface-400 mx-auto" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-surface-900 dark:text-surface-100">
            {workspaces.length === 0 ? 'No workspace record found' : 'No matching workspaces'}
          </h2>
          <p className="text-xs text-surface-600 dark:text-surface-400 max-w-md mx-auto">
            {workspaces.length === 0
              ? 'Your account does not have an active workspace record yet.'
              : 'Try adjusting your search query to find a workspace.'}
          </p>
        </div>
      )}

      {/* Workspaces Table */}
      {!loading && !loadError && filtered.length > 0 && (
        <div className="rounded-xl border border-surface-200 dark:border-surface-800 overflow-x-auto bg-surface-50 dark:bg-surface-900 shadow-2xs">
          <Table
            disableWrapper
            caption="Organization workspaces and seat utilization"
            className="w-full text-left text-sm border-collapse"
          >
            <thead className="bg-surface-100 dark:bg-surface-800/60 text-xs font-semibold uppercase text-surface-600 dark:text-surface-400 border-b border-surface-200 dark:border-surface-800">
              <tr>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Workspace Name
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Subscription Plan
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Seat Utilization
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Admin Email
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
                const utilPercent =
                  ws.maxUsers > 0 ? Math.round((ws.currentUsers / ws.maxUsers) * 100) : 0;
                return (
                  <tr
                    key={ws.id}
                    className="hover:bg-surface-100/50 dark:hover:bg-surface-800/40 transition-colors"
                  >
                    <td className="px-4 py-3.5 font-medium text-surface-900 dark:text-surface-100">
                      <div className="flex items-center gap-2">
                        <Building2
                          className="w-4 h-4 text-primary-600 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{ws.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-surface-700 dark:text-surface-300">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-surface-200 dark:bg-surface-700 text-surface-800 dark:text-surface-200">
                        {ws.planName}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-surface-700 dark:text-surface-300">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span>
                            {ws.currentUsers} / {ws.maxUsers} seats
                          </span>
                          <span className="font-semibold text-surface-500">{utilPercent}%</span>
                        </div>
                        <div className="w-32 h-1.5 rounded-full bg-surface-200 dark:bg-surface-700 overflow-hidden">
                          <div
                            className="h-full bg-primary-600 rounded-full"
                            style={{ width: `${Math.min(utilPercent, 100)}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-surface-600 dark:text-surface-400 font-mono text-xs">
                      {ws.adminEmail}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-state-success capitalize">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {ws.status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      {isSuperAdmin ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleOpenSeatModal(ws)}
                          className="min-h-[44px] min-w-[44px] text-xs font-semibold cursor-pointer"
                        >
                          Adjust Seat Limit
                        </Button>
                      ) : (
                        <Link
                          to="/app/settings?tab=billing"
                          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 hover:bg-surface-200 dark:hover:bg-surface-700 text-xs font-semibold text-surface-900 dark:text-surface-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <span>Upgrade Plan</span>
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      )}

      {/* Super Admin Seat Limit Override Dialog */}
      {isSuperAdmin && (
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
                  Adjust Workspace Seat Limit
                </DialogTitle>
                <DialogDescription className="text-xs text-surface-600 dark:text-surface-400">
                  Set the maximum licensed user seat limit for{' '}
                  <strong>{selectedWorkspace.name}</strong>. Changes are persisted to the server and
                  recorded in the audit log.
                </DialogDescription>

                {saveError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-state-error/40 bg-state-error/10 p-3 text-xs text-state-error"
                  >
                    {saveError}
                  </div>
                )}

                <div className="space-y-2">
                  <label
                    htmlFor="seat-count-input"
                    className="text-xs font-semibold text-surface-700 dark:text-surface-300 block"
                  >
                    Maximum Seat Capacity (Minimum {selectedWorkspace.currentUsers})
                  </label>
                  <input
                    id="seat-count-input"
                    type="number"
                    min={selectedWorkspace.currentUsers}
                    max={10000}
                    value={editingMaxUsers}
                    onChange={(e) => {
                      const parsed = parseInt(e.target.value, 10);
                      setEditingMaxUsers(
                        Number.isFinite(parsed) ? parsed : selectedWorkspace.currentUsers,
                      );
                    }}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-focus-ring"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-3">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setSelectedWorkspace(null);
                      setSaveError(null);
                    }}
                    className="min-h-[44px] text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="default"
                    disabled={savingSeats}
                    onClick={() => void handleSaveSeatAllocation()}
                    className="min-h-[44px] text-xs font-semibold cursor-pointer"
                  >
                    {savingSeats ? 'Saving...' : 'Save Seat Limit'}
                  </Button>
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
};
