/**
 * ============================================================
 * FILE: src/lib/sentryRuntime.ts
 * PURPOSE:
 *   Deferred async Sentry browser SDK runtime for CapeWise.
 *   Loaded dynamically post-hydration (or on-demand when an error boundary
 *   catches an exception) so @sentry/react is split into vendor-sentry-*.js
 *   and excluded from the critical render path.
 *
 * RESPONSIBILITIES:
 *   - Import @sentry/react in an async-only chunk
 *   - Initialize Sentry.init() idempotently with beforeSendScrubber and
 *     websocket ignore rules
 *   - Invoke caller-supplied onBeforeInit hook immediately prior to
 *     Sentry.init() so temporary pre-hydration listeners detach cleanly
 *     before Sentry's GlobalHandlers attaches
 *   - Export Sentry captureException, captureMessage, ErrorBoundary, and
 *     reactErrorHandler
 *
 * ARCHITECTURE ROLE:
 *   Deferred observability runtime dynamically imported by src/lib/sentry.ts.
 *
 * KEY ELEMENTS:
 *   - initSentryRuntime: idempotent SDK bootstrapper
 *   - isSentryRuntimeInitialized: runtime initialization state check
 *   - captureException, captureMessage, SentryErrorBoundary, reactErrorHandler
 *
 * DEPENDENCIES:
 *   - @sentry/react
 *   - ./sentryConfig (beforeSendScrubber, getClientSentryConfig, ClientSentryEnv)
 *
 * DATA FLOW:
 *   Input:
 *     Optional env/hostname overrides and onBeforeInit handoff callback
 *   Output:
 *     Initialized @sentry/react SDK forwarding scrubbed events
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Split out of src/lib/sentry.ts to keep @sentry/react out
 *     of the eager entry bundle and isolate it into vendor-sentry-*.js.
 *
 * AI AGENT NOTES:
 *   - Never statically import this module from src/main.tsx, src/lib/sentry.ts,
 *     or any error boundary component.
 * ============================================================
 */
import * as Sentry from '@sentry/react';
import {
  beforeSendScrubber,
  getClientSentryConfig,
  type ClientSentryEnv,
} from './sentryConfig';

let initialized = false;

/**
 * Returns true if Sentry.init() has already run in this browser session.
 */
export function isSentryRuntimeInitialized(): boolean {
  return initialized;
}

/**
 * Initialize client-side Sentry error tracking and tracing.
 * Strictly optional and idempotent: no-op when VITE_SENTRY_DSN is unset or
 * disabled on localhost. Invokes `onBeforeInit` synchronously right before
 * `Sentry.init()` so temporary pre-hydration listeners detach without overlap.
 */
export function initSentryRuntime(
  env?: ClientSentryEnv,
  hostname?: string,
  onBeforeInit?: () => void
): boolean {
  const config = getClientSentryConfig(env, hostname);

  if (!config.dsn) {
    console.warn('[Sentry] No DSN provided, telemetry disabled');
    return false;
  }

  if (!config.enabled) {
    // Sentry active telemetry is gated off on localhost by default
    // (opt in locally with VITE_SENTRY_ENABLE_DEV=true) to prevent
    // net::ERR_INTERNET_DISCONNECTED and console noise during local runs.
    return false;
  }

  if (initialized) {
    onBeforeInit?.();
    return true;
  }

  onBeforeInit?.();

  Sentry.init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    // Lightweight performance tracing: 10% in production, 100% in non-prod
    tracesSampleRate: config.tracesSampleRate,
    ignoreErrors: [/websocket/i],
    beforeSend: beforeSendScrubber,
  });

  initialized = true;
  return true;
}

export const captureException = Sentry.captureException;
export const captureMessage = Sentry.captureMessage;
export const SentryErrorBoundary = Sentry.ErrorBoundary;
export const reactErrorHandler = Sentry.reactErrorHandler;

export default Sentry;
