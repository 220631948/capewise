/**
 * ============================================================
 * FILE: src/store/appStore.ts
 * PURPOSE:
 *   Global application-level Zustand store for CapeWise. Holds the
 *   authenticated Firebase user session, the UI theme, and the map
 *   fullscreen flag in a single client-side singleton that lives
 *   outside the React component tree.
 *
 * RESPONSIBILITIES:
 *   - Track auth session (user, isAuthenticated, googleAccessToken) and
 *     the authLoading boot flag.
 *   - Persist the light/dark/system theme to localStorage under
 *     'vite-ui-theme' and expose a setter that keeps storage in sync.
 *   - Track whether the map viewport is fullscreen.
 *   - Provide logout that clears the session and access token.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by AuthContext (feeds setAuth/logout), ThemeContext
 *   (reads/writes theme), and TenantSwitcher. Components call
 *   useAppStore.getState() imperatively outside render for auth writes.
 *
 * KEY ELEMENTS:
 *   - Theme type ('light' | 'dark' | 'system')
 *   - AppState interface (state shape + action signatures)
 *   - useAppStore: the exported Zustand store hook
 *
 * DEPENDENCIES:
 *   - zustand (create)
 *   - firebase/auth (User type)
 *
 * DATA FLOW:
 *   Input:
 *     setAuth(user, token) called by AuthContext on auth state changes;
 *     setTheme(theme) called by ThemeContext.
 *   Output:
 *     Components read user / isAuthenticated / theme / isMapFullscreen /
 *     googleAccessToken reactively via the hook.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Added shallow equality guard to setAuth (and setAuthLoading)
 *     so identical auth fields return the existing state reference and emit 0
 *     Zustand subscriber notifications.
 *   - Defensive typeof localStorage checks for Node/tsx script environment compatibility.
 *   - setAuth also resets authLoading to false and stores the token.
 *   - Theme is persisted synchronously to localStorage on set.
 *   - Changing the AppState shape breaks AuthContext/ThemeContext/TenantSwitcher.
 *
 * AI AGENT NOTES:
 *   - Prefer useAppStore.getState() for imperative reads in event handlers.
 *   - Do not store Firestore documents here; this store is client session
 *     state only.
 * ============================================================
 */
import { create } from 'zustand';
import type { User } from 'firebase/auth';

export type Theme = 'light' | 'dark' | 'system';

interface AppState {
  user: User | null;
  isAuthenticated: boolean;
  authLoading: boolean;
  googleAccessToken: string | null;
  theme: Theme;
  isMapFullscreen: boolean;

  // Actions
  setAuth: (user: User | null, googleAccessToken?: string | null) => void;
  setAuthLoading: (loading: boolean) => void;
  setTheme: (theme: Theme) => void;
  setIsMapFullscreen: (fullscreen: boolean) => void;
  logout: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  user: null,
  isAuthenticated: false,
  authLoading: true,
  googleAccessToken: null,
  theme:
    (typeof localStorage !== 'undefined'
      ? (localStorage.getItem('vite-ui-theme') as Theme)
      : undefined) || 'system',
  isMapFullscreen: false,

  setAuth: (user, googleAccessToken = null) =>
    set((state) => {
      const isAuthenticated = !!user;
      if (
        state.user === user &&
        state.isAuthenticated === isAuthenticated &&
        state.googleAccessToken === googleAccessToken &&
        state.authLoading === false
      ) {
        return state;
      }
      return {
        user,
        isAuthenticated,
        googleAccessToken,
        authLoading: false,
      };
    }),
  setAuthLoading: (loading) =>
    set((state) => (state.authLoading === loading ? state : { authLoading: loading })),
  setTheme: (theme) => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('vite-ui-theme', theme);
    }
    set({ theme });
  },
  setIsMapFullscreen: (fullscreen) => set({ isMapFullscreen: fullscreen }),
  logout: () =>
    set({
      user: null,
      isAuthenticated: false,
      googleAccessToken: null,
    }),
}));

// Fine-grained selector hooks to avoid broad component re-renders (Phase 7)
export const useThemeSelector = () => useAppStore((s) => s.theme);
export const useIsMapFullscreenSelector = () => useAppStore((s) => s.isMapFullscreen);
export const useAuthUserSelector = () => useAppStore((s) => s.user);
export const useAuthLoadingSelector = () => useAppStore((s) => s.authLoading);
