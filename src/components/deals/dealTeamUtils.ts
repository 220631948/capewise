/**
 * ============================================================
 * FILE: src/components/deals/dealTeamUtils.ts
 * PURPOSE:
 *   Pure teammate directory normalization and UID-to-display-name
 *   resolution helpers for the shared tenant deal pipeline.
 *   Prevents raw Firebase UIDs from surfacing on Kanban cards,
 *   pipeline tables, and dossier drawers.
 *
 * RESPONSIBILITIES:
 *   - Normalize raw Firestore user records returned by getTenantUsers()
 *   - Build O(1) UID-to-member lookup maps
 *   - Resolve deal assignees and owners to human-readable display names or emails
 *
 * ARCHITECTURE ROLE:
 *   Shared helper consumed by DealsPage.tsx, KanbanCard.tsx, and
 *   DealDossierDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - TenantMemberOption (interface)
 *   - normalizeTenantMembers, buildMemberMap, resolveMemberLabel, formatDealAssignees
 *
 * DEPENDENCIES:
 *   - @/types/domain (DealRecord)
 *
 * DATA FLOW:
 *   Input: raw tenant user records + deal.assignedTo / deal.ownerUid
 *   Output: sorted TenantMemberOption[] and human-readable assignee labels
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for shared tenant pipeline teammate assignment and display.
 *
 * AI AGENT NOTES:
 *   - Never expose raw Firebase UIDs when a display name or email is available.
 * ============================================================
 */

import type { DealRecord } from '@/types/domain';

export interface TenantMemberOption {
  uid: string;
  displayName: string;
  email?: string;
  role?: string;
}

export interface CurrentUserIdentity {
  uid?: string | null;
  displayName?: string | null;
  email?: string | null;
}

export function normalizeTenantMembers(
  rawUsers: Array<Record<string, unknown>>,
): TenantMemberOption[] {
  const seen = new Set<string>();
  const members: TenantMemberOption[] = [];

  for (const raw of rawUsers) {
    const uid = typeof raw.uid === 'string' && raw.uid.trim() ? raw.uid.trim() : '';
    if (!uid || seen.has(uid)) continue;

    const fullName = typeof raw.fullName === 'string' ? raw.fullName.trim() : '';
    const displayName = typeof raw.displayName === 'string' ? raw.displayName.trim() : '';
    const email = typeof raw.email === 'string' ? raw.email.trim() : '';
    const role = typeof raw.role === 'string' ? raw.role.trim() : undefined;

    const label = fullName || displayName || email;
    if (!label) continue;

    seen.add(uid);
    members.push({
      uid,
      displayName: label,
      email: email || undefined,
      role,
    });
  }

  members.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return members;
}

export function buildMemberMap(
  members: TenantMemberOption[],
  currentUser?: CurrentUserIdentity | null,
): Map<string, TenantMemberOption> {
  const map = new Map<string, TenantMemberOption>();
  for (const m of members) {
    map.set(m.uid, m);
  }
  if (currentUser?.uid && !map.has(currentUser.uid)) {
    const label =
      (typeof currentUser.displayName === 'string' && currentUser.displayName.trim()) ||
      (typeof currentUser.email === 'string' && currentUser.email.trim()) ||
      'You';
    map.set(currentUser.uid, {
      uid: currentUser.uid,
      displayName: label,
      email: currentUser.email ?? undefined,
    });
  }
  return map;
}

export function resolveMemberLabel(
  uid: string | undefined | null,
  memberMap: Map<string, TenantMemberOption>,
  currentUser?: CurrentUserIdentity | null,
): string {
  const trimmed = typeof uid === 'string' ? uid.trim() : '';
  if (!trimmed) return 'Unassigned';
  if (trimmed === 'system') return 'Demo';
  if (trimmed === 'guest-analyst') return 'Guest Analyst';

  const member = memberMap.get(trimmed);
  if (member) {
    return member.displayName || member.email || 'Team member';
  }

  if (currentUser?.uid && trimmed === currentUser.uid) {
    return currentUser.displayName?.trim() || currentUser.email?.trim() || 'You';
  }

  if (trimmed.includes('@')) {
    return trimmed;
  }

  return 'Team member';
}

export function formatDealAssignees(
  deal: Pick<DealRecord, 'assignedTo' | 'ownerUid'>,
  memberMap: Map<string, TenantMemberOption>,
  currentUser?: CurrentUserIdentity | null,
): string {
  const assignees = Array.isArray(deal.assignedTo)
    ? deal.assignedTo.filter((uid): uid is string => typeof uid === 'string' && uid.trim().length > 0)
    : [];

  if (assignees.length > 0) {
    return assignees.map((uid) => resolveMemberLabel(uid, memberMap, currentUser)).join(', ');
  }

  return resolveMemberLabel(deal.ownerUid, memberMap, currentUser);
}
