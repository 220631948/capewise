/**
 * ============================================================
 * FILE: src/store/index.ts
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
 * FILE: src/store/index.ts
 * PURPOSE:
 *   Minimal legacy Zustand store barrel exposing only auth-loading and
 *   theme state. Serves as the default entrypoint for the store folder.
 *
 * RESPONSIBILITIES:
 *   - Expose isAuthLoading / setAuthLoading for app bootstrap.
 *   - Expose a theme value and setter ('light' | 'dark' | 'system').
 *
 * ARCHITECTURE ROLE:
 *   A reduced, non-persisted alternative to src/store/appStore.ts. It is
 *   currently not imported by any consumer (appStore is the active store
 *   used by AuthContext / ThemeContext); treat it as legacy until merged
 *   or removed.
 *
 * KEY ELEMENTS:
 *   - AppState interface (isAuthLoading, theme + setters)
 *   - useAppStore: exported Zustand store hook (note: same hook name as
 *     src/store/appStore.ts)
 *
 * DEPENDENCIES:
 *   - zustand (create)
 *
 * DATA FLOW:
 *   Input:
 *     setAuthLoading / setTheme invoked by callers of the hook.
 *   Output:
 *     React components read isAuthLoading and theme reactively.
 *
 * CHANGE NOTES:
 *   - Theme here is NOT persisted to localStorage (unlike appStore).
 *   - The exported name useAppStore collides with appStore's hook; both
 *     cannot be imported into one module without aliasing.
 *
 * AI AGENT NOTES:
 *   - Prefer src/store/appStore.ts for new state; avoid adding state here.
 *   - Verify import sites before removing this file.
 * ============================================================
 */
import { create } from 'zustand';

interface AppState {
  isAuthLoading: boolean;
  setAuthLoading: (isLoading: boolean) => void;
  theme: 'light' | 'dark' | 'system';
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
}

export const useAppStore = create<AppState>((set) => ({
  isAuthLoading: true,
  setAuthLoading: (isLoading) => set({ isAuthLoading: isLoading }),
  theme: 'system',
  setTheme: (theme) => set({ theme }),
}));
