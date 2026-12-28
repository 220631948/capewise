/**
 * ============================================================
 * FILE: src/pages/admin/WorkspacesPage.tsx
 * PURPOSE:
 *   Role-scoped workspace administration console for managing
 *   organization seat allocations and status visibility across
 *   super_admin and tenant_admin roles.
 *
 * RESPONSIBILITIES:
 *   - Load workspaces from GET /api/admin/workspaces via fetchWithAuthRetry
 *     (tenant_admin receives own tenant; super_admin receives all tenants).
 *   - Display real loading, empty, and retryable server error states with
 *     zero hardcoded organizations or local-save fallbacks.
 *   - Persist seat cap changes via PATCH /api/admin/workspaces/:tenantId/seats
 *     with atomic server validation and audit logging.
 *   - Render canonical status badges (active / suspended) and absent-by-default
 *     optional tier and contactEmail fields without fabricating placeholders.
 *   - Manage seat modal input as a string so clearing and retyping never snaps
 *     back to currentUsers, keeping the modal open on server validation errors.
 *
 * ARCHITECTURE ROLE:
 *   Admin workspace mounted under /app/workspaces.
 * ============================================================
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  Building2,
  Users,
  CreditCard,
  Search,
  CheckCircle2,
  Ban,
  AlertCircle,
  Loader2,
  RefreshCw,
  Lock,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { Table, TableHead } from '@/components/ui/Table';
import { useToast } from '@/components/ui/useToast';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface WorkspaceRecord {
  id: string;
  name: string;
  currentUsers: number;
  maxUsers: number;
  status: 'active' | 'suspended';
  tier?: 'pilot' | 'standard' | 'enterprise';
  contactEmail?: string;
  createdAt?: string;
  updatedAt?: string;
}

export const WorkspacesPage: React.FC = () => {
  useRouteMeta({ title: 'Workspace Management — CapeWise GIS' });
  const { isSuperAdmin } = useAuth();
  const { profile } = useProfile();
  const { toast } = useToast();

  // Role permissions check (mirrors server adminRequireRole(['tenant_admin', 'super_admin']))
  const role = profile?.role ?? 'standard_user';
  const isTenantAdmin = role === 'tenant_admin';
  const canAdminister = isSuperAdmin || isTenantAdmin;

  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(canAdminister);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [selectedWorkspace, setSelectedWorkspace] = useState<WorkspaceRecord | null>(null);
  const [seatInput, setSeatInput] = useState<string>('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [savingSeats, setSavingSeats] = useState(false);

  const loadWorkspaces = useCallback(async () => {
    if (!canAdminister) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetchWithAuthRetry('/api/admin/workspaces');
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        const message =
          typeof payload?.error === 'string' && payload.error.trim().length > 0
            ? payload.error
            : `Failed to load workspaces (${response.status}).`;
        setWorkspaces([]);
        setLoadError(message);
        return;
      }

      const loaded: WorkspaceRecord[] = Array.isArray(payload?.workspaces)
        ? payload.workspaces
        : [];
      setWorkspaces(loaded);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to load workspaces. Please check your connection and try again.';
      setWorkspaces([]);
      setLoadError(message);
    } finally {
      setLoading(false);
    }
  }, [canAdminister]);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  const handleOpenSeatModal = (ws: WorkspaceRecord) => {
    setSelectedWorkspace(ws);
    setSeatInput(String(ws.maxUsers));
    setModalError(null);
  };

  const handleCloseSeatModal = () => {
    if (savingSeats) return;
    setSelectedWorkspace(null);
    setModalError(null);
  };

  const handleSaveSeatAllocation = async () => {
    if (!selectedWorkspace) return;

    const trimmed = seatInput.trim();
    if (!/^\d+$/.test(trimmed)) {
      setModalError('Please enter a valid whole number of seats.');
      return;
    }

    const parsedSeats = Number(trimmed);
    if (!Number.isSafeInteger(parsedSeats) || parsedSeats < 1) {
      setModalError('Seat limit must be a positive whole number.');
      return;
    }

    if (parsedSeats < selectedWorkspace.currentUsers) {
      const message = `Cannot allocate fewer seats (${parsedSeats}) than currently active members (${selectedWorkspace.currentUsers}).`;
      setModalError(message);
      toast({
        title: 'Invalid Seat Count',
        description: message,
        variant: 'destructive',
      });
      return;
    }

    setSavingSeats(true);
    setModalError(null);
    try {
      const response = await fetchWithAuthRetry(
        `/api/admin/workspaces/${encodeURIComponent(selectedWorkspace.id)}/seats`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ maxUsers: parsedSeats }),
        },
      );

      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        const serverMessage =
          typeof payload?.error === 'string' && payload.error.trim().length > 0
            ? payload.error
            : `Failed to update seat allocation (${response.status}).`;
        setModalError(serverMessage);
        toast({
          title: 'Seat Update Failed',
          description: serverMessage,
          variant: 'destructive',
        });
        return;
      }

      const updatedWorkspace: WorkspaceRecord =
        payload?.workspace && typeof payload.workspace === 'object'
          ? (payload.workspace as WorkspaceRecord)
          : { ...selectedWorkspace, maxUsers: parsedSeats };

      setWorkspaces((prev) =>
        prev.map((w) => (w.id === selectedWorkspace.id ? updatedWorkspace : w)),
      );

      toast({
        title: 'Seat Allocation Updated',
        description: `${updatedWorkspace.name} now has ${updatedWorkspace.maxUsers} maximum allocated seats.`,
      });
      setSelectedWorkspace(null);
      setModalError(null);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to save seat allocation. Please try again.';
      setModalError(message);
      toast({
        title: 'Seat Update Failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setSavingSeats(false);
    }
  };

  const normalizedSearch = search.trim().toLowerCase();
  const filtered = workspaces.filter((w) => {
    if (!normalizedSearch) return true;
    return (
      w.name.toLowerCase().includes(normalizedSearch) ||
      (w.contactEmail?.toLowerCase().includes(normalizedSearch) ?? false) ||
      w.id.toLowerCase().includes(normalizedSearch)
    );
  });

  if (!canAdminister) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] p-6 text-center">
        <div className="p-4 rounded-full bg-state-warning/10 text-state-warning mb-4">
          <Lock className="w-10 h-10" />
        </div>
        <h1 className="text-xl font-bold text-fg-primary mb-2">
          Workspace Administration Restricted
        </h1>
        <p className="text-sm text-fg-secondary max-w-md">
          Access to workspace administration and seat licensing requires
          Organization Admin or Platform Admin privileges.
        </p>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border-default pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Building2 className="w-6 h-6 text-primary-600" />
            <h1 className="text-2xl font-bold tracking-tight text-fg-primary font-display">
              Workspaces & Seat Administration
            </h1>
          </div>
          <p className="text-sm text-fg-secondary">
            Review organization workspaces, active membership, and licensed seat capacity.
          </p>
        </div>
      </div>

      {/* Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-border-default bg-elevated flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
              Total Workspaces
            </span>
            <span className="text-2xl font-bold text-fg-primary mt-1 block">
              {loading ? '—' : workspaces.length}
            </span>
          </div>
          <Building2 className="w-8 h-8 text-surface-400/50" />
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-elevated flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
              Active Seats
            </span>
            <span className="text-2xl font-bold text-state-success mt-1 block">
              {loading ? '—' : workspaces.reduce((acc, w) => acc + w.currentUsers, 0)}
            </span>
          </div>
          <Users className="w-8 h-8 text-surface-400/50" />
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-elevated flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
              Total Capacity
            </span>
            <span className="text-2xl font-bold text-primary-600 dark:text-primary-400 mt-1 block">
              {loading ? '—' : workspaces.reduce((acc, w) => acc + w.maxUsers, 0)}
            </span>
          </div>
          <CreditCard className="w-8 h-8 text-surface-400/50" />
        </div>
      </div>

      {/* Server Error Banner with Retry */}
      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-state-error/30 bg-state-error/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-state-error shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-fg-primary">Unable to load workspaces</p>
              <p className="text-xs text-fg-secondary mt-0.5">{loadError}</p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadWorkspaces()}
            disabled={loading}
            className="min-h-[44px] min-w-[44px] text-xs font-semibold cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
            Retry
          </Button>
        </div>
      )}

      {/* Filter / Search Bar */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search workspaces by name or contact email..."
            aria-label="Search workspaces"
            className="w-full pl-9 pr-4 py-2 text-sm rounded-lg border border-border-control bg-elevated text-fg-primary focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>
      </div>

      {/* Workspaces Table */}
      <div className="rounded-xl border border-border-default overflow-hidden bg-elevated shadow-2xs">
        {loading ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2 py-12 text-sm text-fg-secondary"
          >
            <Loader2 className="w-5 h-5 animate-spin text-primary-600" />
            <span>Loading workspaces...</span>
          </div>
        ) : !loadError && workspaces.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
            <Building2 className="w-8 h-8 text-surface-400 mb-2" />
            <p className="text-sm font-semibold text-fg-primary">No workspaces found</p>
            <p className="text-xs text-fg-secondary mt-1">
              No organization workspaces are currently assigned to your account.
            </p>
          </div>
        ) : !loadError && filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
            <Search className="w-8 h-8 text-surface-400 mb-2" />
            <p className="text-sm font-semibold text-fg-primary">No matching workspaces</p>
            <p className="text-xs text-fg-secondary mt-1">
              Try adjusting your search filter to see available workspaces.
            </p>
          </div>
        ) : (
          <Table
            disableWrapper
            caption="Organization workspaces and seat utilization"
            className="w-full text-left text-sm border-collapse"
          >
            <thead className="bg-muted/60 text-xs font-semibold uppercase text-fg-secondary border-b border-border-default">
              <tr>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Workspace Name
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Subscription Tier
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Seat Utilization
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Contact Email
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">
                  Status
                </TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit text-right">
                  Actions
                </TableHead>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {filtered.map((ws) => {
                const utilPercent =
                  ws.maxUsers > 0 ? Math.round((ws.currentUsers / ws.maxUsers) * 100) : 0;
                const isSuspended = ws.status === 'suspended';

                return (
                  <tr key={ws.id} className="hover:bg-muted/50 transition-colors">
                    <td className="px-4 py-3.5 font-medium text-fg-primary">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-primary-600 shrink-0" />
                        <span>{ws.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 capitalize text-fg-secondary">
                      {ws.tier ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-muted text-fg-primary">
                          {ws.tier}
                        </span>
                      ) : (
                        <span className="text-xs text-fg-secondary">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-fg-secondary">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span>
                            {ws.currentUsers} / {ws.maxUsers} seats
                          </span>
                          <span className="font-semibold text-surface-500">{utilPercent}%</span>
                        </div>
                        <div className="w-32 h-1.5 rounded-full bg-muted overflow-hidden">
                          <div
                            className="h-full bg-primary-600 rounded-full"
                            style={{ width: `${Math.min(utilPercent, 100)}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-fg-secondary font-mono text-xs">
                      {ws.contactEmail ?? '—'}
                    </td>
                    <td className="px-4 py-3.5">
                      {isSuspended ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-state-error">
                          <Ban className="w-3.5 h-3.5" />
                          Suspended
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-state-success">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Active
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleOpenSeatModal(ws)}
                        className="min-h-[44px] min-w-[44px] text-xs font-semibold cursor-pointer"
                      >
                        Allocate Seats
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </div>

      {/* Seat Allocation Dialog */}
      <Dialog
        open={Boolean(selectedWorkspace)}
        onOpenChange={(open) => {
          if (!open) handleCloseSeatModal();
        }}
      >
        <DialogContent
          size="md"
          className="bg-elevated rounded-2xl p-6 shadow-xl border-border-default space-y-4 gap-0"
        >
          {selectedWorkspace && (
            <>
              <DialogTitle className="text-lg font-bold text-fg-primary">
                Adjust Seat Allocation
              </DialogTitle>
              <DialogDescription className="text-xs text-fg-secondary">
                Set the maximum licensed user seat count for{' '}
                <strong>{selectedWorkspace.name}</strong>.
              </DialogDescription>

              <div className="space-y-2">
                <label
                  htmlFor="seat-count-input"
                  className="text-xs font-semibold text-fg-secondary block"
                >
                  Total Allocated Seats (Minimum {selectedWorkspace.currentUsers})
                </label>
                <input
                  id="seat-count-input"
                  type="number"
                  inputMode="numeric"
                  min={selectedWorkspace.currentUsers}
                  step={1}
                  value={seatInput}
                  onChange={(e) => {
                    setSeatInput(e.target.value);
                    setModalError(null);
                  }}
                  aria-invalid={Boolean(modalError)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </div>

              {modalError && (
                <div
                  role="alert"
                  className="rounded-lg border border-state-error/30 bg-state-error/10 px-3 py-2 text-xs text-state-error flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{modalError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3">
                <Button
                  variant="ghost"
                  disabled={savingSeats}
                  onClick={handleCloseSeatModal}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  variant="default"
                  disabled={savingSeats}
                  onClick={() => void handleSaveSeatAllocation()}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer"
                >
                  {savingSeats ? 'Saving...' : 'Save Allocation'}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
