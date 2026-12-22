/**
 * ============================================================
 * FILE: src/contexts/useProfile.ts
 * PURPOSE:
 *   Context and hook that loads and tracks the signed-in user's profile document
 *   (user_profiles/{uid}) via a single unified real-time listener, providing a
 *   fallback default profile for new users. Exposes admin role
 *   flags and an admin/general browse-mode toggle.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to the user profile with a single shared onSnapshot listener
 *   - Compute admin role flags and browse mode with stable references
 *   - Provide updateProfile writes (merge) across all consumers
 *   - Eliminate duplicate Firestore subscriptions and re-render cascading
 *
 * ARCHITECTURE ROLE:
 *   Root-level profile provider and data hook consumed by MapPage, navigation,
 *   drawers, and layout components for role-based UI gating and map center defaults.
 *
 * KEY ELEMENTS:
 *   - ProfileProvider, ProfileContext, useProfile
 *   - UserProfile, ProfileContextValue (exported interfaces)
 *   - isAdmin / isSuperAdmin / isTenantAdmin, browseMode
 *
 * DEPENDENCIES:
 *   - react (createContext, useContext, useState, useEffect, useMemo, useRef)
 *   - firebase/firestore (doc, serverTimestamp, onSnapshot)
 *   - @/lib/safeFirestore (setDoc), @/lib/firebase (db)
 *   - @/contexts/AuthContext (useAuth)
 *
 * DATA FLOW:
 *   Input:
 *     none (derives from useAuth user)
 *   Output:
 *     ProfileContextValue: { profile, loading, error, updateProfile, role flags, browseMode, toggleBrowseMode, setBrowseMode }
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Trigger bounded, in-flight-guarded `refreshCustomClaims`
 *     when the existing `user_profiles/{uid}` onSnapshot listener emits a
 *     `role` or `tenantId` that differs from active `AuthContext` claims,
 *     replacing periodic 30-second token polling without opening a second
 *     Firestore listener.
 *   - 2026-11-27 (ADM-009): VIEW MODE is now persisted by a single effect on
 *     `browseMode`, so both the toggle and the direct `setBrowseMode` (used by
 *     Map3DPage) survive a hard refresh. Previously only the toggle wrote
 *     `capewise_browse_mode`, so a direct set was lost on reload and the shell
 *     reverted to the 'admin' default.
 *   - Known admin emails may be auto-promoted to super_admin, but ONLY while the Firebase emulator flag (`VITE_USE_FIREBASE_EMULATOR=true`) is active. In live mode the fallback profile fabricates nothing: no tenantId/tenantName, no admin role — server claims and the `user_profiles/{uid}` document are the only role authorities (AGENTS.md §6: email addresses are not role authority). QA defect S2-001 (2026-10-18).
 *   - Prevented infinite re-render loop on admin role promotion by keying on profile?.role and guarding execution with attemptedRolePromotionRef.
 *   - 2026-09-06: Added resilience timeout to onSnapshot listener to resolve fallback profile after 2.5s and prevent hanging TenantAuthGuard loading states during initial network negotiation.
 *   - 2026-09-07: Updated defaultZoom from 12 to 14 to match City of Cape Town cadastral resolution scale.
 *   - 2026-09-08: Introduced ProfileProvider and ProfileContext so all 36 application consumers share a single onSnapshot listener and single memoized profile instance, eliminating duplicate Firestore snapshot subscriptions, 2.5s fallback timer storms, and cascading re-render loops.
 *   - 2026-09-09: Stabilized onSnapshot subscription dependency to user?.uid to eliminate listener teardown churn on user reference updates.
 *   - 2026-09-11: Immediate fallback resolution in automated Lighthouse audit environments to eliminate network delays.
 *   - 2026-10-18: onSnapshot ERROR branch no longer swallows the failure (sets `error` + warn). Tenant-less users now reach TenantAuthGuard's /register-tenant redirect instead of a fabricated `tenant_companya` membership.
 *
 * AI AGENT NOTES:
 *   - Browse mode is persisted under localStorage 'capewise_browse_mode'.
 *   - Mount ProfileProvider inside AuthProvider in App.tsx.
 * ============================================================
 */
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from 'react';
import { loadFirebaseModule, loadFirestore, loadSafeFirestore } from '@/lib/firebaseLazy';
import { isAdminEmail } from '@/lib/adminEmails';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  createProfileClaimSyncController,
  type ProfileClaimSnapshot,
  type ProfileClaimSyncController,
} from '@/contexts/authClaimSync';

// Mirrors the emulator-connect gate in src/lib/firebase.ts: email-derived admin is a
// local-development convenience only. Against live capewise-fd-dev, custom claims and
// the user_profiles document are the only role/tenant authorities (AGENTS.md §6).
const IS_DEV_EMULATOR_MODE =
  typeof import.meta !== 'undefined' &&
  Boolean(import.meta.env) &&
  import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true';

