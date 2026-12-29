/**
 * ============================================================
 * FILE: src/pages/app/map/mapViewportErrorHandler.ts
 * PURPOSE:
 *   Classifies MapLibre viewport errors on /app/map, preserves
 *   openaerialmap.org fallback handling, throttles expected 404 tile
 *   warnings, and reports non-transient errors (style, worker, WebGL,
 *   corrupt tiles) to Sentry with deduplication and rate limiting.
 *
 * RESPONSIBILITIES:
 *   - Detect openaerialmap.org failures and delegate to onOamOffline
 *   - Classify MapLibre error events into transient vs. critical categories
 *   - Throttle expected 404 / transient tile fetch warnings to console.warn
 *   - Deduplicate and rate-limit captureException calls to protect Sentry quota
 *   - Notify the host UI with a sanitized degraded-map banner state on critical errors
 *
 * ARCHITECTURE ROLE:
 *   Pure runtime helper consumed by src/pages/app/MapPage.tsx. Free of
 *   MapLibre/CSS imports so unit tests can exercise it directly in Node.
 *
 * KEY ELEMENTS:
 *   - ViewportErrorCategory
 *   - MapDegradedState
 *   - classifyViewportError()
 *   - createViewportErrorHandler()
 *
 * DEPENDENCIES:
 *   - None (captureException is injected for decoupling and deterministic tests)
 *
 * DATA FLOW:
 *   Input:  MapLibre onError event payload + callbacks.
 *   Output: OAM fallback, throttled console.warn, or rate-limited Sentry report + degraded UI state.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace console.warn-only error handling in
 *     MapPage.tsx with structured Sentry reporting and degraded-map recovery.
 *   - 2026-12-29: Replaced openaerialmap.org substring check with strict
 *     URL hostname parsing (and sourceId/error.url checks) to prevent
 *     incomplete URL substring sanitization matches.
 * ============================================================
 */

export type ViewportErrorCategory =
  | "oam"
  | "tile-404"
  | "tile-transient"
  | "style"
  | "worker"
  | "webgl"
  | "corrupt-tile"
  | "runtime";

export interface MapDegradedState {
  category: Exclude<ViewportErrorCategory, "oam" | "tile-404" | "tile-transient">;
  message: string;
}

export interface ViewportErrorLike {
  error?: {
    message?: string;
    status?: number;
    name?: string;
    stack?: string;
    url?: string;
  } | Error | string | unknown;
  sourceId?: string;
  tile?: unknown;
  message?: string;
  status?: number;
}

export type SentryCaptureFn = (
  exception: unknown,
  context?: {
    tags?: Record<string, string>;
    extra?: Record<string, unknown>;
  },
) => unknown;

export interface CreateViewportErrorHandlerOptions {
  reportError: SentryCaptureFn;
  onOamOffline: () => void;
  onDegraded: (state: MapDegradedState) => void;
  warn?: (prefix: string, detail: unknown) => void;
  now?: () => number;
  dedupeWindowMs?: number;
  rateLimitWindowMs?: number;
  maxReportsPerWindow?: number;
  warnThrottleMs?: number;
}

const DEFAULT_DEDUPE_WINDOW_MS = 60_000;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REPORTS_PER_WINDOW = 5;
const DEFAULT_WARN_THROTTLE_MS = 30_000;

