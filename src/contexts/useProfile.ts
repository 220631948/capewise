/**
 * ============================================================
 * FILE: src/contexts/useProfile.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's contexts layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/contexts/useProfile.ts
 * PURPOSE:
 *   Hook that loads and tracks the signed-in user's profile document
 *   (user_profiles/{uid}) via a real-time listener, providing a
 *   fallback default profile for new users. Exposes admin role
 *   flags and an admin/general browse-mode toggle.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to the user profile with onSnapshot
 *   - Compute admin role flags and browse mode
 *   - Provide updateProfile writes (merge)
 *
 * ARCHITECTURE ROLE:
 *   Data hook consumed by navigation and layout components for
 *   role-based UI gating.
 *
 * KEY ELEMENTS:
 *   - useProfile, UserProfile (exported interface)
 *   - isAdmin / isSuperAdmin / isTenantAdmin, browseMode
 *
 * DEPENDENCIES:
 *   - firebase/firestore (doc, serverTimestamp, onSnapshot)
 *   - @/lib/safeFirestore (setDoc), @/lib/firebase (db)
 *   - @/contexts/AuthContext (useAuth)
 *
 * DATA FLOW:
 *   Input:
 *     none (derives from useAuth user)
 *   Output:
 *     { profile, loading, error, updateProfile, role flags, browseMode }
 *
 * CHANGE NOTES:
 *   - Known admin emails may be auto-promoted to super_admin.
 *
 * AI AGENT NOTES:
 *   - Browse mode is persisted under localStorage 'capewise_browse_mode'.
 * ============================================================
 */
import { useState, useEffect } from 'react';
import { doc, serverTimestamp, onSnapshot } from 'firebase/firestore';
import { setDoc } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { isAdminEmail } from '@/lib/adminEmails';
import { useAuth } from '@/contexts/AuthContext';

export interface UserProfile {
  uid: string;
  fullName: string | null;
  role?: 'user' | 'analyst' | 'admin' | 'owner' | 'viewer' | string;
  tenantId?: string;
  tenantName?: string;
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

export function useProfile() {
  const { user } = useAuth();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setProfile(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    const emailIsAdmin = isAdminEmail(user.email) || user.email === 'admin@companya.com';
    const fallbackProfile: UserProfile = {
      uid: user.uid,
      fullName: user.displayName || user.email?.split('@')[0] || 'User Profile',
      role: emailIsAdmin ? (user.email === 'admin@companya.com' ? 'tenant_admin' : 'super_admin') : 'standard_user',
      tenantId: (user as any).tenantId || 'tenant_companya',
      tenantName: 'Company A',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 12,
      defaultBasemap: 'hybrid',
      theme: 'dark-intelligence',
    };

    const profileRef = doc(db, 'user_profiles', user.uid);
    
    const unsubscribe = onSnapshot(profileRef, (snap) => {
      if (snap.exists()) {
        setProfile({ ...fallbackProfile, ...snap.data() } as UserProfile);
      } else {
        setProfile(fallbackProfile);
      }
      setLoading(false);
    }, (err) => {
      console.warn("Profile onSnapshot notice (falling back to default profile):", err.message);
      setProfile(fallbackProfile);
      setError(null);
      setLoading(false);
    });

    return () => unsubscribe();
  }, [user]);

  const updateProfile = async (updates: Partial<UserProfile>) => {
    if (!user) throw new Error("Must be logged in to update profile");
    
    const profileRef = doc(db, 'user_profiles', user.uid);
    await setDoc(profileRef, {
      ...updates,
      updatedAt: serverTimestamp()
    }, { merge: true });
    
    setProfile(prev => prev ? { ...prev, ...updates } : {
      uid: user.uid,
      fullName: user.displayName || null,
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 12,
      defaultBasemap: 'hybrid',
      theme: 'analyst-neutral',
      ...updates
    });
  };

  const emailIsAdmin = isAdminEmail(user?.email);
  const isSuperAdmin = profile?.role === 'super_admin' || emailIsAdmin;
  const isTenantAdmin = profile?.role === 'tenant_admin';
  const isAdmin = isSuperAdmin || isTenantAdmin;

  useEffect(() => {
    if (user && emailIsAdmin && profile && profile.role !== 'super_admin') {
      updateProfile({ role: 'super_admin' }).catch(err => {
        console.warn("Could not automatically update role to super_admin in Firestore:", err);
      });
    }
  }, [user, emailIsAdmin, profile]);

  const [browseMode, setBrowseModeState] = useState<'admin' | 'general'>(() => {
    if (typeof window !== 'undefined') {
      return (localStorage.getItem('capewise_browse_mode') as 'admin' | 'general') || 'admin';
    }
    return 'admin';
  });

  const toggleBrowseMode = () => {
    setBrowseModeState(prev => {
      const next = prev === 'admin' ? 'general' : 'admin';
      localStorage.setItem('capewise_browse_mode', next);
      return next;
    });
  };

  const resolvedBrowseMode = isAdmin ? browseMode : 'general';

  return { 
    profile: profile ? { ...profile, role: isSuperAdmin ? 'super_admin' : profile.role } : null, 
    loading, 
    error, 
    updateProfile, 
    isAdmin, 
    isSuperAdmin,
    isTenantAdmin,
    browseMode: resolvedBrowseMode,
    toggleBrowseMode,
    setBrowseMode: setBrowseModeState
  };
}
