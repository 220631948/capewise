/**
 * ============================================================
 * FILE: src/contexts/AuthContext.tsx
 * PURPOSE:
 *   Global authentication provider. Tracks Firebase auth state and
 *   custom tenant claims, retries claims resolution on login, caches
 *   Google access tokens, and exposes permission helpers based on
 *   role-permission mappings. Also exports module-level auth-ready
 *   promise resolvers and authInitialized flag used to gate app startup
 *   without blocking unauthenticated routes.
 *
 * RESPONSIBILITIES:
 *   - Manage user, claims, loading and isAuthReady/authInitialized state
 *   - Poll/retry custom claims with Firestore profile fallback (30x200ms=6s)
 *   - Provide signIn/signUp/logout and Google token access
 *   - Evaluate role-based permissions (hasPermission, isSuperAdmin)
 *   - Expose auth readiness contract via authReadyPromise/isAuthInitialized
 *   - Handle auth-required token refresh events
 *   - Defers Firebase auth initialization on public routes to improve LCP
 *   - Seeds the per-tenant sectional-title demo fixture on first sign-in
 *     (PBI-015): each tenant gets its own copy of the Sea Point demo scheme
 *     because the shared 'system' fixture is invisible to non-system callers
 *
 * ARCHITECTURE ROLE:
 *   Context provider wrapping the app; consumed by most components
 *   and hooks via useAuth().
 *
 * KEY ELEMENTS:
 *   - AuthProvider, useAuth
 *   - ROLE_PERMISSIONS mapping
 *   - resolveAuthReady / isAuthReady / authReadyPromise / isAuthReadyPromise
 *   - authInitialized, isAuthInitialized, isAuthInitializedPromise
 *   - Lazy auth initialization using requestIdleCallback for public routes
 *   - justSignedUpUidRef: one-shot flag so a brand-new self-signup skips the claims wait
 *
 * DEPENDENCIES:
 *   - firebase/auth (onIdTokenChanged, createUserWithEmailAndPassword, ...)
 *   - @/lib/firebase (auth, signInWithGoogle, signOutUser, ...)
 *   - @/store/appStore (useAppStore), firebase/firestore (doc, getDoc)
 *   - react-router-dom (useLocation)
 *
 * DATA FLOW:
 *   Input:
 *     children: ReactNode
 *   Output:
 *     AuthContext value; Zustand appStore auth sync; localStorage caches
 *
 * CHANGE NOTES:
 *   - 2026-11-28 (C3): signUpWithEmail records the new uid in justSignedUpUidRef; the
 *     Firestore profile fallback short-circuits on that uid and clears the flag, so a
 *     self-signup no longer burns the full 6s claims budget. All other users still
 *     run the complete 30x200ms loop. Guarded by
 *     scripts/auth-signup-claims-skip.static.test.ts.
 *   - Claims polling waits up to ~6s before fallback.
 *   - Do not remove super-admin email allowlist without review.
 *   - 2026-10-18 (S2-001): isSuperAdmin() email fallback applies ONLY when VITE_USE_FIREBASE_EMULATOR='true'; live sessions resolve from custom claims / cached claims only.
 *   - authInitialized flag tracks first onIdTokenChanged; resolveAuthReady contract clarified
 *   - auth-required CustomEvent listener triggers token refresh
 *   - 2026-09-05: Implemented lazy Firebase auth initialization on public routes
 *     using requestIdleCallback to avoid blocking landing page LCP (P7b)
 *     - Protected routes (/app/*) initialize auth immediately
 *     - Public routes defer auth initialization using requestIdleCallback
 *   - 2026-09-09: Stabilized dev user restoration with userRef value guard to prevent redundant setUser calls and cascading consumer remount loops, while ensuring useAppStore remains synchronized with the dev session.
 *   - 2026-11-30 (PBI-015): seeds sectionalTitleStore.seedDemoForTenant(claims.tenantId)
 *     once per tenant when claims first resolve, so the Scheme Units tab and
 *     SectionalUnitsLayer have a tenant-owned demo fixture to resolve.
 *   - 2026-12-21: guarded the QA-004 30-second claims timer with document.hidden
 *     visibility gating, a visibilitychange catch-up listener (>=30s elapsed),
 *     an in-flight ref guard, and claim equality checks (role, tenantId,
 *     superadmin, isSuperAdmin) to eliminate background token requests and
 *     unchanged-claim consumer re-renders.
 *
 * AI AGENT NOTES:
 *   - Do not gate login page on user presence; authReadyPromise means initialized, not authenticated
 *   - isAuthReady resolves when the first token event settles (user may be null)
 *   - Callers needing a user must await authReadyPromise then check auth.currentUser or use waitForAuthToBeReady() polling
 *   - Firebase auth initialization is deferred on public routes to improve LCP
 *   - Uses same pattern as TerrainHeroMap.tsx: requestIdleCallback with setTimeout fallback
 *   - Protected routes (/app/*) bypass deferral for immediate auth availability
 *   - Claims polling is bounded (30 attempts); the signup skip must not weaken it for
 *     users who legitimately await minted claims
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { User, onIdTokenChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { auth, signInWithGoogle as firebaseSignInWithGoogle, signOutUser, ensureUserDocuments, getCachedGoogleAccessToken } from '@/lib/firebase';
import { useAppStore } from '@/store/appStore';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { isAdminEmail } from '@/lib/adminEmails';
import { normalizeRole } from '@/lib/roles';
import { clearAllMapLocalState } from '@/hooks/useMapSessionPersistence';
import { purgeCapewiseStorage } from '@/lib/capewiseStorage';
import { sectionalTitleStore } from '@/services/property/SectionalTitleStore';

interface AuthContextType {
  user: User | null;
  claims: Record<string, any> | null;
  loading: boolean;
  isAuthReady: boolean;
  googleAccessToken: string | null;
  signInWithGoogle: () => Promise<User>;
  signUpWithEmail: (email: string, pass: string) => Promise<void>;
  signInWithEmail: (email: string, pass: string) => Promise<void>;
  logout: () => Promise<void>;
  isSuperAdmin: () => boolean;
  hasPermission: (permission: string) => boolean;
  role: string | null;
  refreshCustomClaims: () => Promise<void>;
  logPermissionDeniedError: (error: any, contextInfo: string) => void;
}

// Keyed on the canonical three-tier taxonomy (src/lib/roles.ts). Legacy aliases
// are resolved by normalizeRole before the lookup, so 'standard_user' no longer
// falls through to an empty permission set (ADM-006).
const ROLE_PERMISSIONS: Record<string, string[]> = {
  standard_user: ['maps:read:tenant', 'maps:write:tenant', 'audit:read:tenant'],
  tenant_admin: ['maps:read:tenant', 'maps:write:tenant', 'users:read:tenant', 'users:write:tenant', 'audit:read:tenant', 'audit:write:tenant'],
  super_admin: ['*:*:*'],
};

/**
 * Contract: resolveAuthReady resolves on the FIRST onIdTokenChanged event,
 * regardless of whether currentUser is null (logged out) or populated.
 * It signals auth *initialization*, not authentication. Consumers that
 * strictly need a user must also check auth.currentUser or use
 * waitForAuthToBeReady() which polls for user presence after this promise.
 */
