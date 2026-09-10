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
  setDevUser: (userData: any) => void;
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

const getInitialDevUser = (): { user: User | null; claims: Record<string, any> | null } => {
  try {
    const cachedDevUser = typeof window !== 'undefined' ? localStorage.getItem('capewise_dev_user') : null;
    if (cachedDevUser) {
      const devData = JSON.parse(cachedDevUser);
      const mockUser = {
        uid: devData.uid,
        email: devData.email,
        displayName: devData.displayName || devData.email,
        tenantId: devData.tenantId,
        role: devData.role,
        superadmin: devData.role === 'super_admin',
        providerData: [],
        getIdTokenResult: async () => ({
          claims: {
            role: devData.role,
            tenantId: devData.tenantId,
            superadmin: devData.role === 'super_admin'
          }
        }),
        getIdToken: async () => 'dev-mock-id-token'
      } as unknown as User;

      const claims = {
        role: devData.role,
        tenantId: devData.tenantId,
        superadmin: devData.role === 'super_admin'
      };

      return { user: mockUser, claims };
    }
  } catch (e) {
    // Ignore local storage parsing failures in SSR/unsupported environments
  }
  return { user: null, claims: null };
};

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const initialDev = getInitialDevUser();
  const [user, setUser] = useState<User | null>(initialDev.user);
  const userRef = React.useRef<User | null>(initialDev.user);
  userRef.current = user;
  const [claims, setClaims] = useState<Record<string, any> | null>(initialDev.claims);
  const [loading, setLoading] = useState(initialDev.user ? false : true);
  const [isAuthReady, setIsAuthReady] = useState(initialDev.user ? true : false);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);

  useEffect(() => {
    if (initialDev.user && resolveAuthReady) {
      authInitialized = true;
      resolveAuthReady();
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
        try {
          const cachedDevUser = localStorage.getItem('capewise_dev_user');
          if (cachedDevUser) {
            const devData = JSON.parse(cachedDevUser);
            if (userRef.current && userRef.current.uid === devData.uid && (userRef.current as any).role === devData.role) {
              if (!isMountedRef.current) return;
              if (useAppStore.getState().user?.uid !== devData.uid) {
                useAppStore.getState().setAuth(userRef.current, 'dev-mock-id-token');
              }
              setLoading(false);
              setIsAuthReady(true);
              useAppStore.getState().setAuthLoading(false);
              if (resolveAuthReady) resolveAuthReady();
              return;
            }
            const mockUser = {
              uid: devData.uid,
              email: devData.email,
              displayName: devData.displayName || devData.email,
              tenantId: devData.tenantId,
              role: devData.role,
              superadmin: devData.role === 'super_admin',
              providerData: [],
              getIdTokenResult: async () => ({
                claims: {
                  role: devData.role,
                  tenantId: devData.tenantId,
                  superadmin: devData.role === 'super_admin'
                }
              }),
              getIdToken: async () => 'dev-mock-id-token'
            } as unknown as User;
            if (!isMountedRef.current) return;
            userRef.current = mockUser;
            setUser(mockUser);
            setClaims({
              role: devData.role,
              tenantId: devData.tenantId,
              superadmin: devData.role === 'super_admin'
            });
            setLoading(false);
            setIsAuthReady(true);
            useAppStore.getState().setAuth(mockUser, 'dev-mock-id-token');
            useAppStore.getState().setAuthLoading(false);
            if (resolveAuthReady) resolveAuthReady();
            return;
          }
        } catch (e) {
          console.warn('[AuthContext] Error restoring dev session:', e);
        }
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
    
    unsubscribeRef.current = unsubscribe;
    return () => unsubscribe();
  }, [auth, db, resolveAuthReady, useAppStore]);

  const setDevUser = useCallback((devUserData: any) => {
    if (!devUserData) return;
    const mockFirebaseUser = {
      uid: devUserData.uid,
      email: devUserData.email,
      displayName: devUserData.displayName || devUserData.email,
      tenantId: devUserData.tenantId,
      role: devUserData.role,
      superadmin: devUserData.role === 'super_admin',
      getIdTokenResult: async () => ({
        claims: {
          role: devUserData.role,
          tenantId: devUserData.tenantId,
          superadmin: devUserData.role === 'super_admin'
        }
      }),
      getIdToken: async () => 'dev-mock-id-token'
    } as unknown as User;

    setUser(mockFirebaseUser);
    setClaims({
      role: devUserData.role,
      tenantId: devUserData.tenantId,
      superadmin: devUserData.role === 'super_admin'
    });
    setLoading(false);
    setIsAuthReady(true);
    useAppStore.getState().setAuth(mockFirebaseUser, 'dev-mock-id-token');
    useAppStore.getState().setAuthLoading(false);
    localStorage.setItem('capewise_dev_user', JSON.stringify(devUserData));
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const resultUser = await firebaseSignInWithGoogle();
    setGoogleAccessToken(getCachedGoogleAccessToken());
    return resultUser;
  }, []);

  const signUpWithEmail = useCallback(async (email: string, pass: string) => {
    const result = await createUserWithEmailAndPassword(auth, email, pass);
    if (result.user) {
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
    localStorage.removeItem('capewise_dev_user');
    await signOutUser();
    setUser(null);
    setClaims(null);
    setGoogleAccessToken(null);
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
    const emailIsAdmin = isAdminEmail(user.email);
    return userRole.toLowerCase() === 'superadmin' || 
           userRole.toLowerCase() === 'super_admin' || 
           emailIsAdmin;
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
    setDevUser
  }), [user, claims, loading, isAuthReady, googleAccessToken, signInWithGoogle, signUpWithEmail, signInWithEmail, logout, isSuperAdmin, hasPermission, role, logPermissionDeniedError, setDevUser]);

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
