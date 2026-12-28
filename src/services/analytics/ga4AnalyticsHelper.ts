/// <reference types="vite/client" />
/**
 * ============================================================
 * FILE: src/services/analytics/ga4AnalyticsHelper.ts
 * PURPOSE:
 *   Single central GA4 emitter for CapeWise. Consent-gated gtag
 *   bootstrap plus typed emit()/emitParcelEvent() entry points that
 *   scrub every payload through the closed event catalog first.
 *
 * RESPONSIBILITIES:
 *   - Bootstrap gtag.js only when VITE_GA4_MEASUREMENT_ID is set.
 *   - Default all storage consent to denied; honor explicit opt-in.
 *   - Emit catalog-closed, PII-scrubbed events; parcel linkage is
 *     salted-hash only (see parcelHashSalt.ts for the boundary).
 *
 * ARCHITECTURE ROLE:
 *   Sole import point for product analytics in feature code. Nothing
 *   outside this module touches window.gtag or the dataLayer directly.
 *
 * KEY ELEMENTS:
 *   - initAnalytics(), setAnalyticsConsent(), getAnalyticsConsent()
 *   - emit(), emitParcelEvent(), setAnalyticsUser(), isAnalyticsEnabled()
 *
 * DEPENDENCIES:
 *   - ../../types/analytics (event/consent contracts + env const)
 *   - ./ga4EventCatalog (scrubEventParams policy gate)
 *   - ./parcelHashSalt (salted parcel linkage)
 *
 * DATA FLOW:
 *   Input: event name + params (+ parcel ref for parcel events).
 *   Output: gtag event dispatch; boolean sent (false = dropped/no-op).
 *
 * CHANGE NOTES:
 *   - No measurement ID = silent no-op mode; safe for dev and tests.
 *   - Node/SSR reads fall back to process.env when Vite's module-local env is absent.
 *   - Consent persists in localStorage; init() restores a prior grant.
 *   - Salt outage degrades to parcel_linked:false, never raw identifiers.
 *
 * AI AGENT NOTES:
 *   - Do NOT auto-wire init() into main.tsx until a consent UI exists;
 *     the helper must stay denied-by-default (POPIA posture).
 *   - google_signals and ad personalization stay disabled permanently.
 * ============================================================
 */

import type {
  AnalyticsConsentState,
  FunnelStageName,
  GA4EventName,
  GA4EventParams,
  GetIdToken,
} from '../../types/analytics';
import {
  ANALYTICS_CONSENT_CACHE_KEY,
  FUNNEL_EVENT_ENDPOINT,
  GA4_MEASUREMENT_ID_ENV,
} from '../../types/analytics';
import { resolveApiUrl } from '../../utils/apiConfig';
import { scrubEventParams } from './ga4EventCatalog';
import { hashParcelRefWithQuarter } from './parcelHashSalt';

/** Minimal gtag surface used by CapeWise (keeps window typing exact). */
type GtagFn = (command: 'config' | 'consent' | 'event' | 'set', ...args: unknown[]) => void;
type ConsentListener = (state: AnalyticsConsentState) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: GtagFn;
  }
}

let initialized = false;
let measurementId: string | null = null;
let consent: AnalyticsConsentState = 'unknown';
const consentListeners = new Set<ConsentListener>();

function notifyConsentListeners(nextState: AnalyticsConsentState): void {
  for (const listener of consentListeners) {
    try {
      listener(nextState);
    } catch {
      // Listener errors must never disrupt consent persistence.
    }
  }
}

/** Read the measurement ID without ever throwing on missing env. */
function readMeasurementId(): string | null {
  try {
    const viteValue: unknown = import.meta.env?.[GA4_MEASUREMENT_ID_ENV];
    const nodeValue: unknown = typeof process !== 'undefined'
      ? process.env[GA4_MEASUREMENT_ID_ENV]
      : undefined;
    const raw = viteValue ?? nodeValue;
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return trimmed ? trimmed : null;
  } catch {
    return null;
  }
}

/** Install the dataLayer stub and the gtag.js loader exactly once. */
function ensureGtagStub(id: string): void {
  if (typeof document === 'undefined') return;
  if (typeof window.gtag !== 'function') {
    window.dataLayer = window.dataLayer ?? [];
    window.gtag = (...args: unknown[]) => {
      window.dataLayer?.push(args);
    };
  }
  if (!document.querySelector(`script[data-ga4="${id}"]`)) {
    const script = document.createElement('script');
    script.async = true;
    script.dataset.ga4 = id;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.appendChild(script);
  }
}

/** Persist the consent choice across sessions (best-effort). */
function persistConsent(state: AnalyticsConsentState): void {
  try {
    localStorage.setItem(ANALYTICS_CONSENT_CACHE_KEY, state);
  } catch {
    // Storage denial must never break product flows.
  }
}

/** Restore a previously persisted consent choice, if any. */
function restoreConsent(): AnalyticsConsentState {
  try {
    const stored = localStorage.getItem(ANALYTICS_CONSENT_CACHE_KEY);
    if (stored === 'granted' || stored === 'denied') return stored;
  } catch {
    // Fall through to unknown on storage denial.
  }
  return 'unknown';
}

/**
 * Bootstrap GA4. Returns false (silent no-op mode) when no measurement
 * ID is configured. Storage consent defaults to denied; a persisted
 * prior grant is restored, otherwise nothing fires until opt-in.
 */
export function initAnalytics(): boolean {
  consent = restoreConsent();
  const id = readMeasurementId();
  if (!id) {
    initialized = false;
    measurementId = null;
    return false;
  }
  measurementId = id;
  ensureGtagStub(id);
  window.gtag?.('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied',
  });
  window.gtag?.('config', id, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  if (consent === 'granted') {
    window.gtag?.('consent', 'update', { analytics_storage: 'granted' });
  }
  initialized = true;
  return true;
}