export let resolveAuthReady: () => void;
let isAuthReadyResolved = false;
export const isAuthReady = new Promise<void>((resolve) => {
  resolveAuthReady = () => {
    if (!isAuthReadyResolved) {
      isAuthReadyResolved = true;
      resolve();
    }
  };
});
export const authReadyPromise = isAuthReady;
export const isAuthReadyPromise = isAuthReady;

/**
 * Forced refresh of the caller's Firebase ID token + custom claims, used by
 * SPA route guards before evaluating privileged roles. On navigation into a
 * super_admin-protected route the token may be stale (claims granted mid-session
 * are not reflected until the token is refreshed). This re-resolves claims from
 * the live token so `hasAllowedRouteRole` / `isSuperAdmin` evaluate against
 * current claims rather than a possibly-stale cache.
 *
 * Fail-closed: on error the existing claims state is left untouched so a guard
 * denies rather than elevates.
 */
export let refreshCustomClaims: () => Promise<void>;

export let authInitialized = false;
export const isAuthInitializedPromise = isAuthReady;
/**
 * Helper for callers that strictly need a user: await authReadyPromise then check auth.currentUser.
 * True auth readiness means first onIdTokenChanged has fired (authInitialized=true).
 */
export function isAuthInitialized() { return authInitialized; }

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * Legacy forged-session key from the removed Demo Auth flow.
 *
 * SECURITY: the client used to hydrate a fully-trusted mock `super_admin` user
 * (together with a forged mock bearer token) from this key, which let anyone
 * hand-author a super-admin session with no Firebase account. Hydration is
 * gone; this key is now purged on every provider mount so previously-forged
 * sessions in an existing browser are destroyed rather than merely ignored.
 */
