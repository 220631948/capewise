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
 *   - Route guests to /sign-up with validated returnTo, plan, erf, and source context
 *   - Attach and clean up the window listener on mount/unmount
 *
 * ARCHITECTURE ROLE:
 *   Consumed by AppLayout so any /app route can dispatch
 *   'capewise:open-commercial-checkout' without importing router or role state.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Record the computed billing target URL via redirectToAuth while
 *     preserving erf, source, inferred plan, and billing returnTo on /sign-up via
 *     buildCommercialCheckoutSignUpUrl.
 *   - 2026-12-24: Routed in-app upgrade events to /app/settings?tab=billing for
 *     billing admins, added non-admin toast fallback to avoid RequireRole denial,
 *     and routed guests to /sign-up.
 * ============================================================
 */

import { useEffect } from 'react';
import type { NavigateFunction } from 'react-router';
import { redirectToAuth } from '@/hooks/useAuthRedirect';
import { isPaidPlanTier, type PaidPlanTier } from '@/services/billing/planCatalog';
import {
  buildAuthRouteUrl,
  resolveDefaultPlanForUpgradeSource,
} from '@/utils/returnPath';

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

interface ParsedCheckoutDetail {
  erf: string | null;
  source: string;
  explicitPlan: PaidPlanTier | null;
}

function parseCommercialCheckoutDetail(rawDetail: unknown): ParsedCheckoutDetail {
  const detail =
    rawDetail && typeof rawDetail === 'object'
      ? (rawDetail as Record<string, unknown>)
      : null;

  let erf: string | null = null;
  const rawErf = detail?.erf;
  if (typeof rawErf === 'string' && rawErf.trim()) {
    erf = rawErf.trim();
  } else if (typeof rawErf === 'number' && Number.isFinite(rawErf)) {
    erf = String(rawErf);
  }

  const rawFeature = detail?.feature;
  const source =
    typeof rawFeature === 'string' && rawFeature.trim()
      ? rawFeature.trim()
      : 'commercial_checkout';

  const rawPlan = typeof detail?.plan === 'string' ? detail.plan.trim().toLowerCase() : '';
  const explicitPlan: PaidPlanTier | null = isPaidPlanTier(rawPlan) ? rawPlan : null;

  return { erf, source, explicitPlan };
}

export function buildCommercialCheckoutBillingUrl(rawDetail: unknown): string {
  const { erf, source, explicitPlan } = parseCommercialCheckoutDetail(rawDetail);
  const params = new URLSearchParams({ tab: 'billing' });

  if (erf) {
    params.set('erf', erf);
  }

  params.set('source', source);

  if (explicitPlan) {
    params.set('plan', explicitPlan);
  }

  return `/app/settings?${params.toString()}`;
}

export function buildCommercialCheckoutSignUpUrl(rawDetail: unknown): string {
  const { erf, source, explicitPlan } = parseCommercialCheckoutDetail(rawDetail);
  const inferredPlan = explicitPlan ?? resolveDefaultPlanForUpgradeSource(source);
  const returnTo = buildCommercialCheckoutBillingUrl(rawDetail);

  return buildAuthRouteUrl('/sign-up', {
    returnTo,
    plan: inferredPlan,
    erf,
    source,
  });
}

export function useCommercialCheckoutRouting(
  navigate: NavigateFunction,
  options: CommercialCheckoutRoutingOptions
): void {
  const { isAuthenticated, canManageBilling, toast } = options;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOpenCommercialCheckout = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      const target = buildCommercialCheckoutBillingUrl(detail);

      if (!isAuthenticated) {
        const signUpUrl = buildCommercialCheckoutSignUpUrl(detail);
        const queryIdx = signUpUrl.indexOf('?');
        const search = queryIdx >= 0 ? signUpUrl.slice(queryIdx) : undefined;
        redirectToAuth(navigate, '/sign-up', { returnTo: target, search });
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
