/**
 * ============================================================
 * FILE: src/contexts/authClaimSync.ts
 * PURPOSE:
 *   Pure claim-equality helpers and a bounded, in-flight-guarded
 *   retry controller that synchronizes Firebase Auth custom claims
 *   when the real-time Firestore `user_profiles/{uid}` snapshot
 *   reports a changed `role` or `tenantId`.
 *
 * RESPONSIBILITIES:
 *   - Compare auth claim fields (`role`, `tenantId`, `superadmin`, `isSuperAdmin`)
 *     to prevent redundant React state, localStorage, and Zustand store writes
 *   - Detect mismatches between Firestore `user_profiles/{uid}` role/tenantId
 *     snapshots and active Firebase Auth claims
 *   - Drive `refreshCustomClaims` with an in-flight guard and bounded short
 *     retry backoff scoped per snapshot value so temporary backend propagation
 *     lag cannot cause infinite refresh loops
 *
 * ARCHITECTURE ROLE:
 *   Shared helper module used by AuthContext (claim equality guard) and
 *   ProfileProvider / useProfile (snapshot-triggered claim refresh).
 *   Framework-free so it can be unit-tested deterministically without Firebase.
 *
 * KEY ELEMENTS:
 *   - areAuthClaimsEqual
 *   - doesProfileDifferFromClaims
 *   - getProfileClaimSignature
 *   - createProfileClaimSyncController
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore profile snapshot `{ role, tenantId }`, active auth claims,
 *     and `refreshCustomClaims` callback.
 *   Output:
 *     Equality booleans and bounded `refreshCustomClaims` invocations.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial implementation replacing 30s periodic token polling
 *     with Firestore profile-snapshot-driven claim refreshes.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of React and Firebase imports so node:test unit
 *     suites can exercise all state transitions and timer edge cases directly.
 * ============================================================
 */

export interface AuthClaimFields {
  role?: unknown;
  tenantId?: unknown;
  superadmin?: unknown;
  isSuperAdmin?: unknown;
  [key: string]: unknown;
}

export interface ProfileClaimSnapshot {
  role?: string | null;
  tenantId?: string | null;
}

export const DEFAULT_CLAIM_SYNC_RETRY_DELAYS_MS: readonly number[] = [500, 1000, 2000];

/**
 * Compares the four authorization-relevant claim fields (`role`, `tenantId`,
 * `superadmin`, `isSuperAdmin`). Volatile JWT metadata such as `iat` and `exp`
 * is intentionally ignored so routine token renewals with unchanged permissions
 * do not trigger state updates or consumer re-renders.
 */
export function areAuthClaimsEqual(
  a: AuthClaimFields | null | undefined,
  b: AuthClaimFields | null | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    (a.role ?? null) === (b.role ?? null) &&
    (a.tenantId ?? null) === (b.tenantId ?? null) &&
    Boolean(a.superadmin) === Boolean(b.superadmin) &&
    Boolean(a.isSuperAdmin) === Boolean(b.isSuperAdmin)
  );
}

/**
 * Returns true when a Firestore `user_profiles/{uid}` snapshot explicitly
 * reports a `role` or `tenantId` that differs from the active AuthContext claims.
 * Omitted (`undefined`) fields in the profile document do not count as a mismatch.
 */
export function doesProfileDifferFromClaims(
  profileSnapshot: ProfileClaimSnapshot | null | undefined,
  claims: AuthClaimFields | null | undefined
): boolean {
  if (!profileSnapshot) return false;

  const roleDiffers =
    profileSnapshot.role !== undefined && (profileSnapshot.role ?? null) !== (claims?.role ?? null);

  const tenantDiffers =
    profileSnapshot.tenantId !== undefined &&
    (profileSnapshot.tenantId ?? null) !== (claims?.tenantId ?? null);

  return roleDiffers || tenantDiffers;
}

/**
 * Stable signature key for a `(uid, role, tenantId)` snapshot tuple.
 * Distinguishes `undefined` (omitted) from `null` (explicitly cleared) and strings.
 */
export function getProfileClaimSignature(
  uid: string,
  profileSnapshot: ProfileClaimSnapshot
): string {
  const rolePart =
    profileSnapshot.role === undefined ? '<undefined>' : JSON.stringify(profileSnapshot.role);
  const tenantPart =
    profileSnapshot.tenantId === undefined
      ? '<undefined>'
      : JSON.stringify(profileSnapshot.tenantId);
  return `${uid}|r:${rolePart}|t:${tenantPart}`;
}

