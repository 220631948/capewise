/**
 * ============================================================
 * FILE: src/utils/sentryScrubber.ts
 * PURPOSE:
 *   Pure, zero-dependency Sentry POPIA and secret redaction pipeline
 *   shared by both client (src/lib/sentry.ts) and server
 *   (src/server/sentry.ts) runtimes with explicit runtime profiles.
 *
 * RESPONSIBILITIES:
 *   - Centralize shared secret redaction regexes (API keys, bearer tokens,
 *     inline credentials, owner/holder contact names)
 *   - Scrub text using caller-supplied POPIA tokens/email regex and optional
 *     runtime-specific secret patterns
 *   - Traverse and redact Sentry error events (message, exception values,
 *     breadcrumbs, and user context) without SDK or UI dependencies
 *
 * ARCHITECTURE ROLE:
 *   Framework-free shared utility under src/utils/ keeping browser and Node
 *   Sentry bundles isolated while eliminating duplicated scrubbing logic.
 *
 * KEY ELEMENTS:
 *   - BASE_SECRET_PATTERNS: five shared secret redaction patterns
 *   - scrubSentryText: parameterized POPIA + secret string scrubber
 *   - scrubSentryEvent: parameterized structural Sentry event scrubber
 *   - ScrubbableSentryEvent / SentryScrubProfile: structural TypeScript types
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript, zero third-party or framework imports)
 *
 * DATA FLOW:
 *   Input:
 *     Raw text or Sentry ErrorEvent + explicit SentryScrubProfile
 *   Output:
 *     POPIA- and secret-redacted text or mutated event
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted shared pure Sentry scrubber from src/lib/sentry.ts
 *     and src/server/sentry.ts with explicit runtime profiles.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly zero-dependency: never import clsx,
 *     tailwind-merge, @sentry/react, or @sentry/node here.
 * ============================================================
 */

export const SA_ID_PATTERN = /\b\d{13}\b/g;
export const SA_PHONE_PATTERN = /(?:\+27|0)\d{9}/g;
export const DEFAULT_SECRET_TOKEN = '[REDACTED_SECRET]';

export const BASE_SECRET_PATTERNS: readonly RegExp[] = [
  /AIzaSy[A-Za-z0-9-_]{35}/g,
  /sk-[a-zA-Z0-9]{20,}/g,
  /Bearer\s+[A-Za-z0-9-_.]+/gi,
  /(key|secret|token|password)\s*[:=]\s*['"][a-zA-Z0-9-_]+['"]/gi,
  /(owner|holder|contact_name)\s*[:=]\s*["'][^"']+["']/gi,
];

export interface SentryPopiaOptions {
  readonly idToken: string;
  readonly emailPattern: RegExp;
  readonly emailToken: string;
  readonly phoneToken: string;
}

export interface SentryScrubProfile {
  readonly popia: SentryPopiaOptions;
  readonly extraSecretPatterns?: readonly RegExp[];
  readonly secretToken?: string;
}

export interface ScrubbableSentryExceptionValue {
  value?: string;
}

export interface ScrubbableSentryBreadcrumb {
  message?: string;
  data?: Record<string, unknown>;
}

export interface ScrubbableSentryUser {
  id?: string | number | null;
  ip_address?: string;
  email?: string;
  username?: string;
  [key: string]: unknown;
}

export interface ScrubbableSentryEvent {
  message?: string;
  exception?: {
    values?: ScrubbableSentryExceptionValue[];
  };
  breadcrumbs?: ScrubbableSentryBreadcrumb[];
  user?: ScrubbableSentryUser;
}

/**
 * Sanitize text against POPIA identifiers (SA IDs, emails, phone numbers)
 * and secret patterns using the supplied runtime profile.
 */
export function scrubSentryText(
  input: string,
  profile: SentryScrubProfile
): string {
  const secretToken = profile.secretToken ?? DEFAULT_SECRET_TOKEN;
  let result = input;

  result = result.replace(SA_ID_PATTERN, profile.popia.idToken);
  result = result.replace(profile.popia.emailPattern, profile.popia.emailToken);
  result = result.replace(SA_PHONE_PATTERN, profile.popia.phoneToken);

  for (const pattern of BASE_SECRET_PATTERNS) {
    result = result.replace(pattern, secretToken);
  }

  if (profile.extraSecretPatterns) {
    for (const pattern of profile.extraSecretPatterns) {
      result = result.replace(pattern, secretToken);
    }
  }

  return result;
}

/**
 * Scrub sensitive POPIA and secret values across a Sentry event's message,
 * exception values, breadcrumbs, and user context in place.
 */
export function scrubSentryEvent<T extends ScrubbableSentryEvent>(
  event: T,
  profile: SentryScrubProfile
): T {
  if (event.message) {
    event.message = scrubSentryText(event.message, profile);
  }

  if (event.exception?.values) {
    for (const val of event.exception.values) {
      if (val.value) {
        val.value = scrubSentryText(val.value, profile);
      }
    }
  }

  if (event.breadcrumbs) {
    for (const crumb of event.breadcrumbs) {
      if (crumb.message) {
        crumb.message = scrubSentryText(crumb.message, profile);
      }
      if (crumb.data && typeof crumb.data === 'object') {
        for (const [key, val] of Object.entries(crumb.data)) {
          if (typeof val === 'string') {
            crumb.data[key] = scrubSentryText(val, profile);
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
