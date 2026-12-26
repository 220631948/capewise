/**
 * ============================================================
 * FILE: src/server/sentry.ts
 * PURPOSE:
 *   Server-side Sentry error monitoring and performance tracing for
 *   CapeWise's Express 5 server runtime.
 *
 * RESPONSIBILITIES:
 *   - Initialize @sentry/node with DSN and environment
 *   - Enforce POPIA and privacy scrubbing on backend error events
 *   - Install Express error handling middleware on the app
 *   - Export error capture and transaction tracking utilities
 *
 * ARCHITECTURE ROLE:
 *   Server observability module under src/server/ imported by server.ts.
 *
 * KEY ELEMENTS:
 *   - initServerSentry: Sentry.init() wrapper
 *   - setupServerErrorHandler: mounts Sentry.setupExpressErrorHandler(app)
 *   - serverBeforeSendScrubber: scrubs API keys, bearer tokens, erf owner names,
 *     and database credentials before sending to Sentry
 *
 * DEPENDENCIES:
 *   - @sentry/node
 *   - express
 *   - ../utils/popiaScrubber (SERVER_POPIA_PROFILE)
 *   - ../utils/sentryScrubber (POSTGRES_SECRET_PATTERN, scrubSentryText, scrubSentryEvent)
 *
 * DATA FLOW:
 *   Input:
 *     Server exceptions, Express unhandled route errors, system signals
 *   Output:
 *     Redacted, POPIA-compliant error payloads transmitted to Sentry
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Delegated scrubServerText and serverBeforeSendScrubber to
 *     pure shared modules src/utils/popiaScrubber.ts and src/utils/sentryScrubber.ts.
 *   - 2026-11-01: Initial implementation for Express 5 runtime
 *
 * AI AGENT NOTES:
 *   - Never transmit raw database credentials, Firebase service account keys, or tenant PII
 * ============================================================
 */
import * as Sentry from '@sentry/node';
import type { Express } from 'express';
import { SERVER_POPIA_PROFILE } from '../utils/popiaScrubber';
import {
  POSTGRES_SECRET_PATTERN,
  scrubSentryEvent,
  scrubSentryText,
} from '../utils/sentryScrubber';

const SERVER_EXTRA_SECRET_PATTERNS = [POSTGRES_SECRET_PATTERN];

export function scrubServerText(input: string): string {
  return scrubSentryText(input, {
    popia: SERVER_POPIA_PROFILE,
    extraSecretPatterns: SERVER_EXTRA_SECRET_PATTERNS,
  });
}

export function serverBeforeSendScrubber(
  event: Sentry.ErrorEvent,
  _hint?: Sentry.EventHint
): Sentry.ErrorEvent | null {
  return scrubSentryEvent(event, scrubServerText);
}

/**
 * Initialize Sentry on the Node/Express server.
 */
export function initServerSentry(): void {
  const dsn =
    process.env.SENTRY_DSN ||
    process.env.VITE_SENTRY_DSN;

  if (!dsn) {
    console.warn('[ServerSentry] No DSN provided, server telemetry disabled');
    return;
  }

  const isProd = process.env.NODE_ENV === 'production';
  const environment = process.env.NODE_ENV || 'development';

  Sentry.init({
    dsn,
    environment,
    release: 'capewise@1.0.0',
    tracesSampleRate: isProd ? 0.1 : 1.0,
    beforeSend: serverBeforeSendScrubber,
  });
}

/**
 * Mount Sentry error handler on the Express application.
 * Must be registered AFTER all route handlers and BEFORE any custom error middleware.
 */
export function setupServerErrorHandler(app: Express): void {
  Sentry.setupExpressErrorHandler(app);
}

export const captureServerException = Sentry.captureException;
export const captureServerMessage = Sentry.captureMessage;

export default Sentry;
