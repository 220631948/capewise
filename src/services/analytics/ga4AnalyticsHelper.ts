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
 *   - 2026-12-28: Deferred external gtag.js script injection and gtag('config')
 *     until explicit consent is granted; synchronized consent state with the
 *     shared telemetryConsent store so banner, settings, GA4, and Sentry stay aligned.
 *   - No measurement ID = silent no-op mode; safe for dev and tests.
 *   - Node/SSR reads fall back to process.env when Vite's module-local env is absent.
 *   - Consent persists in localStorage; init() restores a prior grant.
 *   - Salt outage degrades to parcel_linked:false, never raw identifiers.
 *
 * AI AGENT NOTES:
 *   - Keep external script loading strictly gated on explicit consent ('granted');
 *     the helper must stay denied-by-default (POPIA posture).
 *   - google_signals and ad personalization stay disabled permanently.
 * ============================================================
 */

import type {
  AnalyticsConsentState,
  GA4EventName,
  GA4EventParams,
  GetIdToken,
} from '../../types/analytics';
import { GA4_MEASUREMENT_ID_ENV } from '../../types/analytics';
import { scrubEventParams } from './ga4EventCatalog';
import { hashParcelRefWithQuarter } from './parcelHashSalt';
import {
  getTelemetryConsent,
  setTelemetryConsent,
  subscribeTelemetryConsent,
  syncTelemetryConsentFromStorage,
} from './telemetryConsent';

/** Minimal gtag surface used by CapeWise (keeps window typing exact). */
type GtagFn = (command: 'config' | 'consent' | 'event' | 'set', ...args: unknown[]) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: GtagFn;
  }
}

let initialized = false;
let gtagBootstrapped = false;
let measurementId: string | null = null;
let consentUnsubscribe: (() => void) | null = null;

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

/**
 * Bootstrap gtag.js and emit initial denied default + privacy-hardened config
 * only after explicit consent has been granted.
 */
function bootstrapGtag(id: string): void {
  if (gtagBootstrapped) return;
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
  gtagBootstrapped = true;
}

function applyConsentTransition(state: AnalyticsConsentState): void {
  if (state === 'granted') {
    const id = measurementId ?? readMeasurementId();
    if (!id) return;
    measurementId = id;
    initialized = true;
    bootstrapGtag(id);
    window.gtag?.('consent', 'update', { analytics_storage: 'granted' });
    return;
  }

  if (gtagBootstrapped && measurementId) {
    window.gtag?.('consent', 'update', { analytics_storage: 'denied' });
  }
}

function ensureConsentSubscription(): void {
  if (consentUnsubscribe) return;
  consentUnsubscribe = subscribeTelemetryConsent((state) => {
    applyConsentTransition(state);
  });
}

/**
 * Prepare GA4 analytics. Returns false (silent no-op mode) when no measurement
 * ID is configured. External gtag.js script injection and gtag('config') are
 * deferred until explicit opt-in; a persisted prior grant is restored and
 * activates immediately, otherwise zero external requests occur.
 */
export function initAnalytics(): boolean {
  const id = readMeasurementId();
  const consent = syncTelemetryConsentFromStorage();
  if (!id) {
    initialized = false;
    gtagBootstrapped = false;
    measurementId = null;
    return false;
  }
  if (measurementId !== id) {
    gtagBootstrapped = false;
  }
  measurementId = id;
  initialized = true;
  ensureConsentSubscription();
  if (consent === 'granted') {
    bootstrapGtag(id);
    window.gtag?.('consent', 'update', { analytics_storage: 'granted' });
  }
  return true;
}

/** Explicit opt-in/opt-out. Persists and applies to gtag immediately. */
export function setAnalyticsConsent(granted: boolean): void {
  ensureConsentSubscription();
  setTelemetryConsent(granted);
}

/** Current consent gate state (module flag, persisted choice backed). */
export function getAnalyticsConsent(): AnalyticsConsentState {
  return getTelemetryConsent();
}

/** True only when bootstrapped, consented, and gtag is callable. */
export function isAnalyticsEnabled(): boolean {
  return (
    initialized &&
    gtagBootstrapped &&
    measurementId !== null &&
    getAnalyticsConsent() === 'granted' &&
    typeof window.gtag === 'function'
  );
}

/**
 * Central emitter. Returns true only when the event passed the catalog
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