const LEGACY_DEV_SESSION_KEY = 'capewise_dev_user';

/**
 * PBI-015: tenant ids whose sectional-title demo fixture has already been
 * seeded in this page session. seedDemoForTenant is idempotent per tenant;
 * this set keeps the once-per-sign-in cheap and observable.
 */
const seededSectionalDemoTenants = new Set<string>();

export const CLAIMS_POLL_INTERVAL_MS = 30 * 1000;

/**
 * Shallow equality check for the security-relevant custom claims fields
 * tracked by AuthProvider. Returns true only when role, tenantId, superadmin,
 * or isSuperAdmin actually differs between previous and incoming claims.
 */
export function haveAuthClaimsChanged(
  prev: Record<string, any> | null | undefined,
  next: Record<string, any> | null | undefined
): boolean {
  return (
    (prev?.role ?? null) !== (next?.role ?? null) ||
    (prev?.tenantId ?? null) !== (next?.tenantId ?? null) ||
    Boolean(prev?.superadmin) !== Boolean(next?.superadmin) ||
    Boolean(prev?.isSuperAdmin) !== Boolean(next?.isSuperAdmin)
  );
}

export interface ClaimsPollingOptions {
  intervalMs?: number;
  isInFlightRef: { current: boolean };
  lastCheckAtRef: { current: number };
  isMountedRef?: { current: boolean };
  getCurrentClaims: () => Record<string, any> | null;
  fetchClaims: () => Promise<Record<string, any> | null | undefined>;
  onClaimsChanged: (nextClaims: Record<string, any>) => void;
  onError?: (err: unknown) => void;
}

/**
 * Starts the visibility- and concurrency-guarded periodic claims poller used
 * by AuthProvider (QA-004). Skips ticks while `document.hidden` is true or
 * while a previous refresh is still in flight, triggers a single catch-up
 * refresh on `visibilitychange` when at least `intervalMs` has elapsed since
 * the last check, and only invokes `onClaimsChanged` when role/tenantId/
 * superadmin/isSuperAdmin changed.
 */