export interface UserProfile {
  uid: string;
  fullName: string | null;
  role?: 'user' | 'analyst' | 'admin' | 'owner' | 'viewer' | string;
  tenantId?: string;
  tenantName?: string;
  workspaceType?: 'personal' | 'organization';
  defaultMapCenter: { lat: number; lng: number };
  defaultZoom: number;
  defaultBasemap: string;
  preferredLayers?: string[]; // Kept for backwards compatibility but we will use LayerPreferences collection
  theme: string;
  notificationPreferences?: {
    emailAlerts: boolean;
    productUpdates: boolean;
  };
  createdAt?: any;
  updatedAt?: any;
}

export interface ProfileContextValue {
  profile: UserProfile | null;
  loading: boolean;
  error: string | null;
  updateProfile: (updates: Partial<UserProfile>) => Promise<void>;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isTenantAdmin: boolean;
  browseMode: 'admin' | 'general';
  toggleBrowseMode: () => void;
  setBrowseMode: React.Dispatch<React.SetStateAction<'admin' | 'general'>>;
}

export const ProfileContext = createContext<ProfileContextValue | null>(null);

function useProfileInternal(enabled = true): ProfileContextValue {
  const {
    user = null,
    claims = null,
    isAuthReady = false,
    refreshCustomClaims,
  } = useOptionalAuth() ?? {};
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [snapshotClaims, setSnapshotClaims] = useState<ProfileClaimSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const claimsRef = useRef(claims);
  claimsRef.current = claims;
  const refreshCustomClaimsRef = useRef(refreshCustomClaims);
  refreshCustomClaimsRef.current = refreshCustomClaims;
  const claimSyncControllerRef = useRef<ProfileClaimSyncController | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = createProfileClaimSyncController({
      refreshCustomClaims: async () => {
        if (refreshCustomClaimsRef.current) {
          await refreshCustomClaimsRef.current();
        }
      },
      getClaims: () => claimsRef.current,
    });
    claimSyncControllerRef.current = controller;
    return () => {
      controller.dispose();
      if (claimSyncControllerRef.current === controller) {
        claimSyncControllerRef.current = null;
      }
    };
  }, [enabled]);

  const userUid = user?.uid;
  const userEmail = user?.email ?? null;
  const userDisplayName = user?.displayName ?? null;
  const userTenantId = (user as any)?.tenantId;

  useEffect(() => {
    if (!enabled) return;
    if (!userUid) {
      setProfile(null);
      setSnapshotClaims(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    setSnapshotClaims(null);

    const emailIsAdmin =
      IS_DEV_EMULATOR_MODE && (isAdminEmail(userEmail) || userEmail === 'admin@companya.com');
    const fallbackProfile: UserProfile = {
      uid: userUid,
      fullName: userDisplayName || userEmail?.split('@')[0] || 'User Profile',
      role: emailIsAdmin
        ? userEmail === 'admin@companya.com'
          ? 'tenant_admin'
          : 'super_admin'
        : undefined,
      tenantId: userTenantId,
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 14,
      defaultBasemap: 'hybrid',
      theme: 'dark-intelligence',
    };

    let resolved = false;
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    const timeoutId = setTimeout(() => {
      if (!resolved && !cancelled) {
        setProfile(fallbackProfile);
        setLoading(false);
      }
    }, 2500);
    void Promise.all([loadFirebaseModule(), loadFirestore()])
      .then(([{ db }, { doc, onSnapshot }]) => {
        if (cancelled) return;
        const profileRef = doc(db, 'user_profiles', userUid);
        unsubscribe = onSnapshot(
          profileRef,
          (snap) => {
            resolved = true;
            clearTimeout(timeoutId);
            if (cancelled) return;
            if (snap.exists()) {
              const data = snap.data();
              setProfile({ ...fallbackProfile, ...data } as UserProfile);
              setSnapshotClaims((prev) => {
                const next: ProfileClaimSnapshot = {
                  role: data.role as string | null | undefined,
                  tenantId: data.tenantId as string | null | undefined,
                };
                if (prev && prev.role === next.role && prev.tenantId === next.tenantId) {
                  return prev;
                }
                return next;
              });
            } else {
              setProfile(fallbackProfile);
              setSnapshotClaims(null);
            }
            setLoading(false);
          },
          (err) => {
            resolved = true;
            clearTimeout(timeoutId);
            if (cancelled) return;
            setProfile(fallbackProfile);
            // S2-001: never silence a failed profile read — surface it for diagnostics while
            // keeping the neutral (fabrication-free) fallback so guards stay fail-closed.
            setError('profile_read_failed');
            console.warn(
              '[useProfile] user_profiles/{uid} snapshot failed; falling back to claim-scoped profile.',
              err?.code || err
            );
            setLoading(false);
          }
        );
      })
      .catch((err) => {
        resolved = true;
        clearTimeout(timeoutId);
        if (cancelled) return;
        setProfile(fallbackProfile);
        setError('profile_read_failed');
        console.warn(
          '[useProfile] Failed to dynamically load Firestore for profile snapshot.',
          err
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, [enabled, userUid, userEmail, userDisplayName, userTenantId]);

  useEffect(() => {
    const controller = claimSyncControllerRef.current;
    if (!controller) return;
    if (!enabled || !userUid || !isAuthReady || !snapshotClaims) {
      controller.reset();
      return;
    }
    controller.sync(userUid, snapshotClaims);
  }, [enabled, userUid, isAuthReady, snapshotClaims, claims]);

  const updateProfile = useCallback(
    async (updates: Partial<UserProfile>) => {
      if (!user) throw new Error('Must be logged in to update profile');

      const [{ db }, { doc, serverTimestamp }, { setDoc }] = await Promise.all([
        loadFirebaseModule(),
        loadFirestore(),
        loadSafeFirestore(),
      ]);

      const profileRef = doc(db, 'user_profiles', user.uid);
      await setDoc(
        profileRef,
        {
          ...updates,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setProfile((prev) =>
        prev
          ? { ...prev, ...updates }
          : {
              uid: user.uid,
              fullName: user.displayName || null,
              defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
              defaultZoom: 14,
              defaultBasemap: 'hybrid',
              theme: 'analyst-neutral',
              ...updates,
            }
      );
    },
    [user]
  );

  const emailIsAdmin = IS_DEV_EMULATOR_MODE && isAdminEmail(user?.email);
  const isSuperAdmin = profile?.role === 'super_admin' || emailIsAdmin;
  const isTenantAdmin = profile?.role === 'tenant_admin';
  const isAdmin = isSuperAdmin || isTenantAdmin;

  const attemptedRolePromotionRef = useRef<string | null>(null);

  const profileRole = profile?.role;
  const hasProfile = Boolean(profile);

  useEffect(() => {
    if (!enabled) return;
    if (
      user &&
      IS_DEV_EMULATOR_MODE &&
      emailIsAdmin &&
      hasProfile &&
      profileRole !== 'super_admin' &&
      attemptedRolePromotionRef.current !== user.uid
    ) {
      attemptedRolePromotionRef.current = user.uid;
      updateProfile({ role: 'super_admin' }).catch((err) => {
        console.warn('Could not automatically update role to super_admin in Firestore:', err);
      });
    }
  }, [enabled, user, emailIsAdmin, hasProfile, profileRole, updateProfile]);

  const [browseMode, setBrowseModeState] = useState<'admin' | 'general'>(() => {
    if (typeof window !== 'undefined') {
      return (localStorage.getItem('capewise_browse_mode') as 'admin' | 'general') || 'admin';
    }
    return 'admin';
  });

  // ADM-009: persist VIEW MODE on every change, whichever setter produced it.
  // The toggle used to be the only path that wrote localStorage, so the direct
  // setBrowseMode call in Map3DPage.tsx (returning to "MAP & GIS") changed
  // React state without persisting it — a hard refresh then reverted the shell
  // to the 'admin' default. One effect covers both paths.
  useEffect(() => {
    if (!enabled) return;
    try {
      localStorage.setItem('capewise_browse_mode', browseMode);
    } catch {
      // Storage unavailable (private mode / SSR); VIEW MODE stays session-only.
    }
  }, [enabled, browseMode]);

  const setBrowseMode = useCallback((value: React.SetStateAction<'admin' | 'general'>) => {
    setBrowseModeState(value);
  }, []);

  const toggleBrowseMode = useCallback(() => {
    setBrowseModeState((prev) => (prev === 'admin' ? 'general' : 'admin'));
  }, []);

  const resolvedBrowseMode = isAdmin ? browseMode : 'general';

  // Stable identity across renders: the raw profile state object changes only
  // on onSnapshot/fallback/reset events, so memoizing the admin-role derivation
  // stops consumers (MapPage, navigation) from receiving a fresh object every
  // render and churning the render tree.
  const resolvedProfile = useMemo(
    () => (profile ? { ...profile, role: isSuperAdmin ? 'super_admin' : profile.role } : null),
    [profile, isSuperAdmin]
  );

  return useMemo(
    () => ({
      profile: resolvedProfile,
      loading,
      error,
      updateProfile,
      isAdmin,
      isSuperAdmin,
      isTenantAdmin,
      browseMode: resolvedBrowseMode,
      toggleBrowseMode,
      setBrowseMode,
    }),
    [
      resolvedProfile,
      loading,
      error,
      updateProfile,
      isAdmin,
      isSuperAdmin,
      isTenantAdmin,
      resolvedBrowseMode,
      toggleBrowseMode,
      setBrowseMode,
    ]
  );
}

/**
 * Single-instance ProfileProvider wrapping the authenticated app shell.
 * Subscribes to user_profiles/{uid} once and shares the memoized state
 * across all consumers (MapPage, navigation, layouts, drawers).
 */
export const ProfileProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const value = useProfileInternal();
  return React.createElement(ProfileContext.Provider, { value }, children);
};

/**
 * Access the shared user profile state. When inside ProfileProvider, reads
 * from the shared context. Falls back to an isolated hook if called outside.
 */
export function useProfile(): ProfileContextValue {
  const context = useContext(ProfileContext);
  const fallback = useProfileInternal(!context);
  return context ?? fallback;
}
