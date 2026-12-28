/**
 * ============================================================
 * FILE: src/utils/planIntent.ts
 * PURPOSE:
 *   Lightweight paid-plan intent persistence and post-authentication
 *   redirect resolution helper shared across PricingSection, SignUpPage,
 *   SignInPage, and BillingCheckoutHandoffPage.
 *
 * RESPONSIBILITIES:
 *   - Strictly validate PaidPlanTier values via isPaidPlanTier from planCatalog
 *   - Persist pending paid-plan intent in sessionStorage under a capewise_* key
 *     with a short TTL (auto-purged on logout by purgeCapewiseStorage)
 *   - Resolve post-auth destination while preserving returnPath.ts open-redirect
 *     guards and prioritizing /join invite flows and explicit deep links
 *
 * ARCHITECTURE ROLE:
 *   Pure client utility bridging public pricing selection to the protected
 *   /app/billing/checkout handoff surface without trusting client prices.
 *
 * KEY ELEMENTS:
 *   - PLAN_INTENT_STORAGE_KEY, PLAN_INTENT_TTL_MS
 *   - parsePaidPlanTier, extractPaidPlanFromSearch
 *   - savePendingPlanIntent, readPendingPlanIntent, clearPendingPlanIntent
 *   - resolvePendingPlanIntent, buildCheckoutHandoffPath, resolvePostAuthDestination
 *
 * DEPENDENCIES:
 *   - @/services/billing/planCatalog (isPaidPlanTier, PaidPlanTier)
 *   - @/utils/returnPath (resolveInternalReturnDestination, ResolvedReturnDestination)
 *
 * DATA FLOW:
 *   Input: URL query string / URLSearchParams, sessionStorage, location.state?.from
 *   Output: Validated PaidPlanTier or safe internal redirect destination
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for /pricing -> auth -> /app/billing/checkout handoff flow.
 *
 * AI AGENT NOTES:
 *   - Always validate plan IDs with isPaidPlanTier; never store or trust prices/quotas.
 *   - Key prefix `capewise_` is required so purgeCapewiseStorage clears it on logout.
 * ============================================================
 */

import { isPaidPlanTier, type PaidPlanTier } from '@/services/billing/planCatalog';
import {
  resolveInternalReturnDestination,
  type ResolvedReturnDestination,
} from '@/utils/returnPath';

export const PLAN_INTENT_STORAGE_KEY = 'capewise_pending_plan_intent';
export const PLAN_INTENT_TTL_MS = 30 * 60 * 1000; // 30 minutes

type ReadStorageLike = Pick<Storage, 'getItem' | 'removeItem'>;
type WriteStorageLike = Pick<Storage, 'setItem'>;
type RemoveStorageLike = Pick<Storage, 'removeItem'>;
type ReadWriteStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

interface StoredPlanIntentPayload {
  planId: PaidPlanTier;
  expiresAt: number;
}

function getDefaultSessionStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function parsePaidPlanTier(value: unknown): PaidPlanTier | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return isPaidPlanTier(normalized) ? normalized : null;
}

export function extractPaidPlanFromSearch(
  search: string | URLSearchParams | null | undefined,
): PaidPlanTier | null {
  if (!search) return null;
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  return parsePaidPlanTier(params.get('plan'));
}

export function savePendingPlanIntent(
  planId: unknown,
  options?: {
    storage?: WriteStorageLike | null;
    now?: number;
    ttlMs?: number;
  },
): PaidPlanTier | null {
  const validPlanId = parsePaidPlanTier(planId);
  if (!validPlanId) return null;

  const storage = options?.storage === undefined ? getDefaultSessionStorage() : options.storage;
  const now = options?.now ?? Date.now();
  const ttlMs = options?.ttlMs ?? PLAN_INTENT_TTL_MS;

  if (storage) {
    try {
      const payload: StoredPlanIntentPayload = {
        planId: validPlanId,
        expiresAt: now + Math.max(0, ttlMs),
      };
      storage.setItem(PLAN_INTENT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Storage restricted or unavailable; URL ?plan= fallback still works.
    }
  }

  return validPlanId;
}

export function clearPendingPlanIntent(options?: {
  storage?: RemoveStorageLike | null;
}): void {
  const storage = options?.storage === undefined ? getDefaultSessionStorage() : options.storage;
  if (!storage) return;
  try {
    storage.removeItem(PLAN_INTENT_STORAGE_KEY);
  } catch {
    // Ignore storage access errors.
  }
}

export function readPendingPlanIntent(options?: {
  storage?: ReadStorageLike | null;
  now?: number;
}): PaidPlanTier | null {
  const storage = options?.storage === undefined ? getDefaultSessionStorage() : options.storage;
  if (!storage) return null;

  const now = options?.now ?? Date.now();
  let raw: string | null = null;
  try {
    raw = storage.getItem(PLAN_INTENT_STORAGE_KEY);
  } catch {
    return null;
  }

  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<StoredPlanIntentPayload> | null;
    const validPlanId = parsePaidPlanTier(parsed?.planId);
    const expiresAt = typeof parsed?.expiresAt === 'number' ? parsed.expiresAt : Number.NaN;
    if (!validPlanId || !Number.isFinite(expiresAt) || expiresAt <= now) {
      clearPendingPlanIntent({ storage });
      return null;
    }
    return validPlanId;
  } catch {
    clearPendingPlanIntent({ storage });
    return null;
  }
}

export function resolvePendingPlanIntent(
  search: string | URLSearchParams | null | undefined,
  options?: {
    storage?: ReadWriteStorageLike | null;
    now?: number;
    ttlMs?: number;
    persistUrlIntent?: boolean;
  },
): PaidPlanTier | null {
  const fromUrl = extractPaidPlanFromSearch(search);
  if (fromUrl) {
    if (options?.persistUrlIntent !== false) {
      savePendingPlanIntent(fromUrl, {
        storage: options?.storage,
        now: options?.now,
        ttlMs: options?.ttlMs,
      });
    }
    return fromUrl;
  }

  return readPendingPlanIntent({
    storage: options?.storage,
    now: options?.now,
  });
}

export function buildCheckoutHandoffPath(planId: PaidPlanTier): string {
  return `/app/billing/checkout?plan=${encodeURIComponent(planId)}`;
}

export function hasExplicitSafeReturnDestination(from: unknown): boolean {
  return resolveInternalReturnDestination(from, '') !== '';
}

export function resolvePostAuthDestination(options: {
  from: unknown;
  search?: string | URLSearchParams | null;
  storage?: ReadWriteStorageLike | null;
  now?: number;
  fallback?: string;
}): ResolvedReturnDestination {
  const fallback = options.fallback ?? '/app/map';

  // Explicit internal return targets (including /join?invite=... and deep links)
  // always take precedence over stored paid-plan intent. Open-redirect vectors
  // return '' from resolveInternalReturnDestination(from, '') and are rejected.
  const explicitDestination = resolveInternalReturnDestination(options.from, '');
  if (explicitDestination) {
    return explicitDestination;
  }

  const pendingPlan = resolvePendingPlanIntent(options.search, {
    storage: options.storage,
    now: options.now,
    persistUrlIntent: false,
  });

  if (pendingPlan) {
    return buildCheckoutHandoffPath(pendingPlan);
  }

  return fallback;
}
