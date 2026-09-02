/**
 * ============================================================
 * FILE: src/store/appStore.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's store layer, contributing to overall system architecture.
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
import { User } from 'firebase/auth';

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
  theme: (localStorage.getItem('vite-ui-theme') as Theme) || 'system',
  isMapFullscreen: false,

  setAuth: (user, googleAccessToken = null) => set({
    user,
    isAuthenticated: !!user,
    googleAccessToken,
    authLoading: false,
  }),
  setAuthLoading: (loading) => set({ authLoading: loading }),
  setTheme: (theme) => {
    localStorage.setItem('vite-ui-theme', theme);
    set({ theme });
  },
  setIsMapFullscreen: (fullscreen) => set({ isMapFullscreen: fullscreen }),
  logout: () => set({
    user: null,
    isAuthenticated: false,
    googleAccessToken: null,
  }),
}));
