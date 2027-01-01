/**
 * ============================================================
 * FILE: src/pages/app/TenantDashboard.tsx
 * PURPOSE:
 *   Tenant workspace administration dashboard. Summarizes organization
 *   staff, GIS assets, and pipelines, lists team members with impersonation
 *   and search, and provides user creation for tenant admins/super admins.
 *
 * RESPONSIBILITIES:
 *   - Load team members from Firestore scoped by tenantId
 *   - Render workspace stat cards and audit trail
 *   - Support impersonating tenant users into the map workspace
 *   - Create users via CreateUserModal (role gated)
 *
 * ARCHITECTURE ROLE:
 *   Tenant admin landing page in the /app section; reads user_profiles
 *   scoped to the current tenant.
 *
 * KEY ELEMENTS:
 *   - TenantDashboard component (named export)
 *   - loadData Firestore member loader
 *   - handleImpersonateUser flow
 *   - AuditTrail and CreateUserModal composition
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (db), firebase/firestore (collection, query, where, getDocs)
 *   - @/contexts/useProfile, ImpersonationContext
 *   - @/components/audit/AuditTrail, @/components/admin/CreateUserModal
 *   - lucide-react icons; react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     profile.tenantId; Firestore user_profiles query
 *   Output:
 *     Team directory UI; impersonation sessions; user creation
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Replaced hardcoded DEMO counts on Active Projects, Drawings & Parcels,
 *     and Active Tasks & Checklists with live Firestore queries (getCountFromServer for
 *     tenant-scoped saved_projects and drawings; ownerUid-scoped open tasks).
 *   - Error feedback via useToast (no native alert()).
 *   - 2026-09-04 UI/UX: team table gains sr-only caption, scope=col, tabular-nums;
 *     role pill minimum 11px.
 *   - 2026-09-04 UI/UX: team search placeholder names name-or-email pattern.
 *
 * AI AGENT NOTES:
 *   - All four headline stat cards derive from live Firestore queries
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useProfile } from '@/contexts/useProfile';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs, getCountFromServer } from 'firebase/firestore';
import { Building2, Users, FolderKanban, Activity, LogIn, Search, RefreshCw, Key, UserPlus } from 'lucide-react';
import { AuditTrail } from '@/components/audit/AuditTrail';
import { CreateUserModal } from '@/components/admin/CreateUserModal';
import { ViewAsJustificationDialog } from '@/components/admin/ViewAsJustificationDialog';
import { useToast } from '@/components/ui/useToast';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { formatRoleLabel, formatWorkspaceLabel } from '@/utils/displayCopy';
import { fetchWithAuthRetry } from '@/utils/apiConfig';

export interface TenantDashboardStats {
  memberCount: number;
  projectCount: number;
  drawingsCount: number;
  activeTasks: number;
}

export interface TenantDashboardSnapshot {
  users: any[];
  stats: TenantDashboardStats;
}

export interface TenantDashboardProps {
  statsLoader?: (tenantId: string, ownerUid?: string) => Promise<TenantDashboardSnapshot>;
}

export async function fetchTenantDashboardData(
  tenantId: string,
  ownerUid?: string,
): Promise<TenantDashboardSnapshot> {
  const usersQuery = query(collection(db, 'user_profiles'), where('tenantId', '==', tenantId));
  const projectsQuery = query(collection(db, 'saved_projects'), where('tenantId', '==', tenantId));
  const drawingsQuery = query(collection(db, 'drawings'), where('tenantId', '==', tenantId));
  const tasksPromise = ownerUid
    ? getDocs(query(collection(db, 'tasks'), where('ownerUid', '==', ownerUid)))
    : Promise.resolve(null);

  const [usersResult, projectsResult, drawingsResult, tasksResult] = await Promise.allSettled([
    getDocs(usersQuery),
    getCountFromServer(projectsQuery),
    getCountFromServer(drawingsQuery),
    tasksPromise,
  ]);

  if (usersResult.status === 'rejected') {
    throw usersResult.reason;
  }

  const items = usersResult.value.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  }));
  const uniqueItems = Array.from(new Map(items.map((item) => [item.id, item])).values());

  const projectCount =
    projectsResult.status === 'fulfilled' ? projectsResult.value.data().count : 0;
  const drawingsCount =
    drawingsResult.status === 'fulfilled' ? drawingsResult.value.data().count : 0;
  const activeTasks =
    tasksResult.status === 'fulfilled' && tasksResult.value
      ? tasksResult.value.docs.filter((doc) => doc.data().status !== 'done').length
      : 0;

  if (projectsResult.status === 'rejected') {
    console.warn('Failed to fetch tenant project count:', projectsResult.reason);
  }
  if (drawingsResult.status === 'rejected') {
    console.warn('Failed to fetch tenant drawings count:', drawingsResult.reason);
  }
  if (tasksResult.status === 'rejected') {
    console.warn('Failed to fetch open tasks count:', tasksResult.reason);
  }

  return {
    users: uniqueItems,
    stats: {
      memberCount: uniqueItems.length,
      projectCount,
      drawingsCount,
      activeTasks,
    },
  };
}

export async function fetchViewAsTenantDashboardData(): Promise<TenantDashboardSnapshot & { tenantName?: string | null }> {
  const res = await fetchWithAuthRetry('/api/view-as/tenant-dashboard', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Failed to load read-only View-As workspace [HTTP ${res.status}]`);
  }
  return {
    users: Array.isArray(data.users) ? data.users : [],
    stats: data.stats ?? {
      memberCount: 0,
      projectCount: 0,
      drawingsCount: 0,
      activeTasks: 0,
    },
    tenantName: typeof data.tenantName === 'string' ? data.tenantName : null,
  };
}

export const TenantDashboard: React.FC<TenantDashboardProps> = ({
  statsLoader = fetchTenantDashboardData,
} = {}) => {
  useRouteMeta({ title: 'Workspace Administration — CapeWise GIS' });
  const navigate = useNavigate();
  const { profile, isSuperAdmin } = useProfile();
  const { impersonateUser, isImpersonating, targetUser } = useImpersonation();
  const { toast } = useToast();
  const [users, setUsers] = useState<any[]>([]);
  const [viewAsTenantName, setViewAsTenantName] = useState<string | null>(null);
  const [stats, setStats] = useState<TenantDashboardStats>({
    memberCount: 0,
    projectCount: 0,
    drawingsCount: 0,
    activeTasks: 0,
  });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [impingUid, setImpingUid] = useState<string | null>(null);
  const [pendingViewAsTarget, setPendingViewAsTarget] = useState<{ uid: string; email: string } | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const loadData = async () => {
    if (isImpersonating) {
      setLoading(true);
      try {
        const snapshot = await fetchViewAsTenantDashboardData();
        setUsers(snapshot.users);
        setStats(snapshot.stats);
        setViewAsTenantName(snapshot.tenantName ?? null);
      } catch (e: any) {
        console.warn('Failed to fetch View-As tenant dashboard:', e);
        toast({
          title: 'Load Error',
          description: `Error fetching View-As workspace data: ${e.message}`,
          variant: 'destructive',
        });
        setUsers([]);
        setStats({
          memberCount: 0,
          projectCount: 0,
          drawingsCount: 0,
          activeTasks: 0,
        });
      } finally {
        setLoading(false);
      }
      return;
    }

    setViewAsTenantName(null);
    if (!profile?.tenantId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const snapshot = await statsLoader(profile.tenantId, profile.uid);
      setUsers(snapshot.users);
      setStats(snapshot.stats);
      toast({
        title: 'Workspace Synced',
        description: `Synced ${snapshot.stats.memberCount} team members and live workspace counts.`,
        variant: 'default',
      });
    } catch (e: any) {
      console.warn('Failed to fetch tenant specifics from Firestore:', e);
      toast({
        title: 'Load Error',
        description: `Error fetching tenant workspace data: ${e.message}`,
        variant: 'destructive',
      });
      setUsers([]);
      setStats({
        memberCount: 0,
        projectCount: 0,
        drawingsCount: 0,
        activeTasks: 0,
      });
    } finally {
      setLoading(false);
    }
  };

  const handleImpersonateUser = (targetUid: string, targetEmail: string) => {
    if (isImpersonating) {
      toast({
        title: "View-As Blocked",
        description: "You are already in a View-As session. Please end the current session first.",
        variant: "warning"
      });
      return;
    }
    setPendingViewAsTarget({ uid: targetUid, email: targetEmail });
  };

  const confirmImpersonateUser = async (justification: string) => {
    if (!pendingViewAsTarget) return;
    const { uid: targetUid } = pendingViewAsTarget;
    setImpingUid(targetUid);
    try {
      await impersonateUser(targetUid, justification);
      setPendingViewAsTarget(null);
      // Switch to General map View to browse on behalf of the user
      navigate('/app/map');
    } catch (err: any) {
      toast({
        title: "View-As Error",
        description: "Could not start View-As session: " + err.message,
        variant: "destructive"
      });
    } finally {
      setImpingUid(null);
    }
  };

  const loadDataRef = React.useRef(loadData);
  loadDataRef.current = loadData;

  useEffect(() => {
    loadDataRef.current();
  }, [profile, isImpersonating, targetUser?.uid]);

  const filteredTeam = users.filter(u =>
    u.fullName?.toLowerCase().includes(search.toLowerCase()) ||
    u.email?.toLowerCase().includes(search.toLowerCase()) ||
    u.role?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div id="tenant-dashboard-container" className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-fg-primary font-display flex items-center gap-2">
            <Building2 className="w-6 h-6 text-state-success shrink-0" />
            Workspace Administration — {formatWorkspaceLabel({ tenantName: isImpersonating ? (viewAsTenantName ?? undefined) : profile?.tenantName, tenantId: isImpersonating ? (targetUser?.tenantId ?? undefined) : profile?.tenantId, fallback: 'City of Cape Town Portal' })}
          </h1>
          <p className="text-surface-500 text-xs mt-1">
            Overview of organization staff, GIS assets, work pipelines, and local permissions controls.
          </p>
        </div>

        <div className="flex gap-2">
          {(profile?.role === 'tenant_admin' || isSuperAdmin) && !isImpersonating ? (
             <button
              onClick={() => setShowCreateModal(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-state-success-solid border border-state-success-border text-[11px] font-bold tracking-wide uppercase text-state-success-on-solid hover:bg-state-success-solid/90 hover:text-state-success-on-solid cursor-pointer transition-colors shadow-sm"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Create User</span>
            </button>
          ) : null}
          <button
            onClick={loadData}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-elevated border border-border-control text-xs font-semibold text-fg-secondary hover:text-surface-900 dark:hover:text-white cursor-pointer transition-colors shadow-xs"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync Workspace</span>
          </button>
        </div>
      </div>

      {/* Live Workspace Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Workspace Team', value: stats.memberCount, icon: Users, desc: 'Registered active analysts', color: 'text-state-success bg-state-success-bg dark:bg-state-success/10 border-state-success-border dark:border-state-success/20' },
          { label: 'Active Projects', value: stats.projectCount, icon: FolderKanban, desc: 'Saved tenant workspaces', color: 'text-primary-600 dark:text-primary-400 bg-primary-50 dark:bg-primary-500/10 border-primary-100 dark:border-primary-500/20' },
          { label: 'Drawings & Parcels', value: stats.drawingsCount, icon: Activity, desc: 'Layer annotations created', color: 'text-state-warning bg-state-warning-bg dark:bg-state-warning/10 border-state-warning-border dark:border-state-warning/20' },
          { label: 'Active Tasks & Checklists', value: stats.activeTasks, icon: Key, desc: 'Your open checklist items', color: 'text-state-error bg-state-error-bg dark:bg-state-error/10 border-state-error-border dark:border-state-error/20' },
        ].map((item) => (
          <div
            key={item.label}
            className="p-5 rounded-xl bg-elevated border border-border-default flex items-center justify-between gap-4 shadow-sm"
          >
            <div className="space-y-1.5 min-w-0">
              <span className="text-[10px] font-mono uppercase tracking-wider text-surface-500 flex items-center gap-1.5">
                {item.label}
              </span>
              <span className="text-2xl font-bold text-fg-primary tracking-tight tabular-nums">
                {item.value}
              </span>
              <span className="text-[10px] text-fg-secondary dark:text-surface-500 block truncate">
                {item.desc}
              </span>
            </div>
            <div className={`p-3 rounded-lg border ${item.color} shrink-0`}>
              <item.icon className="w-5 h-5" aria-hidden="true" />
            </div>
          </div>
        ))}
      </div>

      {/* Team Impersonation Portal */}
      <div className="p-5 rounded-xl bg-elevated border border-border-default shadow-md space-y-4">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-border-default">
          <div>
            <h2 className="font-semibold text-fg-primary text-sm">Workspace Team Impersonation Portal</h2>
            <p className="text-surface-500 text-[11px] mt-0.5">
              Impersonate workspace users to browse or audit drawing datasets and checklists.
            </p>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-elevated w-full sm:max-w-xs border border-border-default focus-within:border-state-success transition-all shadow-xs">
            <label htmlFor="tenant-team-search-input" className="sr-only">Search team members</label>
            <Search className="w-3.5 h-3.5 text-surface-400 dark:text-surface-500 shrink-0" />
            <input
              id="tenant-team-search-input"
              name="tenantTeamSearch"
              type="text"
              placeholder="Search team by name or email..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              aria-label="Search team members"
              className="bg-transparent border-0 text-fg-primary outline-none placeholder-surface-400 dark:placeholder-surface-600 text-xs w-full"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums text-fg-secondary">
            <caption className="sr-only">Tenant team members with email, role and workspace session audit.</caption>
            <thead className="bg-elevated/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-border-default">
              <tr>
                <th scope="col" className="py-2.5 px-3">Team Member Details</th>
                <th scope="col" className="py-2.5 px-3">Primary Email</th>
                <th scope="col" className="py-2.5 px-3">Organizational Role</th>
                <th scope="col" className="py-2.5 px-3 text-right">Audit Workspace Session</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {loading ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-fg-secondary">
                    Sourcing team list...
                  </td>
                </tr>
              ) : filteredTeam.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-fg-secondary">
                    No matching members.
                  </td>
                </tr>
              ) : (
                filteredTeam.map((user, index) => {
                  const isSelf = user.id === profile?.uid;
                  return (
                    <tr key={`${user.id || user.uid}-${index}`} className="hover:bg-muted/10 transition-colors">
                      <td className="py-3 px-3 font-semibold text-fg-primary">
                        {user.fullName || 'Workspace Analyst'}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-fg-secondary">
                        {user.email}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`px-2 py-0.5 rounded text-[11px] font-bold tracking-wide border ${
                          user.role === 'tenant_admin'
                            ? "bg-state-success-bg dark:bg-state-success/10 text-state-success border-state-success-border dark:border-state-success/20"
                            : "bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-400 border-primary-100 dark:border-primary-500/20"
                        }`}>
                          {formatRoleLabel(user.role)}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        {isSelf ? (
                          <span className="text-[10px] text-fg-secondary dark:text-surface-500">You (Owner)</span>
                        ) : (
                          <button
                            onClick={() => handleImpersonateUser(user.id, user.email)}
                            disabled={impingUid === user.id || isImpersonating}
                            className="inline-flex items-center gap-1 min-h-6 px-3 py-1 bg-elevated border border-border-control hover:bg-state-success/15 dark:hover:bg-state-success-bg hover:text-state-success hover:border-state-success-border text-[10px] font-bold text-fg-secondary rounded-md cursor-pointer transition-all disabled:opacity-45 shadow-xs"
                          >
                            <LogIn className="w-3 h-3 shrink-0" />
                            <span>{impingUid === user.id ? 'Starting...' : 'View As'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Trail */}
      <AuditTrail />

      {showCreateModal && !isImpersonating && (
        <CreateUserModal
          onClose={() => setShowCreateModal(false)}
          onSuccess={() => {
            toast({
              title: "User Created",
              description: "User successfully created and initialized.",
              variant: "success"
            });
            loadData();
          }}
          fixedTenantId={isSuperAdmin ? undefined : profile?.tenantId}
          isSuperAdmin={isSuperAdmin}
        />
      )}
      <ViewAsJustificationDialog
        open={Boolean(pendingViewAsTarget)}
        onOpenChange={(open) => {
          if (!open) setPendingViewAsTarget(null);
        }}
        targetLabel={pendingViewAsTarget?.email || pendingViewAsTarget?.uid || 'Target User'}
        isSubmitting={Boolean(impingUid)}
        onConfirm={confirmImpersonateUser}
      />
    </div>
  );
};
