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
 *
 * DATA FLOW:
 *   Input:
 *     Server exceptions, Express unhandled route errors, system signals
 *   Output:
 *     Redacted, POPIA-compliant error payloads transmitted to Sentry
 *
 * CHANGE NOTES:
 *   - 2026-11-01: Initial implementation for Express 5 runtime
 *
 * AI AGENT NOTES:
 *   - Never transmit raw database credentials, Firebase service account keys, or tenant PII
 * ============================================================
 */
import * as Sentry from '@sentry/node';
import type { Express } from 'express';

export const CAPEWISE_SENTRY_DSN =
  'https://de907156776ed0ba6a41b863d99621be@o4508454922092544.ingest.us.sentry.io/4512355649060864';

const SECRET_PATTERNS = [
  /AIzaSy[A-Za-z0-9-_]{35}/g,
  /sk-[a-zA-Z0-9]{20,}/g,
  /Bearer\s+[A-Za-z0-9-_.]+/gi,
  /(key|secret|token|password)\s*[:=]\s*['"][a-zA-Z0-9-_]+['"]/gi,
  /(owner|holder|contact_name)\s*[:=]\s*["'][^"']+["']/gi,
  /postgres:\/\/[^@]+@/gi,
];

export function scrubServerText(input: string): string {
  let result = input;
  // SA ID numbers
  result = result.replace(/\b\d{13}\b/g, '[REDACTED_ID]');
  // Emails
  result = result.replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    '[REDACTED_EMAIL]'
  );
  // Phone numbers
  result = result.replace(/(?:\+27|0)\d{9}/g, '[REDACTED_PHONE]');
  // Secrets and DB credentials
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, '[REDACTED_SECRET]');
  }
  return result;
}

export function serverBeforeSendScrubber(
  event: Sentry.ErrorEvent,
  _hint?: Sentry.EventHint
): Sentry.ErrorEvent | null {
  if (event.message) {
    event.message = scrubServerText(event.message);
  }

  if (event.exception?.values) {
    for (const val of event.exception.values) {
      if (val.value) {
        val.value = scrubServerText(val.value);
      }
    }
  }

  if (event.breadcrumbs) {
    for (const crumb of event.breadcrumbs) {
      if (crumb.message) {
        crumb.message = scrubServerText(crumb.message);
      }
      if (crumb.data && typeof crumb.data === 'object') {
        for (const [key, val] of Object.entries(crumb.data)) {
          if (typeof val === 'string') {
            (crumb.data as Record<string, unknown>)[key] = scrubServerText(val);
          }
        }
      }
    }
  }

  if (event.user) {
    delete event.user.ip_address;
    delete event.user.email;
    delete event.user.username;
    if (event.user.id !== undefined && event.user.id !== null) {
      event.user.id = String(event.user.id).slice(0, 8);
    }
  }

  return event;
}

/**
 * Initialize Sentry on the Node/Express server.
 */
export function initServerSentry(): void {
  const dsn =
    process.env.SENTRY_DSN ||
    process.env.VITE_SENTRY_DSN ||
    CAPEWISE_SENTRY_DSN;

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
