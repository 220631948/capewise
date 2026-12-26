/**
 * ============================================================
 * FILE: src/hooks/useTenantTelemetry.ts
 * PURPOSE:
 *   Fetches authoritative tenant-wide telemetry summaries from
 *   GET /api/tenant/telemetry so /app/dashboard and /app/tenant-dashboard
 *   render exact organization counts (>50 and >1,000 projects) and live
 *   attention items without client-side collection scans.
 *
 * RESPONSIBILITIES:
 *   - Request GET /api/tenant/telemetry with the user's Bearer ID token
 *   - Expose telemetry, isLoading, error, and refresh(force?) controls
 *   - Handle unauthenticated/guest states cleanly without spurious errors
 *
 * ARCHITECTURE ROLE:
 *   Shared data-access hook consumed by DashboardPage and TenantDashboard.
 *
 * KEY ELEMENTS:
 *   - useTenantTelemetry()
 *   - UseTenantTelemetryResult
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/types/tenantTelemetry (TenantTelemetrySummary)
 *
 * DATA FLOW:
 *   Input:  Authenticated user context
 *   Output: { telemetry, isLoading, error, refresh }
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to power live dashboard KPIs, work queue, and
 *     workspace admin stat cards.
 *
 * AI AGENT NOTES:
 *   - Never expose internal backend vendor names or database keys in error strings.
 * ============================================================
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import { auth } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import type { TenantTelemetrySummary } from '@/types/tenantTelemetry';

export interface UseTenantTelemetryResult {
  telemetry: TenantTelemetrySummary | null;
  isLoading: boolean;
  error: string | null;
  refresh: (force?: boolean) => Promise<TenantTelemetrySummary | null>;
}

export function useTenantTelemetry(): UseTenantTelemetryResult {
  const { user = null } = useOptionalAuth() ?? {};
  const [telemetry, setTelemetry] = useState<TenantTelemetrySummary | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(user));
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async (force = false): Promise<TenantTelemetrySummary | null> => {
    if (!user) {
      if (mountedRef.current) {
        setTelemetry(null);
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

      const url = force ? '/api/tenant/telemetry?refresh=1' : '/api/tenant/telemetry';
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        const message =
          (body && typeof body.error === 'string' && body.error) ||
          `Unable to load workspace metrics (${response.status}).`;
        throw new Error(message);
      }

      const data = (await response.json()) as TenantTelemetrySummary;
      if (mountedRef.current) {
        setTelemetry(data);
        setError(null);
      }
      return data;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to load workspace metrics.';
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

  useEffect(() => {
    void refresh(false);
  }, [refresh]);

  return { telemetry, isLoading, error, refresh };
}
