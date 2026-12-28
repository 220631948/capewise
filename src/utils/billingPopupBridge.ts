/**
 * ============================================================
 * FILE: src/utils/billingPopupBridge.ts
 * PURPOSE:
 *   Lightweight, dependency-free helper utilities for the billing
 *   checkout popup return bridge and same-tab fallback flow.
 *
 * RESPONSIBILITIES:
 *   - Define the same-origin postMessage contract between /billing/return
 *     and the opener tab running useBillingEntitlementCore
 *   - Detect mobile viewports or mobile user agents that should use
 *     same-tab checkout directly
 *   - Build safe popup bridge URLs (/billing/return) and same-tab return
 *     URLs preserving existing query parameters and hash fragments
 *   - Validate relative return paths to prevent open redirects
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility imported by BillingReturnPage and
 *   useBillingEntitlementCore without pulling MapLibre or workspace layouts.
 *
 * KEY ELEMENTS:
 *   - BILLING_RETURN_PATH, BILLING_RETURN_MESSAGE_TYPE
 *   - BILLING_SAME_TAB_RETURN_PARAM
 *   - isBillingPopupReturnMessage
 *   - shouldUseSameTabCheckout
 *   - isSafeRelativeReturnPath
 *   - buildSameTabReturnUrl, buildPopupBridgeReturnUrl
 *
 * DEPENDENCIES:
 *   - None (browser globals read defensively)
 *
 * DATA FLOW:
 *   Input: Browser Window/URL strings and return status
 *   Output: Validated URLs, same-tab flag, and typed postMessage guards
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created for lightweight popup return bridge and same-tab fallback.
 * ============================================================
 */

export const BILLING_RETURN_PATH = '/billing/return';
export const BILLING_RETURN_MESSAGE_TYPE = 'CAPEWISE_BILLING_RETURN';
export const BILLING_SAME_TAB_RETURN_PARAM = 'billing_return';

export type BillingReturnStatus = 'success' | 'cancelled';

export interface BillingPopupReturnMessage {
  type: typeof BILLING_RETURN_MESSAGE_TYPE;
  status: BillingReturnStatus;
  requestKey?: string;
}

const MOBILE_UA_REGEX = /Android|iPhone|iPad|iPod|IEMobile|Opera Mini|Mobile/i;
const MOBILE_VIEWPORT_MAX_WIDTH = 768;

export function isBillingPopupReturnMessage(data: unknown): data is BillingPopupReturnMessage {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Record<string, unknown>;
  if (candidate.type !== BILLING_RETURN_MESSAGE_TYPE) return false;
  if (candidate.status !== 'success' && candidate.status !== 'cancelled') return false;
  if (candidate.requestKey !== undefined && typeof candidate.requestKey !== 'string') return false;
  return true;
}

export function isSafeRelativeReturnPath(raw: string | null | undefined): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return false;
  if (trimmed.startsWith('//')) return false;
  if (trimmed.includes('://')) return false;
  if (/[\r\n]/.test(trimmed)) return false;
  return true;
}

export function shouldUseSameTabCheckout(win?: Window | null): boolean {
  const target = win ?? (typeof window !== 'undefined' ? window : null);
  if (!target) return false;

  if (typeof target.innerWidth === 'number' && target.innerWidth > 0 && target.innerWidth < MOBILE_VIEWPORT_MAX_WIDTH) {
    return true;
  }

  if (typeof target.matchMedia === 'function') {
    try {
      if (target.matchMedia('(max-width: 767px)').matches) {
        return true;
      }
    } catch {
      // Ignore matchMedia errors in synthetic DOMs
    }
  }

  const ua = target.navigator?.userAgent || '';
  if (MOBILE_UA_REGEX.test(ua)) {
    return true;
  }

  return false;
}

export function buildSameTabReturnUrl(currentHref: string, status: BillingReturnStatus): string {
  try {
    const parsed = new URL(currentHref);
    parsed.searchParams.set(BILLING_SAME_TAB_RETURN_PARAM, status);
    return parsed.toString();
  } catch {
    return currentHref;
  }
}

export function buildSameTabRelativeReturnPath(
  pathname: string,
  search: string,
  hash: string,
  status: BillingReturnStatus
): string {
  const params = new URLSearchParams(search);
  params.set(BILLING_SAME_TAB_RETURN_PARAM, status);
  const query = params.toString();
  const safePath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return `${safePath}${query ? `?${query}` : ''}${hash || ''}`;
}

export function buildPopupBridgeReturnUrl(
  origin: string,
  status: BillingReturnStatus,
  options?: { requestKey?: string; nextPath?: string }
): string {
  const normalizedOrigin = origin.replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('status', status);
  if (options?.requestKey) {
    params.set('requestKey', options.requestKey);
  }
  if (isSafeRelativeReturnPath(options?.nextPath)) {
    params.set('next', options.nextPath);
  }
  return `${normalizedOrigin}${BILLING_RETURN_PATH}?${params.toString()}`;
}
