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
 *
 * AI AGENT NOTES:
 *   - Do not gate login page on user presence; authReadyPromise means initialized, not authenticated
 *   - isAuthReady resolves when the first token event settles (user may be null)
 *   - Callers needing a user must await authReadyPromise then check auth.currentUser or use waitForAuthToBeReady() polling
 *   - Firebase auth initialization is deferred on public routes to improve LCP
 *   - Uses same pattern as TerrainHeroMap.tsx: requestIdleCallback with setTimeout fallback
 *   - Protected routes (/app/*) bypass deferral for immediate auth availability
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { User, onIdTokenChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { auth, signInWithGoogle as firebaseSignInWithGoogle, signOutUser, ensureUserDocuments, getCachedGoogleAccessToken } from '@/lib/firebase';
import { useAppStore } from '@/store/appStore';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { isAdminEmail } from '@/lib/adminEmails';
import { clearAllMapLocalState } from '@/hooks/useMapSessionPersistence';
import { purgeCapewiseStorage } from '@/lib/capewiseStorage';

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
  logPermissionDeniedError: (error: any, contextInfo: string) => void;
}

const ROLE_PERMISSIONS: Record<string, string[]> = {
  viewer: ['maps:read:tenant', 'audit:read:tenant'],
  editor: ['maps:read:tenant', 'maps:write:tenant', 'audit:read:tenant'],
  tenantadmin: ['maps:read:tenant', 'maps:write:tenant', 'users:read:tenant', 'users:write:tenant', 'audit:read:tenant', 'audit:write:tenant'],
  superadmin: ['*:*:*'],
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

export let authInitialized = false;
export const isAuthInitializedPromise = isAuthReady;
/**
 * Helper for callers that strictly need a user: await authReadyPromise then check auth.currentUser.
 * True auth readiness means first onIdTokenChanged has fired (authInitialized=true).
 */
export function isAuthInitialized() { return authInitialized; }

const AuthContext = createContext<AuthContextType | undefined>(undefined);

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

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const userRef = React.useRef<User | null>(null);
  userRef.current = user;
  const [claims, setClaims] = useState<Record<string, any> | null>(null);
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
  // Set before logout begins so an in-flight periodic claims refresh cannot
  // re-write capewise_cached_claims after the sign-out purge.
  const isLoggingOutRef = React.useRef(false);
  // Increments on every new sign-in so an in-flight token callback from a
  // previous session cannot restore a stale role after a new user signs in.
  const sessionGenerationRef = React.useRef(0);
  // Increments on every onIdTokenChanged callback so an overtaken callback
  // (older result completing after a newer one) cannot overwrite newer claims.
  const tokenEventSeqRef = React.useRef(0);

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

  const initializeAuthListener = useCallback(() => {
    if (unsubscribeRef.current) return;
    const unsubscribe = onIdTokenChanged(auth, async (currentUser) => {
      // Mark auth as initialized on first token event regardless of user presence
      authInitialized = true;
      let currentToken: string | null = null;
      let tokenClaims: Record<string, any> | null = null;
      // Capture the sign-in generation at callback start. A newer sign-in
      // bumps sessionGenerationRef, so an older in-flight callback aborts
      // before it can restore a stale user/role.
      const generation = sessionGenerationRef.current;
      // Capture the event sequence at callback start. A newer token event
      // bumps tokenEventSeqRef, so an older in-flight callback aborts before
      // it can overwrite newer claims.
      const eventSeq = ++tokenEventSeqRef.current;
      // Identity this invocation started for. A logout (or a newer token event
      // for another user) that lands while we await inside must stop this
      // callback from re-writing claims or publishing the stale user.
      const isStale = () =>
        isLoggingOutRef.current ||
        !isMountedRef.current ||
        sessionGenerationRef.current !== generation ||
        tokenEventSeqRef.current !== eventSeq ||
        (auth.currentUser && auth.currentUser !== (currentUser ?? null)) ||
        (!auth.currentUser && currentUser !== null);

      if (currentUser) {
        // A new authenticated session has started: clear the logout guard so
        // the periodic claims refresh runs again for this session. Only clear
        // if logout is not in progress; a token event during sign-out must
        // not reopen the guard.
        if (!isLoggingOutRef.current) {
          isLoggingOutRef.current = false;
        }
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
              // The session may have changed while we awaited: never re-seed
              // storage or publish state for a user who is no longer signed in.
              // A newer sign-in bumps sessionGenerationRef, so an older callback
              // aborts before writing claims to storage.
              if (isStale() || sessionGenerationRef.current !== generation) return;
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
                // Check staleness before writing to currentUser: an older
                // callback for the same Firebase user can finish after a
                // newer token event publishes a different role.
                if (isStale() || sessionGenerationRef.current !== generation) return;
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
            if (isStale() || sessionGenerationRef.current !== generation) return;
            tokenClaims = tokenResult.claims;
            (currentUser as any).tenantId = tokenClaims.tenantId || null;
            (currentUser as any).role = tokenClaims.role || null;
            (currentUser as any).superadmin = tokenClaims.superadmin || false;
          } catch (e) {
            console.error('[AuthContext] Critical failure retrieving custom claims:', e);
          }
        }
        
        currentToken = getCachedGoogleAccessToken();
        if (isStale()) return;
        setGoogleAccessToken(currentToken);
      } else {
        if (isStale()) return;
        setGoogleAccessToken(null);
      }

      if (!isMountedRef.current) return;
      // A logout or a newer token event overtook this invocation mid-flight:
      // do not publish this user's state or resolve auth readiness.
      if (isStale()) return;
      // A newer sign-in bumped the generation: an older callback must not
      // restore a stale role or user into state/storage.
      if (sessionGenerationRef.current !== generation) return;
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
    
    unsubscribeRef.current = unsubscribe;
    return () => unsubscribe();
  }, [auth, db, resolveAuthReady, useAppStore]);

  // QA-004: Periodic re-polling of user profile/claims every 30 seconds during an active
  // session so role/tenant access changes are detected without requiring a manual refresh.
  useEffect(() => {
    if (!user || !isAuthReady) return;

    const intervalId = setInterval(async () => {
      // An in-flight refresh cannot be cancelled by clearInterval; bail before
      // it writes claims so the logout purge wins.
      if (isLoggingOutRef.current || !isMountedRef.current) return;
      // Capture the generation at refresh start so a newer sign-in invalidates
      // this refresh before it writes claims.
      const generationAtRefresh = sessionGenerationRef.current;
      const eventSeqAtRefresh = tokenEventSeqRef.current;
      try {
        const tokenResult = await user.getIdTokenResult(true); // force refresh
        // A newer sign-in bumped the generation while this refresh was pending;
        // reject it before it overwrites the new session's claims.
        if (sessionGenerationRef.current !== generationAtRefresh) return;
        // A newer token event completed while this refresh was pending;
        // reject it before it overwrites newer claims.
        if (tokenEventSeqRef.current !== eventSeqAtRefresh) return;
        // Firebase may have signed the user out without this context's
        // logout() running; reject any result for a different user.
        if (auth.currentUser !== user) return;
        if (isLoggingOutRef.current || !isMountedRef.current) return;
        const customClaims = tokenResult.claims;
        if (customClaims && (customClaims.role || customClaims.tenantId)) {
          // Re-check generation before writing state: an older callback for
          // the same Firebase user can resolve after a newer sign-in callback
          // has already published updated claims.
          if (sessionGenerationRef.current !== generationAtRefresh) return;
          if (auth.currentUser && auth.currentUser !== user) return;
          setClaims(customClaims);
          (user as any).tenantId = customClaims.tenantId || null;
          (user as any).role = customClaims.role || null;
          (user as any).superadmin = customClaims.superadmin || false;
          localStorage.setItem('capewise_last_token_refresh', Date.now().toString());
          localStorage.setItem('capewise_cached_claims', JSON.stringify(customClaims));
          useAppStore.getState().setAuth(user, googleAccessToken);
        }
      } catch (err) {
        console.warn('[AuthContext] Periodic claims re-poll failed:', err);
      }
    }, 30 * 1000); // 30 seconds

    return () => clearInterval(intervalId);
  }, [user, isAuthReady, googleAccessToken, useAppStore]);

  const signInWithGoogle = useCallback(async () => {
    if (isLoggingOutRef.current) {
      throw new Error('Sign-out in progress; please try again.');
    }
    sessionGenerationRef.current++;
    const resultUser = await firebaseSignInWithGoogle();
    // Re-check: logout may have started while we were signing in.
    if (isLoggingOutRef.current) {
      throw new Error('Sign-out in progress; sign-in aborted.');
    }
    isLoggingOutRef.current = false;
    setGoogleAccessToken(getCachedGoogleAccessToken());
    return resultUser;
  }, []);

  const signUpWithEmail = useCallback(async (email: string, pass: string) => {
    if (isLoggingOutRef.current) {
      throw new Error('Sign-out in progress; please try again.');
    }
    const result = await createUserWithEmailAndPassword(auth, email, pass);
    sessionGenerationRef.current++;
    isLoggingOutRef.current = false;
    if (result.user) {
      try {
        await ensureUserDocuments(result.user);
      } catch (err) {
        console.error('[AuthContext] User document sync failed on sign-up:', err);
      }
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, pass: string) => {
    if (isLoggingOutRef.current) {
      throw new Error('Sign-out in progress; please try again.');
    }
    sessionGenerationRef.current++;
    const result = await signInWithEmailAndPassword(auth, email, pass);
    if (result.user) {
      try {
        await ensureUserDocuments(result.user);
      } catch (err) {
        console.error('[AuthContext] User document sync failed on sign-in:', err);
      }
      isLoggingOutRef.current = false;
    }
  }, []);

  const logout = useCallback(async () => {
    // SEC-001 (2026-11-11 QA): set the logout flag before any await so an
    // in-flight periodic claims refresh aborts before it can write storage.
    isLoggingOutRef.current = true;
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
    try {
      // Decision A (2026-09-28): Server-side restore only. Clear all local map
      // state (localStorage + IndexedDB) on logout to prevent cross-user data leakage.
      // Wrapped in its own try/catch so a cleanup failure never prevents
      // Firebase sign-out from running.
      try {
        await clearAllMapLocalState();
      } catch {
        // Map cleanup failure must not block Firebase sign-out.
      }
      await signOutUser();
      // Reset the logout guard after a successful sign-out so a new session
      // can start. If Firebase fires a new token event (e.g. another tab
      // signed in), it will be processed normally.
      isLoggingOutRef.current = false;
      setUser(null);
      setClaims(null);
      setGoogleAccessToken(null);
      // Clear the shared auth store on successful logout so store consumers
      // (hooks and components that read useAppStore) no longer hold the
      // previous user and token after sign-out.
      useAppStore.getState().setAuth(null, null);
      // Purge AFTER sign-out so nothing the session did during sign-out can
      // re-seed storage. SEC-001 (2026-11-11 QA): drop every remaining
      // CapeWise-namespaced key (claims, prefs, activity, workspace snaps) from
      // both storages. Theme lives under `vite-ui-theme` and intentionally
      // survives. Each storage is acquired inside its own catch boundary so a
      // SecurityError on one storage cannot skip the other.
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
    } catch (error) {
      // signOutUser() or the storage purge failed: the user may remain signed in.
      // Reset the logout guard so subsequent periodic claims refreshes keep
      // running instead of being permanently blocked.
      isLoggingOutRef.current = false;
      throw error;
    }
  }, []);

  const role = useMemo(() => {
    if (claims?.role) return claims.role;
    if (!user) return null;
    return ((user as any).role as string) || 'viewer';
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
    const userRole = (((claims?.role || (user as any)?.role || 'viewer') as string) || 'viewer').toLowerCase().replace('_', '');
    if (userRole === 'superadmin') return true;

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
    logPermissionDeniedError,
  }), [user, claims, loading, isAuthReady, googleAccessToken, signInWithGoogle, signUpWithEmail, signInWithEmail, logout, isSuperAdmin, hasPermission, role, logPermissionDeniedError]);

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
