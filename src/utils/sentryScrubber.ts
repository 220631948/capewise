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
 *   - Truncate geographic coordinates to 2 decimal places (POPIA spatial privacy)
 *   - Scrub free-text strings for POPIA identifiers and secrets
 *   - Recursively traverse and sanitize Sentry event message, exception values,
 *     breadcrumbs, user context, request, extra, contexts, and tags in place
 *
 * ARCHITECTURE ROLE:
 *   Pure observability utility under src/utils/ with zero third-party imports,
 *   safe for both browser and Node/Express bundles.
 *
 * KEY ELEMENTS:
 *   - ScrubbableSentryEvent, ScrubbableSentryExceptionValue,
 *     ScrubbableSentryBreadcrumb, ScrubbableSentryUser, ScrubbableSentryRequest
 *   - BASE_SECRET_PATTERNS, POSTGRES_SECRET_PATTERN, REDACTED_SECRET_TOKEN
 *   - SentryTextScrubOptions
 *   - truncateCoordinates (exported), scrubSentryText (exported),
 *     scrubSentryBreadcrumb (exported), scrubSentryEvent (exported)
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
 *   - 2026-12-28: Extended scrubSentryEvent to recursively scrub event.request,
 *     event.extra, event.contexts, and event.tags, added scrubSentryBreadcrumb,
 *     and wired truncateCoordinates into the pure shared scrubber.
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
  ip_address?: string;
  email?: string;
  username?: string;
}

export interface ScrubbableSentryRequest {
  url?: string;
  method?: string;
  query_string?: unknown;
  headers?: Record<string, unknown>;
  cookies?: unknown;
  data?: unknown;
  env?: Record<string, unknown>;
}

export interface ScrubbableSentryEvent {
  message?: string;
  exception?: {
    values?: ScrubbableSentryExceptionValue[];
  };
  breadcrumbs?: ScrubbableSentryBreadcrumb[];
  user?: ScrubbableSentryUser;
  request?: ScrubbableSentryRequest;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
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

const SENSITIVE_KEY_PATTERN = /^(authorization|cookie|set-cookie|x-api-key|x-auth-token)$/i;
const COORD_SCALAR_KEY_PATTERN = /^(lat|latitude|lng|lon|longitude)$/i;
const BBOX_KEY_PATTERN = /^(bbox|bounds|querybbox|viewport|extent)$/i;
const COORD_PAIR_STRING_PATTERN = /(-?\d{1,3}\.\d{3,})(\s*,\s*)(-?\d{1,3}\.\d{3,})/g;
const COORD_QUERY_PARAM_PATTERN = /\b(lat|latitude|lng|lon|longitude)=([-+]?\d{1,3}\.\d{3,})/gi;

export interface SentryTextScrubOptions {
  popia: PopiaScrubOptions;
  extraSecretPatterns?: readonly RegExp[];
}

/**
 * Truncate coordinate array [lng, lat] (or [lat, lng]) to 2 decimal places
 * to hide exact properties while preserving regional spatial context.
 */
export function truncateCoordinates(coords: [number, number]): [number, number] {
  return [
    Math.round(coords[0] * 100) / 100,
    Math.round(coords[1] * 100) / 100,
  ];
}

function isGeographicCoordinatePair(value: unknown): value is [number, number] {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [a, b] = value;
  if (typeof a !== 'number' || typeof b !== 'number') return false;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return (
    (Math.abs(a) <= 180 && Math.abs(b) <= 90) ||
    (Math.abs(a) <= 90 && Math.abs(b) <= 180)
  );
}

function truncateCoordinatesInString(input: string): string {
  let result = input.replace(
    COORD_PAIR_STRING_PATTERN,
    (match, rawA: string, sep: string, rawB: string) => {
      const a = Number(rawA);
      const b = Number(rawB);
      if (!isGeographicCoordinatePair([a, b])) return match;
      const [ta, tb] = truncateCoordinates([a, b]);
      return `${ta}${sep}${tb}`;
    }
  );
  result = result.replace(
    COORD_QUERY_PARAM_PATTERN,
    (match, key: string, rawVal: string) => {
      const n = Number(rawVal);
      if (!Number.isFinite(n)) return match;
      const maxAbs = key.toLowerCase().startsWith('lat') ? 90 : 180;
      if (Math.abs(n) > maxAbs) return match;
      return `${key}=${Math.round(n * 100) / 100}`;
    }
  );
  return result;
}

function scrubStringValue(
  input: string,
  scrubTextFn: (input: string) => string
): string {
  return truncateCoordinatesInString(scrubTextFn(input));
}

function scrubSentryValue(
  value: unknown,
  scrubTextFn: (input: string) => string,
  seen: WeakSet<object>,
  keyHint?: string
): unknown {
  if (typeof value === 'string') {
    if (keyHint && SENSITIVE_KEY_PATTERN.test(keyHint)) {
      return REDACTED_SECRET_TOKEN;
    }
    return scrubStringValue(value, scrubTextFn);
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    if (keyHint && COORD_SCALAR_KEY_PATTERN.test(keyHint)) {
      const maxAbs = keyHint.toLowerCase().startsWith('lat') ? 90 : 180;
      if (Math.abs(value) <= maxAbs) {
        return Math.round(value * 100) / 100;
      }
    }
    return value;
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) return value;
    seen.add(value);

    if (isGeographicCoordinatePair(value)) {
      const [a, b] = truncateCoordinates([value[0], value[1]]);
      value[0] = a;
      value[1] = b;
      return value;
    }

    if (
      keyHint &&
      BBOX_KEY_PATTERN.test(keyHint) &&
      value.length === 4 &&
      value.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
      isGeographicCoordinatePair([value[0], value[1]]) &&
      isGeographicCoordinatePair([value[2], value[3]])
    ) {
      const [minX, minY] = truncateCoordinates([value[0], value[1]]);
      const [maxX, maxY] = truncateCoordinates([value[2], value[3]]);
      value[0] = minX;
      value[1] = minY;
      value[2] = maxX;
      value[3] = maxY;
      return value;
    }

    for (let i = 0; i < value.length; i += 1) {
      value[i] = scrubSentryValue(value[i], scrubTextFn, seen);
    }
    return value;
  }

