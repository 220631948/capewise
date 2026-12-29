/**
 * ============================================================
 * FILE: src/pages/admin/WorkspacesPage.tsx
 * PURPOSE:
 *   Multi-tenant workspace administration and enterprise governance console.
 *   Provides tenant workspace inspection, seat allocation management, and
 *   canonical role enforcement across super_admin, tenant_admin, and standard_user.
 *
 * RESPONSIBILITIES:
 *   - Scope Firestore tenant reads by canonical role (collection list for
 *     super_admin; single-document getDoc for tenant_admin; blocked for standard_user).
 *   - Display live workspace records, canonical currentUsers/maxUsers seat
 *     allocations, utilization metrics, actual status badges, and optional
 *     tier/contactEmail metadata only when present.
 *   - Persist seat cap updates to canonical maxUsers with honest error handling
 *     and zero fake fallback data.
 *   - Comply with WCAG 2.2 AA touch targets (44px) and Tailwind CSS 4 tokens.
 *
 * ARCHITECTURE ROLE:
 *   Admin workspace mounted under /app/workspaces.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed hardcoded fake Cape Town fallback workspaces, scoped
 *     Firestore reads to canonical role (getDoc for tenant_admin, getDocs for
 *     super_admin), aligned seat fields to canonical currentUsers/maxUsers,
 *     removed fake local-save catch branch, rendered actual status and optional
 *     tier/contactEmail metadata, and changed seat modal input to a validated string.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Building2,
  Users,
  CreditCard,
  Search,
  CheckCircle2,
  AlertTriangle,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table, TableHead } from '@/components/ui/Table';
import { useToast } from '@/components/ui/useToast';
import { db } from '@/lib/firebase';
import { collection, getDoc, getDocs, doc } from 'firebase/firestore';
import { updateDoc } from '@/lib/safeFirestore';
import { toFirestoreDate } from '@/lib/firestoreUtils';
import { normalizeRole } from '@/lib/roles';
import type { Tenant } from '@/lib/tenancy';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface WorkspaceRecord {
  id: string;
  name: string;
  currentUsers: number;
  maxUsers: number;
  status: 'active' | 'suspended';
  tier?: Tenant['tier'];
  contactEmail?: string;
  createdAt?: string;
}

export interface WorkspacesFirestoreAdapter {
  listAllTenants: () => Promise<Array<{ id: string; data: Record<string, unknown> }>>;
  getTenantById: (tenantId: string) => Promise<{ id: string; data: Record<string, unknown> } | null>;
  updateTenantSeatCap: (
    tenantId: string,
    payload: { maxUsers: number; updatedAt: Date }
  ) => Promise<void>;
}

export interface WorkspacesPageProps {
  firestoreAdapter?: WorkspacesFirestoreAdapter;
}

const defaultWorkspacesFirestoreAdapter: WorkspacesFirestoreAdapter = {
  async listAllTenants() {
    const snap = await getDocs(collection(db, 'tenants'));
    return snap.docs.map((d) => ({
      id: d.id,
      data: d.data() as Record<string, unknown>,
    }));
  },
  async getTenantById(tenantId: string) {
    const snap = await getDoc(doc(db, 'tenants', tenantId));
    if (!snap.exists()) {
      return null;
    }
    return {
      id: snap.id,
      data: snap.data() as Record<string, unknown>,
    };
  },
  async updateTenantSeatCap(tenantId: string, payload: { maxUsers: number; updatedAt: Date }) {
    await updateDoc(doc(db, 'tenants', tenantId), payload);
  },
};

function parseNonNegativeInt(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

export function mapTenantDocToWorkspace(
  id: string,
  data: Record<string, unknown>
): WorkspaceRecord {
  const rawName =
    typeof data.name === 'string' && data.name.trim().length > 0
      ? data.name.trim()
      : typeof data.tenantName === 'string' && data.tenantName.trim().length > 0
        ? data.tenantName.trim()
        : 'Unnamed Workspace';

  const rawTier =
    typeof data.tier === 'string' && data.tier.trim().length > 0
      ? (data.tier.trim() as Tenant['tier'])
      : undefined;

  const rawContactEmail =
    typeof data.contactEmail === 'string' && data.contactEmail.trim().length > 0
      ? data.contactEmail.trim()
      : undefined;

  const status: WorkspaceRecord['status'] =
    data.status === 'suspended' ? 'suspended' : 'active';

  return {
    id,
    name: rawName,
    currentUsers: parseNonNegativeInt(data.currentUsers),
    maxUsers: parseNonNegativeInt(data.maxUsers),
    status,
    ...(rawTier !== undefined ? { tier: rawTier } : {}),
    ...(rawContactEmail !== undefined ? { contactEmail: rawContactEmail } : {}),
    createdAt: toFirestoreDate(data.createdAt)?.toISOString(),
  };
}

export function calculateUtilizationPercent(currentUsers: number, maxUsers: number): number {
  if (!Number.isFinite(maxUsers) || maxUsers <= 0) {
    return 0;
  }
  if (!Number.isFinite(currentUsers) || currentUsers <= 0) {
    return 0;
  }
  return Math.round((currentUsers / maxUsers) * 100);
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error;
  }
  return fallback;
}

export const WorkspacesPage: React.FC<WorkspacesPageProps> = ({
  firestoreAdapter = defaultWorkspacesFirestoreAdapter,
}) => {
  useRouteMeta({ title: 'Workspace Management — CapeWise GIS' });
  const auth = useAuth();
  const {
    profile,
    loading: profileLoading,
    isSuperAdmin: profileIsSuperAdmin,
    isTenantAdmin: profileIsTenantAdmin,
  } = useProfile();
  const { toast } = useToast();

  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedWorkspace, setSelectedWorkspace] = useState<WorkspaceRecord | null>(null);
  const [editingSeatsInput, setEditingSeatsInput] = useState<string>('');
  const [savingSeats, setSavingSeats] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  // Canonical three-tier role resolution (claims first, profile second)
  const canonicalRole = normalizeRole(auth.claims?.role ?? auth.role ?? profile?.role);
  const isSuperAdmin =
    Boolean(typeof auth.isSuperAdmin === 'function' ? auth.isSuperAdmin() : auth.isSuperAdmin) ||
    profileIsSuperAdmin ||
    canonicalRole === 'super_admin';
  const isTenantAdmin =
    !isSuperAdmin && (profileIsTenantAdmin || canonicalRole === 'tenant_admin');
  const canAdminister = isSuperAdmin || isTenantAdmin;
  const authOrProfileLoading = Boolean(auth.loading) || profileLoading;
  const tenantId =
    profile?.tenantId ??
    (typeof auth.claims?.tenantId === 'string' ? auth.claims.tenantId : undefined);

  const loadWorkspaces = useCallback(async () => {
    if (authOrProfileLoading) {
      return;
    }

    const requestSeq = ++requestSeqRef.current;

    if (!canAdminister) {
      setWorkspaces([]);
      setLoadError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);

    try {
      if (isSuperAdmin) {
        const docs = await firestoreAdapter.listAllTenants();
        if (requestSeq !== requestSeqRef.current) return;
        setWorkspaces(docs.map((item) => mapTenantDocToWorkspace(item.id, item.data)));
      } else if (isTenantAdmin) {
        if (!tenantId) {
          if (requestSeq !== requestSeqRef.current) return;
          setWorkspaces([]);
        } else {
          const tenantDoc = await firestoreAdapter.getTenantById(tenantId);
          if (requestSeq !== requestSeqRef.current) return;
          setWorkspaces(
            tenantDoc ? [mapTenantDocToWorkspace(tenantDoc.id, tenantDoc.data)] : []
          );
        }
      }
    } catch (err) {
      if (requestSeq !== requestSeqRef.current) return;
      setWorkspaces([]);
      setLoadError(
        getErrorMessage(err, 'Unable to load workspace records. Please check your connection and try again.')
      );
    } finally {
      if (requestSeq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [
    authOrProfileLoading,
    canAdminister,
    firestoreAdapter,
    isSuperAdmin,
    isTenantAdmin,
    tenantId,
  ]);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  const handleOpenSeatModal = (ws: WorkspaceRecord) => {
    setSelectedWorkspace(ws);
    setEditingSeatsInput(String(ws.maxUsers));
    setSaveError(null);
  };

  const trimmedSeatInput = editingSeatsInput.trim();
  const parsedSeatInput = /^\d+$/.test(trimmedSeatInput)
    ? Number.parseInt(trimmedSeatInput, 10)
    : Number.NaN;
  const isSeatInputValid =
    selectedWorkspace !== null &&
    Number.isInteger(parsedSeatInput) &&
    parsedSeatInput >= selectedWorkspace.currentUsers;

  const seatInputValidationMessage =
    selectedWorkspace === null || trimmedSeatInput.length === 0
      ? null
      : !Number.isInteger(parsedSeatInput)
        ? 'Enter a whole number for the maximum seat allocation.'
        : parsedSeatInput < selectedWorkspace.currentUsers
          ? `Seat allocation must be at least ${selectedWorkspace.currentUsers} to cover active members.`
          : null;

  const handleSaveSeatAllocation = async () => {
    if (!selectedWorkspace) return;
    if (!isSeatInputValid) {
      const description =
        seatInputValidationMessage ??
        `Cannot allocate fewer seats than currently active members (${selectedWorkspace.currentUsers}).`;
      setSaveError(description);
      toast({
        title: 'Invalid Seat Count',
        description,
        variant: 'destructive',
      });
      return;
    }

    setSavingSeats(true);
    setSaveError(null);
    try {
      await firestoreAdapter.updateTenantSeatCap(selectedWorkspace.id, {
        maxUsers: parsedSeatInput,
        updatedAt: new Date(),
      });

      setWorkspaces((prev) =>
        prev.map((w) =>
          w.id === selectedWorkspace.id ? { ...w, maxUsers: parsedSeatInput } : w
        )
      );

      toast({
        title: 'Seat Allocation Updated',
        description: `${selectedWorkspace.name} now has ${parsedSeatInput} maximum allocated seats.`,
      });
      setSelectedWorkspace(null);
      setEditingSeatsInput('');
    } catch (err) {
      const description = getErrorMessage(
        err,
        'Could not save seat allocation. Please verify your permissions and try again.'
      );
      setSaveError(description);
      toast({
        title: 'Failed to Update Seat Allocation',
        description,
        variant: 'destructive',
      });
    } finally {
      setSavingSeats(false);
    }
  };

  const normalizedSearch = search.trim().toLowerCase();
  const filtered = normalizedSearch
    ? workspaces.filter(
        (w) =>
          w.name.toLowerCase().includes(normalizedSearch) ||
          (w.contactEmail?.toLowerCase().includes(normalizedSearch) ?? false)
      )
    : workspaces;

  const showTierColumn = workspaces.some((w) => Boolean(w.tier));
  const showContactEmailColumn = workspaces.some((w) => Boolean(w.contactEmail));

  if (authOrProfileLoading) {
    return (
      <div className="p-6 max-w-7xl mx-auto space-y-4" role="status" aria-label="Loading workspaces">
        <Skeleton className="h-10 w-72 rounded-lg" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    );
  }

  if (!canAdminister) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] p-6 text-center">
        <div className="p-4 rounded-full bg-state-warning/10 text-state-warning mb-4">
          <Lock className="w-10 h-10" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold text-fg-primary mb-2">
          Workspace Administration Restricted
        </h1>
        <p className="text-sm text-fg-secondary max-w-md">
          Access to workspace governance, seat licensing, and organization administration requires
          Tenant Admin or Super Admin privileges.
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
            <Building2 className="w-6 h-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-fg-primary font-display">
              Enterprise Workspaces & Governance
            </h1>
          </div>
          <p className="text-sm text-fg-secondary">
            Manage organization workspaces, seat allocations, and access governance.
          </p>
        </div>
      </div>

      {/* Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-border-default bg-elevated flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">Total Workspaces</span>
            <span className="text-2xl font-bold text-fg-primary mt-1 block">
              {workspaces.length}
            </span>
          </div>
          <Building2 className="w-8 h-8 text-surface-400/50" aria-hidden="true" />
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-elevated flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">Active Seats</span>
            <span className="text-2xl font-bold text-state-success mt-1 block">
              {workspaces.reduce((acc, w) => acc + w.currentUsers, 0)}
            </span>
          </div>
          <Users className="w-8 h-8 text-surface-400/50" aria-hidden="true" />
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-elevated flex items-center justify-between">
          <div>
            <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">Total Capacity</span>
            <span className="text-2xl font-bold text-primary-600 dark:text-primary-400 mt-1 block">
              {workspaces.reduce((acc, w) => acc + w.maxUsers, 0)}
            </span>
          </div>
          <CreditCard className="w-8 h-8 text-surface-400/50" aria-hidden="true" />
        </div>
      </div>

      {/* Filter / Search Bar */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400" aria-hidden="true" />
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

      {/* Loading / Error / Empty / Table States */}
      {loading ? (
        <div
          role="status"
          aria-label="Loading workspaces"
          className="rounded-xl border border-border-default bg-elevated p-6 space-y-3"
        >
          <p className="text-sm font-medium text-fg-secondary">Loading workspaces...</p>
          <Skeleton className="h-12 w-full rounded-lg" />
          <Skeleton className="h-12 w-full rounded-lg" />
        </div>
      ) : loadError ? (
        <InlineAlert
          variant="error"
          title="Unable to load workspaces"
          className="p-5 flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
        >
          <div className="space-y-1">
            <p className="text-sm">{loadError}</p>
          </div>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => void loadWorkspaces()}
            className="min-h-[44px] min-w-[44px] gap-2 shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            Retry
          </Button>
        </InlineAlert>
      ) : workspaces.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No workspaces found"
          description={
            isSuperAdmin
              ? 'No organization workspaces have been provisioned yet.'
              : 'No workspace record is currently available for your account.'
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching workspaces"
          description="No workspaces match your current search filter."
        />
      ) : (
        <div className="rounded-xl border border-border-default overflow-hidden bg-elevated shadow-2xs">
          <Table disableWrapper caption="Organization workspaces and seat utilization" className="w-full text-left text-sm border-collapse">
            <thead className="bg-muted/60 text-xs font-semibold uppercase text-fg-secondary border-b border-border-default">
              <tr>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">Workspace Name</TableHead>
                {showTierColumn && (
                  <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">Subscription Tier</TableHead>
                )}
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">Seat Utilization</TableHead>
                {showContactEmailColumn && (
                  <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">Contact Email</TableHead>
                )}
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit">Status</TableHead>
                <TableHead className="h-auto px-4 py-3 font-semibold text-inherit text-right">Actions</TableHead>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {filtered.map((ws) => {
                const utilPercent = calculateUtilizationPercent(ws.currentUsers, ws.maxUsers);
                const isSuspended = ws.status === 'suspended';
                return (
                  <tr key={ws.id} className="hover:bg-muted/50 transition-colors">
                    <td className="px-4 py-3.5 font-medium text-fg-primary">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
                        <span>{ws.name}</span>
                      </div>
                    </td>
                    {showTierColumn && (
                      <td className="px-4 py-3.5 capitalize text-fg-secondary">
                        {ws.tier ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-muted text-fg-primary">
                            {ws.tier}
                          </span>
                        ) : null}
                      </td>
                    )}
                    <td className="px-4 py-3.5 text-fg-secondary">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span>{ws.currentUsers} / {ws.maxUsers} seats</span>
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
                    {showContactEmailColumn && (
                      <td className="px-4 py-3.5 text-fg-secondary font-mono text-xs">
                        {ws.contactEmail ?? null}
                      </td>
                    )}
                    <td className="px-4 py-3.5">
                      {isSuspended ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-state-error-bg px-2.5 py-0.5 text-xs font-semibold text-state-error">
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                          Suspended
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-state-success-bg px-2.5 py-0.5 text-xs font-semibold text-state-success">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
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
        </div>
      )}

      {/* Seat Allocation Dialog */}
      <Dialog
        open={Boolean(selectedWorkspace)}
        onOpenChange={(open) => {
          if (!open && !savingSeats) {
            setSelectedWorkspace(null);
            setSaveError(null);
          }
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
                Set the maximum licensed user seat count for <strong>{selectedWorkspace.name}</strong>.
              </DialogDescription>

              <div className="space-y-2">
                <label htmlFor="seat-count-input" className="text-xs font-semibold text-fg-secondary block">
                  Total Allocated Seats (Minimum {selectedWorkspace.currentUsers})
                </label>
                <input
                  id="seat-count-input"
                  type="number"
                  inputMode="numeric"
                  min={selectedWorkspace.currentUsers}
                  value={editingSeatsInput}
                  onChange={(e) => {
                    setEditingSeatsInput(e.target.value);
                    setSaveError(null);
                  }}
                  aria-invalid={Boolean(seatInputValidationMessage || saveError)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
                {seatInputValidationMessage && (
                  <p className="text-xs text-state-error" role="alert">
                    {seatInputValidationMessage}
                  </p>
                )}
              </div>

              {saveError && (
                <InlineAlert variant="error" title="Could not save seat allocation">
                  {saveError}
                </InlineAlert>
              )}

              <div className="flex items-center justify-end gap-2 pt-3">
                <Button
                  variant="ghost"
                  disabled={savingSeats}
                  onClick={() => {
                    setSelectedWorkspace(null);
                    setSaveError(null);
                  }}
                  className="min-h-[44px] min-w-[44px] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  variant="default"
                  disabled={savingSeats || !isSeatInputValid}
                  onClick={() => void handleSaveSeatAllocation()}
                  className="min-h-[44px] min-w-[44px] text-xs font-semibold cursor-pointer"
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
