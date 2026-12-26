/**
 * ============================================================
 * FILE: src/hooks/useTenantDirectory.ts
 * PURPOSE:
 *   Resolves tenant member display names and emails using getTenantUsers
 *   (src/lib/tenancy.ts) so collaborative deal surfaces never expose raw
 *   Firebase UIDs.
 *
 * RESPONSIBILITIES:
 *   - Load tenant directory members for the active organization tenant
 *   - Always include the signed-in user as a guaranteed fallback entry
 *   - Provide deterministic display-label resolvers for single UIDs and
 *     assignedTo arrays
 *   - Cleanly cancel stale in-flight fetches on unmount or tenant switch
 *
 * ARCHITECTURE ROLE:
 *   Lightweight read-only directory hook consumed by DealsPage, KanbanCard,
 *   EditDealDialog, and AddDealDialog.
 *
 * KEY ELEMENTS:
 *   - TenantDirectoryMember (interface)
 *   - resolveMemberLabel, resolveDealAssigneesLabel (pure helpers)
 *   - useTenantDirectory() (React hook)
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useMemo, useCallback)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/contexts/WorkspaceContext (useWorkspace)
 *   - @/lib/tenancy (getTenantUsers)
 *
 * DATA FLOW:
 *   Input: authenticated user + effective tenantId
 *   Output: members[], memberByUid map, resolveUserLabel, resolveAssigneesLabel
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for teammate name/email resolution and assignee
 *     picker/filtering across the collaborative deals pipeline.
 *
 * AI AGENT NOTES:
 *   - Never query Firestore when unauthenticated or in solo mode without a
 *     real organization tenantId so unit tests and guest sessions stay fast.
 * ============================================================
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getTenantUsers } from '@/lib/tenancy';

export interface TenantDirectoryMember {
  uid: string;
  displayName: string;
  email: string;
  role: string;
}

export function resolveMemberLabel(member: Pick<TenantDirectoryMember, 'displayName' | 'email'>): string {
  const name = member.displayName.trim();
  const email = member.email.trim();
  if (name) return name;
  if (email) return email;
  return 'Team Member';
}

export function resolveUserLabelFromMap(
  uid: string | null | undefined,
  memberByUid: ReadonlyMap<string, TenantDirectoryMember>,
): string {
  if (!uid || !uid.trim()) return 'Unassigned';
  const trimmed = uid.trim();
  if (trimmed === 'system') return 'CapeWise Demo';
  if (trimmed === 'guest-analyst') return 'Guest Analyst';
  const found = memberByUid.get(trimmed);
  if (found) {
    return resolveMemberLabel(found);
  }
  return 'Team Member';
}

export function resolveDealAssigneesLabel(
  assignedTo: string[] | undefined,
  ownerUid: string | undefined,
  memberByUid: ReadonlyMap<string, TenantDirectoryMember>,
): string {
  const list = Array.isArray(assignedTo) ? assignedTo.filter((id) => Boolean(id && id.trim())) : [];
  if (list.length > 0) {
    return list.map((uid) => resolveUserLabelFromMap(uid, memberByUid)).join(', ');
  }
  return resolveUserLabelFromMap(ownerUid, memberByUid);
}

export function useTenantDirectory() {
  const { user, claims } = useAuth();
  const { activeProject } = useWorkspace();
  const [remoteMembers, setRemoteMembers] = useState<TenantDirectoryMember[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const orgTenantId = useMemo(() => {
    const claimTenant =
      typeof claims?.tenantId === 'string' && claims.tenantId.trim() ? claims.tenantId.trim() : null;
    const userTenant =
      typeof (user as { tenantId?: unknown } | null)?.tenantId === 'string' &&
      String((user as { tenantId?: unknown } | null)?.tenantId).trim()
        ? String((user as { tenantId?: unknown } | null)?.tenantId).trim()
        : null;
    const projectTenant =
      typeof activeProject?.tenantId === 'string' && activeProject.tenantId.trim()
        ? activeProject.tenantId.trim()
        : null;
    const resolved = claimTenant || userTenant || projectTenant;
    if (!resolved || (user?.uid && resolved === user.uid)) {
      return null;
    }
    return resolved;
  }, [claims, user, activeProject]);

  useEffect(() => {
    if (!user?.uid || !orgTenantId) {
      setRemoteMembers([]);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    getTenantUsers(orgTenantId)
      .then((rows) => {
        if (cancelled) return;
        const normalized: TenantDirectoryMember[] = rows
          .map((row) => {
            const uid = typeof row.uid === 'string' ? row.uid.trim() : '';
            if (!uid) return null;
            const displayName =
              (typeof row.fullName === 'string' && row.fullName.trim()) ||
              (typeof row.displayName === 'string' && row.displayName.trim()) ||
              '';
            const email = typeof row.email === 'string' ? row.email.trim() : '';
            const role = typeof row.role === 'string' ? row.role : 'standard_user';
            return { uid, displayName, email, role };
          })
          .filter((item): item is TenantDirectoryMember => item !== null)
          .sort((a, b) => resolveMemberLabel(a).localeCompare(resolveMemberLabel(b)));
        setRemoteMembers(normalized);
      })
      .catch((err) => {
        if (!cancelled) {
          console.warn('Unable to load tenant directory:', err);
          setRemoteMembers([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid, orgTenantId]);

  const members = useMemo(() => {
    const byUid = new Map<string, TenantDirectoryMember>();
    for (const member of remoteMembers) {
      byUid.set(member.uid, member);
    }
    if (user?.uid && !byUid.has(user.uid)) {
      byUid.set(user.uid, {
        uid: user.uid,
        displayName: user.displayName?.trim() || '',
        email: user.email?.trim() || '',
        role: typeof claims?.role === 'string' ? claims.role : 'standard_user',
      });
    }
    return Array.from(byUid.values()).sort((a, b) =>
      resolveMemberLabel(a).localeCompare(resolveMemberLabel(b)),
    );
  }, [remoteMembers, user, claims?.role]);

  const memberByUid = useMemo(() => {
    const map = new Map<string, TenantDirectoryMember>();
    for (const member of members) {
      map.set(member.uid, member);
    }
    return map;
  }, [members]);

  const resolveUserLabel = useCallback(
    (uid: string | null | undefined) => resolveUserLabelFromMap(uid, memberByUid),
    [memberByUid],
  );

  const resolveAssigneesLabel = useCallback(
    (assignedTo?: string[], ownerUid?: string) =>
      resolveDealAssigneesLabel(assignedTo, ownerUid, memberByUid),
    [memberByUid],
  );

  return {
    members,
    memberByUid,
    isLoading,
    resolveUserLabel,
    resolveAssigneesLabel,
  };
}
