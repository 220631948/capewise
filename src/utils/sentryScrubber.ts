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
 *   - 2026-12-28: Added circular-safe recursive scrubbing for event.request
 *     (including sensitive header/cookie redaction), event.extra, event.contexts,
 *     event.tags, transaction spans, scrubSentryBreadcrumb, and coordinate array
 *     truncation via truncateCoordinates.
 *   - 2026-12-26: Extracted shared secret patterns and beforeSend event
 *     traversal from src/lib/sentry.ts and src/server/sentry.ts.
 *
 * AI AGENT NOTES:
 *   - Never import clsx, tailwind-merge, @sentry/react, or @sentry/node here.
 *   - Preserve exact field mutation order in scrubSentryEvent.
 * ============================================================
 */
import { type PopiaScrubOptions, scrubPopiaText } from './popiaScrubber';

export interface ScrubbableSentryStackFrame {
  vars?: Record<string, unknown>;
}

export interface ScrubbableSentryExceptionValue {
  value?: string;
  stacktrace?: {
    frames?: ScrubbableSentryStackFrame[];
  };
}

export interface ScrubbableSentryBreadcrumb {
  message?: string;
  category?: string;
  data?: Record<string, unknown>;
}

export interface ScrubbableSentryUser {
  id?: string | number | null;
  ip_address?: string;
  email?: string;
  username?: string;
}

export interface ScrubbableSentryRequest {
  url?: string;
  query_string?: string | Record<string, unknown> | [string, string][];
  headers?: Record<string, unknown>;
  cookies?: string | Record<string, unknown>;
  data?: unknown;
  env?: Record<string, unknown>;
}

export interface ScrubbableSentrySpan {
  description?: string;
  op?: string;
  data?: Record<string, unknown>;
  tags?: Record<string, unknown>;
}

export interface ScrubbableSentryEvent {
  message?: string;
  transaction?: string;
  exception?: {
    values?: ScrubbableSentryExceptionValue[];
  };
  breadcrumbs?: ScrubbableSentryBreadcrumb[];
  user?: ScrubbableSentryUser;
  request?: ScrubbableSentryRequest;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  spans?: ScrubbableSentrySpan[];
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

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'x-auth-token',
]);

const COORD_CONTAINER_KEY_RE =
  /(?:coord|center|centroid|point|location|lnglat|latlng|position|geometry|geo|bbox|bounds)/i;
const COORD_SCALAR_KEY_RE = /^(?:lat|lng|lon|latitude|longitude)$/i;