export interface ProfileClaimSyncControllerOptions {
  refreshCustomClaims: () => Promise<void>;
  getClaims: () => AuthClaimFields | null | undefined;
  retryDelaysMs?: readonly number[];
  setTimeoutFn?: (fn: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
}

export interface ProfileClaimSyncController {
  sync: (
    uid: string | null | undefined,
    profileSnapshot: ProfileClaimSnapshot | null | undefined
  ) => void;
  reset: () => void;
  dispose: () => void;
}

/**
 * Coordinates snapshot-triggered `refreshCustomClaims` calls with:
 * - An in-flight guard (never runs overlapping token refreshes)
 * - Short exponential retry backoff when Firebase Auth temporarily returns stale claims
 * - A hard retry cap per `(uid, role, tenantId)` snapshot signature to prevent loops
 */
export function createProfileClaimSyncController(
  options: ProfileClaimSyncControllerOptions
): ProfileClaimSyncController {
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_CLAIM_SYNC_RETRY_DELAYS_MS;
  const setTimeoutFn = options.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimeoutFn = options.clearTimeoutFn ?? ((id) => clearTimeout(id));

  let disposed = false;
  let inFlight = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSignature: string | null = null;
  let retryCount = 0;
  let exhausted = false;
  let latestUid: string | null = null;
  let latestSnapshot: ProfileClaimSnapshot | null = null;

  const cancelRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeoutFn(retryTimer);
      retryTimer = null;
    }
  };

  const reset = () => {
    cancelRetryTimer();
    lastSignature = null;
    retryCount = 0;
    exhausted = false;
    latestUid = null;
    latestSnapshot = null;
  };

  const runAttempt = async (signature: string, snapshot: ProfileClaimSnapshot): Promise<void> => {
    inFlight = true;
    try {
      await options.refreshCustomClaims();
    } catch {
      // refreshCustomClaims is fail-closed; retry policy below handles transient failures.
    } finally {
      inFlight = false;
    }

    if (disposed) return;

    // A newer snapshot arrived while the refresh was in flight: re-evaluate immediately.
    if (lastSignature !== signature) {
      if (latestUid && latestSnapshot) {
        sync(latestUid, latestSnapshot);
      }
      return;
    }

    // Converged: claims now match the Firestore snapshot.
    if (!doesProfileDifferFromClaims(snapshot, options.getClaims())) {
      cancelRetryTimer();
      retryCount = 0;
      exhausted = false;
      return;
    }

    // Still mismatched: cap retries per snapshot signature to prevent refresh loops.
    if (retryCount >= retryDelaysMs.length) {
      exhausted = true;
      return;
    }

    const delayMs = retryDelaysMs[retryCount];
    retryCount += 1;
    cancelRetryTimer();
    retryTimer = setTimeoutFn(() => {
      retryTimer = null;
      if (disposed || lastSignature !== signature || inFlight) return;
      if (!doesProfileDifferFromClaims(snapshot, options.getClaims())) {
        retryCount = 0;
        exhausted = false;
        return;
      }
      void runAttempt(signature, snapshot);
    }, delayMs);
  };

  const sync = (
    uid: string | null | undefined,
    profileSnapshot: ProfileClaimSnapshot | null | undefined
  ) => {
    if (disposed) return;
    if (!uid || !profileSnapshot) {
      reset();
      return;
    }

    latestUid = uid;
    latestSnapshot = profileSnapshot;
    const signature = getProfileClaimSignature(uid, profileSnapshot);

    if (!doesProfileDifferFromClaims(profileSnapshot, options.getClaims())) {
      cancelRetryTimer();
      lastSignature = signature;
      retryCount = 0;
      exhausted = false;
      return;
    }

    if (signature !== lastSignature) {
      cancelRetryTimer();
      lastSignature = signature;
      retryCount = 0;
      exhausted = false;
    }

    if (exhausted || inFlight || retryTimer !== null) {
      return;
    }

    void runAttempt(signature, profileSnapshot);
  };

  const dispose = () => {
    disposed = true;
    reset();
  };

  return { sync, reset, dispose };
}
