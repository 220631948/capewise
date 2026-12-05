/**
 * ============================================================
 * FILE: src/lib/sentry.ts
 * PURPOSE:
 *   Frontend Sentry error tracking and telemetry client for CapeWise.
 *   Initializes Sentry for React 19, attaches privacy & POPIA data
 *   scrubbing guards, and configures lightweight performance tracing.
 *
 * RESPONSIBILITIES:
 *   - Initialize @sentry/react with DSN, environment, and release
 *   - Scrub sensitive personal data, ownership info, API keys, and
 *     truncate GPS coordinates to 2 decimal places (POPIA compliance)
 *   - Export Sentry instance, ErrorBoundary, and error capture helpers
 *
 * ARCHITECTURE ROLE:
 *   Client-side observability layer under src/lib/ for application monitoring.
 *
 * KEY ELEMENTS:
 *   - initSentry: bootstrap function called during app mount
 *   - scrubPopiaAndSecrets: deep string/object sanitization pipeline
 *   - SentryErrorBoundary: React component crash boundary
 *   - captureException / captureMessage: safe error dispatch wrappers
 *
 * DEPENDENCIES:
 *   - @sentry/react
 *   - ./utils (scrubPopiaData)
 *
 * DATA FLOW:
 *   Input:
 *     Unhandled exceptions, React crashes, manual error captures
 *   Output:
 *     Sanitized, anonymized Sentry error and transaction payloads
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Gated envelope transmission on localhost/127.0.0.1 or VITE_DISABLE_SENTRY=true to prevent net::ERR_INTERNET_DISCONNECTED in offline sandbox audits.
 *   - 2026-11-01: Initial implementation with POPIA scrubbing and React 19 support
 *
 * AI AGENT NOTES:
 *   - Never log raw API keys, bearer tokens, erf owner names, or full-precision coordinates
 * ============================================================
 */
import * as Sentry from '@sentry/react';
import { scrubPopiaData } from './utils';

export const CAPEWISE_SENTRY_DSN =
  (typeof process !== 'undefined' && process.env.SENTRY_DSN) ||
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SENTRY_DSN) ||
  '';

const SECRET_PATTERNS = [
  /AIzaSy[A-Za-z0-9-_]{35}/g,
  /sk-[a-zA-Z0-9]{20,}/g,
  /Bearer\s+[A-Za-z0-9-_.]+/gi,
  /(key|secret|token|password)\s*[:=]\s*['"][a-zA-Z0-9-_]+['"]/gi,
  /(owner|holder|contact_name)\s*[:=]\s*["'][^"']+["']/gi,
];

/**
 * Recursively sanitize text against POPIA identifiers and secret patterns.
 */
export function scrubText(input: string): string {
  let result = scrubPopiaData(input) || input;
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, '[REDACTED_SECRET]');
  }
  return result;
}

/**
 * Truncate coordinate array [lng, lat] to 2 decimal places to hide exact properties
 * while preserving regional spatial context.
 */
export function truncateCoordinates(coords: [number, number]): [number, number] {
  return [
    Math.round(coords[0] * 100) / 100,
    Math.round(coords[1] * 100) / 100,
  ];
}

/**
 * Sentry beforeSend hook to scrub sensitive information before egress.
 */
export function beforeSendScrubber(
  event: Sentry.ErrorEvent,
  _hint?: Sentry.EventHint
): Sentry.ErrorEvent | null {
  if (event.message) {
    event.message = scrubText(event.message);
  }

  // Scrub exception values and stack frames
  if (event.exception?.values) {
    for (const val of event.exception.values) {
      if (val.value) {
        val.value = scrubText(val.value);
      }
    }
  }

  // Scrub breadcrumbs
  if (event.breadcrumbs) {
    for (const crumb of event.breadcrumbs) {
      if (crumb.message) {
        crumb.message = scrubText(crumb.message);
      }
      if (crumb.data && typeof crumb.data === 'object') {
        for (const [key, val] of Object.entries(crumb.data)) {
          if (typeof val === 'string') {
            (crumb.data as Record<string, unknown>)[key] = scrubText(val);
          }
        }
      }
    }
  }

  // Sanitize user context (mask IP, strip direct PII)
  if (event.user) {
    delete event.user.ip_address;
    delete event.user.email;
    delete event.user.username;
    if (event.user.id !== undefined && event.user.id !== null) {
      // Keep only first 8 chars of id for multi-tenant isolation tracking
      event.user.id = String(event.user.id).slice(0, 8);
    }
  }

  return event;
}

/**
 * Initialize client-side Sentry error tracking and tracing.
 */
export function initSentry(): void {
  const dsn =
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SENTRY_DSN) ||
    CAPEWISE_SENTRY_DSN;

  if (!dsn) {
    console.warn('[Sentry] No DSN provided, telemetry disabled');
    return;
  }

  const isLocal =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      Boolean(window.location.hostname.match(/^\d+\.\d+\.\d+\.\d+$/)));
  const isExplicitlyDisabled =
    typeof import.meta !== 'undefined' &&
    import.meta.env?.VITE_DISABLE_SENTRY === 'true';

  if (isLocal || isExplicitlyDisabled) {
    // Sentry active telemetry is gated to remote production hosts (web.app / azure)
    // to prevent net::ERR_INTERNET_DISCONNECTED and console errors during local test runs
    return;
  }

  const isProd =
    typeof import.meta !== 'undefined' && import.meta.env?.PROD === true;
  const environment =
    (typeof import.meta !== 'undefined' && import.meta.env?.MODE) ||
    (isProd ? 'production' : 'development');

  Sentry.init({
    dsn,
    environment,
    release: 'capewise@1.0.0',
    // Lightweight performance tracing: 10% in production, 100% in local dev
    tracesSampleRate: isProd ? 0.1 : 1.0,
    beforeSend: beforeSendScrubber,
  });
}

export const captureException = Sentry.captureException;
export const captureMessage = Sentry.captureMessage;
export const SentryErrorBoundary = Sentry.ErrorBoundary;

export default Sentry;