export interface SentryTextScrubOptions {
  popia: PopiaScrubOptions;
  extraSecretPatterns?: readonly RegExp[];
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

function roundCoordinateScalar(value: number): number {
  return Math.round(value * 100) / 100;
}

function isGeoPair(a: number, b: number): boolean {
  return (
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    ((Math.abs(a) <= 180 && Math.abs(b) <= 90) ||
      (Math.abs(a) <= 90 && Math.abs(b) <= 180))
  );
}

function safeAssign(
  target: Record<string, unknown> | unknown[],
  key: string | number,
  value: unknown
): void {
  try {
    (target as Record<string | number, unknown>)[key] = value;
  } catch {
    // Ignore frozen / read-only properties during crash capture.
  }
}

/**
 * Recursively scrub strings, sensitive headers, and coordinate arrays in place,
 * guarding against circular references and non-writable/throwing properties.
 */
function scrubValueInPlace(
  value: unknown,
  scrubTextFn: (input: string) => string,
  seen: WeakSet<object>,
  inCoordContext = false,
  isHeadersObject = false
): unknown {
  try {
    if (typeof value === 'string') {
      return scrubTextFn(value);
    }
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (seen.has(value)) {
      return value;
    }
    seen.add(value);

    if (Array.isArray(value)) {
      if (
        value.length === 2 &&
        typeof value[0] === 'number' &&
        typeof value[1] === 'number' &&
        (inCoordContext || isGeoPair(value[0], value[1]))
      ) {
        const [x, y] = truncateCoordinates([value[0], value[1]]);
        safeAssign(value, 0, x);
        safeAssign(value, 1, y);
        return value;
      }

      if (
        inCoordContext &&
        value.length === 4 &&
        value.every((n) => typeof n === 'number' && Number.isFinite(n))
      ) {
        const [x1, y1] = truncateCoordinates([value[0] as number, value[1] as number]);
        const [x2, y2] = truncateCoordinates([value[2] as number, value[3] as number]);
        safeAssign(value, 0, x1);
        safeAssign(value, 1, y1);
        safeAssign(value, 2, x2);
        safeAssign(value, 3, y2);
        return value;
      }

      for (let i = 0; i < value.length; i += 1) {
        let elem: unknown;
        try {
          elem = value[i];
        } catch {
          continue;
        }
        const scrubbedElem = scrubValueInPlace(elem, scrubTextFn, seen, inCoordContext, false);
        if (scrubbedElem !== elem) {
          safeAssign(value, i, scrubbedElem);
        }
      }
      return value;
    }

    const record = value as Record<string, unknown>;
    let keys: string[];
    try {
      keys = Object.keys(record);
    } catch {
      return value;
    }

    for (const key of keys) {
      let propVal: unknown;
      try {
        propVal = record[key];
      } catch {
        continue;
      }

      if (isHeadersObject && SENSITIVE_HEADER_KEYS.has(key.toLowerCase())) {
        safeAssign(record, key, REDACTED_SECRET_TOKEN);
        continue;
      }

      if (
        typeof propVal === 'number' &&
        Number.isFinite(propVal) &&
        COORD_SCALAR_KEY_RE.test(key)
      ) {
        safeAssign(record, key, roundCoordinateScalar(propVal));
        continue;
      }

      const nextCoordContext = inCoordContext || COORD_CONTAINER_KEY_RE.test(key);
      const nextIsHeaders = key.toLowerCase() === 'headers';
      const scrubbedProp = scrubValueInPlace(
        propVal,
        scrubTextFn,
        seen,
        nextCoordContext,
        nextIsHeaders
      );
      if (scrubbedProp !== propVal) {
        safeAssign(record, key, scrubbedProp);
      }
    }
    return value;
  } catch {
    return value;
  }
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
 * Scrub sensitive text, nested metadata, headers, and coordinates from a Sentry
 * breadcrumb in place. Never throws.
 */
export function scrubSentryBreadcrumb<T extends ScrubbableSentryBreadcrumb>(
  breadcrumb: T,
  scrubTextFn: (input: string) => string,
  seen: WeakSet<object> = new WeakSet<object>()
): T {
  try {
    if (!breadcrumb || typeof breadcrumb !== 'object') {
      return breadcrumb;
    }
    if (typeof breadcrumb.message === 'string') {
      breadcrumb.message = scrubTextFn(breadcrumb.message);
    }
    if (typeof breadcrumb.category === 'string') {
      breadcrumb.category = scrubTextFn(breadcrumb.category);
    }
    if (breadcrumb.data && typeof breadcrumb.data === 'object') {
      scrubValueInPlace(breadcrumb.data, scrubTextFn, seen, false, false);
    }
  } catch {
    // Scrubbing must never throw during breadcrumb capture.
  }
  return breadcrumb;
}

function scrubSentryRequestInPlace(
  request: ScrubbableSentryRequest,
  scrubTextFn: (input: string) => string,
  seen: WeakSet<object>
): void {
  try {
    if (!request || typeof request !== 'object') return;
    if (typeof request.url === 'string') {
      request.url = scrubTextFn(request.url);
    }
    if (typeof request.query_string === 'string') {
      request.query_string = scrubTextFn(request.query_string);
    } else if (request.query_string && typeof request.query_string === 'object') {
      scrubValueInPlace(request.query_string, scrubTextFn, seen, false, false);
    }
    if (request.headers && typeof request.headers === 'object') {
      scrubValueInPlace(request.headers, scrubTextFn, seen, false, true);
    }
    if (request.cookies !== undefined) {
      if (typeof request.cookies === 'string') {
        request.cookies = REDACTED_SECRET_TOKEN;
      } else if (request.cookies && typeof request.cookies === 'object') {
        for (const key of Object.keys(request.cookies)) {
          safeAssign(request.cookies, key, REDACTED_SECRET_TOKEN);
        }
      }
    }
    if (request.data !== undefined) {
      const scrubbedData = scrubValueInPlace(request.data, scrubTextFn, seen, false, false);
      if (scrubbedData !== request.data) {
        request.data = scrubbedData;
      }
    }
    if (request.env && typeof request.env === 'object') {
      scrubValueInPlace(request.env, scrubTextFn, seen, false, false);
    }
  } catch {
    // Scrubbing must never throw during crash capture.
  }
}

/**
 * Scrub sensitive text, nested payloads, request metadata, transaction spans,
 * coordinates, and user PII from a Sentry-shaped error or transaction event in place.
 */
export function scrubSentryEvent<T extends ScrubbableSentryEvent>(
  event: T,
  scrubTextFn: (input: string) => string
): T {
  try {
    if (!event || typeof event !== 'object') {
      return event;
    }

    const seen = new WeakSet<object>();

    if (typeof event.message === 'string') {
      event.message = scrubTextFn(event.message);
    }

    if (typeof event.transaction === 'string') {
      event.transaction = scrubTextFn(event.transaction);
    }

    // Scrub exception values and stack frame locals
    if (event.exception?.values) {
      for (const val of event.exception.values) {
        if (typeof val.value === 'string') {
          val.value = scrubTextFn(val.value);
        }
        if (val.stacktrace?.frames) {
          for (const frame of val.stacktrace.frames) {
            if (frame.vars && typeof frame.vars === 'object') {
              scrubValueInPlace(frame.vars, scrubTextFn, seen, false, false);
            }
          }
        }
      }
    }

    // Scrub breadcrumbs
    if (event.breadcrumbs) {
      for (const crumb of event.breadcrumbs) {
        scrubSentryBreadcrumb(crumb, scrubTextFn, seen);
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

    // Scrub HTTP request metadata (URL, query, headers, cookies, body, env)
    if (event.request && typeof event.request === 'object') {
      scrubSentryRequestInPlace(event.request, scrubTextFn, seen);
    }

    // Recursively scrub extra, contexts, and tags
    if (event.extra && typeof event.extra === 'object') {
      scrubValueInPlace(event.extra, scrubTextFn, seen, false, false);
    }

    if (event.contexts && typeof event.contexts === 'object') {
      scrubValueInPlace(event.contexts, scrubTextFn, seen, false, false);
    }

    if (event.tags && typeof event.tags === 'object') {
      scrubValueInPlace(event.tags, scrubTextFn, seen, false, false);
    }

    // Recursively scrub transaction spans
    if (Array.isArray(event.spans)) {
      for (const span of event.spans) {
        if (!span || typeof span !== 'object') continue;
        if (typeof span.description === 'string') {
          span.description = scrubTextFn(span.description);
        }
        if (typeof span.op === 'string') {
          span.op = scrubTextFn(span.op);
        }
        if (span.data && typeof span.data === 'object') {
          scrubValueInPlace(span.data, scrubTextFn, seen, false, false);
        }
        if (span.tags && typeof span.tags === 'object') {
          scrubValueInPlace(span.tags, scrubTextFn, seen, false, false);
        }
      }
    }
  } catch {
    // Scrubbing must never throw during crash capture.
  }

  return event;
}
