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
 *   - ../utils/sentryScrubber (scrubSentryText, scrubSentryEvent)
 *
 * DATA FLOW:
 *   Input:
 *     Unhandled exceptions, React crashes, manual error captures
 *   Output:
 *     Sanitized, anonymized Sentry error and transaction payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Delegated text and event scrubbing to shared pure src/utils/sentryScrubber.ts with client profile.
 *   - 2026-11-07: Gated envelope transmission on localhost/127.0.0.1 or VITE_DISABLE_SENTRY=true to prevent net::ERR_INTERNET_DISCONNECTED in offline sandbox audits.
 *   - 2026-11-01: Initial implementation with POPIA scrubbing and React 19 support
 *
 * AI AGENT NOTES:
 *   - Never log raw API keys, bearer tokens, erf owner names, or full-precision coordinates
 * ============================================================
 */
import * as Sentry from '@sentry/react';
import {
  scrubSentryEvent,
  scrubSentryText,
  type SentryScrubProfile,
} from '../utils/sentryScrubber';

export const CAPEWISE_SENTRY_DSN =
  (typeof process !== 'undefined' && process.env.SENTRY_DSN) ||
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SENTRY_DSN) ||
  '';

const CLIENT_SCRUB_PROFILE: SentryScrubProfile = {
  popia: {
    idToken: '[REDACTED ID]',
    emailPattern: /([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9_-]+)/gi,
    emailToken: '[REDACTED EMAIL]',
    phoneToken: '[REDACTED PHONE]',
  },
};

/**
 * Recursively sanitize text against POPIA identifiers and secret patterns.
 */
export function scrubText(input: string): string {
  return scrubSentryText(input, CLIENT_SCRUB_PROFILE);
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
  return scrubSentryEvent(event, CLIENT_SCRUB_PROFILE);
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
