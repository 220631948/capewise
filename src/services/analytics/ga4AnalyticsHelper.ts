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
 *   - Bootstrap gtag.js only when VITE_GA4_MEASUREMENT_ID is set AND consent is granted.
 *   - Default all storage consent to denied; honor explicit opt-in without
 *     injecting third-party scripts prior to consent.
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
  GA4EventName,
  GA4EventParams,
  GetIdToken,
} from '../../types/analytics';
import {
  ANALYTICS_CONSENT_CACHE_KEY,
  GA4_MEASUREMENT_ID_ENV,
} from '../../types/analytics';
import { scrubEventParams } from './ga4EventCatalog';
import { hashParcelRefWithQuarter } from './parcelHashSalt';

/** Minimal gtag surface used by CapeWise (keeps window typing exact). */
type GtagFn = (command: 'config' | 'consent' | 'event' | 'set', ...args: unknown[]) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: GtagFn;
  }
}

let initialized = false;
let measurementId: string | null = null;
let consent: AnalyticsConsentState = 'unknown';
let gtagBootstrapped = false;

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

/** Lazily inject gtag.js and emit baseline denied-default + config once. */
function bootstrapGtag(id: string): void {
  const alreadyLoaded =
    gtagBootstrapped &&
    typeof document !== 'undefined' &&
    Boolean(document.querySelector(`script[data-ga4="${id}"]`));
  if (alreadyLoaded) return;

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
 * Initialize GA4 consent state. Returns false (silent no-op mode) when
 * no measurement ID is configured. Reads persisted consent from
 * localStorage and only injects gtag.js when consent === 'granted'.
 */
export function initAnalytics(): boolean {
  const id = readMeasurementId();
  if (!id) {
    initialized = false;
    measurementId = null;
    gtagBootstrapped = false;
    consent = 'unknown';
    return false;
  }
  measurementId = id;
  consent = restoreConsent();
  initialized = true;
  if (consent === 'granted') {
    bootstrapGtag(id);
    window.gtag?.('consent', 'update', { analytics_storage: 'granted' });
  } else {
    gtagBootstrapped = false;
  }
  return true;
}

/**
 * Explicit opt-in/opt-out. Persists choice; granting consent lazily
 * injects gtag.js and sends the granted update; denying clears queued
 * dataLayer emissions and sends the denied update if gtag was loaded.
 */
export function setAnalyticsConsent(granted: boolean): void {
  consent = granted ? 'granted' : 'denied';
  persistConsent(consent);
  if (!initialized || !measurementId) return;
  if (granted) {
    bootstrapGtag(measurementId);
    window.gtag?.('consent', 'update', { analytics_storage: 'granted' });
    return;
  }
  if (typeof window !== 'undefined' && Array.isArray(window.dataLayer)) {
    window.dataLayer.length = 0;
  }
  if (gtagBootstrapped) {
    window.gtag?.('consent', 'update', { analytics_storage: 'denied' });
  }
}

/** Current consent gate state (module flag, persisted choice backed). */
export function getAnalyticsConsent(): AnalyticsConsentState {
  if (consent === 'unknown') consent = restoreConsent();
  return consent;
}

/** True only when bootstrapped, consented, and gtag is callable. */
export function isAnalyticsEnabled(): boolean {
  return (
    initialized &&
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
