/**
 * ============================================================
 * FILE: src/contexts/ThemeContext.tsx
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
 * FILE: src/contexts/ThemeContext.tsx
 * PURPOSE:
 *   Manages app theming ('light' | 'dark' | 'system'). Persists the
 *   theme to localStorage, applies classes to the document root,
 *   syncs to the Zustand store, and persists the choice to the
 *   user's Firestore profile when signed in. Also tracks map
 *   fullscreen state.
 *
 * RESPONSIBILITIES:
 *   - Resolve and apply the active theme (incl. system preference)
 *   - Persist theme locally and to the Firestore profile
 *   - Provide and persist isMapFullscreen state
 *
 * ARCHITECTURE ROLE:
 *   Global provider consumed via useTheme() for theme/fullscreen
 *   state across the app.
 *
 * KEY ELEMENTS:
 *   - ThemeProvider, useTheme
 *   - setTheme, isMapFullscreen / setIsMapFullscreen
 *
 * DEPENDENCIES:
 *   - firebase/auth (onAuthStateChanged), firebase/firestore (doc, getDoc)
 *   - @/lib/firebase (auth, db), @/lib/safeFirestore (updateDoc)
 *   - @/store/appStore (useAppStore, Theme)
 *
 * DATA FLOW:
 *   Input:
 *     children, defaultTheme?, storageKey?
 *   Output:
 *     ThemeProviderContext value; root class mutation; Firestore writes
 *
 * CHANGE NOTES:
 *   - Storage key defaults to 'vite-ui-theme'.
 *
 * AI AGENT NOTES:
 *   - Firestore theme is only pulled when present in user_profiles.
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useState } from 'react';
import { auth, db } from '@/lib/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { updateDoc } from '@/lib/safeFirestore';
import { useAppStore, type Theme } from '@/store/appStore';

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
};

type ThemeProviderState = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  isMapFullscreen: boolean;
  setIsMapFullscreen: (val: boolean) => void;
};

const initialState: ThemeProviderState = {
  theme: 'system',
  setTheme: () => null,
  isMapFullscreen: false,
  setIsMapFullscreen: () => null,
};

const ThemeProviderContext = createContext<ThemeProviderState>(initialState);

export function ThemeProvider({
  children,
  defaultTheme = 'system',
  storageKey = 'vite-ui-theme',
  ...props
}: ThemeProviderProps) {
  const [theme, setThemeState] = useState<Theme>(
    () => (localStorage.getItem(storageKey) as Theme) || defaultTheme
  );
  const [isMapFullscreen, setIsMapFullscreen] = useState(false);

  // Sync with Firestore theme storage of authenticated user via getDoc
  useEffect(() => {
    let isMounted = true;

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      if (user) {
        try {
          const docRef = doc(db, 'user_profiles', user.uid);
          const snap = await getDoc(docRef);
          if (isMounted && snap.exists()) {
            const fbTheme = snap.data()?.theme as Theme | undefined;
            if (fbTheme && ['light', 'dark', 'system'].includes(fbTheme) && fbTheme !== theme) {
              setThemeState(fbTheme);
              localStorage.setItem(storageKey, fbTheme);
            }
          }
        } catch (err) {
          console.warn('[THEME] Firestore getDoc theme error:', err);
        }
      }
    });

    return () => {
      isMounted = false;
      unsubscribeAuth();
    };
  }, [storageKey, theme]);

  useEffect(() => {
    const root = window.document.documentElement;

    root.classList.remove('light', 'dark');

    if (theme === 'system') {
      const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
        .matches
        ? 'dark'
        : 'light';

      root.classList.add(systemTheme);
      return;
    }

    root.classList.add(theme);
    
    // Sync with Zustand store
    if (useAppStore.getState().theme !== theme) {
      useAppStore.setState({ theme });
    }
  }, [theme]);

  const value = {
    theme,
    setTheme: async (newTheme: Theme) => {
      localStorage.setItem(storageKey, newTheme);
      setThemeState(newTheme);
      useAppStore.setState({ theme: newTheme });

      // If logged in, update user profile doc in Firestore
      const user = auth.currentUser;
      if (user) {
        try {
          const docRef = doc(db, 'user_profiles', user.uid);
          await updateDoc(docRef, {
            theme: newTheme,
            updatedAt: new Date()
          });
        } catch (err) {
          console.warn('[THEME] Error saving theme to Firestore:', err);
        }
      }
    },
    isMapFullscreen,
    setIsMapFullscreen: (val: boolean) => {
      setIsMapFullscreen(val);
      useAppStore.setState({ isMapFullscreen: val });
    },
  };

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined)
    throw new Error('useTheme must be used within a ThemeProvider');

  return context;
};
