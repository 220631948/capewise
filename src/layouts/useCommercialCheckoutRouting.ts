/**
 * ============================================================
 * FILE: src/layouts/useCommercialCheckoutRouting.ts
 * PURPOSE:
 *   Window-event listener and URL builder connecting in-app
 *   'capewise:open-commercial-checkout' CustomEvents (e.g. from
 *   SectionalUnitsTab) to the /pilot intake route.
 *
 * RESPONSIBILITIES:
 *   - Guard event.detail against missing or non-object payloads
 *   - Build /pilot?intent=team_workspace[&erf=...]&source=... URLs
 *   - Attach and clean up the window listener on mount/unmount
 *
 * ARCHITECTURE ROLE:
 *   Consumed by AppLayout so any authenticated /app route can dispatch
 *   'capewise:open-commercial-checkout' without importing router state.
 * ============================================================
 */

import { useEffect } from 'react';
import type { NavigateFunction } from 'react-router';

export const COMMERCIAL_CHECKOUT_EVENT = 'capewise:open-commercial-checkout';

export function buildCommercialCheckoutPilotUrl(rawDetail: unknown): string {
  const detail =
    rawDetail && typeof rawDetail === 'object'
      ? (rawDetail as Record<string, unknown>)
      : null;

  const params = new URLSearchParams({ intent: 'team_workspace' });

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

  return `/pilot?${params.toString()}`;
}

export function useCommercialCheckoutRouting(navigate: NavigateFunction): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOpenCommercialCheckout = (event: Event) => {
      const target = buildCommercialCheckoutPilotUrl((event as CustomEvent<unknown>).detail);
      navigate(target);
    };
    window.addEventListener(COMMERCIAL_CHECKOUT_EVENT, handleOpenCommercialCheckout);
    return () => {
      window.removeEventListener(COMMERCIAL_CHECKOUT_EVENT, handleOpenCommercialCheckout);
    };
  }, [navigate]);
}
