/**
 * ============================================================
 * FILE: src/utils/maplibreErrorClassifier.ts
 * PURPOSE:
 *   Classify MapLibre GL runtime errors into actionable categories
 *   (style, worker, WebGL, corrupt-tile, network, unknown) and report
 *   critical failures to Sentry with deduplication and rate limiting.
 *
 * RESPONSIBILITIES:
 *   - Extract structured messages and metadata from MapLibre error events
 *   - Classify style, worker, WebGL, and corrupt-tile failures as critical
 *   - Keep transient network/404/AjaxError tile warnings non-critical
 *   - Deduplicate repeated errors and enforce a sliding-window rate limit
 *     before forwarding to Sentry via `captureException`
 *
 * ARCHITECTURE ROLE:
 *   Pure utility shared by `useMapResilience` and `MapPage.tsx`'s
 *   `handleViewportError`. Contains zero `maplibre-gl` imports so it
 *   never pulls WebGL or map chunks into eager entry bundles.
 *
 * KEY ELEMENTS:
 *   - MapLibreErrorCategory, MapLibreErrorClassification
 *   - classifyMapLibreError(eventOrError)
 *   - createMapLibreErrorReporter(options)
 *   - reportMapLibreError(surface, eventOrError)
 *
 * DEPENDENCIES:
 *   - @/lib/sentry (captureException)
 *
 * DATA FLOW:
 *   Input:  MapLibre ErrorEvent / Error / unknown error + surface identifier
 *   Output: Structured classification and optional deduplicated Sentry capture
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace console-only MapLibre error handling
 *     with structured classification and rate-limited Sentry reporting.
 * ============================================================
 */

import { captureException } from '@/lib/sentry';

export type MapLibreErrorCategory =
  | 'webgl'
  | 'worker'
  | 'style'
  | 'corrupt-tile'
  | 'network'
  | 'unknown';

export interface MapLibreErrorClassification {
  category: MapLibreErrorCategory;
  critical: boolean;
  message: string;
  normalizedKey: string;
  sourceId?: string;
  tileId?: string;
  error: Error;
}

export interface MapLibreErrorReportResult {
  classification: MapLibreErrorClassification;
  reported: boolean;
  suppressedReason?: 'non-critical' | 'deduplicated' | 'rate-limited';
}

export interface MapLibreErrorReporterOptions {
  dedupeWindowMs?: number;
  rateWindowMs?: number;
  maxReportsPerWindow?: number;
  capture?: (error: unknown, context?: Record<string, unknown>) => unknown;
  now?: () => number;
}

const WEBGL_RE =
  /\b(?:webgl|context\s*lost|contextlost|gl_error|framebuffer|shader|program\s+link|gpu\s+process)\b/i;
const WORKER_RE =
  /\b(?:worker|maplibre-gl-worker|deserializ|postmessage|importscripts|datacloneerror|structured\s+clone)\b/i;
const CORRUPT_TILE_RE =
  /\b(?:corrupt|malformed|unimplemented\s+type|end\s+of\s+buffer|invalid\s+wire|vector\s*tile|protobuf|pbf|uncompress|zlib|gzip|pmtiles|mvt|decode\s+error|failed\s+to\s+parse\s+tile)\b/i;