const OAM_HOST = "openaerialmap.org";
const URL_TOKEN_RE = /https?:\/\/[^\s"'<>)\]]+/gi;

const WORKER_ERROR_RE =
  /\b(worker|workerglobalscope|deserializ|failed to construct ['"]?worker['"]?|actor)\b/i;
const WEBGL_ERROR_RE =
  /\b(webgl|context\s*lost|shader|framebuffer|gl_|graphics\s*context)\b/i;
const STYLE_ERROR_RE =
  /\b(style|sprite|glyph|fontstack|\.pbf.*font|failed to load style|invalid style)\b/i;
const CORRUPT_TILE_RE =
  /\b(unimplemented type|protobuf|pbf|corrupt|unable to parse|invalid vector tile|malformed|unexpected end of)\b/i;
const TRANSIENT_FETCH_RE = /\b(failed to fetch|ajaxerror|networkerror|load failed|aborted)\b/i;

function isOpenAerialMapUrl(rawUrl: string): boolean {
  let end = rawUrl.length;
  while (end > 0 && ".,;:".includes(rawUrl[end - 1])) {
    end -= 1;
  }
  try {
    const { hostname } = new URL(rawUrl.slice(0, end));
    const lower = hostname.toLowerCase();
    const normalized = lower.endsWith(".") ? lower.slice(0, -1) : lower;
    return normalized === OAM_HOST || normalized.endsWith(`.${OAM_HOST}`);
  } catch {
    return false;
  }
}

function isOpenAerialMapError(
  message: string,
  sourceId?: string,
  errorUrl?: string,
): boolean {
  if (sourceId?.toLowerCase() === "openaerialmap") {
    return true;
  }
  if (errorUrl && isOpenAerialMapUrl(errorUrl)) {
    return true;
  }
  const matches = message.match(URL_TOKEN_RE);
  if (!matches) {
    return false;
  }
  return matches.some((token) => isOpenAerialMapUrl(token));
}

function extractErrorDetails(evt: ViewportErrorLike): {
  rawError: Error;
  message: string;
  status?: number;
  sourceId?: string;
  errorUrl?: string;
} {
  const inner = evt?.error;
  const status =
    (typeof inner === "object" && inner !== null && "status" in inner
      ? Number((inner as { status?: unknown }).status)
      : undefined) ??
    (typeof evt?.status === "number" ? evt.status : undefined);

  const sourceId = typeof evt?.sourceId === "string" ? evt.sourceId : undefined;
  const errorUrl =
    typeof inner === "object" &&
    inner !== null &&
    "url" in inner &&
    typeof (inner as { url?: unknown }).url === "string"
      ? (inner as { url: string }).url
      : undefined;

  let message = "";
  if (inner instanceof Error) {
    message = inner.message || String(inner);
  } else if (typeof inner === "object" && inner !== null && "message" in inner) {
    message = String((inner as { message?: unknown }).message ?? "");
  } else if (typeof inner === "string") {
    message = inner;
  } else if (typeof evt?.message === "string") {
    message = evt.message;
  } else if (inner != null) {
    message = String(inner);
  }

  const rawError =
    inner instanceof Error
      ? inner
      : new Error(message || "Unknown map viewport error");

  return {
    rawError,
    message,
    status: Number.isFinite(status) ? status : undefined,
    sourceId,
    errorUrl,
  };
}

export function classifyViewportError(evt: ViewportErrorLike): {
  category: ViewportErrorCategory;
  rawError: Error;
  message: string;
  status?: number;
  sourceId?: string;
} {
  const { errorUrl, ...details } = extractErrorDetails(evt);
  const { message, status, sourceId } = details;

  if (isOpenAerialMapError(message, sourceId, errorUrl)) {
    return { ...details, category: "oam" };
  }

  if (WORKER_ERROR_RE.test(message)) {
    return { ...details, category: "worker" };
  }

  if (WEBGL_ERROR_RE.test(message)) {
    return { ...details, category: "webgl" };
  }

  if (STYLE_ERROR_RE.test(message)) {
    return { ...details, category: "style" };
  }

  if (CORRUPT_TILE_RE.test(message)) {
    return { ...details, category: "corrupt-tile" };
  }

  if (status === 404 || /\b404\b/.test(message)) {
    return { ...details, category: "tile-404" };
  }

  if (sourceId && TRANSIENT_FETCH_RE.test(message)) {
    return { ...details, category: "tile-transient" };
  }

  return { ...details, category: "runtime" };
}

function userFacingDegradedMessage(
  category: MapDegradedState["category"],
): string {
  switch (category) {
    case "style":
      return "Map labels or styling could not load completely. Reload the map to try again.";
    case "webgl":
      return "Map graphics encountered a display issue. Reload the map to restore normal view.";
    case "worker":
    case "corrupt-tile":
    case "runtime":
    default:
      return "Some map layers could not be rendered cleanly. Reload the map to restore normal view.";
  }
}

function normalizeDedupeKey(category: ViewportErrorCategory, message: string): string {
  const normalized = message
    .replace(/\b\d+\/\d+\/\d+\b/g, "{z}/{x}/{y}")
    .replace(/\b\d{4,}\b/g, "{n}")
    .trim()
    .slice(0, 120);
  return `${category}:${normalized}`;
}

export function createViewportErrorHandler({
  reportError,
  onOamOffline,
  onDegraded,
  warn = (prefix, detail) => console.warn(prefix, detail),
  now = () => Date.now(),
  dedupeWindowMs = DEFAULT_DEDUPE_WINDOW_MS,
  rateLimitWindowMs = DEFAULT_RATE_LIMIT_WINDOW_MS,
  maxReportsPerWindow = DEFAULT_MAX_REPORTS_PER_WINDOW,
  warnThrottleMs = DEFAULT_WARN_THROTTLE_MS,
}: CreateViewportErrorHandlerOptions): (evt: ViewportErrorLike) => void {
  const lastReportedByKey = new Map<string, number>();
  const lastWarnedByKey = new Map<string, number>();
  const reportTimestamps: number[] = [];

  return (evt: ViewportErrorLike) => {
    const classified = classifyViewportError(evt);
    const { category, rawError, message, status, sourceId } = classified;

    if (category === "oam") {
      onOamOffline();
      return;
    }

    const timestamp = now();
    const key = normalizeDedupeKey(category, message || rawError.message);

    if (category === "tile-404" || category === "tile-transient") {
      const lastWarned = lastWarnedByKey.get(key);
      if (lastWarned === undefined || timestamp - lastWarned >= warnThrottleMs) {
        lastWarnedByKey.set(key, timestamp);
        warn("[MapLibre] Tile request warning:", message || rawError.message);
      }
      return;
    }

    onDegraded({
      category,
      message: userFacingDegradedMessage(category),
    });

    const lastReported = lastReportedByKey.get(key);
    if (lastReported !== undefined && timestamp - lastReported < dedupeWindowMs) {
      return;
    }

    // Evict timestamps outside the sliding rate-limit window
    while (
      reportTimestamps.length > 0 &&
      timestamp - reportTimestamps[0] >= rateLimitWindowMs
    ) {
      reportTimestamps.shift();
    }

    if (reportTimestamps.length >= maxReportsPerWindow) {
      return;
    }

    lastReportedByKey.set(key, timestamp);
    reportTimestamps.push(timestamp);

    reportError(rawError, {
      tags: {
        component: "MapViewport",
        category,
      },
      extra: {
        sourceId,
        status,
        message: message || rawError.message,
      },
    });
  };
}
