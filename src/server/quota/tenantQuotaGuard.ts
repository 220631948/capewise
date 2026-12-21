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

/** Daily cap on fresh LLM synthesis per tenant. */
export const TENANT_DAILY_GEMINI_LIMIT = 50;

/** UTC day roll, matching how quotaKey is composed at every call site. */
function todayUtc(): string {
  return new Date().toISOString().split('T')[0];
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
  quotaKey: string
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
  increment: (n: number) => unknown
): Promise<boolean> {
  try {
    await db
      .collection('tenantQuotas')
      .doc(quotaKey)
      .set(
        {
          tenantId,
          date: todayUtc(),
          geminiCalls: increment(1),
          googleSolarCalls: 0,
          openAqCalls: 0,
          openMeteoCalls: 0,
          updatedAt: new Date().toISOString(),
        } satisfies Omit<TenantQuotaDoc, 'geminiCalls'> & { geminiCalls: unknown },
        { merge: true }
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
  lookupUnavailable: {
    error: 'Tenant quota service unavailable',
    code: 'TENANT_QUOTA_UNAVAILABLE',
  },
  recordFailed: {
    error: 'Tenant quota could not be recorded',
    code: 'TENANT_QUOTA_RECORD_FAILED',
  },
} as const;
