import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { User, onIdTokenChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { auth, signInWithGoogle as firebaseSignInWithGoogle, signOutUser, ensureUserDocuments, getCachedGoogleAccessToken } from '@/lib/firebase';
import { useAppStore } from '@/store/appStore';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';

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

export let resolveAuthReady: () => void;
export const isAuthReady = new Promise<void>((resolve) => {
  resolveAuthReady = resolve;
});
export const authReadyPromise = isAuthReady;
export const isAuthReadyPromise = isAuthReady;

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [claims, setClaims] = useState<Record<string, any> | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onIdTokenChanged(auth, async (currentUser) => {
      let currentToken: string | null = null;
      let tokenClaims: Record<string, any> | null = null;
      
      if (currentUser) {
        let attempts = 0;
        const maxAttempts = 30; // 30 attempts * 200ms = 6 seconds max wait time for claims
        let hasCustomClaims = false;
        
        while (!hasCustomClaims && attempts < maxAttempts) {
          try {
            // Force-refresh custom claims on initial attempts, but cached/regular on subsequent if needed
            const forceRefresh = attempts === 0;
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
            console.error('[AuthContext] Critical fallback failure retrieving custom claims:', e);
          }
        }
        
        currentToken = getCachedGoogleAccessToken();
        setGoogleAccessToken(currentToken);
      } else {
        setGoogleAccessToken(null);
      }
      
      setUser(currentUser);
      setClaims(tokenClaims);
      setLoading(false);
      setIsAuthReady(true);
      
      // Update global Zustand store
      useAppStore.getState().setAuth(currentUser, currentToken);
      useAppStore.getState().setAuthLoading(false);

      if (resolveAuthReady) {
        resolveAuthReady();
      }
    });

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const resultUser = await firebaseSignInWithGoogle();
    setGoogleAccessToken(getCachedGoogleAccessToken());
    return resultUser;
  }, []);

  const signUpWithEmail = useCallback(async (email: string, pass: string) => {
    const result = await createUserWithEmailAndPassword(auth, email, pass);
    if (result.user) {
      ensureUserDocuments(result.user).catch(err => console.warn('Could not sync user docs on sign up:', err));
    }
  }, []);
  
  const signInWithEmail = useCallback(async (email: string, pass: string) => {
    const result = await signInWithEmailAndPassword(auth, email, pass);
    if (result.user) {
      ensureUserDocuments(result.user).catch(err => console.warn('Could not sync user docs on sign in:', err));
    }
  }, []);

  const logout = useCallback(async () => {
    await signOutUser();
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
    const emailIsAdmin = user.email === 'fdavids0214@gmail.com' || 
                         user.email === 'fdavids02147@gmail.com' || 
                         user.email === 'ferdidavids8@gmail.com' || 
                         user.email === 'admin@system.local';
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
    logPermissionDeniedError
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
