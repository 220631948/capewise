/**
 * ============================================================
 * FILE: src/utils/buyerIntent.ts
 * PURPOSE:
 *   Browser sessionStorage bridge for persisting short-lived buyer intent
 *   (return path, chosen subscription plan, parcel erf/suburb, and upgrade
 *   source) across authentication redirects and page reloads within the
 *   same browser tab.
 *
 * RESPONSIBILITIES:
 *   - Store validated buyer intent records with a timestamp and 30-minute TTL
 *   - Validate every returnPath with isSafeInternalPath to prevent open redirects
 *   - Guard all sessionStorage operations against private browsing, quota, or SSR errors
 *   - Expire stale records and clear intent immediately on consumption or sign-out
 *   - Resolve post-auth destinations in strict precedence order:
 *     location.state?.from -> unexpired sessionStorage intent -> /app/map
 *
 * ARCHITECTURE ROLE:
 *   Pure utility module imported by authNavigation, SignInPage, SignUpPage,
 *   TenantSettingsPage, and AuthContext (logout cleanup).
 *
 * KEY ELEMENTS:
 *   - BUYER_INTENT_STORAGE_KEY, BUYER_INTENT_TTL_MS
 *   - BuyerIntentInput, BuyerIntentRecord
 *   - saveBuyerIntent, readBuyerIntent, consumeBuyerIntent, clearBuyerIntent
 *   - peekAuthReturnDestination, consumeAuthReturnDestination
 *
 * DEPENDENCIES:
 *   - @/utils/returnPath (isSafeInternalPath, resolveInternalReturnDestination)
 *   - @/services/billing/types (PlanTier)
 *
 * DATA FLOW:
 *   Input: BuyerIntentInput (non-sensitive identifiers & safe internal path)
 *   Output: Validated BuyerIntentRecord or ResolvedReturnDestination
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created sessionStorage buyer intent bridge with 30-minute
 *     expiration and open-redirect validation.
 *
 * AI AGENT NOTES:
 *   - Never store PII or credentials in buyer intent records.
 *   - Key prefix `capewise_` ensures purgeCapewiseStorage() also clears it on sign-out.
 * ============================================================
 */

import {
  isSafeInternalPath,
  resolveInternalReturnDestination,
  type ResolvedReturnDestination,
} from '@/utils/returnPath';
import type { PlanTier } from '@/services/billing/types';

export const BUYER_INTENT_STORAGE_KEY = 'capewise_buyer_intent';
export const BUYER_INTENT_TTL_MS = 30 * 60 * 1000;

const VALID_PLAN_TIERS: readonly PlanTier[] = ['free', 'pro', 'team', 'enterprise'];
const MAX_FIELD_LENGTH = 120;
const MAX_PATH_LENGTH = 1024;

export interface BuyerIntentInput {
  returnPath?: string | null;
  plan?: string | null;
  erf?: string | null;
  suburb?: string | null;
  source?: string | null;
}

export interface BuyerIntentRecord {
  returnPath?: string;
  plan?: PlanTier;
  erf?: string;
  suburb?: string;
  source?: string;
  createdAt: number;
}

export interface BuyerIntentStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export interface BuyerIntentOptions {
  storage?: Partial<BuyerIntentStorageLike> | null;
  now?: number;
}

export function isValidPlanTier(value: unknown): value is PlanTier {
  if (typeof value !== 'string') return false;
  return (VALID_PLAN_TIERS as readonly string[]).includes(value.trim().toLowerCase());
}

export function normalizePlanTier(value: unknown): PlanTier | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return (VALID_PLAN_TIERS as readonly string[]).includes(normalized)
    ? (normalized as PlanTier)
    : null;
}

function sanitizeTextField(value: unknown, maxLength = MAX_FIELD_LENGTH): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  return trimmed;
}

function sanitizeReturnPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_PATH_LENGTH) return null;
  return isSafeInternalPath(trimmed) ? trimmed : null;
}

function getDefaultSessionStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function resolveStorage(
  override?: Partial<BuyerIntentStorageLike> | null,
): Partial<BuyerIntentStorageLike> | null {
  if (override !== undefined) return override;
  return getDefaultSessionStorage();
}

function safeRemove(storage: Partial<BuyerIntentStorageLike> | null): void {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try {
    storage.removeItem(BUYER_INTENT_STORAGE_KEY);
  } catch {
    // Storage unavailable in private browsing or restricted iframe.
  }
}

export function clearBuyerIntent(options?: Pick<BuyerIntentOptions, 'storage'>): void {
  const storage = resolveStorage(options?.storage);
  safeRemove(storage);
}

export function saveBuyerIntent(
  input: BuyerIntentInput,
  options?: BuyerIntentOptions,
): BuyerIntentRecord | null {
  const returnPath = sanitizeReturnPath(input.returnPath);
  const plan = normalizePlanTier(input.plan);
  const erf = sanitizeTextField(input.erf);
  const suburb = sanitizeTextField(input.suburb);
  const source = sanitizeTextField(input.source);

  if (!returnPath && !plan && !erf && !suburb && !source) {
    return null;
  }

  const now = typeof options?.now === 'number' && Number.isFinite(options.now)
    ? options.now
    : Date.now();

  const record: BuyerIntentRecord = { createdAt: now };
  if (returnPath) record.returnPath = returnPath;
  if (plan) record.plan = plan;
  if (erf) record.erf = erf;
  if (suburb) record.suburb = suburb;
  if (source) record.source = source;

  const storage = resolveStorage(options?.storage);
  if (!storage || typeof storage.setItem !== 'function') {
    return null;
  }

  try {
    storage.setItem(BUYER_INTENT_STORAGE_KEY, JSON.stringify(record));
    return record;
  } catch {
    // QuotaExceededError or SecurityError — degrade gracefully without throwing.
    return null;
  }
}

