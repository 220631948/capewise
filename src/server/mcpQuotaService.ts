/**
 * ============================================================
 * FILE: src/server/mcpQuotaService.ts
 * PURPOSE:
 *   Server-side per-tenant monthly MCP tool-call quota resolution, atomic
 *   usage metering via Firestore FieldValue.increment, structured JSON-RPC
 *   429 upgrade responses, and GET /api/mcp/usage handler.
 *
 * RESPONSIBILITIES:
 *   - Resolve each tenant's authoritative SubscriptionPlanDefinition from
 *     /subscriptions/{tenantId} via PLAN_CATALOG (defaulting to 'free')
 *   - Read and atomically increment monthly MCP call counters under
 *     /tenants/{tenantId}/system_internal/quotaUsage using FieldValue.increment(1)
 *   - Reject over-quota MCP tool calls with structured HTTP 429 JSON-RPC errors
 *     including current usage, plan limit, and upgrade guidance
 *   - Expose GET /api/mcp/usage for tenant workspace settings
 *
 * ARCHITECTURE ROLE:
 *   Server-side quota boundary consumed by server.ts (/api/mcp and /api/mcp/usage)
 *   with dependency injection so unit tests run without live Firestore credentials.
 *
 * KEY ELEMENTS:
 *   - TenantMcpQuotaStatus, McpQuotaCheckResult, McpQuotaServiceDeps
 *   - getUtcMonthKey, resolveTenantMcpPlan, getTenantMcpQuotaStatus
 *   - checkAndIncrementTenantMcpQuota, buildMcpQuotaExceededRpcError
 *   - createGetMcpUsageHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../services/billing/planCatalog.ts (PLAN_CATALOG, SubscriptionPlanDefinition, McpToolTier)
 *   - ../services/billing/types.ts (isPlanTier, isSubscriptionEntitledForPeriod, PlanTier, SubscriptionRecord)
 *   - ./authGuard.ts (AuthedRequest)
 *   - ./http/sendSafeError.ts (sendSafeError)
 *   - ./tenantAuthorization.ts (isValidTenantSegment, resolveTenantAccess)
 *
 * DATA FLOW:
 *   Input: Verified tenantId + Firestore Admin SDK deps + FieldValue.increment
 *   Output: TenantMcpQuotaStatus or quota-exceeded JSON-RPC 2.0 error payload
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
import { isValidTenantSegment, resolveTenantAccess } from './tenantAuthorization.ts';

export const MCP_QUOTA_UPGRADE_PATH = '/app/settings?tab=billing';

export interface McpQuotaServiceDeps {
  getDb: () => any;
  increment: (n: number) => unknown;
  now?: () => Date;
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
  deps: Pick<McpQuotaServiceDeps, 'getDb' | 'now'>,
  options: { isSuperAdmin?: boolean } = {},
): Promise<SubscriptionPlanDefinition> {
  if (options.isSuperAdmin) {
    return PLAN_CATALOG.enterprise;
  }
  const normalizedTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!normalizedTenantId) {
    return PLAN_CATALOG.free;
  }

  const db = deps.getDb();
  if (!db) {
    return PLAN_CATALOG.free;
  }

  try {
    const subSnap = await db.collection('subscriptions').doc(normalizedTenantId).get();
    if (!subSnap?.exists) {
      return PLAN_CATALOG.free;
    }
    const subData = subSnap.data?.() as SubscriptionRecord | undefined;
    if (!subData || !isPlanTier(subData.planId)) {
      return PLAN_CATALOG.free;
    }
    const nowMs = (deps.now ? deps.now() : new Date()).getTime();
    if (!isSubscriptionEntitledForPeriod(subData, nowMs)) {
      return PLAN_CATALOG.free;
    }
    return PLAN_CATALOG[subData.planId];
  } catch {
    return PLAN_CATALOG.free;
  }
}

export async function getTenantMcpQuotaStatus(
  tenantId: string,
  deps: Pick<McpQuotaServiceDeps, 'getDb' | 'now'>,
  options: { isSuperAdmin?: boolean } = {},
): Promise<TenantMcpQuotaStatus> {
  const now = deps.now ? deps.now() : new Date();
  const month = getUtcMonthKey(now);
  const plan = await resolveTenantMcpPlan(tenantId, deps, options);
  const limit = plan.mcpMonthlyQuota;

  let used = 0;
  const db = deps.getDb();
  if (db) {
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
    } catch {
      used = 0;
    }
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
  options: { isSuperAdmin?: boolean } = {},
): Promise<McpQuotaCheckResult> {
  const now = deps.now ? deps.now() : new Date();
  const status = await getTenantMcpQuotaStatus(tenantId, deps, options);

  if (status.used >= status.limit) {
    return {
      allowed: false,
      status,
    };
  }

  const db = deps.getDb();
  if (db) {
    const quotaDocRef = db
      .collection('tenants')
      .doc(tenantId)
      .collection('system_internal')
      .doc('quotaUsage');

    await quotaDocRef.set(
      {
        mcpCalls: {
          [status.month]: deps.increment(1),
        },
        lastMcpCallAt: now.toISOString(),
      },
      { merge: true },
    );
  }

  const nextUsed = status.used + 1;
  return {
    allowed: true,
    status: {
      ...status,
      used: nextUsed,
      remaining: Math.max(0, status.limit - nextUsed),
    },
  };
}

export function isMcpToolCallPayload(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  if (Array.isArray(body)) {
    return body.some((item) => isMcpToolCallPayload(item));
  }
  const method = (body as Record<string, unknown>).method;
  return method === 'tools/call';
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
        remaining: 0,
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
        { getDb: deps.getDb, now: deps.now },
        { isSuperAdmin: identity.isSuperAdmin },
      );
      return res.json({ usage });
    } catch (err: unknown) {
      console.error('[API] Failed to load tenant MCP usage:', err);
      sendSafeError(res, err, { message: 'Failed to load MCP usage.' });
    }
  };
}
