/**
 * ============================================================
 * FILE: src/lib/commercialSealCache.ts
 * PURPOSE:
 *   Browser localStorage helper for caching the buyer's latest public
 *   commercial dossier verification seal (`sealId` and `shortCode`) so
 *   returning buyers on the same device can recover expired download links
 *   on /support/report-recovery without searching their inbox.
 *
 * RESPONSIBILITIES:
 *   - Persist only public verification identifiers (`sealId`, `shortCode`)
 *   - Strictly exclude `entitlementToken`, download URLs, and buyer PII
 *   - Tolerate unavailable storage (SSR, private mode) or corrupt JSON safely
 *
 * ARCHITECTURE ROLE:
 *   Shared browser helper imported by CommercialSuccessPage (writer) and
 *   ReportRecoveryPage (reader). Uses the `capewise_` prefix so
 *   purgeCapewiseStorage clears it on sign-out.
 *
 * KEY ELEMENTS:
 *   - COMMERCIAL_SEAL_CACHE_KEY
 *   - saveCachedCommercialSeal
 *   - readCachedCommercialSeal
 *
 * DEPENDENCIES:
 *   - None (DOM Storage shape only)
 *
 * DATA FLOW:
 *   Input: { sealId, shortCode } from resolved entitlement on /commercial/success
 *   Output: { sealId, shortCode } | null fallback initial state on /support/report-recovery
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to cache public commercial seal codes in localStorage.
 * ============================================================
 */

export const COMMERCIAL_SEAL_CACHE_KEY = 'capewise_last_commercial_seal_v1';

export interface CachedCommercialSeal {
  sealId: string;
  shortCode: string;
}

function getDefaultStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage unavailable (private mode / sandboxed iframe).
  }
  return null;
}

/**
 * Persists only the public `sealId` and `shortCode` in localStorage.
 * Never stores `entitlementToken` or buyer PII, and never throws.
 */
export function saveCachedCommercialSeal(
  entry: CachedCommercialSeal,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const sealId = typeof entry.sealId === 'string' ? entry.sealId.trim() : '';
  const shortCode = typeof entry.shortCode === 'string' ? entry.shortCode.trim() : '';
  if (!sealId) return;

  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return;

  try {
    target.setItem(
      COMMERCIAL_SEAL_CACHE_KEY,
      JSON.stringify({
        sealId,
        shortCode,
      })
    );
  } catch {
    // Ignore storage quota / private-mode errors.
  }
}

/**
 * Reads the last cached public commercial seal from localStorage.
 * Returns null if missing, malformed, or storage is unavailable.
 */
export function readCachedCommercialSeal(
  storage?: Pick<Storage, 'getItem'> | null
): CachedCommercialSeal | null {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return null;

  try {
    const raw = target.getItem(COMMERCIAL_SEAL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    const sealId = typeof record.sealId === 'string' ? record.sealId.trim() : '';
    const shortCode = typeof record.shortCode === 'string' ? record.shortCode.trim() : '';
    if (!sealId) return null;
    return { sealId, shortCode };
  } catch {
    return null;
  }
}
