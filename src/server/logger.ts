/**
 * ============================================================
 * FILE: src/server/logger.ts
 * PURPOSE:
 *   Structured JSON server logger (Pino) and Express HTTP access-log
 *   middleware (pino-http) with W3C trace correlation, request ID
 *   propagation, and POPIA/secret redaction.
 *
 * RESPONSIBILITIES:
 *   - Emit single-line JSON logs directly to stdout without worker-thread
 *     transports so esbuild's dist/server.cjs bundle runs cleanly on Azure App Service
 *   - Enforce Pino redact rules for authorization headers, cookies, API keys,
 *     and database credentials
 *   - Scrub POPIA identifiers (SA IDs, emails, SA phone numbers) and secrets
 *     via scrubServerText + SERVER_POPIA_PROFILE in serializers and log hooks
 *   - Correlate every log record with active OpenTelemetry traceId/spanId
 *   - Extract or generate X-Request-Id (reading x-request-id or x-ms-request-id)
 *     and echo X-Request-Id on every HTTP response
 *
 * ARCHITECTURE ROLE:
 *   Core backend logging module under src/server/ imported by server.ts and
 *   src/server/http/sendSafeError.ts.
 *
 * KEY ELEMENTS:
 *   - PINO_REDACT_PATHS
 *   - scrubLogText, scrubLogValue
 *   - resolveRequestId, extractRequestIdFromResponse
 *   - createServerLogger, serverLogger
 *   - createHttpLoggerMiddleware
 *
 * DEPENDENCIES:
 *   - pino, pino-http, node:crypto, node:http
 *   - ./sentry (scrubServerText)
 *   - ./telemetry (getActiveTraceContext)
 *   - ../utils/popiaScrubber (SERVER_POPIA_PROFILE, scrubPopiaText)
 *
 * DATA FLOW:
 *   Input:
 *     Express HTTP requests/responses, structured log payloads, errors
 *   Output:
 *     POPIA-scrubbed JSON log lines written to stdout with req.id, traceId,
 *     route, status, and responseTime, plus X-Request-Id response headers
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation adopting pino and pino-http with
 *     POPIA redaction, X-Request-Id propagation, and OpenTelemetry traceId mixin.
 *
 * AI AGENT NOTES:
 *   - Never configure pino worker-thread transports (pino.transport / pino-pretty)
 *     because dist/server.cjs is a single-file esbuild bundle deployed without
 *     node_modules on Azure App Service.
 *   - Never log raw SA IDs, emails, phone numbers, authorization headers,
 *     cookies, or PostgreSQL connection strings.
 * ============================================================
 */
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Request, Response } from 'express';
import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import { pinoHttp, type HttpLogger, type Options as PinoHttpOptions } from 'pino-http';
import { SERVER_POPIA_PROFILE, scrubPopiaText } from '../utils/popiaScrubber';
import { scrubServerText } from './sentry';
import { getActiveTraceContext, type ActiveTraceContext } from './telemetry';

const MAX_REQUEST_ID_LENGTH = 128;
const SAFE_REQUEST_ID_PATTERN = /^[a-zA-Z0-9._:/-]+$/;
const POSTGRESQL_URI_PATTERN = /postgres(?:ql)?:\/\/[^@\s]+@/gi;
const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-goog-api-key',
  'proxy-authorization',
]);
const SENSITIVE_OBJECT_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'password',
  'secret',
  'token',
  'apikey',
  'api_key',
  'connectionstring',
  'connection_string',
  'database_url',
  'databaseurl',
]);
const PASSTHROUGH_SERIALIZER_KEYS = new Set(['req', 'res', 'err']);
const MAX_SCRUB_DEPTH = 8;

export const PINO_REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  'req.headers["x-api-key"]',
  'req.headers["x-goog-api-key"]',
  'res.headers["set-cookie"]',
  '*.authorization',
  '*.cookie',
  '*.password',
  '*.secret',
  '*.token',
  '*.apiKey',
  '*.api_key',
  '*.connectionString',
  '*.connection_string',
];

export interface CreateServerLoggerOptions {
  level?: string;
  destination?: DestinationStream;
  getTraceContext?: () => ActiveTraceContext;
}

export interface CreateHttpLoggerMiddlewareOptions {
  logger?: Logger;
  getTraceContext?: () => ActiveTraceContext;
  autoLogging?: PinoHttpOptions<IncomingMessage, ServerResponse>['autoLogging'];
}

/**
 * Scrub POPIA identifiers (SA IDs, emails, SA phone numbers) and secrets
 * (API keys, Bearer tokens, PostgreSQL connection strings) from a log string.
 */
