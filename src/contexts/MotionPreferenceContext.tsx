/**
 * ============================================================
 * FILE: src/contexts/MotionPreferenceContext.tsx
 * PURPOSE:
 *   Manages the global reduced-motion preference ('system' | 'reduce' | 'no-preference').
 *   Persists the user's choice to localStorage, listens to OS
 *   prefers-reduced-motion media query changes when set to 'system',
 *   and synchronizes document.documentElement.dataset.reduceMotion via
 *   useLayoutEffect without inline scripts (CSP-safe).
 *
 * RESPONSIBILITIES:
 *   - Resolve active reduced-motion state from user override or OS preference
 *   - Persist motion preference locally via try/catch-guarded localStorage
 *   - Sync html[data-reduce-motion="true"] when reduced motion is active
 *   - Expose useMotionPreference() hook to App, layouts, Landing, A11yManager, and Map3DPage
 *
 * ARCHITECTURE ROLE:
 *   Root accessibility context mounted in src/App.tsx above MotionConfig,
 *   PublicLayout, and AppLayout so public and workspace routes share one
 *   persisted motion pause/resume state (WCAG 2.2 SC 2.2.2).
 *
 * KEY ELEMENTS:
 *   - MotionPreference ('system' | 'reduce' | 'no-preference')
 *   - MotionPreferenceProvider
 *   - MotionPreferenceContext
 *   - useMotionPreference
 *
 * DEPENDENCIES:
 *   - react (createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState)
 *
 * DATA FLOW:
 *   Input:
 *     children, defaultPreference?, storageKey?
 *   Output:
 *     MotionPreferenceState value; root data-reduce-motion attribute; localStorage persistence
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to satisfy WCAG 2.2 SC 2.2.2 (Pause, Stop, Hide) across
 *     public and workspace routes without adding CSP-unsafe inline scripts.
 *
 * AI AGENT NOTES:
 *   - Do not persist to Firestore user_profiles; anonymous public visitors require
 *     immediate local persistence without authentication.
 *   - Do not add inline <script> blocks to index.html; rely on useLayoutEffect here.
 * ============================================================
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';

export type MotionPreference = 'system' | 'reduce' | 'no-preference';

export interface MotionPreferenceProviderProps {
  children: React.ReactNode;
  defaultPreference?: MotionPreference;
  storageKey?: string;
}

export interface MotionPreferenceState {
  preference: MotionPreference;
  isMotionReduced: boolean;
  systemPrefersReduced: boolean;
  setPreference: (preference: MotionPreference) => void;
  setMotionReduced: (reduced: boolean) => void;
  toggleMotion: () => void;
}

export const MOTION_PREFERENCE_STORAGE_KEY = 'capewise-motion-preference';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function isValidMotionPreference(value: string | null): value is MotionPreference {
  return value === 'system' || value === 'reduce' || value === 'no-preference';
}

function readSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export const MotionPreferenceContext = createContext<MotionPreferenceState | null>(null);

export function MotionPreferenceProvider({
  children,
  defaultPreference = 'system',
  storageKey = MOTION_PREFERENCE_STORAGE_KEY,
}: MotionPreferenceProviderProps) {
  const [preference, setPreferenceState] = useState<MotionPreference>(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      return isValidMotionPreference(stored) ? stored : defaultPreference;
    } catch {
      return defaultPreference;
    }
  });

  const [systemPrefersReduced, setSystemPrefersReduced] = useState<boolean>(readSystemReducedMotion);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia(REDUCED_MOTION_QUERY);
    setSystemPrefersReduced(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersReduced(event.matches);
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }

    if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleChange);
      return () => mediaQuery.removeListener(handleChange);
    }

    return undefined;
  }, []);

  const isMotionReduced =
    preference === 'reduce' || (preference === 'system' && systemPrefersReduced);

  useIsomorphicLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (isMotionReduced) {
      root.dataset.reduceMotion = 'true';
    } else {
      delete root.dataset.reduceMotion;
    }
  }, [isMotionReduced]);

  const setPreference = useCallback(
    (nextPreference: MotionPreference) => {
      try {
        localStorage.setItem(storageKey, nextPreference);
      } catch {
        /* storage unavailable: the in-memory motion preference still applies for this session */
      }
      setPreferenceState(nextPreference);
    },
    [storageKey]
  );

  const setMotionReduced = useCallback(
    (reduced: boolean) => {
      setPreference(reduced ? 'reduce' : 'no-preference');
    },
    [setPreference]
  );

  const toggleMotion = useCallback(() => {
    setPreference(isMotionReduced ? 'no-preference' : 'reduce');
  }, [isMotionReduced, setPreference]);

  const value = useMemo<MotionPreferenceState>(
    () => ({
      preference,
      isMotionReduced,
      systemPrefersReduced,
      setPreference,
      setMotionReduced,
      toggleMotion,
    }),
    [preference, isMotionReduced, systemPrefersReduced, setPreference, setMotionReduced, toggleMotion]
  );

  return (
    <MotionPreferenceContext.Provider value={value}>
      {children}
    </MotionPreferenceContext.Provider>
  );
}

const noop = () => {};

export function useMotionPreference(): MotionPreferenceState {
  const context = useContext(MotionPreferenceContext);
  if (context !== null) {
    return context;
  }

  // Fallback for isolated tests or components rendered outside MotionPreferenceProvider.
  const systemReduced = readSystemReducedMotion();
  return {
    preference: 'system',
    isMotionReduced: systemReduced,
    systemPrefersReduced: systemReduced,
    setPreference: noop,
    setMotionReduced: noop,
    toggleMotion: noop,
  };
}
