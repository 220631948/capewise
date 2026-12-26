/**
 * ============================================================
 * FILE: src/server/routes/tenantTelemetryRoutes.ts
 * PURPOSE:
 *   Authenticated server-side handlers for:
 *     - GET /api/tenant/telemetry (exact tenant-wide counts, evidence coverage,
 *       and prioritized attention items without client-side collection scans)
 *     - GET /api/onboarding/state (persisted per-user onboarding checklist state)
 *     - PATCH /api/onboarding/state (record completed steps, starter template
 *       launches, and dismissal timestamps)
 *
 * RESPONSIBILITIES:
 *   - Enforce strict tenant isolation using verified req.auth.identity claims
 *   - Compute exact tenant totals via Firestore Admin SDK .count().get()
 *     aggregations so tenants with >1,000 projects stay accurate without
 *     loading full documents
 *   - Persist telemetry summary snapshots under
 *     /tenants/{tenantId}/system_internal/telemetrySummary
 *   - Persist onboarding progress under /user_onboarding/{uid}
 *
 * ARCHITECTURE ROLE:
 *   Handler factory module consumed by server.ts, which owns route
 *   registration and inline requireAuth() middleware.
 *
 * KEY ELEMENTS:
 *   - TenantTelemetryRouteDependencies
 *   - createTenantTelemetryHandler
 *   - createGetOnboardingStateHandler
 *   - createUpdateOnboardingStateHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - firebase-admin/app App (type only)
 *   - ../authGuard.ts (AuthedRequest, RequesterIdentity)
 *   - ../tenantAuthorization.ts (resolveTenantAccess, isValidTenantSegment)
 *   - ../http/sendSafeError.ts
 *   - ../../types/tenantTelemetry.ts
 *
 * DATA FLOW:
 *   Input:  Bearer-authenticated requests with req.auth.identity
 *   Output: JSON TenantTelemetrySummary or OnboardingState envelopes;
 *           400/403/500 JSON errors on invalid/cross-tenant/unavailable states
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to replace hardcoded DEMO/SEED DATA metrics on
 *     /app/dashboard and /app/tenant-dashboard and persist onboarding progress.
 *
 * AI AGENT NOTES:
 *   - Keep requireAuth() inline at the server.ts registration site.
 *   - Never trust caller-supplied foreign tenantId values for non-super-admins.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import type { AuthedRequest, RequesterIdentity } from '../authGuard.ts';
import { isValidTenantSegment, resolveTenantAccess } from '../tenantAuthorization.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  ONBOARDING_STEP_KEYS,
  createEmptyOnboardingState,
  type AttentionUrgency,
  type OnboardingState,
  type OnboardingStepKey,
  type TenantAttentionItem,
  type TenantTelemetrySummary,
} from '../../types/tenantTelemetry.ts';

export const TELEMETRY_CACHE_TTL_MS = 60_000;
const PROJECT_SAMPLE_LIMIT = 50;
const ATTENTION_ITEMS_LIMIT = 6;
const MAX_STARTER_TEMPLATES = 20;

interface FirestoreDocLike {
  id: string;
  data?: () => Record<string, unknown> | undefined;
}

interface CountableQueryLike {
  count?: () => { get: () => Promise<{ data?: () => { count?: number } | undefined }> };
  get: () => Promise<{ size?: number; docs?: FirestoreDocLike[] }>;
}

export interface TenantTelemetryRouteDependencies {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getDb: () => any;
  getAdminApp: () => App | null;
  now?: () => Date;
  cacheTtlMs?: number;
}

type TenantResolutionOutcome =
  | { ok: true; tenantId: string }
  | { ok: false; status: number; error: string };

/**
 * Resolves the authorized tenant scope for telemetry and onboarding endpoints.
 * Non-super-admins with an assigned tenantId are pinned to that tenantId and
 * rejected with 403 on any mismatch. Solo users (no assigned tenantId) are
 * strictly pinned to their own verified uid scope (matching Firestore solo rules)
 * and rejected with 403 if they request any other tenantId.
 */