  if (value !== null && typeof value === 'object') {
    if (seen.has(value)) return value;
    seen.add(value);

    const record = value as Record<string, unknown>;
    for (const [k, v] of Object.entries(record)) {
      if (k.toLowerCase() === 'cookies') {
        if (typeof v === 'string') {
          record[k] = REDACTED_SECRET_TOKEN;
        } else if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
          const cookieRecord = v as Record<string, unknown>;
          for (const ck of Object.keys(cookieRecord)) {
            cookieRecord[ck] = REDACTED_SECRET_TOKEN;
          }
        }
        continue;
      }
      record[k] = scrubSentryValue(v, scrubTextFn, seen, k);
    }
    return record;
  }

  return value;
}

/**
 * Scrub sensitive text, nested data, and exact coordinates from a Sentry breadcrumb in place.
 */
export function scrubSentryBreadcrumb<T extends ScrubbableSentryBreadcrumb>(
  breadcrumb: T,
  scrubTextFn: (input: string) => string
): T {
  if (breadcrumb.message) {
    breadcrumb.message = scrubStringValue(breadcrumb.message, scrubTextFn);
  }
  if (breadcrumb.data && typeof breadcrumb.data === 'object') {
    scrubSentryValue(breadcrumb.data, scrubTextFn, new WeakSet<object>());
  }
  return breadcrumb;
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
    event.message = scrubStringValue(event.message, scrubTextFn);
  }

  // Scrub exception values and stack frames
  if (event.exception?.values) {
    for (const val of event.exception.values) {
      if (val.value) {
        val.value = scrubStringValue(val.value, scrubTextFn);
      }
    }
  }

  // Scrub breadcrumbs
  if (event.breadcrumbs) {
    for (const crumb of event.breadcrumbs) {
      scrubSentryBreadcrumb(crumb, scrubTextFn);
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

  const seen = new WeakSet<object>();

  if (event.request && typeof event.request === 'object') {
    scrubSentryValue(event.request, scrubTextFn, seen);
  }

  if (event.extra && typeof event.extra === 'object') {
    scrubSentryValue(event.extra, scrubTextFn, seen);
  }

  if (event.contexts && typeof event.contexts === 'object') {
    scrubSentryValue(event.contexts, scrubTextFn, seen);
  }

  if (event.tags && typeof event.tags === 'object') {
    scrubSentryValue(event.tags, scrubTextFn, seen);
  }

  return event;
}
