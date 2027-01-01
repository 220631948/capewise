/**
 * ============================================================
 * FILE: src/server/mcpQuotaService.ts
 * PURPOSE:
 *   Server-side per-tenant (and per-user Bearer) monthly MCP tool-call quota
 *   resolution, atomic transactional usage metering via Firestore transactions
 *   and FieldValue.increment, batch tools/call counting, Sentry telemetry,
 *   structured JSON-RPC 429 upgrade responses, and GET /api/mcp/usage handler.
 *
 * RESPONSIBILITIES:
 *   - Resolve each tenant's authoritative SubscriptionPlanDefinition from
 *     /subscriptions/{tenantId} via PLAN_CATALOG (failing closed with
 *     McpQuotaUnavailableError when Firestore is uninitialized or read fails)
 *   - Count every tools/call invocation in single or batched JSON-RPC payloads
 *   - Read and atomically increment monthly MCP call counters inside a single
 *     Firestore transaction under /tenants/{tenantId}/system_internal/quotaUsage
 *   - Resolve metered quota subjects for tenant API keys, tenant-bound Bearer
 *     sessions, and tenantless Bearer principals (user:<uid>)
 *   - Log structured context and report Firestore quota errors via Sentry
 *   - Reject over-quota MCP tool calls with structured HTTP 429 JSON-RPC errors
 *     including current usage, plan limit, accurate remaining count, and upgrade URL
 *   - Expose GET /api/mcp/usage for tenant workspace settings
 *
 * ARCHITECTURE ROLE:
 *   Server-side quota boundary consumed by server.ts (/api/mcp and /api/mcp/usage)
 *   with dependency injection so unit tests run without live Firestore or Sentry
 *   credentials.
 *
 * KEY ELEMENTS:
 *   - McpQuotaUnavailableError, McpQuotaUnavailableReason
 *   - TenantMcpQuotaStatus, McpQuotaCheckResult, McpQuotaServiceDeps
 *   - getUtcMonthKey, resolveTenantMcpPlan, getTenantMcpQuotaStatus
 *   - checkAndIncrementTenantMcpQuota, countMcpToolCalls, isMcpToolCallPayload
 *   - resolveMcpQuotaSubject, buildMcpQuotaExceededRpcError, createGetMcpUsageHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../services/billing/planCatalog.ts (PLAN_CATALOG, SubscriptionPlanDefinition, McpToolTier)
 *   - ../services/billing/types.ts (isPlanTier, isSubscriptionEntitledForPeriod, PlanTier, SubscriptionRecord)
 *   - ./authGuard.ts (AuthedRequest)
 *   - ./http/sendSafeError.ts (sendSafeError)
 *   - ./mcpSessionOwnership.ts (McpSseSessionRecord type)
 *   - ./sentry.ts (captureServerException)
 *   - ./tenantAuthorization.ts (isValidTenantSegment, resolveTenantAccess)
 *
 * DATA FLOW:
 *   Input: Verified tenantId / principal + Firestore Admin SDK deps + FieldValue.increment
 *   Output: TenantMcpQuotaStatus, McpQuotaCheckResult, or quota-exceeded JSON-RPC 2.0 error payload
 * ============================================================
 */

import type { RequestHandler } from 'express';
import {
  PLAN_CATALOG,
  type McpToolTier,
  type SubscriptionPlanDefinition,
} from '../services/billing/planCatalog.ts';
import {
  isPlanTier,
  isSubscriptionEntitledForPeriod,
  type PlanTier,
  type SubscriptionRecord,
} from '../services/billing/types.ts';
import type { AuthedRequest } from './authGuard.ts';
import { sendSafeError } from './http/sendSafeError.ts';
import type { McpSseSessionRecord } from './mcpSessionOwnership.ts';
import { captureServerException } from './sentry.ts';
import { isValidTenantSegment, resolveTenantAccess } from './tenantAuthorization.ts';

