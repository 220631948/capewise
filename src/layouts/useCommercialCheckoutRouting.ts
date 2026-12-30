/**
 * ============================================================
 * FILE: src/layouts/useCommercialCheckoutRouting.ts
 * PURPOSE:
 *   Window-event listener and URL builder connecting in-app
 *   'capewise:open-commercial-checkout' CustomEvents (e.g. from
 *   SectionalUnitsTab or solar InsightsTab) to self-serve billing.
 *
 * RESPONSIBILITIES:
 *   - Guard event.detail against missing or non-object payloads
 *   - Build /app/settings?tab=billing[&erf=...]&source=... URLs for billing admins
 *   - Show a workspace-admin toast instead of navigating for non-admin members
 *   - Route guests to /sign-up
 *   - Attach and clean up the window listener on mount/unmount
 *
 * ARCHITECTURE ROLE:
 *   Consumed by AppLayout so any /app route can dispatch
 *   'capewise:open-commercial-checkout' without importing router or role state.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Record the computed billing target URL via redirectToAuth before
 *     routing guests to /sign-up so post-auth navigation returns to Settings > Billing
 *     with erf and source preserved.
 *   - 2026-12-24: Routed in-app upgrade events to /app/settings?tab=billing for
 *     billing admins, added non-admin toast fallback to avoid RequireRole denial,
 *     and routed guests to /sign-up.
 * ============================================================
 */

import { useEffect } from 'react';
import type { NavigateFunction } from 'react-router';
import { redirectToAuth } from '@/hooks/useAuthRedirect';

export const COMMERCIAL_CHECKOUT_EVENT = 'capewise:open-commercial-checkout';

export interface CommercialCheckoutToastPayload {
  title?: string;
  description?: string;
  variant?: 'default' | 'destructive';
}

export interface CommercialCheckoutRoutingOptions {
  isAuthenticated: boolean;
  canManageBilling: boolean;
  toast?: (payload: CommercialCheckoutToastPayload) => unknown;
}

export function buildCommercialCheckoutBillingUrl(rawDetail: unknown): string {
  const detail =
    rawDetail && typeof rawDetail === 'object'
      ? (rawDetail as Record<string, unknown>)
      : null;

  const params = new URLSearchParams({ tab: 'billing' });

  const rawErf = detail?.erf;
  if (typeof rawErf === 'string' && rawErf.trim()) {
    params.set('erf', rawErf.trim());
  } else if (typeof rawErf === 'number' && Number.isFinite(rawErf)) {
    params.set('erf', String(rawErf));
  }

  const rawFeature = detail?.feature;
  const source =
    typeof rawFeature === 'string' && rawFeature.trim()
      ? rawFeature.trim()
      : 'commercial_checkout';
  params.set('source', source);

  return `/app/settings?${params.toString()}`;
}

export function useCommercialCheckoutRouting(
  navigate: NavigateFunction,
  options: CommercialCheckoutRoutingOptions
): void {
  const { isAuthenticated, canManageBilling, toast } = options;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOpenCommercialCheckout = (event: Event) => {
      const target = buildCommercialCheckoutBillingUrl((event as CustomEvent<unknown>).detail);
      if (!isAuthenticated) {
        redirectToAuth(navigate, '/sign-up', { returnTo: target });
        return;
      }

      if (!canManageBilling) {
        toast?.({
          title: 'Workspace admin required',
          description:
            'Only workspace administrators can manage billing and plan upgrades. Contact your workspace admin to upgrade in Settings > Billing.',
        });
        return;
      }

      navigate(target);
    };
    window.addEventListener(COMMERCIAL_CHECKOUT_EVENT, handleOpenCommercialCheckout);
    return () => {
      window.removeEventListener(COMMERCIAL_CHECKOUT_EVENT, handleOpenCommercialCheckout);
    };
  }, [navigate, isAuthenticated, canManageBilling, toast]);
}
