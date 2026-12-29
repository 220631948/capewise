/**
 * ============================================================
 * FILE: src/server/quota/googlePlacesQuotaGuard.ts
 * PURPOSE:
 *   Per-tenant daily quota, global daily request budget, and billing alert
 *   enforcement for live Google Places API (New) proxy calls.
 *   Because Google Places payloads are never cached in Firestore, every
 *   live lookup incurs upstream API volume and must be bounded.
 *
 * RESPONSIBILITIES:
 *   - Enforce per-tenant daily request limits (GOOGLE_PLACES_TENANT_DAILY_LIMIT)
 *   - Enforce global daily request budgets (GOOGLE_PLACES_GLOBAL_DAILY_BUDGET)
 *   - Emit structured billing alert logs and response metadata when usage
 *     reaches GOOGLE_PLACES_BILLING_ALERT_THRESHOLD_PCT (default 80%)
 *   - Record durable daily counts in Firestore tenantQuotas when db is available
 *
 * ARCHITECTURE ROLE:
 *   Server-side billing protection middleware/helper invoked by server.ts
 *   (/api/maps/placesNearby, /api/maps/places/:placeId) and
 *   src/server/routes/placesRoutes.ts (/api/places/nearby, /api/places/nearbySearch,
 *   /api/places/details/:placeId).
 *
 * KEY ELEMENTS:
 *   - checkAndConsumePlacesQuota(): checks & increments tenant + global daily budgets
 *   - getPlacesQuotaConfig(): resolves limits from process.env with safe defaults
 *   - resetPlacesQuotaCountersForTesting(): test-only state reset
 *
 * DEPENDENCIES:
 *   - firebase-admin/firestore (type-only Firestore, FieldValue)
 *
 * DATA FLOW:
 *   Input: tenantId, callUnits (e.g. number of upstream Google Places calls), optional db
 *   Output: PlacesQuotaDecision (allowed + budgetAlert metadata, or exceeded with 429 payload)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to protect live Google Places API volume after removing
 *     Firestore _api_cache and placeCache persistence.
 * ============================================================
 */

import { FieldValue, type Firestore } from 'firebase-admin/firestore';

export const DEFAULT_GOOGLE_PLACES_TENANT_DAILY_LIMIT = 250;
export const DEFAULT_GOOGLE_PLACES_GLOBAL_DAILY_BUDGET = 2500;
export const DEFAULT_GOOGLE_PLACES_BILLING_ALERT_PCT = 80;

export interface PlacesQuotaConfig {
  tenantDailyLimit: number;
  globalDailyBudget: number;
  billingAlertThresholdPct: number;
}

export interface PlacesQuotaDecision {
  allowed: boolean;
  tenantUsed?: number;
  tenantLimit?: number;
  globalUsed?: number;
  globalBudget?: number;
  budgetAlert?: boolean;
  alertReason?: string | null;
  scope?: 'tenant' | 'global';
  used?: number;
  limit?: number;
  error?: string;
  code?: 'provider_quota_exceeded';
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.floor(parsed);
}

function parsePercentage(raw: string | undefined, fallback: number): number {
  if (!raw || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) return fallback;
  return parsed;
}

export function getPlacesQuotaConfig(env: NodeJS.ProcessEnv = process.env): PlacesQuotaConfig {
  return {
    tenantDailyLimit: parsePositiveInt(
      env.GOOGLE_PLACES_TENANT_DAILY_LIMIT,
      DEFAULT_GOOGLE_PLACES_TENANT_DAILY_LIMIT,
    ),
    globalDailyBudget: parsePositiveInt(
      env.GOOGLE_PLACES_GLOBAL_DAILY_BUDGET,
      DEFAULT_GOOGLE_PLACES_GLOBAL_DAILY_BUDGET,
    ),
    billingAlertThresholdPct: parsePercentage(
      env.GOOGLE_PLACES_BILLING_ALERT_THRESHOLD_PCT,
      DEFAULT_GOOGLE_PLACES_BILLING_ALERT_PCT,
    ),
  };
}

function todayUtc(now: Date = new Date()): string {
  return now.toISOString().split('T')[0];
}

// In-memory UTC-day counters keyed by `${date}:${tenantId}` and `${date}`
const tenantDailyCounts = new Map<string, number>();
const globalDailyCounts = new Map<string, number>();
const alertedKeys = new Set<string>();

function pruneStaleDayKeys(currentDate: string): void {
  const prefix = `${currentDate}:`;
  for (const key of tenantDailyCounts.keys()) {
    if (!key.startsWith(prefix)) tenantDailyCounts.delete(key);
  }
  for (const key of globalDailyCounts.keys()) {
    if (key !== currentDate) globalDailyCounts.delete(key);
  }
  for (const key of alertedKeys) {
    if (!key.startsWith(prefix) && key !== `global:${currentDate}`) {
      alertedKeys.delete(key);
    }
  }
}