function resolveScopedTenant(
  identity: RequesterIdentity | null | undefined,
  requestedTenantId: unknown,
): TenantResolutionOutcome {
  if (!identity || !identity.uid) {
    return { ok: false, status: 403, error: 'A verified user identity is required.' };
  }

  const requested = typeof requestedTenantId === 'string' ? requestedTenantId.trim() : '';
  const hasClaimTenant = typeof identity.tenantId === 'string' && identity.tenantId.trim().length > 0;

  if (!identity.isSuperAdmin && !hasClaimTenant) {
    if (requested && requested !== identity.uid) {
      return { ok: false, status: 403, error: 'Cross-tenant access is not permitted.' };
    }
    if (!isValidTenantSegment(identity.uid)) {
      return { ok: false, status: 403, error: 'A verified workspace scope is required.' };
    }
    return { ok: true, tenantId: identity.uid };
  }

  const resolution = resolveTenantAccess(identity, requestedTenantId, {
    validator: isValidTenantSegment,
  });
  if (resolution.ok === false) {
    if (identity.isSuperAdmin) {
      return { ok: false, status: 400, error: 'A valid tenantId is required.' };
    }
    if (resolution.reason === 'cross_tenant') {
      return { ok: false, status: 403, error: 'Cross-tenant access is not permitted.' };
    }
    return { ok: false, status: 403, error: 'A verified workspace identity is required.' };
  }

  return { ok: true, tenantId: resolution.tenantId };
}

/**
 * Extracts a numeric Erf identifier from explicit document fields or title text
 * so attention items can deep-link directly to `/app/map?erf={erf}`.
 */
export function extractErfNumber(data: Record<string, unknown>): string | undefined {
  const direct = data.erfNumber ?? data.erf ?? data.parcelErf;
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  if (typeof direct === 'number' && Number.isFinite(direct)) {
    return String(direct);
  }
  const title = typeof data.title === 'string' ? data.title : '';
  const description = typeof data.description === 'string' ? data.description : '';
  const match = /\berf\s*#?\s*(\d{2,8})\b/i.exec(`${title} ${description}`);
  return match ? match[1] : undefined;
}

async function countQuery(q: CountableQueryLike): Promise<number> {
  if (typeof q.count === 'function') {
    const aggSnap = await q.count().get();
    const countVal = typeof aggSnap?.data === 'function' ? aggSnap.data()?.count : undefined;
    if (typeof countVal === 'number' && Number.isFinite(countVal)) {
      return countVal;
    }
  }
  // Fallback for lightweight test stubs without .count()
  const snap = await q.get();
  if (typeof snap?.size === 'number') return snap.size;
  if (Array.isArray(snap?.docs)) return snap.docs.length;
  return 0;
}

function mapTaskPriorityToUrgency(priority: unknown): AttentionUrgency {
  if (priority === 'high') return 'HIGH';
  if (priority === 'low') return 'LOW';
  return 'MEDIUM';
}

function normalizeOnboardingDoc(
  uid: string,
  tenantId: string,
  raw: Record<string, unknown> | undefined,
): OnboardingState {
  const base = createEmptyOnboardingState(uid, tenantId);
  if (!raw || typeof raw !== 'object') {
    return base;
  }

  const rawSteps = (raw.steps && typeof raw.steps === 'object' ? raw.steps : {}) as Record<
    string,
    { completed?: unknown; completedAt?: unknown; metadata?: Record<string, string> } | undefined
  >;
  for (const key of ONBOARDING_STEP_KEYS) {
    const entry = rawSteps[key];
    if (entry && typeof entry === 'object' && entry.completed === true) {
      base.steps[key] = {
        completed: true,
        completedAt: typeof entry.completedAt === 'string' ? entry.completedAt : null,
        ...(entry.metadata && typeof entry.metadata === 'object' ? { metadata: entry.metadata } : {}),
      };
    }
  }

  if (Array.isArray(raw.starterTemplatesLaunched)) {
    base.starterTemplatesLaunched = raw.starterTemplatesLaunched
      .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      .slice(0, MAX_STARTER_TEMPLATES);
  }

  base.dismissedAt = typeof raw.dismissedAt === 'string' && raw.dismissedAt.trim() ? raw.dismissedAt : null;
  base.updatedAt = typeof raw.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt : null;
  return base;
}

/**
 * GET /api/tenant/telemetry — returns exact tenant-wide totals, evidence coverage,
 * and prioritized attention items for the caller's verified tenant.
 */
