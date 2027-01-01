/**
 * ============================================================
 * FILE: src/contexts/authSessionLifecycle.ts
 * PURPOSE:
 *   Framework-free auth session lifecycle helpers used by AuthContext to
 *   enforce multi-tenant storage/cache cleanup on UID transitions, guard
 *   incremental Google Meet authorization against mid-session UID switches,
 *   and guarantee local cleanup inside logout() even when sign-out throws.
 *
 * RESPONSIBILITIES:
 *   - Detect authenticated UID switches (`previousUid -> nextUid`)
 *   - Purge local map state, persisted compare items, tenant branding cache,
 *     and CapeWise browser storage keys while preserving `vite-ui-theme`
 *   - Guard Meet OAuth token application so tokens are only stored when the
 *     active Firebase UID still matches the starting session UID
 *   - Execute sign-out cleanup inside a `try/finally` boundary
 *
 * ARCHITECTURE ROLE:
 *   Pure/injectable lifecycle helper module imported by AuthContext.tsx and
 *   unit-tested directly via node:test without requiring Firebase SDK runtime.
 *
 * KEY ELEMENTS:
 *   - isAuthenticatedUidSwitch
 *   - purgeLocalSessionState
 *   - runScopedMeetAccessRequest
 *
 * DEPENDENCIES:
 *   - None (all side-effect helpers passed via explicit dependencies)
 *
 * DATA FLOW:
 *   Input:
 *     Session UIDs, storage instances, and cleanup/sign-out callbacks
 *   Output:
 *     Deterministic cleanup execution and UID-locked Meet token resolution
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to lock Google Meet consent to the active Firebase
 *     user, purge tenant state on UID switches, and guarantee logout cleanup.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of React and Firebase imports so node:test unit
 *     suites can exercise all lifecycle branches deterministically.
 * ============================================================
 */

export const LEGACY_DEV_SESSION_KEY = 'capewise_dev_user';

export interface LocalSessionCleanupDeps {
  clearAllMapLocalState: () => void;
  clearPersistedCompareItems: () => void;
  invalidateTenantBrandingCache: () => void;
  purgeCapewiseStorage: (storages: Pick<Storage, 'length' | 'key' | 'removeItem'>[]) => void;
  getLocalStorage?: () => Storage | null;
  getSessionStorage?: () => Storage | null;
}

/**
 * Returns true when an authenticated session transitions directly from one
 * Firebase UID to a different authenticated Firebase UID.
 */
export function isAuthenticatedUidSwitch(
  previousUid: string | null | undefined,
  nextUid: string | null | undefined
): boolean {
  return Boolean(previousUid && nextUid && previousUid !== nextUid);
}

/**
 * Clears all CapeWise local tenant/session state (legacy dev key, cached claims,
 * map local state, persisted compare items, tenant branding cache, and all
 * `capewise_*` / `capewise.*` storage keys) while preserving `vite-ui-theme`.
 * Acquires each browser storage inside its own exception boundary so restricted
 * storage cannot short-circuit cleanup.
 */
export function purgeLocalSessionState(deps: LocalSessionCleanupDeps): void {
  const getLocal =
    deps.getLocalStorage ??
    (() => (typeof window !== 'undefined' ? window.localStorage : null));
  const getSession =
    deps.getSessionStorage ??
    (() => (typeof window !== 'undefined' ? window.sessionStorage : null));

  let local: Storage | null = null;
  try {
    local = getLocal();
  } catch {
    local = null;
  }

  if (local) {
    try {
      local.removeItem(LEGACY_DEV_SESSION_KEY);
      local.removeItem('capewise_cached_claims');
      local.removeItem('capewise_last_token_refresh');
    } catch {
      // Storage unavailable; never fatal during cleanup.
    }
  }

  deps.clearAllMapLocalState();
  deps.clearPersistedCompareItems();
  deps.invalidateTenantBrandingCache();

  const storages: Storage[] = [];
  if (local) {
    storages.push(local);
  }
  try {
    const session = getSession();
    if (session) {
      storages.push(session);
    }
  } catch {
    // Storage restricted (private/sandboxed mode): skip sessionStorage.
  }

  if (storages.length > 0) {
    deps.purgeCapewiseStorage(storages);
  }
}

export interface ScopedMeetAccessParams {
  getRefUid: () => string | null;
  getAuthUid: () => string | null;
  requestMeetToken: () => Promise<string | null>;
  applyToken: (token: string | null) => void;
}

/**
 * Requests incremental Google Meet access and verifies that both the Firebase
 * Auth currentUser UID and the AuthContext userRef UID still match the starting
 * UID before applying the returned OAuth token to React/Zustand state.
 */
export async function runScopedMeetAccessRequest(
  params: ScopedMeetAccessParams
): Promise<string | null> {
  const expectedUid = params.getRefUid();
  if (!expectedUid) {
    const err = new Error('You must be signed in before authorizing Google Meet access.') as Error & {
      code: string;
    };
    err.code = 'auth/no-current-user';
    throw err;
  }

  const token = await params.requestMeetToken();
  const activeAuthUid = params.getAuthUid();
  const currentRefUid = params.getRefUid();

  if (!activeAuthUid || activeAuthUid !== expectedUid || currentRefUid !== expectedUid) {
    const err = new Error(
      'Google Meet authorization did not match your active session. Please authorize with your signed-in Google account.'
    ) as Error & { code: string };
    err.code = 'auth/user-mismatch';
    throw err;
  }

  params.applyToken(token);
  return token;
}
