/**
 * ============================================================
 * FILE: functions/src/sentry.ts
 * PURPOSE:
 *   Cloud Functions Sentry error monitoring and POPIA/secret scrubbing
 *   utility for the standalone `functions/` package.
 *
 * RESPONSIBILITIES:
 *   - Lazily initialize `@sentry/node` using `process.env.SENTRY_DSN`
 *   - Apply POPIA redaction (13-digit SA IDs, emails, SA phone numbers)
 *     matching `src/server/sentry.ts`
 *   - Scrub API keys, Bearer tokens, Postgres credentials, owner names,
 *     and Azure Blob Storage connection strings / SAS signatures
 *   - Expose `captureFunctionsException` and `flushFunctionsSentry`
 *
 * ARCHITECTURE ROLE:
 *   Self-contained observability helper inside `functions/src/`. Does not
 *   import from root `src/` because `functions/` is an independent npm
 *   package built without root `node_modules/`.
 *
 * KEY ELEMENTS:
 *   - scrubFunctionsText
 *   - functionsBeforeSendScrubber
 *   - initFunctionsSentry
 *   - captureFunctionsException
 *   - flushFunctionsSentry
 *
 * DEPENDENCIES:
 *   - @sentry/node
 *
 * DATA FLOW:
 *   Input: Cloud Function exceptions and diagnostic context tags
 *   Output: Redacted, POPIA-compliant Sentry error events
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for Cloud Functions tenant overlay pipeline
 *     and stale-job reaper error reporting.
 *
 * AI AGENT NOTES:
 *   - Never log or transmit AZURE_STORAGE_CONNECTION_STRING, AccountKey,
 *     SAS tokens, Firebase service account keys, or tenant PII.
 * ============================================================
 */
import * as Sentry from '@sentry/node';

export interface FunctionsSentryEnv {
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  NODE_ENV?: string;
  K_REVISION?: string;
  GCLOUD_PROJECT?: string;
}

export interface FunctionsCaptureContext {
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

const SA_ID_PATTERN = /\b\d{13}\b/g;
const SERVER_EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const SA_PHONE_PATTERN = /(?:\+27|0)\d{9}/g;

const REDACTED_SECRET_TOKEN = '[REDACTED_SECRET]';

const SECRET_PATTERNS: readonly RegExp[] = [
  /AIzaSy[A-Za-z0-9-_]{35}/g,
  /sk-[a-zA-Z0-9]{20,}/g,
  /Bearer\s+[A-Za-z0-9-_.]+/gi,
  /(key|secret|token|password)\s*[:=]\s*['"][a-zA-Z0-9-_]+['"]/gi,
  /(owner|holder|contact_name)\s*[:=]\s*["'][^"']+["']/gi,
  /postgres:\/\/[^@]+@/gi,
  /AccountKey=[^;\s"']+/gi,
  /SharedAccessSignature=[^;\s"']+/gi,
  /([?&](?:sig|sv|se|sp|st)=)[^&\s"']+/gi,
];

let initialized = false;
let enabled = false;

/**
 * Redact POPIA identifiers (13-digit SA IDs, emails, SA phone numbers) and
 * secrets (API keys, Bearer tokens, Postgres creds, Azure connection keys/SAS).
 */
export function scrubFunctionsText(input: string): string {
  let result = input;
  result = result.replace(SA_ID_PATTERN, '[REDACTED_ID]');
  result = result.replace(SERVER_EMAIL_PATTERN, '[REDACTED_EMAIL]');
  result = result.replace(SA_PHONE_PATTERN, '[REDACTED_PHONE]');
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, REDACTED_SECRET_TOKEN);
  }
  return result;
}

/**
 * Sentry `beforeSend` scrubber matching `src/server/sentry.ts` POPIA and
 * secret-stripping rules.
 */
export function functionsBeforeSendScrubber(
  event: Sentry.ErrorEvent,
  _hint?: Sentry.EventHint,
): Sentry.ErrorEvent | null {
  if (event.message) {
    event.message = scrubFunctionsText(event.message);
  }

  if (event.exception?.values) {
    for (const val of event.exception.values) {
      if (val.value) {
        val.value = scrubFunctionsText(val.value);
      }
    }
  }

  if (event.breadcrumbs) {
    for (const crumb of event.breadcrumbs) {
      if (crumb.message) {
        crumb.message = scrubFunctionsText(crumb.message);
      }
      if (crumb.data && typeof crumb.data === 'object') {
        for (const [key, val] of Object.entries(crumb.data)) {
          if (typeof val === 'string') {
            crumb.data[key] = scrubFunctionsText(val);
          }
        }
      }
    }
  }

  if (event.extra && typeof event.extra === 'object') {
    for (const [key, val] of Object.entries(event.extra)) {
      if (typeof val === 'string') {
        event.extra[key] = scrubFunctionsText(val);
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
 * Lazily initialize `@sentry/node` for Cloud Functions when SENTRY_DSN is set.
 */
export function initFunctionsSentry(env: FunctionsSentryEnv = process.env): boolean {
  if (initialized) {
    return enabled;
  }
  initialized = true;

  const dsn = (env.SENTRY_DSN || '').trim();
  if (!dsn) {
    enabled = false;
    return false;
  }

  const environment = (env.SENTRY_ENVIRONMENT || env.NODE_ENV || 'production').trim();
  const release = (env.SENTRY_RELEASE || env.K_REVISION || 'capewise-functions@dev').trim();

  Sentry.init({
    dsn,
    environment,
    release,
    tracesSampleRate: environment === 'production' ? 0.1 : 1.0,
    beforeSend: functionsBeforeSendScrubber,
  });

  enabled = true;
  return true;
}

/**
 * Capture an exception with POPIA/secret scrubbing applied to error messages
 * and extra context.
 */
export function captureFunctionsException(
  err: unknown,
  context?: FunctionsCaptureContext,
): void {
  if (!initFunctionsSentry()) {
    return;
  }

  const normalizedError =
    err instanceof Error
      ? new Error(scrubFunctionsText(err.message))
      : new Error(scrubFunctionsText(String(err)));
  if (err instanceof Error && err.name) {
    normalizedError.name = err.name;
  }

  Sentry.withScope((scope) => {
    if (context?.tags) {
      for (const [key, value] of Object.entries(context.tags)) {
        scope.setTag(key, scrubFunctionsText(value));
      }
    }
    if (context?.extra) {
      for (const [key, value] of Object.entries(context.extra)) {
        scope.setExtra(
          key,
          typeof value === 'string' ? scrubFunctionsText(value) : value,
        );
      }
    }
    Sentry.captureException(normalizedError);
  });
}

/**
 * Flush pending Sentry events before a Cloud Function invocation exits.
 */
export async function flushFunctionsSentry(timeoutMs = 2000): Promise<boolean> {
  if (!enabled) {
    return true;
  }
  try {
    return await Sentry.flush(timeoutMs);
  } catch {
    return false;
  }
}