export function scrubLogText(input: string): string {
  const serverScrubbed = scrubServerText(input);
  const popiaScrubbed = scrubPopiaText(serverScrubbed, SERVER_POPIA_PROFILE);
  return popiaScrubbed.replace(POSTGRESQL_URI_PATTERN, '[REDACTED_SECRET]');
}

/**
 * Recursively scrub strings inside structured log objects and arrays while
 * preserving Error/HTTP objects handled by dedicated Pino serializers.
 */
export function scrubLogValue(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>()
): unknown {
  if (typeof value === 'string') {
    return scrubLogText(value);
  }
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Error || value instanceof Date || value instanceof RegExp) {
    return value;
  }
  if (depth >= MAX_SCRUB_DEPTH || seen.has(value)) {
    return value;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => scrubLogValue(item, depth + 1, seen));
  }

  const record = value as Record<string, unknown>;
  const scrubbed: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (PASSTHROUGH_SERIALIZER_KEYS.has(key)) {
      scrubbed[key] = entry;
      continue;
    }
    if (SENSITIVE_OBJECT_KEYS.has(key.toLowerCase())) {
      scrubbed[key] = '[REDACTED]';
      continue;
    }
    scrubbed[key] = scrubLogValue(entry, depth + 1, seen);
  }
  return scrubbed;
}

function sanitizeHeaderRequestId(raw: string | string[] | undefined): string | undefined {
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate !== 'string') {
    return undefined;
  }
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > MAX_REQUEST_ID_LENGTH) {
    return undefined;
  }
  if (!SAFE_REQUEST_ID_PATTERN.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

/**
 * Resolve the correlation request ID for an incoming HTTP request from
 * `x-request-id` or `x-ms-request-id`, falling back to a generated UUID, and
 * echo `X-Request-Id` on the HTTP response.
 */
export function resolveRequestId(req: IncomingMessage, res: ServerResponse): string {
  const existing = typeof req.id === 'string' || typeof req.id === 'number'
    ? sanitizeHeaderRequestId(String(req.id))
    : undefined;
  const reqId =
    existing ??
    sanitizeHeaderRequestId(req.headers['x-request-id']) ??
    sanitizeHeaderRequestId(req.headers['x-ms-request-id']) ??
    crypto.randomUUID();

  if (!res.headersSent && typeof res.setHeader === 'function') {
    res.setHeader('X-Request-Id', reqId);
  }
  return reqId;
}

/**
 * Extract the correlation request ID from an Express Request/Response pair
 * when available (returns undefined for minimal unit-test mocks without IDs).
 */
export function extractRequestIdFromResponse(res: Response): string | undefined {
  const req = (res as Response & { req?: IncomingMessage }).req;
  if (req && (typeof req.id === 'string' || typeof req.id === 'number')) {
    const id = String(req.id).trim();
    if (id) return id;
  }
  if (typeof res.getHeader === 'function') {
    const header = res.getHeader('x-request-id');
    if (typeof header === 'string' && header.trim()) {
      return header.trim();
    }
    if (Array.isArray(header) && typeof header[0] === 'string' && header[0].trim()) {
      return header[0].trim();
    }
  }
  return undefined;
}

function serializeHeaders(
  headers: IncomingMessage['headers'] | undefined
): Record<string, string | string[] | undefined> | undefined {
  if (!headers) return undefined;
  const safe: Record<string, string | string[] | undefined> = {};
  for (const [rawKey, value] of Object.entries(headers)) {
    const key = rawKey.toLowerCase();
    if (SENSITIVE_HEADER_KEYS.has(key)) {
      safe[key] = '[REDACTED]';
      continue;
    }
    if (typeof value === 'string') {
      safe[key] = scrubLogText(value);
    } else if (Array.isArray(value)) {
      safe[key] = value.map((item) => scrubLogText(item));
    }
  }
  return safe;
}

function resolveExpressRoute(req: IncomingMessage): string | undefined {
  const expressReq = req as Partial<Request>;
  const routePath = expressReq.route?.path;
  if (typeof routePath === 'string') {
    const baseUrl = typeof expressReq.baseUrl === 'string' ? expressReq.baseUrl : '';
    return scrubLogText(`${baseUrl}${routePath}`);
  }
  if (typeof req.url === 'string') {
    const [pathname] = req.url.split('?');
    return scrubLogText(pathname || '/');
  }
  return undefined;
}

export function serializeRequest(req: IncomingMessage): Record<string, unknown> {
  return {
    id: req.id,
    method: req.method,
    url: typeof req.url === 'string' ? scrubLogText(req.url) : undefined,
    route: resolveExpressRoute(req),
    headers: serializeHeaders(req.headers),
    remoteAddress: req.socket?.remoteAddress,
  };
}

export function serializeResponse(res: ServerResponse): Record<string, unknown> {
  return {
    statusCode: res.statusCode,
  };
}

export function serializeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    const errWithMeta = err as Error & { code?: unknown; status?: unknown; statusCode?: unknown };
    return {
      type: err.name || 'Error',
      message: scrubLogText(err.message),
      ...(err.stack ? { stack: scrubLogText(err.stack) } : {}),
      ...(errWithMeta.code !== undefined ? { code: errWithMeta.code } : {}),
      ...(typeof errWithMeta.status === 'number' ? { status: errWithMeta.status } : {}),
      ...(typeof errWithMeta.statusCode === 'number' ? { statusCode: errWithMeta.statusCode } : {}),
    };
  }
  if (typeof err === 'string') {
    return { message: scrubLogText(err) };
  }
  if (err && typeof err === 'object') {
    return scrubLogValue(err) as Record<string, unknown>;
  }
  return { message: String(err) };
}