export const MCP_QUOTA_UPGRADE_PATH = '/app/settings?tab=billing';

export type McpQuotaUnavailableReason =
  | 'db_uninitialized'
  | 'subscription_read_failed'
  | 'usage_read_failed'
  | 'quota_transaction_failed';

export class McpQuotaUnavailableError extends Error {
  readonly code = 'MCP_QUOTA_UNAVAILABLE' as const;
  readonly reason: McpQuotaUnavailableReason;
  readonly tenantId: string | null;
  override readonly cause?: unknown;

  constructor(
    message: string,
    reason: McpQuotaUnavailableReason,
    options: { tenantId?: string | null; cause?: unknown } = {},
  ) {
    super(message);
    this.name = 'McpQuotaUnavailableError';
    this.reason = reason;
    this.tenantId = options.tenantId ?? null;
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export interface McpQuotaServiceDeps {
  getDb: () => any;
  increment: (n: number) => unknown;
  now?: () => Date;
  captureException?: typeof captureServerException;
}

export interface McpUsageRouteDependencies extends McpQuotaServiceDeps {
  getAdminApp: () => any;
}

export interface TenantMcpQuotaStatus {
  tenantId: string;
  month: string;
  planId: PlanTier;
  planName: string;
  mcpToolTier: McpToolTier;
  used: number;
  limit: number;
  remaining: number;
  upgradeUrl: string;
}

export interface McpQuotaCheckResult {
  allowed: boolean;
  status: TenantMcpQuotaStatus;
}

export type McpQuotaSubject =
  | { kind: 'metered'; subjectId: string; isUserScoped: boolean }
  | { kind: 'unmetered_service_key' }
  | { kind: 'forbidden' };

function reportQuotaError(
  deps: Pick<McpQuotaServiceDeps, 'captureException'>,
  err: McpQuotaUnavailableError,
  context: {
    operation: string;
    reason: McpQuotaUnavailableReason;
    tenantId: string | null;
    cause?: unknown;
  },
): void {
  const causeMessage =
    context.cause instanceof Error
      ? context.cause.message
      : context.cause !== undefined
        ? String(context.cause)
        : undefined;
  console.error('[MCP Quota] Quota verification unavailable', {
    operation: context.operation,
    reason: context.reason,
    tenantId: context.tenantId,
    message: err.message,
    ...(causeMessage !== undefined ? { cause: causeMessage } : {}),
  });

  const capture = deps.captureException ?? captureServerException;
  try {
    capture(context.cause ?? err, {
      tags: {
        component: 'mcp_quota',
        operation: context.operation,
        reason: context.reason,
      },
      extra: {
        code: err.code,
        tenantId: context.tenantId,
      },
    });
  } catch {
    // Telemetry must never mask or alter the fail-closed quota error.
  }
}

function resolvePlanFromSubscriptionSnap(
  subSnap: { exists?: boolean; data?: () => unknown } | null | undefined,
  nowMs: number,
): SubscriptionPlanDefinition {
  if (!subSnap?.exists) {
    return PLAN_CATALOG.free;
  }
  const subData = subSnap.data?.() as SubscriptionRecord | undefined;
  if (!subData || !isPlanTier(subData.planId)) {
    return PLAN_CATALOG.free;
  }
  if (!isSubscriptionEntitledForPeriod(subData, nowMs)) {
    return PLAN_CATALOG.free;
  }
  return PLAN_CATALOG[subData.planId];
}

export function getUtcMonthKey(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function extractMonthlyMcpUsage(
  quotaDocData: Record<string, unknown> | undefined,
  monthKey: string,
): number {
  if (!quotaDocData || typeof quotaDocData !== 'object') {
    return 0;
  }
  const mcpCalls = quotaDocData.mcpCalls;
  if (mcpCalls && typeof mcpCalls === 'object' && !Array.isArray(mcpCalls)) {
    const raw = (mcpCalls as Record<string, unknown>)[monthKey];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      return Math.floor(raw);
    }
  }
  const legacyKey = `mcp_${monthKey}`;
  const legacyVal = quotaDocData[legacyKey];
  if (typeof legacyVal === 'number' && Number.isFinite(legacyVal) && legacyVal >= 0) {
    return Math.floor(legacyVal);
  }
  return 0;
}

export async function resolveTenantMcpPlan(
  tenantId: string | null | undefined,
  deps: Pick<McpQuotaServiceDeps, 'getDb' | 'now' | 'captureException'>,
  options: { isSuperAdmin?: boolean } = {},
): Promise<SubscriptionPlanDefinition> {
  if (options.isSuperAdmin) {
    return PLAN_CATALOG.enterprise;
  }
  const normalizedTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';

  const db = deps.getDb();
  if (!db) {
    const err = new McpQuotaUnavailableError(
      'Database is not initialized for MCP plan resolution.',
      'db_uninitialized',
      { tenantId: normalizedTenantId || null },
    );
    reportQuotaError(deps, err, {
      operation: 'resolveTenantMcpPlan',
      reason: err.reason,
      tenantId: err.tenantId,
    });
    throw err;
  }

  if (!normalizedTenantId) {
    return PLAN_CATALOG.free;
  }

  try {
    const subSnap = await db.collection('subscriptions').doc(normalizedTenantId).get();
    const nowMs = (deps.now ? deps.now() : new Date()).getTime();
    return resolvePlanFromSubscriptionSnap(subSnap, nowMs);
  } catch (cause: unknown) {
    const err = new McpQuotaUnavailableError(
      'Failed to read tenant subscription for MCP plan resolution.',
      'subscription_read_failed',
      { tenantId: normalizedTenantId, cause },
    );
    reportQuotaError(deps, err, {
      operation: 'resolveTenantMcpPlan',
      reason: err.reason,
      tenantId: normalizedTenantId,
      cause,
    });
    throw err;
  }
}

export async function getTenantMcpQuotaStatus(
  tenantId: string,
  deps: Pick<McpQuotaServiceDeps, 'getDb' | 'now' | 'captureException'>,
  options: { isSuperAdmin?: boolean } = {},
): Promise<TenantMcpQuotaStatus> {
  const now = deps.now ? deps.now() : new Date();
  const month = getUtcMonthKey(now);
  const db = deps.getDb();
  if (!db) {
    const err = new McpQuotaUnavailableError(
      'Database is not initialized for MCP quota status lookup.',
      'db_uninitialized',
      { tenantId },
    );
    reportQuotaError(deps, err, {
      operation: 'getTenantMcpQuotaStatus',
      reason: err.reason,
      tenantId,
    });
    throw err;
  }

  const plan = await resolveTenantMcpPlan(tenantId, deps, options);
  const limit = plan.mcpMonthlyQuota;

  let used = 0;
  try {
    const quotaDocRef = db
      .collection('tenants')
      .doc(tenantId)
      .collection('system_internal')
      .doc('quotaUsage');
    const snap = await quotaDocRef.get();
    if (snap?.exists) {
      used = extractMonthlyMcpUsage(snap.data?.() as Record<string, unknown> | undefined, month);
    }
  } catch (cause: unknown) {
    const err = new McpQuotaUnavailableError(
      'Failed to read tenant MCP quota usage.',
      'usage_read_failed',
      { tenantId, cause },
    );
    reportQuotaError(deps, err, {
      operation: 'getTenantMcpQuotaStatus',
      reason: err.reason,
      tenantId,
      cause,
    });
    throw err;
  }

  return {
    tenantId,
    month,
    planId: plan.id,
    planName: plan.name,
    mcpToolTier: plan.mcpToolTier,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    upgradeUrl: MCP_QUOTA_UPGRADE_PATH,
  };
}

export async function checkAndIncrementTenantMcpQuota(
  tenantId: string,
  deps: McpQuotaServiceDeps,
  options: { isSuperAdmin?: boolean; callCount?: number } = {},
): Promise<McpQuotaCheckResult> {
  const callCount = options.callCount ?? 1;
  if (!Number.isInteger(callCount) || callCount <= 0) {
    throw new RangeError(`Invalid MCP quota callCount: ${String(callCount)}. Expected a positive integer.`);
  }

  const normalizedTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!normalizedTenantId) {
    throw new RangeError('A non-empty tenantId is required for MCP quota enforcement.');
  }

  const db = deps.getDb();
  if (!db || typeof db.runTransaction !== 'function') {
    const err = new McpQuotaUnavailableError(
      'Transactional database is not initialized for MCP quota enforcement.',
      'db_uninitialized',
      { tenantId: normalizedTenantId },
    );
    reportQuotaError(deps, err, {
      operation: 'checkAndIncrementTenantMcpQuota',
      reason: err.reason,
      tenantId: normalizedTenantId,
    });
    throw err;
  }

  const now = deps.now ? deps.now() : new Date();
  const nowMs = now.getTime();
  const month = getUtcMonthKey(now);
  const quotaDocRef = db
    .collection('tenants')
    .doc(normalizedTenantId)
    .collection('system_internal')
    .doc('quotaUsage');
  const subDocRef = options.isSuperAdmin
    ? null
    : db.collection('subscriptions').doc(normalizedTenantId);

  try {
    return await db.runTransaction(
      async (tx: {
        get: (ref: unknown) => Promise<{ exists?: boolean; data?: () => unknown } | null | undefined>;
        set: (ref: unknown, data: Record<string, unknown>, opts?: { merge?: boolean }) => unknown;
      }): Promise<McpQuotaCheckResult> => {
      let plan: SubscriptionPlanDefinition;
      if (options.isSuperAdmin) {
        plan = PLAN_CATALOG.enterprise;
      } else {
        const subSnap = await tx.get(subDocRef);
        plan = resolvePlanFromSubscriptionSnap(subSnap, nowMs);
      }

      const limit = plan.mcpMonthlyQuota;
      const quotaSnap = await tx.get(quotaDocRef);
      const used = quotaSnap?.exists
        ? extractMonthlyMcpUsage(quotaSnap.data?.() as Record<string, unknown> | undefined, month)
        : 0;

      if (used + callCount > limit) {
        return {
          allowed: false,
          status: {
            tenantId: normalizedTenantId,
            month,
            planId: plan.id,
            planName: plan.name,
            mcpToolTier: plan.mcpToolTier,
            used,
            limit,
            remaining: Math.max(0, limit - used),
            upgradeUrl: MCP_QUOTA_UPGRADE_PATH,
          },
        };
      }

      tx.set(
        quotaDocRef,
        {
          mcpCalls: {
            [month]: deps.increment(callCount),
          },
          lastMcpCallAt: now.toISOString(),
        },
        { merge: true },
      );

      const nextUsed = used + callCount;
      return {
        allowed: true,
        status: {
          tenantId: normalizedTenantId,
          month,
          planId: plan.id,
          planName: plan.name,
          mcpToolTier: plan.mcpToolTier,
          used: nextUsed,
          limit,
          remaining: Math.max(0, limit - nextUsed),
          upgradeUrl: MCP_QUOTA_UPGRADE_PATH,
        },
      };
    });
  } catch (cause: unknown) {
    if (cause instanceof McpQuotaUnavailableError) {
      throw cause;
    }
    const err = new McpQuotaUnavailableError(
      'Failed to enforce tenant MCP quota transaction.',
      'quota_transaction_failed',
      { tenantId: normalizedTenantId, cause },
    );
    reportQuotaError(deps, err, {
      operation: 'checkAndIncrementTenantMcpQuota',
      reason: err.reason,
      tenantId: normalizedTenantId,
      cause,
    });
    throw err;
  }
}

export function countMcpToolCalls(body: unknown, activeArrays: WeakSet<object> = new WeakSet()): number {
  if (!body || typeof body !== 'object') return 0;
  if (Array.isArray(body)) {
    if (activeArrays.has(body)) return 0;
    activeArrays.add(body);
    let total = 0;
    for (const item of body) {
      total += countMcpToolCalls(item, activeArrays);
    }
    activeArrays.delete(body);
    return total;
  }
  const method = (body as Record<string, unknown>).method;
  return method === 'tools/call' ? 1 : 0;
}

export function isMcpToolCallPayload(body: unknown): boolean {
  return countMcpToolCalls(body) > 0;
}

export function resolveMcpQuotaSubject(
  session: Pick<McpSseSessionRecord, 'authMode' | 'ownerUid' | 'tenantId'>,
  tenantApiKeyTenantId: string | null = null,
): McpQuotaSubject {
  const meteredTenantId = session.tenantId ?? tenantApiKeyTenantId ?? null;
  if (meteredTenantId && isValidTenantSegment(meteredTenantId)) {
    return { kind: 'metered', subjectId: meteredTenantId, isUserScoped: false };
  }
  if (session.authMode === 'bearer') {
    const ownerUid = typeof session.ownerUid === 'string' ? session.ownerUid.trim() : '';
    const userSubject = ownerUid ? `user:${ownerUid}` : '';
    if (userSubject && isValidTenantSegment(userSubject)) {
      return { kind: 'metered', subjectId: userSubject, isUserScoped: true };
    }
    return { kind: 'forbidden' };
  }
  return { kind: 'unmetered_service_key' };
}

export function extractRpcRequestId(body: unknown): string | number | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const id = (body as Record<string, unknown>).id;
  if (typeof id === 'string' || typeof id === 'number') return id;
  return null;
}