/** Subscribe to consent state updates across UI surfaces. */
export function subscribeAnalyticsConsent(listener: ConsentListener): () => void {
  consentListeners.add(listener);
  return () => {
    consentListeners.delete(listener);
  };
}

/** Explicit opt-in/opt-out. Persists and applies to gtag immediately. */
export function setAnalyticsConsent(granted: boolean): void {
  consent = granted ? 'granted' : 'denied';
  persistConsent(consent);
  notifyConsentListeners(consent);
  if (!initialized || !measurementId) return;
  window.gtag?.('consent', 'update', {
    analytics_storage: granted ? 'granted' : 'denied',
  });
}

/** Current consent gate state (module flag, persisted choice backed). */
export function getAnalyticsConsent(): AnalyticsConsentState {
  if (consent === 'unknown') consent = restoreConsent();
  return consent;
}

/** True when a GA4 measurement ID is configured in the environment. */
export function isGa4Configured(): boolean {
  return readMeasurementId() !== null;
}

/** True when explicit consent is granted for first-party client funnel beacons. */
export function isFirstPartyAnalyticsEnabled(): boolean {
  return getAnalyticsConsent() === 'granted';
}

/** True only when GA4 is bootstrapped, consented, and gtag is callable. */
export function isAnalyticsEnabled(): boolean {
  return (
    initialized &&
    measurementId !== null &&
    getAnalyticsConsent() === 'granted' &&
    typeof window.gtag === 'function'
  );
}

/**
 * Central GA4 emitter. Returns true only when the event passed the catalog
 * scrub and reached gtag; false means dropped (disabled, unconsented,
 * unregistered, or PII/off-catalog payload) — never throws.
 */
export function emit(event: GA4EventName, params: GA4EventParams = {}): boolean {
  try {
    if (!isAnalyticsEnabled() || !measurementId) return false;
    const verdict = scrubEventParams(event, params);
    if (!verdict.ok) return false;
    window.gtag?.('event', event, verdict.params);
    return true;
  } catch {
    return false;
  }
}

export interface EmitFunnelOptions {
  /** Raw parcel ref (erf/SG26) hashed client-side with the quarterly salt; never sent raw. */
  parcelRef?: string;
  /** Optional Firebase ID-token supplier for parcel-salt requests. */
  getIdToken?: GetIdToken;
}

/**
 * First-party conversion funnel emitter with optional GA4 forwarding.
 * Stays off by default until explicit user consent is granted.
 * Posts scrubbed payloads to POST /api/analytics/funnel-event (keepalive)
 * and forwards to GA4 when GA4 is configured and enabled. Never throws.
 */
export async function emitFunnelEvent(
  event: FunnelStageName,
  params: GA4EventParams = {},
  options: EmitFunnelOptions = {},
): Promise<boolean> {
  try {
    if (!isFirstPartyAnalyticsEnabled()) return false;

    const mergedParams: GA4EventParams = { ...params };
    if (options.parcelRef && options.parcelRef.trim()) {
      const linked = await hashParcelRefWithQuarter(options.parcelRef, options.getIdToken);
      if (linked) {
        mergedParams.parcel_hash = linked.parcel_hash;
        mergedParams.salt_quarter = linked.salt_quarter;
      } else {
        mergedParams.parcel_linked = false;
      }
    }

    const verdict = scrubEventParams(event, mergedParams);
    if (!verdict.ok) return false;

    let firstPartyDispatched = false;
    if (typeof globalThis.fetch === 'function') {
      try {
        let targetUrl = FUNNEL_EVENT_ENDPOINT;
        try {
          targetUrl = resolveApiUrl(FUNNEL_EVENT_ENDPOINT);
        } catch {
          targetUrl = FUNNEL_EVENT_ENDPOINT;
        }
        await globalThis.fetch(targetUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event, params: verdict.params }),
          keepalive: true,
        });
        firstPartyDispatched = true;
      } catch {
        // First-party beacon failure must never break product flows.
      }
    }

    const ga4Forwarded = emit(event, verdict.params);
    return firstPartyDispatched || ga4Forwarded;
  } catch {
    return false;
  }
}

/**
 * Parcel-aware emitter: resolves the quarterly salt, hashes the ref,
 * and emits with parcel_hash + salt_quarter. On salt outage it emits
 * with parcel_linked:false so funnels stay intact without identifiers.
 */
export async function emitParcelEvent(
  event: GA4EventName,
  parcelRef: string,
  params: GA4EventParams = {},
  getIdToken?: GetIdToken,
): Promise<boolean> {
  try {
    const linked = await hashParcelRefWithQuarter(parcelRef, getIdToken);
    if (linked) {
      return emit(event, {
        ...params,
        parcel_hash: linked.parcel_hash,
        salt_quarter: linked.salt_quarter,
      });
    }
    return emit(event, { ...params, parcel_linked: false });
  } catch {
    return false;
  }
}

/**
 * Bind or clear the GA4 user id. Role is a tenancy label only
 * (super_admin | tenant_admin | standard_user) — never an identifier.
 */
export function setAnalyticsUser(uid: string | null, role?: string): void {
  try {
    if (!isAnalyticsEnabled() || !measurementId) return;
    if (uid) {
      window.gtag?.('config', measurementId, { user_id: uid });
    }
    if (role) {
      window.gtag?.('set', 'user_properties', { role });
    }
  } catch {
    // Analytics identity must never break auth or product flows.
  }
}
