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
 *   - 2026-10-13 (S2 theme correctness): three surfaces disagreed on the default theme —
 *     index.html's pre-paint script used 'system', App.tsx passed defaultTheme="light", and
 *     appStore.ts:78 seeds 'system'. A dark-OS first visit therefore got html.dark from the script
 *     and then a light resolution from React (wrong-theme flash). App.tsx now passes 'system'.
 *     Also: the 'system' branch returned *before* the Zustand write, so store.theme never learned
 *     the user's choice in the default configuration; the profile-read effect had `theme` in its
 *     dependency array and so re-subscribed onAuthStateChanged on every toggle (now a ref); and
 *     localStorage read/write is try/catch-guarded to match the pre-paint script.
 *   - 2026-09-07: Added live prefers-color-scheme media listener for reactive
 *     OS theme changes when set to 'system'.
 *   - 2026-12-27: Exposed `resolvedTheme` ('light' | 'dark') and `resolveActiveTheme`
 *     so 2D/3D map pages react reliably to light, dark, and 'system' modes.
 *   - 2026-12-24: Memoized setTheme, setIsMapFullscreen, and provider value
 *     (reading authUser via ref) so AuthContext updates do not re-render
 *     theme consumers when theme and isMapFullscreen are unchanged.
 *
 * AI AGENT NOTES:
 *   - Firestore theme is only pulled when present in user_profiles.
 * ============================================================
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AuthContext } from '@/contexts/AuthContext';
import { loadFirebaseModule, loadFirestore, loadSafeFirestore } from '@/lib/firebaseLazy';
import { useAppStore, type Theme } from '@/store/appStore';

export type ResolvedTheme = 'light' | 'dark';

export function resolveActiveTheme(theme: Theme, prefersDark: boolean): ResolvedTheme {
  if (theme === 'dark') return 'dark';
  if (theme === 'light') return 'light';
  return prefersDark ? 'dark' : 'light';
}

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
};

type ThemeProviderState = {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
  isMapFullscreen: boolean;
  setIsMapFullscreen: (val: boolean) => void;
};

const initialState: ThemeProviderState = {
  theme: 'system',
  resolvedTheme: 'light',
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
  const authCtx = useContext(AuthContext);
  const authUser = authCtx?.user ?? null;
  const [theme, setThemeState] = useState<Theme>(() => {
    // Mirrors the try/catch in index.html's pre-paint script: disabled/quota-thrown
    // localStorage must not crash the first render of the whole app.
    try {
      return (localStorage.getItem(storageKey) as Theme) || defaultTheme;
    } catch {
      return defaultTheme;
    }
  });
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveActiveTheme(theme, getSystemPrefersDark())
  );
  const [isMapFullscreen, setIsMapFullscreenState] = useState(false);

  // The auth sync must NOT re-run on every toggle, so the comparison reads
  // the latest theme through a ref instead of capturing it in the effect's dependency array.
  const themeRef = useRef(theme);
  themeRef.current = theme;

  // Keep authUser in a ref so setTheme keeps a stable identity across AuthContext refreshes.
  const authUserRef = useRef(authUser);
  authUserRef.current = authUser;

  // Sync with Firestore theme storage only after Firebase auth has loaded an authenticated user.
  useEffect(() => {
    if (!authUser?.uid) return;
    let isMounted = true;

    void Promise.all([loadFirebaseModule(), loadFirestore()])
      .then(async ([{ db }, { doc, getDoc }]) => {
        if (!isMounted) return;
        const docRef = doc(db, 'user_profiles', authUser.uid);
        const snap = await getDoc(docRef);
        if (isMounted && snap.exists()) {
          const fbTheme = snap.data()?.theme as Theme | undefined;
          if (fbTheme && ['light', 'dark', 'system'].includes(fbTheme) && fbTheme !== themeRef.current) {
            setThemeState(fbTheme);
            try {
              localStorage.setItem(storageKey, fbTheme);
            } catch {
              /* storage unavailable: the in-memory theme still applies */
            }
          }
        }
      })
      .catch((err) => {
        console.warn('[THEME] Firestore getDoc theme error:', err);
      });

    return () => {
      isMounted = false;
    };
    // theme intentionally NOT a dependency: it would re-read the profile doc on every toggle.
  }, [authUser?.uid, storageKey]);

  useEffect(() => {
    const root = window.document.documentElement;

    root.classList.remove('light', 'dark');

    let mediaQuery: MediaQueryList | null = null;
    const applySystemTheme = () => {
      const nextResolved = resolveActiveTheme('system', Boolean(mediaQuery?.matches));
      root.classList.remove('light', 'dark');
      root.classList.add(nextResolved);
      setResolvedTheme(nextResolved);
    };

    if (theme === 'system') {
      if (typeof window.matchMedia === 'function') {
        mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        applySystemTheme();
        mediaQuery.addEventListener('change', applySystemTheme);
      } else {
        root.classList.add('light');
        setResolvedTheme('light');
      }
    } else {
      root.classList.add(theme);
      setResolvedTheme(theme);
    }

    // Sync with Zustand store — in EVERY branch. This used to sit after an early
    // `return` inside the system branch, so with the default 'system' theme the store
    // kept whatever it was initialised to and never learned the user's choice.
    if (useAppStore.getState().theme !== theme) {
      useAppStore.setState({ theme });
    }

    return () => {
      mediaQuery?.removeEventListener('change', applySystemTheme);
    };
  }, [theme]);

  const setTheme = useCallback(
    async (newTheme: Theme) => {
      try {
        localStorage.setItem(storageKey, newTheme);
      } catch {
        /* storage unavailable: the in-memory theme still applies for this session */
      }
      setThemeState(newTheme);
      useAppStore.setState({ theme: newTheme });

      // If logged in, update user profile doc in Firestore
      const currentAuthUser = authUserRef.current;
      if (currentAuthUser) {
        try {
          const [{ db }, { doc }, { updateDoc }] = await Promise.all([
            loadFirebaseModule(),
            loadFirestore(),
            loadSafeFirestore(),
          ]);
          const docRef = doc(db, 'user_profiles', currentAuthUser.uid);
          await updateDoc(docRef, {
            theme: newTheme,
            updatedAt: new Date()
          });
        } catch (err) {
          console.warn('[THEME] Error saving theme to Firestore:', err);
        }
      }
    },
    [storageKey]
  );

  const setIsMapFullscreen = useCallback((val: boolean) => {
    setIsMapFullscreenState(val);
    useAppStore.setState({ isMapFullscreen: val });
  }, []);

  const value = useMemo<ThemeProviderState>(
    () => ({
      theme,
      resolvedTheme,
      setTheme,
      isMapFullscreen,
      setIsMapFullscreen,
    }),
    [theme, resolvedTheme, setTheme, isMapFullscreen, setIsMapFullscreen]
  );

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
