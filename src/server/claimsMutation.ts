/**
 * ============================================================
 * FILE: src/server/claimsMutation.ts
 * PURPOSE:
 *   Merge-safe Firebase Auth custom claims mutator for plan tiers (PBI-004).
 *
 * INVARIANTS:
 *   - R2 Defense: Reads existing claims before spreading to guarantee
 *     existing { role, tenantId, isSuperAdmin } claims are never dropped.
 *   - Pure DI interface (no direct admin.auth() coupling in unit tests).
 * ============================================================
 */

import type { PlanTier } from '../services/billing/types.js';

export interface ClaimsMutationDeps {
  getUser: (uid: string) => Promise<{ customClaims?: Record<string, unknown> }>;
  setClaims: (uid: string, claims: Record<string, unknown>) => Promise<void>;
}

/**
 * Safely merges a plan tier into a user's Firebase Auth custom claims.
 */
export async function addPlanClaim(
  deps: ClaimsMutationDeps,
  uid: string,
  plan: PlanTier
): Promise<Record<string, unknown>> {
  const user = await deps.getUser(uid);
  const existingClaims = user.customClaims || {};

  const mergedClaims: Record<string, unknown> = {
    ...existingClaims,
    plan,
  };

  await deps.setClaims(uid, mergedClaims);
  return mergedClaims;
}