/**
 * Create a Pino JSON logger that writes directly to stdout (no worker-thread
 * transports), enforces POPIA/secret redaction, and attaches active W3C
 * OpenTelemetry traceId/spanId to every record.
 */
export function createServerLogger(options: CreateServerLoggerOptions = {}): Logger {
  const getTraceContext = options.getTraceContext ?? getActiveTraceContext;
  const level = options.level ?? process.env.LOG_LEVEL ?? 'info';

  const pinoOptions: LoggerOptions = {
    level,
    base: {
      service: (process.env.OTEL_SERVICE_NAME || 'capewise-api').trim() || 'capewise-api',
      env: process.env.NODE_ENV || 'development',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: PINO_REDACT_PATHS,
      censor: '[REDACTED]',
    },
    mixin() {
      const traceCtx = getTraceContext();
      if (!traceCtx.traceId) {
        return {};
      }
      return {
        traceId: traceCtx.traceId,
        ...(traceCtx.spanId ? { spanId: traceCtx.spanId } : {}),
      };
    },
    serializers: {
      req: serializeRequest,
      res: serializeResponse,
      err: serializeError,
    },
    hooks: {
      logMethod(inputArgs, method) {
        const scrubbedArgs = inputArgs.map((arg) => {
          if (typeof arg === 'string') {
            return scrubLogText(arg);
          }
          if (arg && typeof arg === 'object' && !(arg instanceof Error)) {
            return scrubLogValue(arg);
          }
          return arg;
        });
        return method.apply(this, scrubbedArgs as Parameters<typeof method>);
      },
    },
  };

  return options.destination ? pino(pinoOptions, options.destination) : pino(pinoOptions, process.stdout);
}

/**
 * Shared singleton Pino logger for CapeWise server runtime.
 */
export const serverLogger: Logger = createServerLogger();

/**
 * Create the pino-http Express middleware with X-Request-Id propagation,
 * route + active traceId correlation, and status-based log levels.
 */
export function createHttpLoggerMiddleware(
  options: CreateHttpLoggerMiddlewareOptions = {}
): HttpLogger<IncomingMessage, ServerResponse> {
  const logger = options.logger ?? serverLogger;
  const getTraceContext = options.getTraceContext ?? getActiveTraceContext;

  return pinoHttp({
    logger,
    genReqId: resolveRequestId,
    autoLogging: options.autoLogging ?? true,
    wrapSerializers: false,
    serializers: {
      req: serializeRequest,
      res: serializeResponse,
      err: serializeError,
    },
    customLogLevel(_req, res, err) {
      if (err || res.statusCode >= 500) {
        return 'error';
      }
      if (res.statusCode >= 400) {
        return 'warn';
      }
      return 'info';
    },
    customProps(req) {
      const traceCtx = getTraceContext();
      const route = resolveExpressRoute(req);
      return {
        ...(route ? { route } : {}),
        ...(traceCtx.traceId ? { traceId: traceCtx.traceId } : {}),
      };
    },
    customSuccessMessage(req, res) {
      return `${req.method || 'HTTP'} ${resolveExpressRoute(req) || '/'} ${res.statusCode}`;
    },
    customErrorMessage(req, res) {
      return `${req.method || 'HTTP'} ${resolveExpressRoute(req) || '/'} ${res.statusCode}`;
    },
  });
}
