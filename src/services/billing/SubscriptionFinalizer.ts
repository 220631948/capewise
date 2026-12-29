/**
 * ============================================================
 * FILE: src/services/billing/SubscriptionFinalizer.ts
 * PURPOSE:
 *   Period-end finalizer that permanently cancels expired paused
 *   PayFast mandates once currentPeriodEnd passes and marks the
 *   Firestore subscription record as canceled.
 *
 * RESPONSIBILITIES:
 *   - Detect expired paused subscriptions (status === 'active', cancelAtPeriodEnd === true, currentPeriodEnd <= now)
 *   - Propagate permanent cancellation to PayFast before mutating Firestore (fail closed on PSP errors)
 *   - Mark finalized subscriptions as status: 'canceled' via SubscriptionStore
 *   - Support both single-tenant lazy finalization and batch scheduled sweeps
 *
 * ARCHITECTURE ROLE:
 *   Domain service invoked lazily by billing routes and periodically by
 *   the server background sweep in server.ts.
 *
 * KEY ELEMENTS:
 *   - SubscriptionFinalizerDeps, FinalizeSubscriptionResult, FinalizeSweepResult
 *   - SubscriptionFinalizer
 *
 * DEPENDENCIES:
 *   - ./SubscriptionStore.js (SubscriptionStore)
 *   - ./types.js (SubscriptionRecord, isExpiredPausedSubscription)
 *
 * DATA FLOW:
 *   Input: SubscriptionRecord or scheduled sweep tick
 *   Output: PayFast PUT /cancel call + Firestore /subscriptions/{tenantId} status transition to 'canceled'
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial fail-closed period-end finalizer for paused PayFast mandates.
 * ============================================================
 */

import type { SubscriptionStore } from './SubscriptionStore.js';
import { isExpiredPausedSubscription, type SubscriptionRecord } from './types.js';

export interface SubscriptionFinalizerDeps {
  subStore: Pick<SubscriptionStore, 'finalizeCanceledSubscription' | 'listActiveCancelAtPeriodEnd'>;
  cancelSubscription?: (token: string) => Promise<{ success: boolean; message?: string }>;
}

export interface FinalizeSubscriptionResult {
  finalized: boolean;
  subscription: SubscriptionRecord;
  error?: string;
}

export interface FinalizeSweepResult {
  scanned: number;
  finalized: number;
  failed: number;
  errors: Array<{ tenantId: string; error: string }>;
}

export class SubscriptionFinalizer {
  constructor(private readonly deps: SubscriptionFinalizerDeps) {}

  async finalizeIfExpired(
    subscription: SubscriptionRecord,
    now: Date = new Date()
  ): Promise<FinalizeSubscriptionResult> {
    if (!isExpiredPausedSubscription(subscription, now)) {
      return { finalized: false, subscription };
    }

    const token = subscription.gatewaySubscriptionToken?.trim() || '';
    if (token) {
      if (typeof this.deps.cancelSubscription !== 'function') {
        return {
          finalized: false,
          subscription,
          error: 'PSP_NOT_CONFIGURED',
        };
      }

      let pspRes: { success: boolean; message?: string };
      try {
        pspRes = await this.deps.cancelSubscription(token);
      } catch (err: any) {
        return {
          finalized: false,
          subscription,
          error: err?.message || 'PSP_CANCEL_FAILED',
        };
      }

      if (!pspRes.success) {
        return {
          finalized: false,
          subscription,
          error: pspRes.message || 'PSP_CANCEL_FAILED',
        };
      }
    }

    const updated = await this.deps.subStore.finalizeCanceledSubscription(
      subscription.tenantId,
      now
    );

    return {
      finalized: true,
      subscription: updated ?? {
        ...subscription,
        status: 'canceled',
        cancelAtPeriodEnd: true,
        updatedAt: now.toISOString(),
      },
    };
  }

  async finalizeExpiredSubscriptions(
    now: Date = new Date(),
    limitCount = 100
  ): Promise<FinalizeSweepResult> {
    const candidates = await this.deps.subStore.listActiveCancelAtPeriodEnd(limitCount);
    const expired = candidates.filter((sub) => isExpiredPausedSubscription(sub, now));

    let finalized = 0;
    let failed = 0;
    const errors: Array<{ tenantId: string; error: string }> = [];

    for (const sub of expired) {
      const res = await this.finalizeIfExpired(sub, now);
      if (res.finalized) {
        finalized += 1;
      } else {
        failed += 1;
        errors.push({
          tenantId: sub.tenantId,
          error: res.error || 'FINALIZE_FAILED',
        });
      }
    }

    return {
      scanned: candidates.length,
      finalized,
      failed,
      errors,
    };
  }
}