export function createTenantTelemetryHandler(
  deps: TenantTelemetryRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Backend data service is unavailable.' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const scope = resolveScopedTenant(identity, req.query?.tenantId);
    if (scope.ok === false) {
      return res.status(scope.status).json({ error: scope.error });
    }
    const tenantId = scope.tenantId;
    const forceRefresh = req.query?.refresh === '1' || req.query?.refresh === 'true';
    const now = deps.now ? deps.now() : new Date();
    const cacheTtlMs = deps.cacheTtlMs ?? TELEMETRY_CACHE_TTL_MS;

    try {
      const summaryDocRef = db
        .collection('tenants')
        .doc(tenantId)
        .collection('system_internal')
        .doc('telemetrySummary');

      if (!forceRefresh && typeof summaryDocRef?.get === 'function') {
        try {
          const cachedSnap = await summaryDocRef.get();
          if (cachedSnap?.exists) {
            const cachedData = cachedSnap.data() as Partial<TenantTelemetrySummary> | undefined;
            if (
              cachedData &&
              cachedData.tenantId === tenantId &&
              typeof cachedData.updatedAt === 'string' &&
              cachedData.totals &&
              cachedData.kpis &&
              Array.isArray(cachedData.attentionItems)
            ) {
              const ageMs = now.getTime() - Date.parse(cachedData.updatedAt);
              if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= cacheTtlMs) {
                return res.json({
                  ...cachedData,
                  source: 'cached',
                } satisfies Partial<TenantTelemetrySummary>);
              }
            }
          }
        } catch {
          // Cache read failure is non-fatal; fall through to live aggregation.
        }
      }

      const userProfilesQuery = db.collection('user_profiles').where('tenantId', '==', tenantId);
      const savedProjectsQuery = db.collection('saved_projects').where('tenantId', '==', tenantId);
      const drawingsQuery = db.collection('drawings').where('tenantId', '==', tenantId);
      const bookmarksQuery = db.collection('bookmarks').where('tenantId', '==', tenantId);
      const tasksQuery = db.collection('tasks').where('tenantId', '==', tenantId);
      const openTasksQuery = tasksQuery.where('status', 'in', ['todo', 'in_progress']);

      const [
        userProfiles,
        savedProjects,
        drawings,
        bookmarks,
        tasks,
        openTasks,
        projectSampleSnap,
        openTaskSampleSnap,
      ] = await Promise.all([
        countQuery(userProfilesQuery),
        countQuery(savedProjectsQuery),
        countQuery(drawingsQuery),
        countQuery(bookmarksQuery),
        countQuery(tasksQuery),
        countQuery(openTasksQuery),
        savedProjectsQuery.limit(PROJECT_SAMPLE_LIMIT).get(),
        openTasksQuery.limit(ATTENTION_ITEMS_LIMIT).get(),
      ]);

      const sampledProjects: Array<{ id: string; data: Record<string, unknown> }> = Array.isArray(projectSampleSnap?.docs)
        ? projectSampleSnap.docs.map((d: FirestoreDocLike) => ({ id: d.id, data: (d.data?.() || {}) as Record<string, unknown> }))
        : [];

      let verifiedProjectsCount = 0;
      const projectsMissingSources: Array<{ id: string; data: Record<string, unknown> }> = [];
      for (const proj of sampledProjects) {
        const refs = proj.data.sourceRefs;
        if (Array.isArray(refs) && refs.length > 0) {
          verifiedProjectsCount += 1;
        } else {
          projectsMissingSources.push(proj);
        }
      }

      const sampledProjectsCount = sampledProjects.length;
      const evidenceCoveragePct = sampledProjectsCount > 0
        ? Math.round((verifiedProjectsCount / sampledProjectsCount) * 1000) / 10
        : 0;

      const attentionItems: TenantAttentionItem[] = [];

      const openTaskDocs: Array<{ id: string; data: Record<string, unknown> }> = Array.isArray(openTaskSampleSnap?.docs)
        ? openTaskSampleSnap.docs.map((d: FirestoreDocLike) => ({ id: d.id, data: (d.data?.() || {}) as Record<string, unknown> }))
        : [];

      // Prioritize high > medium > low open tasks
      const priorityRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
      openTaskDocs.sort((a, b) => {
        const ra = priorityRank[String(a.data.priority ?? 'medium')] ?? 2;
        const rb = priorityRank[String(b.data.priority ?? 'medium')] ?? 2;
        return rb - ra;
      });

      for (const taskDoc of openTaskDocs) {
        if (attentionItems.length >= ATTENTION_ITEMS_LIMIT) break;
        const erf = extractErfNumber(taskDoc.data);
        const title = typeof taskDoc.data.title === 'string' && taskDoc.data.title.trim()
          ? taskDoc.data.title.trim()
          : 'Open Workspace Task';
        const description = typeof taskDoc.data.description === 'string' && taskDoc.data.description.trim()
          ? taskDoc.data.description.trim()
          : taskDoc.data.status === 'in_progress'
            ? 'Task is currently in progress and awaiting completion.'
            : 'Open task assigned within your workspace.';
        attentionItems.push({
          id: `task-${taskDoc.id}`,
          title,
          type: taskDoc.data.status === 'in_progress' ? 'In-Progress Task' : 'Open Task',
          urgency: mapTaskPriorityToUrgency(taskDoc.data.priority),
          description,
          taskId: taskDoc.id,
          projectId: typeof taskDoc.data.projectId === 'string' ? taskDoc.data.projectId : null,
          ...(erf ? { erf } : {}),
        });
      }

      for (const proj of projectsMissingSources) {
        if (attentionItems.length >= ATTENTION_ITEMS_LIMIT) break;
        const erf = extractErfNumber(proj.data);
        const title = typeof proj.data.title === 'string' && proj.data.title.trim()
          ? proj.data.title.trim()
          : 'Untitled Workspace Project';
        attentionItems.push({
          id: `proj-${proj.id}`,
          title,
          type: 'Evidence Verification Pending',
          urgency: 'MEDIUM',
          description: 'No verified spatial sources attached yet. Attach municipal evidence or inspect the parcel on the map.',
          projectId: proj.id,
          ...(erf ? { erf } : {}),
        });
      }

      const summary: TenantTelemetrySummary = {
        tenantId,
        totals: {
          userProfiles,
          savedProjects,
          drawings,
          bookmarks,
          tasks,
          openTasks,
        },
        kpis: {
          evidenceCoveragePct,
          verifiedProjectsCount,
          sampledProjectsCount,
          activeTasksCount: openTasks,
          drawingsCount: drawings,
          bookmarksCount: bookmarks,
        },
        attentionItems,
        updatedAt: now.toISOString(),
        source: 'live',
      };

      // Best-effort persist summary document for cross-surface consistency
      if (typeof summaryDocRef?.set === 'function') {
        try {
          await summaryDocRef.set(summary, { merge: true });
        } catch (persistErr) {
          console.warn('[API] Non-fatal telemetry summary cache write failure:', (persistErr as Error)?.message);
        }
      }

      return res.json(summary);
    } catch (err: unknown) {
      console.error('[API] Tenant telemetry aggregation failed:', err);
      sendSafeError(res, err, { message: 'Failed to load workspace telemetry.' });
    }
  };
}