export function readBuyerIntent(options?: BuyerIntentOptions): BuyerIntentRecord | null {
  const storage = resolveStorage(options?.storage);
  if (!storage || typeof storage.getItem !== 'function') {
    return null;
  }

  let raw: string | null = null;
  try {
    raw = storage.getItem(BUYER_INTENT_STORAGE_KEY);
  } catch {
    return null;
  }

  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    safeRemove(storage);
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    safeRemove(storage);
    return null;
  }

  const candidate = parsed as Record<string, unknown>;
  const createdAt = candidate.createdAt;
  const now = typeof options?.now === 'number' && Number.isFinite(options.now)
    ? options.now
    : Date.now();

  if (
    typeof createdAt !== 'number' ||
    !Number.isFinite(createdAt) ||
    now - createdAt > BUYER_INTENT_TTL_MS ||
    createdAt - now > BUYER_INTENT_TTL_MS
  ) {
    safeRemove(storage);
    return null;
  }

  const returnPath = sanitizeReturnPath(candidate.returnPath);
  const plan = normalizePlanTier(candidate.plan);
  const erf = sanitizeTextField(candidate.erf);
  const suburb = sanitizeTextField(candidate.suburb);
  const source = sanitizeTextField(candidate.source);

  // If a returnPath was stored but failed safety validation, drop the record.
  if (candidate.returnPath !== undefined && candidate.returnPath !== null && !returnPath) {
    safeRemove(storage);
    return null;
  }

  if (!returnPath && !plan && !erf && !suburb && !source) {
    safeRemove(storage);
    return null;
  }

  const record: BuyerIntentRecord = { createdAt };
  if (returnPath) record.returnPath = returnPath;
  if (plan) record.plan = plan;
  if (erf) record.erf = erf;
  if (suburb) record.suburb = suburb;
  if (source) record.source = source;

  return record;
}

export function consumeBuyerIntent(options?: BuyerIntentOptions): BuyerIntentRecord | null {
  const record = readBuyerIntent(options);
  clearBuyerIntent(options);
  return record;
}

function enrichDestinationWithIntent(
  destination: string,
  intent: BuyerIntentRecord,
): string {
  if (!isSafeInternalPath(destination)) return '/app/map';

  const hashIdx = destination.indexOf('#');
  const hash = hashIdx >= 0 ? destination.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? destination.slice(0, hashIdx) : destination;

  const queryIdx = withoutHash.indexOf('?');
  const pathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const search = queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : '';

  // Only enrich /app/settings destinations so billing context survives
  // immediate consumption of the sessionStorage intent record.
  if (pathname !== '/app/settings') {
    return destination;
  }

  const params = new URLSearchParams(search);
  if (!params.get('tab') && (intent.plan || intent.source)) {
    params.set('tab', 'billing');
  }
  if (intent.plan && !params.get('plan')) {
    params.set('plan', intent.plan);
  }
  if (intent.erf && !params.get('erf')) {
    params.set('erf', intent.erf);
  }
  if (intent.suburb && !params.get('suburb')) {
    params.set('suburb', intent.suburb);
  }
  if (intent.source && !params.get('source')) {
    params.set('source', intent.source);
  }

  const qs = params.toString();
  return `${pathname}${qs ? `?${qs}` : ''}${hash}`;
}

/**
 * Non-destructive preview of the post-auth return destination (e.g. for
 * detecting invite-claim flows before authentication finishes).
 */
export function peekAuthReturnDestination(
  stateFrom: unknown,
  options?: BuyerIntentOptions & { fallback?: string },
): ResolvedReturnDestination {
  const fallback = options?.fallback ?? '/app/map';
  const fromState = resolveInternalReturnDestination(stateFrom, '');
  if (fromState) {
    return fromState;
  }

  const intent = readBuyerIntent(options);
  if (intent?.returnPath) {
    return enrichDestinationWithIntent(intent.returnPath, intent);
  }
  if (intent?.plan) {
    return enrichDestinationWithIntent('/app/settings?tab=billing', intent);
  }

  return fallback;
}

/**
 * Resolves the post-auth destination in strict order:
 *   1. location.state?.from (if valid internal path)
 *   2. unexpired sessionStorage buyer intent record
 *   3. fallback ('/app/map')
 * Clears any stored buyer intent record once consumed.
 */
export function consumeAuthReturnDestination(
  stateFrom: unknown,
  options?: BuyerIntentOptions & { fallback?: string },
): ResolvedReturnDestination {
  const fallback = options?.fallback ?? '/app/map';
  const fromState = resolveInternalReturnDestination(stateFrom, '');
  if (fromState) {
    clearBuyerIntent(options);
    return fromState;
  }

  const intent = consumeBuyerIntent(options);
  if (intent?.returnPath) {
    return enrichDestinationWithIntent(intent.returnPath, intent);
  }
  if (intent?.plan) {
    return enrichDestinationWithIntent('/app/settings?tab=billing', intent);
  }

  return fallback;
}
