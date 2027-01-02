/**
 * ============================================================
 * FILE: src/server/services/planningAgentActivityStore.ts
 * PURPOSE:
 *   Durable, tenant-scoped Firestore persistence for Planning Studio
 *   agent activity logs. Replaces ephemeral process-local activity maps
 *   so tenant audit trails survive Cloud Run restarts and multi-instance
 *   scaling.
 *
 * RESPONSIBILITIES:
 *   - Persist validated PlanningAgentActivity records scoped by verified tenantId
 *   - Fetch recent tenant-scoped activities sorted descending by timestamp
 *   - Sanitize stored fields and ensure raw tenantId is never leaked into
 *     user-visible activity messages
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side store consumed by agentStreamRoutes.ts (writes),
 *   planningWorkspaceRoutes.ts (reads), and server.ts (legacy execute writes).
 *
 * KEY ELEMENTS:
 *   - PLANNING_AGENT_ACTIVITY_COLLECTION
 *   - recordPlanningAgentActivity
 *   - fetchPlanningAgentActivities
 *
 * DEPENDENCIES:
 *   - firebase-admin/firestore (Firestore)
 *   - ../../types/planning.ts (PlanningAgentActivity)
 *
 * DATA FLOW:
 *   Input: Verified tenantId, PlanningAgentActivity payload, optional actor metadata
 *   Output: Persisted Firestore document or tenant-scoped PlanningAgentActivity[]
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for durable Firestore planning agent audit trail.
 *
 * AI AGENT NOTES:
 *   - Always derive tenantId from verified req.auth tokens, never from request body/query.
 *   - Query by `.where('tenantId', '==', tenantId).limit(limit)` and sort in memory
 *     so no composite Firestore index is required.
 * ============================================================
 */

import type { Firestore } from 'firebase-admin/firestore';
import type { PlanningAgentActivity } from '../../types/planning.ts';

export const PLANNING_AGENT_ACTIVITY_COLLECTION = 'planning_agent_activities';
export const DEFAULT_PLANNING_ACTIVITY_LIMIT = 50;

const ALLOWED_STATUSES = new Set<PlanningAgentActivity['status']>([
  'started',
  'success',
  'warning',
  'rejected_policy',
]);

function normalizeStatus(raw: unknown): PlanningAgentActivity['status'] {
  if (typeof raw === 'string' && ALLOWED_STATUSES.has(raw as PlanningAgentActivity['status'])) {
    return raw as PlanningAgentActivity['status'];
  }
  return 'success';
}

function sanitizeActivityField(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  let out = '';
  for (let i = 0; i < raw.length && out.length < maxLen; i += 1) {
    const code = raw.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f)
    ) {
      continue;
    }
    out += raw[i];
  }
  return out.trim();
}

export interface RecordPlanningAgentActivityMeta {
  userId?: string;
  source?: 'agent_stream' | 'legacy_execute';
}

/**
 * Persists a tenant-scoped PlanningAgentActivity entry in Firestore.
 * Safe no-op when Firestore is unavailable or tenantId is blank.
 */
export async function recordPlanningAgentActivity(
  db: Firestore | null,
  tenantId: string,
  entry: PlanningAgentActivity,
  meta?: RecordPlanningAgentActivityMeta,
): Promise<void> {
  const safeTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!db || !safeTenantId) {
    return;
  }

  const docId = sanitizeActivityField(entry.id, 128) || `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const payload: Record<string, unknown> = {
    id: docId,
    tenantId: safeTenantId,
    timestamp: sanitizeActivityField(entry.timestamp, 64) || new Date().toISOString(),
    action: sanitizeActivityField(entry.action, 200) || 'Executed planning agent workflow',
    toolInvoked: sanitizeActivityField(entry.toolInvoked, 160) || 'agent_stream',
    inputParamsSummary: sanitizeActivityField(entry.inputParamsSummary, 200),
    status: normalizeStatus(entry.status),
    message: sanitizeActivityField(entry.message, 400) || 'Completed planning agent run',
  };

  if (entry.evidenceRefId) {
    payload.evidenceRefId = sanitizeActivityField(entry.evidenceRefId, 128);
  }
  if (meta?.userId) {
    payload.userId = sanitizeActivityField(meta.userId, 128);
  }
  if (meta?.source) {
    payload.source = meta.source;
  }

  await db.collection(PLANNING_AGENT_ACTIVITY_COLLECTION).doc(docId).set(payload);
}

/**
 * Loads recent tenant-scoped PlanningAgentActivity entries from Firestore,
 * sorted descending by ISO timestamp. Returns an empty array if Firestore is
 * unavailable or tenantId is blank.
 */
export async function fetchPlanningAgentActivities(
  db: Firestore | null,
  tenantId: string,
  limit = DEFAULT_PLANNING_ACTIVITY_LIMIT,
): Promise<PlanningAgentActivity[]> {
  const safeTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!db || !safeTenantId) {
    return [];
  }

  const boundedLimit = Math.min(100, Math.max(1, Math.round(limit)));
  try {
    const snap = await db
      .collection(PLANNING_AGENT_ACTIVITY_COLLECTION)
      .where('tenantId', '==', safeTenantId)
      .limit(boundedLimit)
      .get();

    const rows: PlanningAgentActivity[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      rows.push({
        id: typeof d.id === 'string' && d.id.trim() ? d.id.trim() : docSnap.id,
        timestamp: typeof d.timestamp === 'string' && d.timestamp.trim()
          ? d.timestamp.trim()
          : new Date().toISOString(),
        action: typeof d.action === 'string' ? d.action : 'Executed planning agent workflow',
        toolInvoked: typeof d.toolInvoked === 'string' ? d.toolInvoked : 'agent_stream',
        inputParamsSummary: typeof d.inputParamsSummary === 'string' ? d.inputParamsSummary : '',
        status: normalizeStatus(d.status),
        message: typeof d.message === 'string' ? d.message : '',
        ...(typeof d.evidenceRefId === 'string' && d.evidenceRefId.trim()
          ? { evidenceRefId: d.evidenceRefId.trim() }
          : {}),
      });
    });

    rows.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return rows.slice(0, boundedLimit);
  } catch {
    return [];
  }
}
