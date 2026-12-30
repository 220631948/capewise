/**
 * ============================================================
 * FILE: src/utils/sentryScrubber.ts
 * PURPOSE:
 *   Pure, zero-dependency Sentry text and event scrubbing utility shared
 *   between client Sentry (src/lib/sentry.ts) and server Sentry
 *   (src/server/sentry.ts). Composes src/utils/popiaScrubber.ts with shared
 *   secret regexes and structural Sentry event traversal.
 *
 * RESPONSIBILITIES:
 *   - Define structural Sentry event interfaces without importing Sentry SDKs
 *   - Maintain the shared secret redaction patterns and optional Postgres pattern
 *   - Scrub free-text strings for POPIA identifiers and secrets
 *   - Traverse and sanitize Sentry event message, exception values, breadcrumbs,
 *     and user context in place
 *
 * ARCHITECTURE ROLE:
 *   Pure observability utility under src/utils/ with zero third-party imports,
 *   safe for both browser and Node/Express bundles.
 *
 * KEY ELEMENTS:
 *   - ScrubbableSentryEvent, ScrubbableSentryExceptionValue,
 *     ScrubbableSentryBreadcrumb, ScrubbableSentryUser
 *   - BASE_SECRET_PATTERNS, POSTGRES_SECRET_PATTERN, REDACTED_SECRET_TOKEN
 *   - SentryTextScrubOptions
 *   - scrubSentryText (exported), scrubSentryEvent (exported)
 *
 * DEPENDENCIES:
 *   - ./popiaScrubber (scrubPopiaText, PopiaScrubOptions)
 *
 * DATA FLOW:
 *   Input:
 *     Raw text or Sentry-shaped error event object + scrubbing options/fn
 *   Output:
 *     Redacted text or sanitized Sentry-shaped error event object
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted shared secret patterns and beforeSend event
 *     traversal from src/lib/sentry.ts and src/server/sentry.ts.
 *
 * AI AGENT NOTES:
 *   - Never import clsx, tailwind-merge, @sentry/react, or @sentry/node here.
 *   - Preserve exact field mutation order in scrubSentryEvent.
 * ============================================================
 */
import { type PopiaScrubOptions, scrubPopiaText } from './popiaScrubber';

export interface ScrubbableSentryExceptionValue {
  value?: string;
}

export interface ScrubbableSentryBreadcrumb {
  message?: string;
  data?: Record<string, unknown>;
}

export interface ScrubbableSentryUser {
  id?: string | number | null;
  ip_address?: string | null;
  email?: string;
  username?: string;
}

export interface ScrubbableSentryEvent {
  message?: string;
  exception?: {
    values?: ScrubbableSentryExceptionValue[];
  };
  breadcrumbs?: ScrubbableSentryBreadcrumb[];
  user?: ScrubbableSentryUser;
}

export const REDACTED_SECRET_TOKEN = '[REDACTED_SECRET]';

export const BASE_SECRET_PATTERNS: readonly RegExp[] = [
  /AIzaSy[A-Za-z0-9-_]{35}/g,
  /sk-[a-zA-Z0-9]{20,}/g,
  /Bearer\s+[A-Za-z0-9-_.]+/gi,
  /(key|secret|token|password)\s*[:=]\s*['"][a-zA-Z0-9-_]+['"]/gi,
  /(owner|holder|contact_name)\s*[:=]\s*["'][^"']+["']/gi,
];

export const POSTGRES_SECRET_PATTERN = /postgres:\/\/[^@]+@/gi;

export interface SentryTextScrubOptions {
  popia: PopiaScrubOptions;
  extraSecretPatterns?: readonly RegExp[];
}

/**
 * Sanitize text against POPIA identifiers, shared secret patterns, and any
 * runtime-specific extra secret patterns.
 */
export function scrubSentryText(
  input: string,
  options: SentryTextScrubOptions
): string {
  let result = scrubPopiaText(input, options.popia);
  for (const pattern of BASE_SECRET_PATTERNS) {
    result = result.replace(pattern, REDACTED_SECRET_TOKEN);
  }
  if (options.extraSecretPatterns) {
    for (const pattern of options.extraSecretPatterns) {
      result = result.replace(pattern, REDACTED_SECRET_TOKEN);
    }
  }
  return result;
}

/**
 * Scrub sensitive text and user PII from a Sentry-shaped error event in place.
 */
export function scrubSentryEvent<T extends ScrubbableSentryEvent>(
  event: T,
  scrubTextFn: (input: string) => string
): T {
  if (event.message) {
    event.message = scrubTextFn(event.message);
  }

  // Scrub exception values and stack frames
  if (event.exception?.values) {
    for (const val of event.exception.values) {
      if (val.value) {
        val.value = scrubTextFn(val.value);
      }
    }
  }

  // Scrub breadcrumbs
  if (event.breadcrumbs) {
    for (const crumb of event.breadcrumbs) {
      if (crumb.message) {
        crumb.message = scrubTextFn(crumb.message);
      }
      if (crumb.data && typeof crumb.data === 'object') {
        for (const [key, val] of Object.entries(crumb.data)) {
          if (typeof val === 'string') {
            crumb.data[key] = scrubTextFn(val);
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
