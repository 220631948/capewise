/**
 * ============================================================
 * FILE: src/server/quota/tenantQuotaGuard.ts
 * PURPOSE: Fail-closed tenant quota gate for billed provider calls.
 *          VQ-004 (security verification 2026-11-16): the quota lookup
 *          previously swallowed read errors in an empty catch and let the
 *          billed Gemini call proceed, and the increment swallowed write
 *          errors so usage was never recorded. Under a Firestore outage
 *          that is unbounded spend with no accounting.
 * RESPONSIBILITIES:
 *   - checkTenantQuota(): fail CLOSED before a billed call when the counter
 *     cannot be read or the tenant is at/past the cap
 *   - recordTenantQuotaCall(): report whether usage was durably recorded
 * ARCHITECTURE ROLE:
 *   Server-side enforcement only. A client-side quota read is advisory and
 *   never authoritative.
 * DEPENDENCIES:
 *   firebase-admin/firestore (type-only), src/types/environmental.ts
 * CHANGE NOTES:
 *   2026-12-05: New. Extracted from server.ts so the fail-closed decision is
 *   unit-testable rather than buried in an Express handler.
 * AI AGENT NOTES:
 *   Fail-closed means an unavailable quota service blocks the call. The
 *   alternative - proceeding when the counter cannot be read - converts a
 *   transient Firestore fault into unbounded provider spend.
 * ============================================================
 */

import type { Firestore } from 'firebase-admin/firestore';
import type { TenantQuotaDoc } from '../../types/environmental.ts';
import { formatZarCents, sanitizeCent } from '../../agent-core/governor/BudgetGovernor.ts';
import type {
  GovernanceAdapter,
  GovernanceCheckRequest,
  GovernanceCheckResult,
  GovernanceRecordResult,
  GovernanceUsageRecord,
} from '../../agent-core/types.ts';

/** Daily cap on fresh LLM synthesis per tenant. */
export const TENANT_DAILY_GEMINI_LIMIT = 50;

/** Default daily cap on combined agent + MCP spend per tenant in integer ZAR cents (R20.00). */
export const TENANT_DAILY_SPEND_LIMIT_CENT = 2000;

/** Default daily cap on LLM planner tokens per tenant. */
export const TENANT_DAILY_PLANNER_TOKEN_LIMIT = 100_000;

/** UTC day roll, matching how quotaKey is composed at every call site. */
function todayUtc(now: Date = new Date()): string {
  return now.toISOString().split('T')[0];
}

export function buildTenantQuotaKey(tenantId: string, now: Date = new Date()): string {
  return `${tenantId}_${todayUtc(now)}`;
}

export type QuotaOutcome =
  | { status: 'ok' }
  | { status: 'exceeded'; limit: number; used: number }
  | { status: 'unavailable'; reason: string };

/**
 * Read the tenant's daily counter and decide whether a billed call may proceed.
 * A read failure returns 'unavailable' - the caller MUST NOT proceed, because
 * it cannot know whether the tenant is already at or past the cap.
 */