export function resetPlacesQuotaCountersForTesting(): void {
  tenantDailyCounts.clear();
  globalDailyCounts.clear();
  alertedKeys.clear();
}

export interface ConsumePlacesQuotaParams {
  tenantId: string;
  units?: number;
  db?: Firestore | null;
  route?: string;
  now?: Date;
  config?: PlacesQuotaConfig;
}

/**
 * Checks per-tenant daily quota and global daily request budget before invoking
 * Google Places API (New). Increments usage counters atomically when allowed
 * and emits structured billing alert logs once usage crosses the alert threshold.
 */
export function checkAndConsumePlacesQuota(params: ConsumePlacesQuotaParams): PlacesQuotaDecision {
  const {
    tenantId,
    units = 1,
    db = null,
    route = 'places',
    now = new Date(),
    config = getPlacesQuotaConfig(),
  } = params;

  const safeUnits = Math.max(1, Math.floor(units));
  const safeTenantId = (tenantId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_') || 'default';
  const day = todayUtc(now);
  pruneStaleDayKeys(day);

  const tenantKey = `${day}:${safeTenantId}`;
  const currentTenantUsed = tenantDailyCounts.get(tenantKey) ?? 0;
  const currentGlobalUsed = globalDailyCounts.get(day) ?? 0;

  if (currentTenantUsed + safeUnits > config.tenantDailyLimit) {
    return {
      allowed: false,
      scope: 'tenant',
      used: currentTenantUsed,
      limit: config.tenantDailyLimit,
      error: `Daily Places API tenant quota exceeded (${currentTenantUsed}/${config.tenantDailyLimit}). Resets at midnight UTC.`,
      code: 'provider_quota_exceeded',
    };
  }

  if (currentGlobalUsed + safeUnits > config.globalDailyBudget) {
    return {
      allowed: false,
      scope: 'global',
      used: currentGlobalUsed,
      limit: config.globalDailyBudget,
      error: `Daily Places API request budget exceeded (${currentGlobalUsed}/${config.globalDailyBudget}). Resets at midnight UTC.`,
      code: 'provider_quota_exceeded',
    };
  }

  const nextTenantUsed = currentTenantUsed + safeUnits;
  const nextGlobalUsed = currentGlobalUsed + safeUnits;
  tenantDailyCounts.set(tenantKey, nextTenantUsed);
  globalDailyCounts.set(day, nextGlobalUsed);

  const tenantPct = (nextTenantUsed / config.tenantDailyLimit) * 100;
  const globalPct = (nextGlobalUsed / config.globalDailyBudget) * 100;
  let budgetAlert = false;
  let alertReason: string | null = null;

  if (globalPct >= config.billingAlertThresholdPct) {
    budgetAlert = true;
    alertReason = `global_budget_${Math.round(globalPct)}pct`;
    const alertKey = `global:${day}`;
    if (!alertedKeys.has(alertKey)) {
      alertedKeys.add(alertKey);
      console.warn(
        `[BILLING_ALERT] Google Places global daily budget reached ${Math.round(globalPct)}% ` +
          `(${nextGlobalUsed}/${config.globalDailyBudget}) on ${route}`,
      );
    }
  } else if (tenantPct >= config.billingAlertThresholdPct) {
    budgetAlert = true;
    alertReason = `tenant_quota_${Math.round(tenantPct)}pct`;
    if (!alertedKeys.has(tenantKey)) {
      alertedKeys.add(tenantKey);
      console.warn(
        `[BILLING_ALERT] Google Places tenant daily quota reached ${Math.round(tenantPct)}% ` +
          `for tenant=${safeTenantId} (${nextTenantUsed}/${config.tenantDailyLimit}) on ${route}`,
      );
    }
  }

  // Non-blocking durable accounting into Firestore tenantQuotas when available
  if (db && typeof db.collection === 'function') {
    const quotaDocId = `${safeTenantId}_${day}`;
    void Promise.resolve(
      db
        .collection('tenantQuotas')
        .doc(quotaDocId)
        .set(
          {
            tenantId: safeTenantId,
            date: day,
            googlePlacesCalls: FieldValue.increment(safeUnits),
            updatedAt: now.toISOString(),
          },
          { merge: true },
        ),
    ).catch((err: unknown) => {
      console.warn('[QUOTA] Durable Google Places quota increment skipped:', err);
    });
  }

  return {
    allowed: true,
    tenantUsed: nextTenantUsed,
    tenantLimit: config.tenantDailyLimit,
    globalUsed: nextGlobalUsed,
    globalBudget: config.globalDailyBudget,
    budgetAlert,
    alertReason,
  };
}