export function startClaimsPolling({
  intervalMs = CLAIMS_POLL_INTERVAL_MS,
  isInFlightRef,
  lastCheckAtRef,
  isMountedRef,
  getCurrentClaims,
  fetchClaims,
  onClaimsChanged,
  onError,
}: ClaimsPollingOptions): () => void {
  let cancelled = false;
  lastCheckAtRef.current = Date.now();

  const pollClaims = async () => {
    if (cancelled) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (isInFlightRef.current) return;

    isInFlightRef.current = true;
    lastCheckAtRef.current = Date.now();
    try {
      const customClaims = await fetchClaims();
      if (cancelled || (isMountedRef && !isMountedRef.current)) return;
      if (
        customClaims &&
        (customClaims.role || customClaims.tenantId) &&
        haveAuthClaimsChanged(getCurrentClaims(), customClaims)
      ) {
        onClaimsChanged(customClaims);
      }
    } catch (err) {
      onError?.(err);
    } finally {
      isInFlightRef.current = false;
    }
  };

  const intervalId = setInterval(() => {
    void pollClaims();
  }, intervalMs);

  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && !document.hidden) {
      if (Date.now() - lastCheckAtRef.current >= intervalMs) {
        void pollClaims();
      }
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return () => {
    cancelled = true;
    clearInterval(intervalId);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const userRef = React.useRef<User | null>(null);
  userRef.current = user;
  const [claims, setClaims] = useState<Record<string, any> | null>(null);
  const claimsRef = React.useRef<Record<string, any> | null>(null);
  claimsRef.current = claims;
  const isPollingClaimsRef = React.useRef(false);
  const lastClaimsCheckAtRef = React.useRef<number>(0);
  const [loading, setLoading] = useState(true);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage.getItem(LEGACY_DEV_SESSION_KEY)) {
        window.localStorage.removeItem(LEGACY_DEV_SESSION_KEY);
        console.warn('[AuthContext] Purged a legacy forged demo session from localStorage.');
      }
    } catch {
      // Storage can be unavailable (private mode / SSR); never fatal.
    }
  }, []);

  // Listen for auth-required events dispatched by safeFirestore to proactively refresh token
  useEffect(() => {
    const handler = async () => {
      if (auth.currentUser) {
        try {
          await auth.currentUser.getIdToken(true);
        } catch {
          // Token refresh failure ignored on unauthenticated transitions
        }
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('auth-required', handler as EventListener);
      return () => window.removeEventListener('auth-required', handler as EventListener);
    }
  }, []);

  // PBI-015: seed this tenant's sectional-title demo fixture the first time
  // their tenantId resolves. The shared 'system' fixture is invisible to all
  // non-system callers, so a tenant owns no sectional data until seeded. The
  // seed writes tenant-scoped composite keys only — it never mutates the
  // system pre-seed or any other tenant's data.
  useEffect(() => {
    const tenantId = claims?.tenantId;
    if (!tenantId) return;
    if (seededSectionalDemoTenants.has(tenantId)) return;
    seededSectionalDemoTenants.add(tenantId);
    try {
      sectionalTitleStore.seedDemoForTenant(tenantId);
    } catch (err) {
      console.warn('[AuthContext] Sectional-title demo seed failed:', err);
    }
  }, [claims?.tenantId]);

const isProtectedRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/app');

  // Defer Firebase auth initialization to avoid blocking landing page LCP
  // Initialize immediately for protected routes, defer for public routes
  useEffect(() => {
    // Initialize auth immediately if we're on a protected route
    if (isProtectedRoute) {
      initializeAuthListener();
    } else {
      // For public routes, defer initialization using requestIdleCallback
      // Similar to pattern in TerrainHeroMap.tsx
      const requestIdleCallback = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
        .requestIdleCallback;
      if (requestIdleCallback) {
        requestIdleCallback(initializeAuthListener, { timeout: 2000 });
      } else {
        // Fallback to setTimeout if requestIdleCallback is not supported
        setTimeout(initializeAuthListener, 3000);
      }
    }
  }, [isProtectedRoute]);

  // Function to initialize the auth listener
  const unsubscribeRef = React.useRef<(() => void) | null>(null);
  const isMountedRef = React.useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
    };
  }, []);

  // Uid of an account created by signUpWithEmail in this session. A fresh signup has
  // no tenant and no custom claim yet, so the claims-polling loop must not spend its
  // full budget waiting for something that cannot arrive.
  const justSignedUpUidRef = React.useRef<string | null>(null);

  const initializeAuthListener = useCallback(() => {
    if (unsubscribeRef.current) return;
    const unsubscribe = onIdTokenChanged(auth, async (currentUser) => {
      // Mark auth as initialized on first token event regardless of user presence
      authInitialized = true;
      let currentToken: string | null = null;
      let tokenClaims: Record<string, any> | null = null;
      
      if (currentUser) {
        let attempts = 0;
        const maxAttempts = 30; // 30 attempts * 200ms = 6 seconds max wait time for claims
        let hasCustomClaims = false;
        
        while (!hasCustomClaims && attempts < maxAttempts) {
          try {
            // Use cached token on initial attempt; force refresh only on subsequent retry attempts if claims are missing
            const forceRefresh = attempts > 0;
            const tokenResult = await currentUser.getIdTokenResult(forceRefresh);
            tokenClaims = tokenResult.claims;
            
            // A user's custom tenant claims are considered available if role and/or tenantId is defined
            if (tokenClaims && (tokenClaims.role || tokenClaims.tenantId)) {
              hasCustomClaims = true;
              (currentUser as any).tenantId = tokenClaims.tenantId || null;
              (currentUser as any).role = tokenClaims.role || null;
              (currentUser as any).superadmin = tokenClaims.superadmin || false;
              
              localStorage.setItem('capewise_last_token_refresh', Date.now().toString());
              localStorage.setItem('capewise_cached_claims', JSON.stringify(tokenClaims));
              break;
            }
          } catch (err) {
            console.warn(`[AuthContext] Error fetching claims on attempt ${attempts + 1}:`, err);
          }
          
          // Fallback: Check if we can find the profile in Firestore right away to bypass waiting
          try {
            const profileRef = doc(db, 'user_profiles', currentUser.uid);
            const profileSnap = await getDoc(profileRef);
            if (profileSnap.exists()) {
              const profileData = profileSnap.data();
              if (profileData && profileData.tenantId) {
                hasCustomClaims = true;
                (currentUser as any).tenantId = profileData.tenantId;
                (currentUser as any).role = profileData.role || 'viewer';
                (currentUser as any).superadmin = profileData.role === 'super_admin' || false;
                
                // Merge claims for context propagation
                tokenClaims = {
                  ...tokenClaims,
                  tenantId: profileData.tenantId,
                  role: profileData.role || 'viewer',
                  superadmin: profileData.role === 'super_admin' || false
                };
                
                localStorage.setItem('capewise_last_token_refresh', Date.now().toString());
                localStorage.setItem('capewise_cached_claims', JSON.stringify(tokenClaims));
                break;
              }

              if (justSignedUpUidRef.current === currentUser.uid) {
                // An account created by signUpWithEmail in this session: provisioning has
                // already written this profile with tenantId null, so neither the token
                // nor this document can ever supply a tenant. Burn the flag and stop
                // polling -- the full 30x200ms budget would only delay the post-signup
                // navigation. Clearing the flag means a later token change (an invite
                // claim mint) resumes the normal full loop and still waits for its claims.
                justSignedUpUidRef.current = null;
                console.log('[AuthContext] Signup without workspace detected, skipping claims wait loop.');
                break;
              }
            } else {
              // The profile document does not exist! This is a brand new user onboarding.
              // We should not block them with a 6-second delay waiting for claims they don't have yet.
              console.log('[AuthContext] No Firestore profile found. Brand new user detected, skipping claims wait loop.');
              break;
            }
          } catch (e: any) {
            if (e && (e.code === 'permission-denied' || String(e).includes('permission-denied') || String(e).includes('permissions'))) {
              console.warn('[AuthContext] Permission denied accessing user profile during auth setup. Proceeding...');
            } else {
              console.warn(`[AuthContext] Fallback Firestore read on attempt ${attempts + 1} failed:`, e);
            }
          }
          
          attempts++;
          if (!hasCustomClaims && attempts < maxAttempts) {
            await new Promise(resolve => setTimeout(resolve, 200));
          }
        }
        
        // Fallback: If we exceeded maxAttempts without claims, fetch cached claims or use non-refreshed ones
        if (!hasCustomClaims) {
          try {
            const tokenResult = await currentUser.getIdTokenResult(false);
            tokenClaims = tokenResult.claims;
            (currentUser as any).tenantId = tokenClaims.tenantId || null;
            (currentUser as any).role = tokenClaims.role || null;
            (currentUser as any).superadmin = tokenClaims.superadmin || false;
          } catch (e) {
            console.error('[AuthContext] Critical failure retrieving custom claims:', e);
          }
        }
        
        currentToken = getCachedGoogleAccessToken();
        setGoogleAccessToken(currentToken);
      } else {
        setGoogleAccessToken(null);
      }
      
      if (!isMountedRef.current) return;
      setUser(currentUser);
      setClaims(tokenClaims);
      // Explicitly resolve only AFTER claims polling/fallback finishes in both branches (user and null)
      // so downstream waitForAuthToBeReady polling sees hydrated tenantId/role when available.
      setLoading(false);
      setIsAuthReady(true);
      
      // Update global Zustand store
      useAppStore.getState().setAuth(currentUser, currentToken);
      useAppStore.getState().setAuthLoading(false);
      
      if (resolveAuthReady) {
        resolveAuthReady();
      }
    });
    
    // Not a hook: this assignment runs inside the onIdTokenChanged listener
    // callback, so useCallback here would throw "Invalid hook call" and crash
    // AuthProvider on every token change.
    refreshCustomClaims = async () => {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      try {
        // Force a fresh ID token so custom claims (role / tenantId / superadmin)
        // are re-issued by Firebase Auth and reflect any mid-session grant.
        const tokenResult = await currentUser.getIdTokenResult(true);
        const tokenClaims: Record<string, any> | null = tokenResult.claims || {};
        
        if (tokenClaims && (tokenClaims.role || tokenClaims.tenantId)) {
          (currentUser as any).tenantId = tokenClaims.tenantId || null;
          (currentUser as any).role = tokenClaims.role || null;
          (currentUser as any).superadmin = tokenClaims.superadmin || false;
          localStorage.setItem('capewise_last_token_refresh', Date.now().toString());
          localStorage.setItem('capewise_cached_claims', JSON.stringify(tokenClaims));
        }
        
        if (!isMountedRef.current) return;
        setClaims(tokenClaims);
        setUser(currentUser);
      } catch (e) {
        // Leave existing claims untouched on failure; guards stay fail-closed.
        console.error('[AuthContext] Critical failure refreshing custom claims:', e);
      }
    };
    
    unsubscribeRef.current = unsubscribe;
    return () => unsubscribe();
  }, [auth, db, resolveAuthReady, useAppStore]);

  // QA-004: Periodic re-polling of user profile/claims every 30 seconds during an active
  // session so role/tenant access changes are detected without requiring a manual refresh.
  // Guarded by document.hidden visibility gating, a visibilitychange catch-up listener,
  // an in-flight ref lock, and claim equality checks to avoid background requests and
  // redundant consumer re-renders when claims are unchanged.
  useEffect(() => {
    if (!user || !isAuthReady) return;

    return startClaimsPolling({
      intervalMs: CLAIMS_POLL_INTERVAL_MS,
      isInFlightRef: isPollingClaimsRef,
      lastCheckAtRef: lastClaimsCheckAtRef,
      isMountedRef,
      getCurrentClaims: () => claimsRef.current,
      fetchClaims: async () => {
        const tokenResult = await user.getIdTokenResult(true); // force refresh
        return tokenResult.claims;
      },
      onClaimsChanged: (customClaims) => {
        claimsRef.current = customClaims;
        setClaims(customClaims);
        (user as any).tenantId = customClaims.tenantId || null;
        (user as any).role = customClaims.role || null;
        (user as any).superadmin = customClaims.superadmin || false;
        localStorage.setItem('capewise_last_token_refresh', Date.now().toString());
        localStorage.setItem('capewise_cached_claims', JSON.stringify(customClaims));
        useAppStore.getState().setAuth(user, googleAccessToken);
      },
      onError: (err) => {
        console.warn('[AuthContext] Periodic claims re-poll failed:', err);
      },
    });
  }, [user, isAuthReady, googleAccessToken, useAppStore]);

  const signInWithGoogle = useCallback(async () => {
    const resultUser = await firebaseSignInWithGoogle();
    setGoogleAccessToken(getCachedGoogleAccessToken());
    return resultUser;
  }, []);

  const signUpWithEmail = useCallback(async (email: string, pass: string) => {
    const result = await createUserWithEmailAndPassword(auth, email, pass);
    if (result.user) {
      justSignedUpUidRef.current = result.user.uid;
      try {
        await ensureUserDocuments(result.user);
      } catch (err) {
        console.error('[AuthContext] User document sync failed on sign-up:', err);
      }
    }
  }, []);
  
  const signInWithEmail = useCallback(async (email: string, pass: string) => {
    const result = await signInWithEmailAndPassword(auth, email, pass);
    if (result.user) {
      try {
        await ensureUserDocuments(result.user);
      } catch (err) {
        console.error('[AuthContext] User document sync failed on sign-in:', err);
      }
    }
  }, []);

  const logout = useCallback(async () => {
    // Harmless no-op on current builds; retained to destroy any legacy key that
    // predates the purge-on-mount in the provider above.
    try {
      localStorage.removeItem(LEGACY_DEV_SESSION_KEY);
      // S2-005 (2026-10-18 QA): drop the claims cache on sign-out as well as on sign-in,
      // so a later identity never reads a predecessor's tenant_admin claims.
      localStorage.removeItem('capewise_cached_claims');
      localStorage.removeItem('capewise_last_token_refresh');
    } catch {
      // Storage unavailable; never fatal on sign-out.
    }
    // Decision A (2026-09-28): Server-side restore only. Clear all local map
    // state (localStorage + IndexedDB) on logout to prevent cross-user data leakage.
    clearAllMapLocalState();
    // SEC-001 (2026-11-11 QA): drop every remaining CapeWise-namespaced key
    // (claims, prefs, activity, workspace snaps) from both storages. Theme
    // lives under `vite-ui-theme` and intentionally survives.
    // Acquire each storage inside its own exception boundary so a
    // SecurityError on one storage getter cannot short-circuit logout()
    // before Firebase sign-out runs.
    if (typeof window !== 'undefined') {
      const storages: Storage[] = [];
      try {
        storages.push(window.localStorage);
      } catch {
        // Storage restricted (private/sandboxed mode): skip this storage.
      }
      try {
        storages.push(window.sessionStorage);
      } catch {
        // Storage restricted (private/sandboxed mode): skip this storage.
      }
      purgeCapewiseStorage(storages);
    }
    await signOutUser();
    setUser(null);
    setClaims(null);
    setGoogleAccessToken(null);
  }, []);

  const role = useMemo(() => {
    if (claims?.role) return claims.role;
    if (!user) return null;
    return ((user as any).role as string) || 'standard_user';
  }, [user, claims]);

  const isSuperAdmin = useCallback(() => {
    if (claims?.superadmin === true) return true;
    if (claims?.role === 'super_admin' || claims?.role === 'superadmin') return true;
    if (!user) return false;
    const userRole = ((user as any).role as string) || '';
    // Email allow-list admin is a local-emulator convenience only (S2-001, AGENTS.md §6:
    // email addresses are not role authority against live backends).
    const devEmailAdmin =
      Boolean(import.meta.env) &&
      import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true' &&
      isAdminEmail(user.email);
    return userRole.toLowerCase() === 'superadmin' || 
           userRole.toLowerCase() === 'super_admin' || 
           devEmailAdmin;
  }, [user, claims]);

  const logPermissionDeniedError = useCallback((error: any, contextInfo: string) => {
    if (process.env.NODE_ENV !== 'production' || (typeof window !== 'undefined' && window.location.hostname === 'localhost')) {
      const errorCode = error?.code || 'unknown-code';
      const errorMessage = error?.message || String(error);
      const timestamp = new Date().toISOString();
      console.group(`%c[CapeWise Security Diagnostic] Permission Denied Detected!`, 'color: #ef4444; font-weight: bold; font-size: 12px;');
      console.log(`%cTimestamp: %c${timestamp}`, 'color: #94a3b8; font-weight: bold;', 'color: #f1f5f9;');
      console.log(`%cError Code: %c${errorCode}`, 'color: #94a3b8; font-weight: bold;', 'color: #ef4444; font-family: monospace;');
      console.log(`%cMessage:    %c${errorMessage}`, 'color: #94a3b8; font-weight: bold;', 'color: #fca5a5;');
      console.log(`%cContext:    %c${contextInfo}`, 'color: #94a3b8; font-weight: bold;', 'color: #38bdf8;');
      console.log(`%cCurrent User UID: %c${user?.uid || 'Not Authenticated'}`, 'color: #94a3b8; font-weight: bold;', 'color: #fb7185;');
      console.log(`%cCurrent User Claims:`, 'color: #94a3b8; font-weight: bold;', claims);
      console.groupEnd();
    }
  }, [user, claims]);

  const hasPermission = useCallback((permission: string) => {
    const userRole = normalizeRole(claims?.role || (user as any)?.role);
    if (userRole === 'super_admin') return true;

    const allowed = ROLE_PERMISSIONS[userRole] || [];
    if (allowed.includes(permission) || allowed.includes('*:*:*')) return true;

    const [reqResource, reqAction, reqScope] = permission.split(':');
    return allowed.some(pattern => {
      const [pRes, pAct, pScope] = pattern.split(':');
      const resMatch = pRes === '*' || pRes === reqResource;
      const actMatch = pAct === '*' || pAct === reqAction;
      const scopeMatch = pScope === '*' || pScope === reqScope;
      return resMatch && actMatch && scopeMatch;
    });
  }, [user, claims]);

  const value = useMemo(() => ({
    user,
    claims,
    loading,
    isAuthReady,
    googleAccessToken,
    signInWithGoogle,
    signUpWithEmail,
    signInWithEmail,
    logout,
    isSuperAdmin,
    hasPermission,
    role,
    refreshCustomClaims,
    logPermissionDeniedError,
  }), [user, claims, loading, isAuthReady, googleAccessToken, signInWithGoogle, signUpWithEmail, signInWithEmail, logout, isSuperAdmin, hasPermission, role, refreshCustomClaims, logPermissionDeniedError]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
