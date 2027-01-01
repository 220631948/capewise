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
 *     /subscriptions/{tenantId} via PLAN_CATALOG (defaulting to 'free') with a
 *     bounded short-TTL in-memory cache
 *   - Read (in parallel with plan resolution) and atomically increment monthly MCP call
 *     counters under /tenants/{tenantId}/system_internal/quotaUsage using FieldValue.increment(1)
 *   - Reject over-quota MCP tool calls with structured HTTP 429 JSON-RPC errors
 *     including current usage, plan limit, and upgrade guidance
 *   - Expose GET /api/mcp/usage for tenant workspace settings
 *
 * ARCHITECTURE ROLE:
 *   Server-side quota boundary consumed by server.ts (/api/mcp and /api/mcp/usage)
 *   with dependency injection so unit tests run without live Firestore credentials.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_MCP_PLAN_CACHE_TTL_MS, DEFAULT_MCP_PLAN_CACHE_MAX_ENTRIES
 *   - invalidateTenantMcpPlanCache, clearTenantMcpPlanCache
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
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added bounded short-TTL in-memory cache for resolveTenantMcpPlan and
 *     parallelized plan resolution with quotaUsage reads via Promise.all.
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
export const DEFAULT_MCP_PLAN_CACHE_TTL_MS = 30_000;
export const DEFAULT_MCP_PLAN_CACHE_MAX_ENTRIES = 2_000;

interface CachedTenantPlan {
  plan: SubscriptionPlanDefinition;
  expiresAtMs: number;
}

const tenantPlanCache = new Map<string, CachedTenantPlan>();

function resolvePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function setBoundedPlanCacheEntry(
  tenantId: string,
  entry: CachedTenantPlan,
  maxEntries: number,
): void {
  if (maxEntries <= 0) return;
  if (tenantPlanCache.has(tenantId)) {
    tenantPlanCache.delete(tenantId);
  } else {
    while (tenantPlanCache.size >= maxEntries) {
      const oldestKey = tenantPlanCache.keys().next().value;
      if (oldestKey === undefined) break;
      tenantPlanCache.delete(oldestKey);
    }
  }
  tenantPlanCache.set(tenantId, entry);
}

/**
 * Evict a single tenant's cached MCP plan entry (e.g. after a subscription change).
 */
export function invalidateTenantMcpPlanCache(tenantId: string): void {
  const normalized = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!normalized) return;
  tenantPlanCache.delete(normalized);
}

/**
 * Clear all in-memory cached tenant MCP plan entries.
 */
export function clearTenantMcpPlanCache(): void {
  tenantPlanCache.clear();
}

export interface McpQuotaServiceDeps {
  getDb: () => any;
  increment: (n: number) => unknown;
  now?: () => Date;
  planCacheTtlMs?: number;
  planCacheMaxEntries?: number;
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
  deps: Pick<McpQuotaServiceDeps, 'getDb' | 'now' | 'planCacheTtlMs' | 'planCacheMaxEntries'>,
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

  const nowMs = (deps.now ? deps.now() : new Date()).getTime();
  const planCacheTtlMs =
    deps.planCacheTtlMs !== undefined
      ? deps.planCacheTtlMs
      : resolvePositiveIntEnv('MCP_PLAN_CACHE_TTL_MS', DEFAULT_MCP_PLAN_CACHE_TTL_MS);
  const planCacheMaxEntries =
    deps.planCacheMaxEntries !== undefined
      ? deps.planCacheMaxEntries
      : resolvePositiveIntEnv('MCP_PLAN_CACHE_MAX_ENTRIES', DEFAULT_MCP_PLAN_CACHE_MAX_ENTRIES);

  if (planCacheTtlMs > 0) {
    const cached = tenantPlanCache.get(normalizedTenantId);
    if (cached) {
      if (nowMs < cached.expiresAtMs) {
        setBoundedPlanCacheEntry(normalizedTenantId, cached, planCacheMaxEntries);
        return cached.plan;
      }
      tenantPlanCache.delete(normalizedTenantId);
    }
  }

  try {
    const subSnap = await db.collection('subscriptions').doc(normalizedTenantId).get();
    let resolvedPlan: SubscriptionPlanDefinition = PLAN_CATALOG.free;
    let expiresAtMs = nowMs + planCacheTtlMs;

    if (subSnap?.exists) {
      const subData = subSnap.data?.() as SubscriptionRecord | undefined;
      if (subData && isPlanTier(subData.planId) && isSubscriptionEntitledForPeriod(subData, nowMs)) {
        resolvedPlan = PLAN_CATALOG[subData.planId];
        if (typeof subData.currentPeriodEnd === 'string' || typeof subData.currentPeriodEnd === 'number') {
          const periodEndMs = new Date(subData.currentPeriodEnd).getTime();
          if (Number.isFinite(periodEndMs) && periodEndMs > nowMs) {
            expiresAtMs = Math.min(expiresAtMs, periodEndMs);
          }
        }
      }
    }

    if (planCacheTtlMs > 0 && planCacheMaxEntries > 0) {
      setBoundedPlanCacheEntry(
        normalizedTenantId,
        { plan: resolvedPlan, expiresAtMs },
        planCacheMaxEntries,
      );
    }

    return resolvedPlan;
  } catch {
    return PLAN_CATALOG.free;
  }
}

export async function getTenantMcpQuotaStatus(
  tenantId: string,
  deps: Pick<McpQuotaServiceDeps, 'getDb' | 'now' | 'planCacheTtlMs' | 'planCacheMaxEntries'>,
  options: { isSuperAdmin?: boolean } = {},
): Promise<TenantMcpQuotaStatus> {
  const now = deps.now ? deps.now() : new Date();
  const month = getUtcMonthKey(now);
  const db = deps.getDb();

  const readQuotaUsage = async (): Promise<number> => {
    if (!db) {
      return 0;
    }
    try {
      const quotaDocRef = db
        .collection('tenants')
        .doc(tenantId)
        .collection('system_internal')
        .doc('quotaUsage');
      const snap = await quotaDocRef.get();
      if (snap?.exists) {
        return extractMonthlyMcpUsage(snap.data?.() as Record<string, unknown> | undefined, month);
      }
      return 0;
    } catch {
      return 0;
    }
  };

  const [plan, used] = await Promise.all([
    resolveTenantMcpPlan(tenantId, deps, options),
    readQuotaUsage(),
  ]);
  const limit = plan.mcpMonthlyQuota;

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