/**
 * GET /api/onboarding/state — returns persisted onboarding checklist progress
 * and dismissal state for the authenticated user within their verified tenant.
 */
export function createGetOnboardingStateHandler(
  deps: TenantTelemetryRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Backend data service is unavailable.' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const scope = resolveScopedTenant(identity, req.query?.tenantId);
    if (scope.ok === false) {
      return res.status(scope.status).json({ error: scope.error });
    }

    const uid = identity.uid!;
    const tenantId = scope.tenantId;

    try {
      const docRef = db.collection('user_onboarding').doc(uid);
      const snap = await docRef.get();
      if (!snap?.exists) {
        return res.json(createEmptyOnboardingState(uid, tenantId));
      }
      const data = snap.data() as Record<string, unknown> | undefined;
      // Enforce tenant boundary on stored onboarding doc
      if (data && typeof data.tenantId === 'string' && data.tenantId && data.tenantId !== tenantId && !identity.isSuperAdmin) {
        return res.json(createEmptyOnboardingState(uid, tenantId));
      }
      return res.json(normalizeOnboardingDoc(uid, tenantId, data));
    } catch (err: unknown) {
      console.error('[API] Failed to fetch onboarding state:', err);
      sendSafeError(res, err, { message: 'Failed to load onboarding state.' });
    }
  };
}