export function buildMcpQuotaExceededRpcError(
  status: TenantMcpQuotaStatus,
  rpcId: string | number | null = null,
) {
  return {
    jsonrpc: '2.0' as const,
    error: {
      code: -32029,
      message: `Monthly MCP tool call quota exceeded (${status.used}/${status.limit} calls used on ${status.planName}). Upgrade your plan at ${status.upgradeUrl} to continue.`,
      data: {
        code: 'MCP_QUOTA_EXCEEDED',
        tenantId: status.tenantId,
        planId: status.planId,
        planName: status.planName,
        mcpToolTier: status.mcpToolTier,
        month: status.month,
        used: status.used,
        limit: status.limit,
        remaining: Math.max(0, status.remaining),
        upgradeUrl: status.upgradeUrl,
      },
    },
    id: rpcId,
  };
}

/** GET /api/mcp/usage — return the caller tenant's current monthly MCP call usage and plan quota. */
export function createGetMcpUsageHandler(deps: McpUsageRouteDependencies): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const resolution = resolveTenantAccess(identity, req.query?.tenantId, {
      validator: isValidTenantSegment,
    });
    if (resolution.ok === false) {
      if (identity.isSuperAdmin) {
        return res.status(400).json({ error: 'A valid tenantId is required to inspect MCP usage.' });
      }
      if (resolution.reason === 'cross_tenant') {
        return res.status(403).json({ error: 'Cross-tenant MCP usage access is not permitted.' });
      }
      return res.status(403).json({ error: 'A verified tenant identity is required to inspect MCP usage.' });
    }

    try {
      const usage = await getTenantMcpQuotaStatus(
        resolution.tenantId,
        { getDb: deps.getDb, now: deps.now, captureException: deps.captureException },
        { isSuperAdmin: identity.isSuperAdmin },
      );
      return res.json({ usage });
    } catch (err: unknown) {
      console.error('[API] Failed to load tenant MCP usage:', err);
      sendSafeError(res, err, { message: 'Failed to load MCP usage.' });
    }
  };
}
