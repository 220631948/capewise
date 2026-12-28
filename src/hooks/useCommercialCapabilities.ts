/**
 * ============================================================
 * FILE: src/hooks/useCommercialCapabilities.ts
 * PURPOSE:
 *   Lightweight session-cached React hook that queries the public
 *   GET /api/commercial/capabilities endpoint to determine whether
 *   live payment checkout is currently enabled or in pre-launch mode.
 *
 * RESPONSIBILITIES:
 *   - Fetch GET /api/commercial/capabilities at most once per browser session
 *   - Deduplicate concurrent in-flight capability checks across mounted components
 *   - Fail gracefully on network/HTTP errors without blocking or breaking UI render
 *   - Validate fallbackRoute as a safe internal path before exposing it
 *
 * ARCHITECTURE ROLE:
 *   Shared client hook consumed by PricingSection (landing) and
 *   BillingPlansTab (workspace settings) to proactively adapt CTAs to
 *   pre-launch mode without waiting for a failing 503 checkout submission.
 *
 * KEY ELEMENTS:
 *   - CommercialCapabilities interface
 *   - useCommercialCapabilities hook
 *   - resetCommercialCapabilitiesCache (test helper)
 *
 * DEPENDENCIES:
 *   - react (useEffect, useState)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/returnPath (isSafeInternalPath)
 *
 * DATA FLOW:
 *   Input: GET /api/commercial/capabilities JSON response
 *   Output: { checkoutEnabled, fallbackRoute, isLoading }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for pre-flight PSP capability detection.
 *
 * AI AGENT NOTES:
 *   - Never block initial render while capabilities load; default checkoutEnabled
 *     to true so default controls render immediately and transition cleanly.
 *   - Always validate fallbackRoute via isSafeInternalPath().
 * ============================================================
 */

import { useEffect, useState } from 'react';
import { resolveApiUrl } from '@/utils/apiConfig';
import { isSafeInternalPath } from '@/utils/returnPath';

export interface CommercialCapabilities {
  checkoutEnabled: boolean;
  fallbackRoute: string;
  isLoading: boolean;
}

interface ResolvedCapabilities {
  checkoutEnabled: boolean;
  fallbackRoute: string;
}

const DEFAULT_FALLBACK_ROUTE = '/pilot';

const DEFAULT_CAPABILITIES: ResolvedCapabilities = {
  checkoutEnabled: true,
  fallbackRoute: DEFAULT_FALLBACK_ROUTE,
};

let cachedCapabilities: ResolvedCapabilities | null = null;
let inFlightRequest: Promise<ResolvedCapabilities> | null = null;

function normalizeCapabilities(payload: unknown): ResolvedCapabilities | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  if (typeof record.checkoutEnabled !== 'boolean') return null;
  const fallbackRoute = isSafeInternalPath(record.fallbackRoute)
    ? record.fallbackRoute
    : DEFAULT_FALLBACK_ROUTE;
  return {
    checkoutEnabled: record.checkoutEnabled,
    fallbackRoute,
  };
}

async function fetchCommercialCapabilities(): Promise<ResolvedCapabilities> {
  if (cachedCapabilities) {
    return cachedCapabilities;
  }
  if (inFlightRequest) {
    return inFlightRequest;
  }

  inFlightRequest = (async () => {
    try {
      const response = await fetch(resolveApiUrl('/api/commercial/capabilities'), {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        return DEFAULT_CAPABILITIES;
      }
      const payload = await response.json().catch(() => null);
      const parsed = normalizeCapabilities(payload);
      if (!parsed) {
        return DEFAULT_CAPABILITIES;
      }
      cachedCapabilities = parsed;
      return parsed;
    } catch {
      return DEFAULT_CAPABILITIES;
    } finally {
      inFlightRequest = null;
    }
  })();

  return inFlightRequest;
}

/**
 * Resets the module-level session cache. Intended for isolated unit tests.
 */
export function resetCommercialCapabilitiesCache(): void {
  cachedCapabilities = null;
  inFlightRequest = null;
}

export function useCommercialCapabilities(): CommercialCapabilities {
  const [state, setState] = useState<CommercialCapabilities>(() => {
    if (cachedCapabilities) {
      return {
        checkoutEnabled: cachedCapabilities.checkoutEnabled,
        fallbackRoute: cachedCapabilities.fallbackRoute,
        isLoading: false,
      };
    }
    return {
      checkoutEnabled: DEFAULT_CAPABILITIES.checkoutEnabled,
      fallbackRoute: DEFAULT_CAPABILITIES.fallbackRoute,
      isLoading: true,
    };
  });

  useEffect(() => {
    if (cachedCapabilities) {
      setState({
        checkoutEnabled: cachedCapabilities.checkoutEnabled,
        fallbackRoute: cachedCapabilities.fallbackRoute,
        isLoading: false,
      });
      return;
    }

    let cancelled = false;
    void fetchCommercialCapabilities().then((resolved) => {
      if (cancelled) return;
      setState({
        checkoutEnabled: resolved.checkoutEnabled,
        fallbackRoute: resolved.fallbackRoute,
        isLoading: false,
      });
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