/**
 * PATCH /api/onboarding/state — idempotently records completed onboarding steps,
 * starter template launches, and explicit `dismissedAt` timestamps.
 */
export function createUpdateOnboardingStateHandler(
  deps: TenantTelemetryRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Backend data service is unavailable.' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body))
      ? (req.body as Record<string, unknown>)
      : {};

    const scope = resolveScopedTenant(identity, body.tenantId);
    if (scope.ok === false) {
      return res.status(scope.status).json({ error: scope.error });
    }

    const uid = identity.uid!;
    const tenantId = scope.tenantId;
    const nowIso = (deps.now ? deps.now() : new Date()).toISOString();

    const stepInput = body.step;
    if (stepInput !== undefined && (typeof stepInput !== 'string' || !ONBOARDING_STEP_KEYS.includes(stepInput as OnboardingStepKey))) {
      return res.status(400).json({ error: 'Invalid onboarding step.' });
    }

    if (body.dismissed !== undefined && typeof body.dismissed !== 'boolean') {
      return res.status(400).json({ error: 'dismissed must be a boolean.' });
    }

    const starterTemplate = typeof body.starterTemplate === 'string' ? body.starterTemplate.trim() : '';
    const rawMeta = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
      ? (body.metadata as Record<string, unknown>)
      : undefined;

    const FORBIDDEN_META_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
    const cleanMetaEntries: Array<[string, string]> = [];
    if (rawMeta) {
      for (const [k, v] of Object.entries(rawMeta).slice(0, 10)) {
        if (
          typeof v === 'string' &&
          k.length > 0 &&
          k.length <= 40 &&
          v.length <= 160 &&
          !FORBIDDEN_META_KEYS.has(k)
        ) {
          cleanMetaEntries.push([k, v]);
        }
      }
    }

    try {
      const docRef = db.collection('user_onboarding').doc(uid);
      const existingSnap = await docRef.get();
      const existingRaw = existingSnap?.exists ? (existingSnap.data() as Record<string, unknown>) : undefined;
      const state = normalizeOnboardingDoc(
        uid,
        tenantId,
        existingRaw && existingRaw.tenantId === tenantId ? existingRaw : undefined,
      );

      if (typeof stepInput === 'string') {
        const buildStepUpdate = (prev: OnboardingState['steps'][OnboardingStepKey]) => ({
          completed: true,
          completedAt: prev.completedAt ?? nowIso,
          ...(cleanMetaEntries.length > 0
            ? { metadata: Object.fromEntries([...Object.entries(prev.metadata ?? {}), ...cleanMetaEntries]) }
            : prev.metadata
              ? { metadata: prev.metadata }
              : {}),
        });

        switch (stepInput) {
          case 'project_created':
            state.steps.project_created = buildStepUpdate(state.steps.project_created);
            break;
          case 'parcel_inspected':
            state.steps.parcel_inspected = buildStepUpdate(state.steps.parcel_inspected);
            break;
          case 'bookmark_or_watchlist_saved':
            state.steps.bookmark_or_watchlist_saved = buildStepUpdate(state.steps.bookmark_or_watchlist_saved);
            break;
        }
      }

      if (starterTemplate) {
        if (!state.starterTemplatesLaunched.includes(starterTemplate)) {
          state.starterTemplatesLaunched = [
            ...state.starterTemplatesLaunched,
            starterTemplate,
          ].slice(0, MAX_STARTER_TEMPLATES);
        }
        if (!state.steps.project_created.completed) {
          state.steps.project_created = {
            completed: true,
            completedAt: nowIso,
            metadata: { starterTemplate },
          };
        }
      }

      if (body.dismissed === true) {
        state.dismissedAt = state.dismissedAt ?? nowIso;
      } else if (body.dismissed === false) {
        state.dismissedAt = null;
      }

      state.updatedAt = nowIso;

      await docRef.set(state, { merge: true });
      return res.json(state);
    } catch (err: unknown) {
      console.error('[API] Failed to update onboarding state:', err);
      sendSafeError(res, err, { message: 'Failed to update onboarding state.' });
    }
  };
}
