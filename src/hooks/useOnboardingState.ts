/**
 * ============================================================
 * FILE: src/hooks/useOnboardingState.ts
 * PURPOSE:
 *   Manages persisted cross-device onboarding checklist state via
 *   GET/PATCH /api/onboarding/state and provides a fire-and-forget
 *   `recordOnboardingStep` helper for recording milestones from map,
 *   bookmark, watchlist, and project creation flows.
 *
 * RESPONSIBILITIES:
 *   - Load persisted OnboardingState for the authenticated user
 *   - Record completed steps (project_created, parcel_inspected,
 *     bookmark_or_watchlist_saved) and starter template launches
 *   - Persist explicit dismissal (`dismissedAt`) across sessions & devices
 *
 * ARCHITECTURE ROLE:
 *   Client state hook consumed by DashboardPage, ProjectsPage, MapPage,
 *   useBookmarks, and useWatchlists.
 *
 * KEY ELEMENTS:
 *   - recordOnboardingStep()
 *   - useOnboardingState()
 *   - UseOnboardingStateResult
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/types/tenantTelemetry (OnboardingState, OnboardingStepKey)
 *
 * DATA FLOW:
 *   Input:  Authenticated user context + step/dismissal mutations
 *   Output: Persisted OnboardingState synchronized with backend
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for persisted cross-device onboarding checklist.
 *
 * AI AGENT NOTES:
 *   - recordOnboardingStep swallows network errors so primary map/bookmark/
 *     project workflows are never blocked by telemetry persistence.
 * ============================================================
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import { auth } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import type { OnboardingState, OnboardingStepKey } from '@/types/tenantTelemetry';

export interface RecordOnboardingPayload {
  step?: OnboardingStepKey;
  starterTemplate?: string;
  dismissed?: boolean;
  metadata?: Record<string, string>;
}

/**
 * Standalone, non-blocking helper that persists an onboarding milestone
 * for the currently signed-in user. Safe to invoke from hooks and pages.
 */
export async function recordOnboardingStep(
  step: OnboardingStepKey,
  options: { starterTemplate?: string; metadata?: Record<string, string> } = {},
): Promise<OnboardingState | null> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) return null;
    const idToken = await currentUser.getIdToken();
    if (!idToken) return null;

    const response = await fetch('/api/onboarding/state', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        step,
        ...(options.starterTemplate ? { starterTemplate: options.starterTemplate } : {}),
        ...(options.metadata ? { metadata: options.metadata } : {}),
      }),
    });

    if (!response.ok) return null;
    return (await response.json()) as OnboardingState;
  } catch {
    return null;
  }
}

export interface UseOnboardingStateResult {
  onboarding: OnboardingState | null;
  isLoading: boolean;
  error: string | null;
  completeStep: (
    step: OnboardingStepKey,
    options?: { starterTemplate?: string; metadata?: Record<string, string> },
  ) => Promise<OnboardingState | null>;
  dismissOnboarding: () => Promise<OnboardingState | null>;
  refresh: () => Promise<OnboardingState | null>;
}

export function useOnboardingState(): UseOnboardingStateResult {
  const { user = null } = useOptionalAuth() ?? {};
  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(user));
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async (): Promise<OnboardingState | null> => {
    if (!user) {
      if (mountedRef.current) {
        setOnboarding(null);
        setIsLoading(false);
        setError(null);
      }
      return null;
    }

    if (mountedRef.current) {
      setIsLoading(true);
      setError(null);
    }

    try {
      const currentUser = auth.currentUser;
      const idToken = currentUser ? await currentUser.getIdToken() : null;
      if (!idToken) {
        if (mountedRef.current) {
          setIsLoading(false);
        }
        return null;
      }

      const response = await fetch('/api/onboarding/state', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

      if (!response.ok) {
        throw new Error(`Unable to load onboarding progress (${response.status}).`);
      }

      const data = (await response.json()) as OnboardingState;
      if (mountedRef.current) {
        setOnboarding(data);
        setError(null);
      }
      return data;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to load onboarding progress.';
      if (mountedRef.current) {
        setError(message);
      }
      return null;
    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
      }
    }
  }, [user]);

  const patchState = useCallback(async (payload: RecordOnboardingPayload): Promise<OnboardingState | null> => {
    try {
      const currentUser = auth.currentUser;
      const idToken = currentUser ? await currentUser.getIdToken() : null;
      if (!idToken) return null;

      const response = await fetch('/api/onboarding/state', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`Unable to save onboarding progress (${response.status}).`);
      }

      const updated = (await response.json()) as OnboardingState;
      if (mountedRef.current) {
        setOnboarding(updated);
        setError(null);
      }
      return updated;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to save onboarding progress.';
      if (mountedRef.current) {
        setError(message);
      }
      return null;
    }
  }, []);

  const completeStep = useCallback(
    async (
      step: OnboardingStepKey,
      options: { starterTemplate?: string; metadata?: Record<string, string> } = {},
    ) => patchState({ step, ...options }),
    [patchState],
  );

  const dismissOnboarding = useCallback(
    async () => patchState({ dismissed: true }),
    [patchState],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    onboarding,
    isLoading,
    error,
    completeStep,
    dismissOnboarding,
    refresh,
  };
}