const STYLE_RE =
  /\b(?:style|sprite|glyph|fontstack|layers\[|sources\[|expected\s+.+\s+to\s+be|invalid\s+style)\b/i;
const NETWORK_RE =
  /\b(?:404|403|401|429|500|502|503|504|failed\s+to\s+fetch|ajaxerror|networkerror|aborterror|load\s+failed|err_internet_disconnected|timeout)\b/i;

function extractRawError(eventOrError: unknown): {
  error: Error;
  message: string;
  sourceId?: string;
  tileId?: string;
} {
  if (eventOrError instanceof Error) {
    return { error: eventOrError, message: eventOrError.message || eventOrError.name };
  }

  if (typeof eventOrError === 'object' && eventOrError !== null) {
    const record = eventOrError as Record<string, unknown>;
    const sourceId = typeof record.sourceId === 'string' ? record.sourceId : undefined;
    const tileId =
      typeof record.tile === 'object' && record.tile !== null && 'tileID' in record.tile
        ? String((record.tile as Record<string, unknown>).tileID)
        : undefined;

    const inner = record.error;
    if (inner instanceof Error) {
      return {
        error: inner,
        message: inner.message || inner.name,
        sourceId,
        tileId,
      };
    }

    const rawMsg =
      (typeof inner === 'object' &&
        inner !== null &&
        typeof (inner as Record<string, unknown>).message === 'string' &&
        String((inner as Record<string, unknown>).message)) ||
      (typeof record.message === 'string' && record.message) ||
      (inner != null ? String(inner) : String(eventOrError));

    return {
      error: new Error(rawMsg || 'Unknown MapLibre error'),
      message: rawMsg || 'Unknown MapLibre error',
      sourceId,
      tileId,
    };
  }

  const msg = typeof eventOrError === 'string' && eventOrError.trim().length > 0
    ? eventOrError
    : String(eventOrError ?? 'Unknown MapLibre error');
  return { error: new Error(msg), message: msg };
}

function normalizeMessageForDedupe(message: string): string {
  return message
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\b\d+(?:\.\d+)?\b/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

/**
 * Pure classifier for MapLibre runtime errors.
 * Marks style, worker, WebGL, and corrupt-tile failures as critical.
 */
export function classifyMapLibreError(eventOrError: unknown): MapLibreErrorClassification {
  const { error, message, sourceId, tileId } = extractRawError(eventOrError);

  let category: MapLibreErrorCategory = 'unknown';
  if (WEBGL_RE.test(message)) {
    category = 'webgl';
  } else if (WORKER_RE.test(message)) {
    category = 'worker';
  } else if (CORRUPT_TILE_RE.test(message)) {
    category = 'corrupt-tile';
  } else if (STYLE_RE.test(message)) {
    category = 'style';
  } else if (NETWORK_RE.test(message)) {
    category = 'network';
  }

  const critical =
    category === 'webgl' ||
    category === 'worker' ||
    category === 'style' ||
    category === 'corrupt-tile';

  const normalizedKey = `${category}:${normalizeMessageForDedupe(message)}`;

  return {
    category,
    critical,
    message,
    normalizedKey,
    sourceId,
    tileId,
    error,
  };
}

/**
 * Create a stateful MapLibre error reporter with per-signature deduplication
 * and sliding-window rate limiting.
 */
export function createMapLibreErrorReporter(options: MapLibreErrorReporterOptions = {}) {
  const dedupeWindowMs = options.dedupeWindowMs ?? 60_000;
  const rateWindowMs = options.rateWindowMs ?? 60_000;
  const maxReportsPerWindow = options.maxReportsPerWindow ?? 5;
  const capture = options.capture ?? captureException;
  const now = options.now ?? (() => Date.now());

  const recentKeys = new Map<string, number>();
  const reportTimestamps: number[] = [];

  function report(surface: string, eventOrError: unknown): MapLibreErrorReportResult {
    const classification = classifyMapLibreError(eventOrError);

    if (!classification.critical) {
      return { classification, reported: false, suppressedReason: 'non-critical' };
    }

    const currentTime = now();

    // Prune expired dedupe keys
    for (const [key, ts] of recentKeys.entries()) {
      if (currentTime - ts >= dedupeWindowMs) {
        recentKeys.delete(key);
      }
    }

    const dedupeKey = `${surface}:${classification.normalizedKey}`;
    const lastSeen = recentKeys.get(dedupeKey);
    if (lastSeen !== undefined && currentTime - lastSeen < dedupeWindowMs) {
      return { classification, reported: false, suppressedReason: 'deduplicated' };
    }

    // Prune timestamps outside the rate-limit window
    while (reportTimestamps.length > 0 && currentTime - reportTimestamps[0] >= rateWindowMs) {
      reportTimestamps.shift();
    }

    if (reportTimestamps.length >= maxReportsPerWindow) {
      return { classification, reported: false, suppressedReason: 'rate-limited' };
    }

    recentKeys.set(dedupeKey, currentTime);
    reportTimestamps.push(currentTime);

    capture(classification.error, {
      tags: {
        mapSurface: surface,
        mapErrorCategory: classification.category,
      },
      extra: {
        rawMessage: classification.message,
        sourceId: classification.sourceId,
        tileId: classification.tileId,
      },
    });

    return { classification, reported: true };
  }

  function reset(): void {
    recentKeys.clear();
    reportTimestamps.length = 0;
  }

  return { report, reset };
}

const defaultMapLibreErrorReporter = createMapLibreErrorReporter();

export function reportMapLibreError(
  surface: string,
  eventOrError: unknown,
): MapLibreErrorReportResult {
  return defaultMapLibreErrorReporter.report(surface, eventOrError);
}