export async function checkTenantQuota(
  db: Firestore,
  tenantId: string,
  quotaKey: string,
): Promise<QuotaOutcome> {
  try {
    const snap = await db.collection('tenantQuotas').doc(quotaKey).get();
    if (!snap.exists) return { status: 'ok' };
    const data = snap.data() as TenantQuotaDoc | undefined;
    const used = Number(data?.geminiCalls ?? 0);
    if (!Number.isFinite(used)) {
      return { status: 'ok' };
    }
    if (used >= TENANT_DAILY_GEMINI_LIMIT) {
      return { status: 'exceeded', limit: TENANT_DAILY_GEMINI_LIMIT, used };
    }
    return { status: 'ok' };
  } catch (err) {
    return {
      status: 'unavailable',
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Durable usage increment. Returns false when the write fails so the caller
 * can surface an accounting gap instead of silently under-counting.
 *
 * `date` is derived from the same UTC day roll as the lookup rather than
 * parsed back out of quotaKey, because a tenantId containing an underscore
 * would make that parse produce the wrong value.
 */
export async function recordTenantQuotaCall(
  db: Firestore,
  tenantId: string,
  quotaKey: string,
  increment: (n: number) => unknown,
): Promise<boolean> {
  try {
    await db.collection('tenantQuotas').doc(quotaKey).set(
      {
        tenantId,
        date: todayUtc(),
        geminiCalls: increment(1),
        googleSolarCalls: 0,
        openAqCalls: 0,
        openMeteoCalls: 0,
        updatedAt: new Date().toISOString(),
      } satisfies Omit<TenantQuotaDoc, 'geminiCalls'> & { geminiCalls: unknown },
      { merge: true },
    );
    return true;
  } catch {
    return false;
  }
}

/** Client-facing response bodies. Kept beside the logic so they cannot drift. */
export const QUOTA_RESPONSES = {
  exceeded: (used: number, limit: number) => ({
    error: `Tenant daily AI summary quota exceeded (${used}/${limit}). Resets at midnight UTC.`,
    quotaExceeded: true,
    dailyLimit: limit,
    geminiCalls: used,
  }),
  spendExceeded: (usedCent: number, limitCent: number) => ({
    error: `Tenant daily spend quota exceeded (${formatZarCents(usedCent)}/${formatZarCents(limitCent)}). Resets at midnight UTC.`,
    quotaExceeded: true,
    dailyLimitCent: limitCent,
    spentCent: usedCent,
  }),
  lookupUnavailable: {
    error: 'Tenant quota service unavailable',
    code: 'TENANT_QUOTA_UNAVAILABLE',
  },
  recordFailed: {
    error: 'Tenant quota could not be recorded',
    code: 'TENANT_QUOTA_RECORD_FAILED',
  },
} as const;

export type SpendQuotaOutcome =
  | { status: 'ok'; limitCent: number; usedCent: number; remainingCent: number; usedTokens: number; limitTokens: number }
  | { status: 'exceeded'; limitCent: number; usedCent: number; remainingCent: number; usedTokens: number; limitTokens: number; reason: string }
  | { status: 'unavailable'; reason: string };

export interface SpendQuotaLimits {
  dailySpendLimitCent?: number;
  dailyPlannerTokenLimit?: number;
}

/**
 * Fail-closed pre-flight check against the tenant's daily integer ZAR cent
 * spend ledger and planner token counter in Firestore `tenantQuotas`.
 */
export async function checkTenantSpendQuota(
  db: Firestore,
  _tenantId: string,
  quotaKey: string,
  estimatedCostCent: number,
  estimatedTokens: number = 0,
  limits: SpendQuotaLimits = {},
): Promise<SpendQuotaOutcome> {
  const limitCent = sanitizeCent(limits.dailySpendLimitCent ?? TENANT_DAILY_SPEND_LIMIT_CENT);
  const limitTokens = sanitizeCent(limits.dailyPlannerTokenLimit ?? TENANT_DAILY_PLANNER_TOKEN_LIMIT);
  const cost = sanitizeCent(estimatedCostCent);
  const tokens = sanitizeCent(estimatedTokens);

  try {
    const snap = await db.collection('tenantQuotas').doc(quotaKey).get();
    const data = snap.exists ? (snap.data() as TenantQuotaDoc | undefined) : undefined;
    const rawSpent = Number(data?.spentCent ?? 0);
    const usedCent = Number.isFinite(rawSpent) ? sanitizeCent(rawSpent) : 0;
    const rawTokens = Number(data?.plannerTokens ?? 0);
    const usedTokens = Number.isFinite(rawTokens) ? sanitizeCent(rawTokens) : 0;
    const remainingCent = Math.max(0, limitCent - usedCent);

    if (usedCent + cost > limitCent) {
      return {
        status: 'exceeded',
        limitCent,
        usedCent,
        remainingCent,
        usedTokens,
        limitTokens,
        reason: `Tenant daily spend quota exceeded: requires ${formatZarCents(cost)}, remaining ${formatZarCents(remainingCent)} of ${formatZarCents(limitCent)}.`,
      };
    }

    if (tokens > 0 && usedTokens + tokens > limitTokens) {
      return {
        status: 'exceeded',
        limitCent,
        usedCent,
        remainingCent,
        usedTokens,
        limitTokens,
        reason: `Tenant daily planner token quota exceeded (${usedTokens}/${limitTokens}).`,
      };
    }

    return {
      status: 'ok',
      limitCent,
      usedCent,
      remainingCent,
      usedTokens,
      limitTokens,
    };
  } catch (err) {
    return {
      status: 'unavailable',
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Durable post-call recording of integer ZAR cents and planner tokens into
 * Firestore `tenantQuotas`. Returns false when the write fails.
 */
export async function recordTenantSpendUsage(
  db: Firestore,
  tenantId: string,
  quotaKey: string,
  usage: GovernanceUsageRecord,
  increment: (n: number) => unknown,
  now: Date = new Date(),
): Promise<boolean> {
  const cost = sanitizeCent(usage.actualCostCent);
  const tokens = sanitizeCent(
    usage.totalTokens ?? (usage.promptTokens ?? 0) + (usage.completionTokens ?? 0),
  );

  const payload: Record<string, unknown> = {
    tenantId,
    date: todayUtc(now),
    updatedAt: now.toISOString(),
  };

  if (cost > 0) {
    payload.spentCent = increment(cost);
  }
  if (tokens > 0) {
    payload.plannerTokens = increment(tokens);
  }
  if (usage.operation === 'llm_plan') {
    payload.geminiCalls = increment(1);
  } else if (usage.operation === 'agent_tool') {
    payload.agentToolCalls = increment(1);
  } else if (usage.operation === 'mcp_tool' || usage.operation === 'mcp_dossier_fanout') {
    payload.mcpToolCalls = increment(1);
  }

  try {
    await db.collection('tenantQuotas').doc(quotaKey).set(payload, { merge: true });
    return true;
  } catch {
    return false;
  }
}

export interface FirestoreGovernanceAdapterOptions {
  getDb: () => Firestore | null | undefined;
  increment: (n: number) => unknown;
  dailySpendLimitCent?: number;
  dailyPlannerTokenLimit?: number;
  now?: () => Date;
}

/**
 * Creates a fail-closed GovernanceAdapter backed by Firestore `tenantQuotas`.
 * When Firestore is unavailable or throws, pre-flight checks return
 * `allowed: false, status: 'unavailable'` so billed work never executes uncapped.
 */
export function createFirestoreGovernanceAdapter(
  options: FirestoreGovernanceAdapterOptions,
): GovernanceAdapter {
  const getNow = options.now ?? (() => new Date());
  const limits: SpendQuotaLimits = {
    dailySpendLimitCent: options.dailySpendLimitCent ?? TENANT_DAILY_SPEND_LIMIT_CENT,
    dailyPlannerTokenLimit: options.dailyPlannerTokenLimit ?? TENANT_DAILY_PLANNER_TOKEN_LIMIT,
  };

  return {
    async checkQuota(request: GovernanceCheckRequest): Promise<GovernanceCheckResult> {
      const db = options.getDb();
      if (!db) {
        return {
          allowed: false,
          status: 'unavailable',
          code: QUOTA_RESPONSES.lookupUnavailable.code,
          reason: QUOTA_RESPONSES.lookupUnavailable.error,
        };
      }

      const tenantId = request.tenantId || 'default';
      const quotaKey = buildTenantQuotaKey(tenantId, getNow());
      const outcome = await checkTenantSpendQuota(
        db,
        tenantId,
        quotaKey,
        request.estimatedCostCent,
        request.estimatedTokens ?? 0,
        limits,
      );

      if (outcome.status === 'unavailable') {
        return {
          allowed: false,
          status: 'unavailable',
          code: QUOTA_RESPONSES.lookupUnavailable.code,
          reason: outcome.reason || QUOTA_RESPONSES.lookupUnavailable.error,
        };
      }

      if (outcome.status === 'exceeded') {
        return {
          allowed: false,
          status: 'exceeded',
          remainingCent: outcome.remainingCent,
          limitCent: outcome.limitCent,
          usedCent: outcome.usedCent,
          code: 'TENANT_QUOTA_EXCEEDED',
          reason: outcome.reason,
        };
      }

      return {
        allowed: true,
        status: 'ok',
        remainingCent: outcome.remainingCent,
        limitCent: outcome.limitCent,
        usedCent: outcome.usedCent,
      };
    },

    async recordUsage(record: GovernanceUsageRecord): Promise<GovernanceRecordResult> {
      const db = options.getDb();
      if (!db) {
        return {
          recorded: false,
          reason: QUOTA_RESPONSES.recordFailed.error,
        };
      }

      const tenantId = record.tenantId || 'default';
      const currentNow = getNow();
      const quotaKey = buildTenantQuotaKey(tenantId, currentNow);
      const ok = await recordTenantSpendUsage(
        db,
        tenantId,
        quotaKey,
        record,
        options.increment,
        currentNow,
      );

      if (!ok) {
        return {
          recorded: false,
          reason: QUOTA_RESPONSES.recordFailed.error,
        };
      }

      return { recorded: true };
    },

    async getRemainingBudgetCent(tenantId: string): Promise<number | null> {
      const db = options.getDb();
      if (!db) return null;
      const quotaKey = buildTenantQuotaKey(tenantId || 'default', getNow());
      const outcome = await checkTenantSpendQuota(db, tenantId, quotaKey, 0, 0, limits);
      if (outcome.status === 'unavailable') return null;
      return outcome.remainingCent;
    },
  };
}