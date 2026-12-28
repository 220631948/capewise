/**
 * ============================================================
 * FILE: src/services/analytics/telemetryConsent.ts
 * PURPOSE:
 *   Single shared client-side telemetry consent store for CapeWise.
 *   Synchronizes opt-in/opt-out consent state across the public
 *   consent banner, GA4 analytics helper, browser Sentry diagnostics,
 *   and the Tenant Settings privacy toggle.
 *
 * RESPONSIBILITIES:
 *   - Default telemetry consent to 'unknown' (treated as denied; POPIA posture)
 *   - Persist explicit 'granted' / 'denied' choices to localStorage best-effort
 *   - Notify in-memory subscribers and sync cross-tab localStorage changes
 *
 * ARCHITECTURE ROLE:
 *   Lightweight, zero-dependency consent state coordinator under
 *   src/services/analytics/ imported by telemetry clients and UI controls.
 *
 * KEY ELEMENTS:
 *   - getTelemetryConsent(), hasTelemetryConsent()
 *   - setTelemetryConsent(granted), subscribeTelemetryConsent(listener)
 *   - syncTelemetryConsentFromStorage()
 *
 * DEPENDENCIES:
 *   - ../../types/analytics (AnalyticsConsentState, ANALYTICS_CONSENT_CACHE_KEY)
 *
 * DATA FLOW:
 *   Input: user opt-in/opt-out actions or persisted localStorage value
 *   Output: normalized AnalyticsConsentState and subscriber notifications
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created shared consent store to synchronize public banner,
 *     GA4 script loading, browser Sentry activation, and TenantSettingsPage.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of third-party SDK imports.
 *   - Never treat 'unknown' as granted; only 'granted' unlocks telemetry.
 * ============================================================
 */

import {
  ANALYTICS_CONSENT_CACHE_KEY,
  type AnalyticsConsentState,
} from '../../types/analytics';

export type TelemetryConsentListener = (state: AnalyticsConsentState) => void;

let currentConsent: AnalyticsConsentState = 'unknown';
const listeners = new Set<TelemetryConsentListener>();
let storageListenerAttached = false;

/** Read a persisted consent state from localStorage without ever throwing. */
export function readPersistedTelemetryConsent(): AnalyticsConsentState {
  try {
    if (typeof localStorage === 'undefined') return 'unknown';
    const stored = localStorage.getItem(ANALYTICS_CONSENT_CACHE_KEY);
    if (stored === 'granted' || stored === 'denied') return stored;
  } catch {
    // Storage denial must never break product flows.
  }
  return 'unknown';
}

/** Persist the consent choice across sessions (best-effort). */
function persistTelemetryConsent(state: AnalyticsConsentState): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (state === 'unknown') {
      localStorage.removeItem(ANALYTICS_CONSENT_CACHE_KEY);
    } else {
      localStorage.setItem(ANALYTICS_CONSENT_CACHE_KEY, state);
    }
  } catch {
    // Storage denial must never break product flows.
  }
}

function notifyListeners(state: AnalyticsConsentState): void {
  for (const listener of listeners) {
    try {
      listener(state);
    } catch {
      // Telemetry consent subscribers must never break UI or product flows.
    }
  }
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === 'undefined') return;
  if (typeof window.addEventListener !== 'function') return;
  storageListenerAttached = true;
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key !== ANALYTICS_CONSENT_CACHE_KEY) return;
    const next: AnalyticsConsentState =
      event.newValue === 'granted' || event.newValue === 'denied'
        ? event.newValue
        : 'unknown';
    if (next !== currentConsent) {
      currentConsent = next;
      notifyListeners(currentConsent);
    }
  });
}

/**
 * Re-read consent state from localStorage (used during bootstrap or test resets).
 */
export function syncTelemetryConsentFromStorage(): AnalyticsConsentState {
  currentConsent = readPersistedTelemetryConsent();
  return currentConsent;
}

/**
 * Return the current consent state, lazily hydrating from localStorage if 'unknown'.
 */
export function getTelemetryConsent(): AnalyticsConsentState {
  if (currentConsent === 'unknown') {
    currentConsent = readPersistedTelemetryConsent();
  }
  return currentConsent;
}

/**
 * True only when the user has explicitly granted optional telemetry consent.
 */
export function hasTelemetryConsent(): boolean {
  return getTelemetryConsent() === 'granted';
}

/**
 * Update telemetry consent, persist to localStorage, and notify all subscribers.
 */
export function setTelemetryConsent(granted: boolean): AnalyticsConsentState {
  const next: AnalyticsConsentState = granted ? 'granted' : 'denied';
  currentConsent = next;
  persistTelemetryConsent(next);
  notifyListeners(next);
  return next;
}

/**
 * Subscribe to telemetry consent changes. Returns an unsubscribe function.
 */
export function subscribeTelemetryConsent(
  listener: TelemetryConsentListener
): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
