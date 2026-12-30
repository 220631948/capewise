/**
 * ============================================================
 * FILE: src/server/routes/agentStreamRoutes.ts
 * PURPOSE:
 *   Express handlers for POST /api/agent/stream and POST /api/agent/stream/cancel.
 *   Separates fresh agent run creation from explicit fingerprinted stream
 *   resumption, emits structured terminal session_status events instead of
 *   closing silently with zero events, and propagates AbortSignal cancellation
 *   into AgentEngine and outbound tool fetches.
 *
 * RESPONSIBILITIES:
 *   - Compute deterministic SHA-256 request fingerprints over normalized query,
 *     viewport center, radiusMeters, erfNo, and suburb.
 *   - Maintain a bounded in-memory AgentRunSession store with global/per-tenant
 *     caps, per-session event count and byte caps, lazy + periodic unref()'d
 *     TTL pruning, and graceful shutdown cleanup.
 *   - Enforce verified Firebase UID authentication and tenantId/userId scoping
 *     (isolating tenantless users by decodedToken.uid) on run, resume, and cancel.
 *   - Support explicit mode ('run' | 'resume') with backwards-compatible defaults.
 *   - Abort active AgentEngine runs and suppress further onStreamEvent emissions
 *     when canceled via POST /api/agent/stream/cancel or server shutdown.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts behind geminiLimiter and requireAuth(). Extracted into
 *   a standalone route module with injectable engine/clock dependencies for
 *   deterministic HTTP integration testing.
 *   Known wire-contract trade-off: POST /api/agent/stream emits structured SSE
 *   `error` frames (e.g. INVALID_QUERY, PAYLOAD_TOO_LARGE, CAPACITY_EXCEEDED,
 *   FORBIDDEN, RUN_FINGERPRINT_MISMATCH) on HTTP 200 after SSE headers flush to
 *   remain backwards-compatible with existing SSE parsers and tests, whereas
 *   POST /api/agent/run returns non-2xx JSON responses (HTTP 400, 413, 429).
 *   Unauthenticated requests lacking a verified decodedToken.uid are rejected
 *   with HTTP 401 JSON before flushing SSE headers.
 *
 * KEY ELEMENTS:
 *   - computeAgentRequestFingerprint
 *   - createAgentStreamHandlers (streamHandler, cancelHandler, sessions, pruneSessions, shutdown)
 *   - AgentRunSession, BufferedAgentEvent, AgentStreamRouteDeps
 *
 * DEPENDENCIES:
 *   - node:crypto, express
 *   - ../../agent-core/index.ts (createEngine, AgentStreamEvent)
 *   - ../authGuard.ts (AuthedRequest)
 *
 * DATA FLOW:
 *   Input: Authenticated JSON POSTs to /api/agent/stream and /api/agent/stream/cancel.
 *   Output: SSE event stream (run_start, step_*, evidence_captured, done, error,
 *     session_status) or JSON cancellation response.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Extracted from server.ts and added explicit run/resume modes,
 *     request fingerprinting, structured session_status events, and server-side
 *     AbortController cancellation.
 *   - 2026-12-28: Added configurable global/per-tenant session caps, per-session
 *     event count/byte caps, periodic unref()'d pruning, shutdown() cleanup hook,
 *     UID-based tenantless isolation with scoped session keys, and PAYLOAD_TOO_LARGE
 *     SSE rejection for queries > 2000 chars. Removed unused session.finalResult.
 *
 * AI AGENT NOTES:
 *   - Keep the 5-minute TTL pruning bound and global/per-tenant/per-session caps
 *     to prevent unbounded memory growth.
 *   - Always enforce session.tenantId and session.userId checks before replaying
 *     or canceling any session.
 * ============================================================
 */

import crypto from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import type { Request, Response } from 'express';
import {
  createEngine,
  type AgentEngineDeps,
  type AgentStreamEvent,
  type HostResolver,
} from '../../agent-core/index.ts';
import type { AuthedRequest } from '../authGuard.ts';

export const AGENT_SESSION_TTL_MS = 5 * 60 * 1000;
export const AGENT_SESSION_SWEEP_INTERVAL_MS = 60 * 1000;
export const AGENT_MAX_SESSIONS = 100;
export const AGENT_MAX_ACTIVE_SESSIONS_PER_TENANT = 5;
export const AGENT_MAX_EVENTS_PER_SESSION = 200;
export const AGENT_MAX_EVENT_BYTES_PER_SESSION = 512 * 1024;
export const AGENT_MAX_QUERY_LENGTH = 2000;

export interface AgentStreamFingerprintInput {
  query?: string;
  center?: [number, number];
  radiusMeters?: number;
  erfNo?: string;
  suburb?: string;
}

export interface BufferedAgentEvent {
  eventId: number;
  event: AgentStreamEvent;
  timestamp: number;
  byteSize: number;
}

export interface AgentStreamListener {
  write: (chunk: string) => void;
  close: () => void;
}

export interface AgentRunSession {
  runId: string;
  userId: string;
  tenantId: string;
  fingerprint: string;
  createdAt: number;
  events: BufferedAgentEvent[];
  bufferedBytes: number;
  completed: boolean;
  canceled: boolean;
  abortController: AbortController;
  error?: string;
  listeners: Set<AgentStreamListener>;
}

export interface AgentStreamRouteDeps {
  createEngine?: typeof createEngine;
  now?: () => number;
  fetchImpl?: typeof fetch;
  resolveHost?: HostResolver;
  ttlMs?: number;
  bylawRagSearch?: AgentEngineDeps['bylawRagSearch'];
  sweepIntervalMs?: number;
  maxSessions?: number;
  maxActiveSessionsPerTenant?: number;
  maxEventsPerSession?: number;
  maxEventBytesPerSession?: number;
}

const SESSION_KEY_DELIMITER = '\0';

function buildSessionKey(tenantId: string, userId: string, runId: string): string {
  return `${tenantId}${SESSION_KEY_DELIMITER}${userId}${SESSION_KEY_DELIMITER}${runId}`;
}

class ScopedSessionMap extends Map<string, AgentRunSession> {
  override get(key: string): AgentRunSession | undefined {
    const direct = super.get(key);
    if (direct !== undefined) {
      return direct;
    }
    if (!key.includes(SESSION_KEY_DELIMITER)) {
      for (const session of super.values()) {
        if (session.runId === key) {
          return session;
        }
      }
    }
    return undefined;
  }
}

export function sanitizeStreamQuery(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f)
    ) {
      continue;
    }
    out += raw[i];
  }
  return out;
}

export function parseSafeCenter(raw: unknown): [number, number] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as Record<string, unknown>;
  const lng = Number(candidate.lng ?? candidate.longitude);
  const lat = Number(candidate.lat ?? candidate.latitude);
  if (Number.isFinite(lng) && Number.isFinite(lat)) {
    return [lng, lat];
  }
  return undefined;
}

export function computeAgentRequestFingerprint(
  input: AgentStreamFingerprintInput
): string {
  const normalizedQuery = sanitizeStreamQuery(input.query ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

  const normalizedCenter =
    Array.isArray(input.center) &&
    input.center.length === 2 &&
    Number.isFinite(input.center[0]) &&
    Number.isFinite(input.center[1])
      ? [Number(input.center[0].toFixed(6)), Number(input.center[1].toFixed(6))]
      : null;

  const normalizedRadius =
    typeof input.radiusMeters === 'number' &&
    Number.isFinite(input.radiusMeters) &&
    input.radiusMeters > 0
      ? Math.round(input.radiusMeters * 100) / 100
      : null;

  const normalizedErfNo =
    typeof input.erfNo === 'string' && input.erfNo.trim().length > 0
      ? input.erfNo.trim().slice(0, 64).toLowerCase()
      : null;

  const normalizedSuburb =
    typeof input.suburb === 'string' && input.suburb.trim().length > 0
      ? input.suburb.trim().slice(0, 64).toLowerCase()
      : null;

  const canonical = JSON.stringify({
    query: normalizedQuery,
    center: normalizedCenter,
    radiusMeters: normalizedRadius,
    erfNo: normalizedErfNo,
    suburb: normalizedSuburb,
  });

  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function createAbortableFetch(
  baseFetch: typeof fetch,
  signal: AbortSignal
): typeof fetch {
  return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    if (signal.aborted) {
      const abortErr = new Error('Agent run aborted');
      abortErr.name = 'AbortError';
      return Promise.reject(abortErr);
    }

    const combinedSignal =
      init?.signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([init.signal, signal])
        : init?.signal ?? signal;

    return baseFetch(input, {
      ...init,
      signal: combinedSignal,
    });
  }) as typeof fetch;
}

function formatSseFrame(eventId: number | null, event: AgentStreamEvent): string {
  const idLine = eventId !== null ? `id: ${eventId}\n` : '';
  return `${idLine}event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export function createAgentStreamHandlers(deps: AgentStreamRouteDeps = {}) {
  const createEngineImpl = deps.createEngine ?? createEngine;
  const now = deps.now ?? (() => Date.now());
  const baseFetch = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const resolveHost: HostResolver =
    deps.resolveHost ?? ((hostname: string) => dnsLookup(hostname, { all: true }));
  const ttlMs = deps.ttlMs ?? AGENT_SESSION_TTL_MS;
  const maxSessions = Math.max(1, Math.floor(deps.maxSessions ?? AGENT_MAX_SESSIONS));
  const maxActiveSessionsPerTenant = Math.max(
    1,
    Math.floor(deps.maxActiveSessionsPerTenant ?? AGENT_MAX_ACTIVE_SESSIONS_PER_TENANT)
  );
  const maxEventsPerSession = Math.max(
    1,
    Math.floor(deps.maxEventsPerSession ?? AGENT_MAX_EVENTS_PER_SESSION)
  );
  const maxEventBytesPerSession = Math.max(
    1,
    Math.floor(deps.maxEventBytesPerSession ?? AGENT_MAX_EVENT_BYTES_PER_SESSION)
  );
  const sweepIntervalMs =
    deps.sweepIntervalMs ?? Math.min(ttlMs, AGENT_SESSION_SWEEP_INTERVAL_MS);

  const sessions = new ScopedSessionMap();

  const closeSessionListeners = (session: AgentRunSession) => {
    for (const listener of Array.from(session.listeners)) {
      listener.close();
    }
    session.listeners.clear();
  };

  const pruneSessions = () => {
    const currentNow = now();
    for (const [sessionKey, session] of sessions.entries()) {
      if (currentNow - session.createdAt > ttlMs) {
        if (!session.completed && !session.abortController.signal.aborted) {
          session.canceled = true;
          session.completed = true;
          session.abortController.abort(new Error('Agent session expired'));
          closeSessionListeners(session);
        }
        sessions.delete(sessionKey);
      }
    }
  };

  let sweepTimer: ReturnType<typeof setInterval> | null = null;
  if (Number.isFinite(sweepIntervalMs) && sweepIntervalMs > 0) {
    sweepTimer = setInterval(pruneSessions, sweepIntervalMs);
    if (typeof sweepTimer.unref === 'function') {
      sweepTimer.unref();
    }
  }

  const shutdown = () => {
    if (sweepTimer !== null) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
    for (const session of sessions.values()) {
      if (!session.completed && !session.abortController.signal.aborted) {
        session.canceled = true;
        session.completed = true;
        session.error = 'Server shutting down';
        session.abortController.abort(new Error('Server shutting down'));
      }
      closeSessionListeners(session);
    }
    sessions.clear();
  };

  const extractIdentity = (
    req: Request
  ): { verifiedUserId: string; verifiedTenantId: string } | null => {
    const auth = (req as AuthedRequest).auth;
    const decodedToken = auth?.decodedToken;
    const identity = auth?.identity;
    const rawUid =
      typeof decodedToken?.uid === 'string' ? decodedToken.uid.trim() : '';
    if (!rawUid || rawUid.toLowerCase() === 'anonymous') {
      return null;
    }
    const tokenTenantId = (decodedToken as Record<string, unknown> | undefined)
      ?.tenantId;
    const rawTenantId =
      (typeof identity?.tenantId === 'string' ? identity.tenantId.trim() : '') ||
      (typeof tokenTenantId === 'string' ? tokenTenantId.trim() : '') ||
      rawUid;
    return { verifiedUserId: rawUid, verifiedTenantId: rawTenantId };
  };

  const hasForeignSessionWithRunId = (
    runId: string,
    verifiedTenantId: string,
    verifiedUserId: string
  ): boolean => {
    for (const session of sessions.values()) {
      if (
        session.runId === runId &&
        (session.tenantId !== verifiedTenantId || session.userId !== verifiedUserId)
      ) {
        return true;
      }
    }
    return false;
  };

  const countActiveSessionsForTenant = (tenantId: string): number => {
    let activeCount = 0;
    for (const session of sessions.values()) {
      if (session.tenantId === tenantId && !session.completed && !session.canceled) {
        activeCount += 1;
      }
    }
    return activeCount;
  };

  const evictOldestInactiveSessions = (targetSize: number) => {
    if (sessions.size <= targetSize) return;
    const inactiveEntries: Array<[string, AgentRunSession]> = [];
    for (const entry of sessions.entries()) {
      if (entry[1].completed || entry[1].canceled) {
        inactiveEntries.push(entry);
      }
    }
    inactiveEntries.sort((a, b) => a[1].createdAt - b[1].createdAt);
    for (const [sessionKey, session] of inactiveEntries) {
      if (sessions.size <= targetSize) break;
      closeSessionListeners(session);
      sessions.delete(sessionKey);
    }
  };

  const streamHandler = async (req: Request, res: Response) => {
    const caller = extractIdentity(req);
    if (!caller) {
      return res.status(401).json({
        error: 'Authentication required',
        code: 'UNAUTHENTICATED',
      });
    }
    const { verifiedUserId, verifiedTenantId } = caller;

    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawMode =
        typeof body.mode === 'string' ? body.mode.trim().toLowerCase() : undefined;
      const mode: 'run' | 'resume' | undefined =
        rawMode === 'run' || rawMode === 'resume' ? rawMode : undefined;

      const requestedRunId =
        typeof body.runId === 'string' && body.runId.trim().length > 0
          ? body.runId.trim().slice(0, 128)
          : undefined;

      const rawLastEventId =
        req.headers['last-event-id'] ??
        req.query?.lastEventId ??
        body.lastEventId ??
        -1;
      const parsedLastEventId = Number(rawLastEventId);
      const lastEventId = Number.isFinite(parsedLastEventId) ? parsedLastEventId : -1;

      const rawQuery = typeof body.query === 'string' ? body.query : '';
      const safeCenter = parseSafeCenter(body.center);
      const safeRadiusMeters =
        typeof body.radiusMeters === 'number' &&
        Number.isFinite(body.radiusMeters) &&
        body.radiusMeters > 0
          ? body.radiusMeters
          : undefined;
      const safeErfNo =
        typeof body.erfNo === 'string' && body.erfNo.trim().length > 0
          ? body.erfNo.trim().slice(0, 64)
          : undefined;
      const safeSuburb =
        typeof body.suburb === 'string' && body.suburb.trim().length > 0
          ? body.suburb.trim().slice(0, 64)
          : undefined;

      // Known trade-off: SSE headers flush with HTTP 200 before validation so
      // existing SSE clients and tests receive structured SSE `error` frames
      // (INVALID_QUERY, PAYLOAD_TOO_LARGE, CAPACITY_EXCEEDED, FORBIDDEN,
      // RUN_FINGERPRINT_MISMATCH) instead of non-2xx JSON responses.
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (typeof (res as unknown as { flushHeaders?: () => void }).flushHeaders === 'function') {
        (res as unknown as { flushHeaders: () => void }).flushHeaders();
      }

      const sendSseMessage = (eventId: number | null, event: AgentStreamEvent) => {
        try {
          res.write(formatSseFrame(eventId, event));
        } catch {
          // Client socket write failure
        }
      };

      const keepAlive = setInterval(() => {
        try {
          res.write(': keep-alive\n\n');
        } catch {
          clearInterval(keepAlive);
        }
      }, 15000);
      if (typeof keepAlive.unref === 'function') {
        keepAlive.unref();
      }

      const endResponse = () => {
        clearInterval(keepAlive);
        try {
          res.end();
        } catch {
          // Socket already closed
        }
      };

      if (rawQuery.length > AGENT_MAX_QUERY_LENGTH) {
        sendSseMessage(null, {
          type: 'error',
          runId: requestedRunId ?? '',
          code: 'PAYLOAD_TOO_LARGE',
          message: `Query too long (max ${AGENT_MAX_QUERY_LENGTH} chars)`,
          timestamp: new Date(now()).toISOString(),
        });
        return endResponse();
      }

      const safeQuery = sanitizeStreamQuery(rawQuery);

      pruneSessions();

      const requestedScopedKey = requestedRunId
        ? buildSessionKey(verifiedTenantId, verifiedUserId, requestedRunId)
        : undefined;
      const isExplicitResume = mode === 'resume';
      const isImplicitResume =
        mode === undefined &&
        Boolean(requestedScopedKey && sessions.has(requestedScopedKey));

      if (isExplicitResume || isImplicitResume) {
        const session = requestedScopedKey ? sessions.get(requestedScopedKey) : undefined;
        if (!requestedRunId || !session) {
          if (
            requestedRunId &&
            hasForeignSessionWithRunId(requestedRunId, verifiedTenantId, verifiedUserId)
          ) {
            sendSseMessage(null, {
              type: 'error',
              runId: requestedRunId,
              code: 'FORBIDDEN',
              message: 'Forbidden: stream belongs to another user or tenant',
              timestamp: new Date(now()).toISOString(),
            });
            return endResponse();
          }

          sendSseMessage(null, {
            type: 'session_status',
            runId: requestedRunId ?? '',
            status: 'not_found',
            replayedCount: 0,
            totalEvents: 0,
            code: 'SESSION_NOT_FOUND',
            message: 'Agent run session not found or expired.',
            timestamp: new Date(now()).toISOString(),
          });
          return endResponse();
        }

        if (session.tenantId !== verifiedTenantId || session.userId !== verifiedUserId) {
          sendSseMessage(null, {
            type: 'error',
            runId: session.runId,
            code: 'FORBIDDEN',
            message: 'Forbidden: stream belongs to another user or tenant',
            timestamp: new Date(now()).toISOString(),
          });
          return endResponse();
        }

        const incomingFingerprint = computeAgentRequestFingerprint({
          query: safeQuery,
          center: safeCenter,
          radiusMeters: safeRadiusMeters,
          erfNo: safeErfNo,
          suburb: safeSuburb,
        });

        if (incomingFingerprint !== session.fingerprint) {
          sendSseMessage(null, {
            type: 'error',
            runId: session.runId,
            code: 'RUN_FINGERPRINT_MISMATCH',
            message:
              'Cannot resume run: request parameters do not match the original session.',
            timestamp: new Date(now()).toISOString(),
          });
          return endResponse();
        }

        let replayedCount = 0;
        for (const item of session.events) {
          if (item.eventId > lastEventId) {
            sendSseMessage(item.eventId, item.event);
            replayedCount += 1;
          }
        }

        if (session.canceled || session.completed) {
          const status = session.canceled
            ? 'canceled'
            : session.error
              ? 'errored'
              : 'completed';
          const code = session.canceled
            ? 'RUN_CANCELED'
            : session.error
              ? 'RUN_ERRORED'
              : 'RUN_COMPLETED';
          const message = session.canceled
            ? 'Agent run was canceled.'
            : session.error
              ? `Agent run ended with error: ${session.error}`
              : 'Agent run already completed.';

          sendSseMessage(null, {
            type: 'session_status',
            runId: session.runId,
            status,
            replayedCount,
            totalEvents: session.events.length,
            code,
            message,
            timestamp: new Date(now()).toISOString(),
          });
          return endResponse();
        }

        const listener: AgentStreamListener = {
          write: (chunk: string) => {
            try {
              res.write(chunk);
            } catch {
              session.listeners.delete(listener);
            }
          },
          close: () => {
            session.listeners.delete(listener);
            endResponse();
          },
        };

        session.listeners.add(listener);

        res.on('close', () => {
          clearInterval(keepAlive);
          session.listeners.delete(listener);
        });
        return;
      }

      // Fresh run creation path (mode === 'run' or new runId)
      if (!safeQuery || safeQuery.trim().length === 0) {
        sendSseMessage(null, {
          type: 'error',
          runId: requestedRunId ?? '',
          code: 'INVALID_QUERY',
          message: 'Query is required',
          timestamp: new Date(now()).toISOString(),
        });
        return endResponse();
      }

      if (countActiveSessionsForTenant(verifiedTenantId) >= maxActiveSessionsPerTenant) {
        sendSseMessage(null, {
          type: 'error',
          runId: requestedRunId ?? '',
          code: 'CAPACITY_EXCEEDED',
          message:
            'Too many active agent runs for this workspace. Please wait for a run to finish or cancel an active run.',
          timestamp: new Date(now()).toISOString(),
        });
        return endResponse();
      }

      if (sessions.size >= maxSessions) {
        evictOldestInactiveSessions(maxSessions - 1);
      }
      if (sessions.size >= maxSessions) {
        sendSseMessage(null, {
          type: 'error',
          runId: requestedRunId ?? '',
          code: 'CAPACITY_EXCEEDED',
          message:
            'Agent stream capacity limit reached. Please try again shortly.',
          timestamp: new Date(now()).toISOString(),
        });
        return endResponse();
      }

      const runId =
        requestedRunId && requestedScopedKey && !sessions.has(requestedScopedKey)
          ? requestedRunId
          : crypto.randomUUID();
      const sessionKey = buildSessionKey(verifiedTenantId, verifiedUserId, runId);

      const fingerprint = computeAgentRequestFingerprint({
        query: safeQuery,
        center: safeCenter,
        radiusMeters: safeRadiusMeters,
        erfNo: safeErfNo,
        suburb: safeSuburb,
      });

      const abortController = new AbortController();
      const session: AgentRunSession = {
        runId,
        userId: verifiedUserId,
        tenantId: verifiedTenantId,
        fingerprint,
        createdAt: now(),
        events: [],
        bufferedBytes: 0,
        completed: false,
        canceled: false,
        abortController,
        listeners: new Set(),
      };
      sessions.set(sessionKey, session);

      let eventSeq = 0;

      const engine = createEngineImpl({
        fetch: createAbortableFetch(baseFetch, abortController.signal),
        now: () => new Date(now()),
        newId: () => crypto.randomUUID(),
        ...(deps.bylawRagSearch ? { bylawRagSearch: deps.bylawRagSearch } : {}),
        resolveHost,
      });

      const primaryListener: AgentStreamListener = {
        write: (chunk: string) => {
          try {
            res.write(chunk);
          } catch {
            session.listeners.delete(primaryListener);
          }
        },
        close: () => {
          session.listeners.delete(primaryListener);
          endResponse();
        },
      };
      session.listeners.add(primaryListener);

      const onStreamEvent = (event: AgentStreamEvent) => {
        if (session.canceled || session.abortController.signal.aborted) {
          return;
        }
        eventSeq += 1;
        const sseFormatted = formatSseFrame(eventSeq, event);
        const byteSize = Buffer.byteLength(sseFormatted, 'utf8');
        const buffered: BufferedAgentEvent = {
          eventId: eventSeq,
          event,
          timestamp: now(),
          byteSize,
        };
        session.events.push(buffered);
        session.bufferedBytes += byteSize;

        while (
          session.events.length > maxEventsPerSession ||
          (session.events.length > 0 && session.bufferedBytes > maxEventBytesPerSession)
        ) {
          const dropped = session.events.shift();
          if (dropped) {
            session.bufferedBytes = Math.max(0, session.bufferedBytes - dropped.byteSize);
          }
        }

        for (const listener of Array.from(session.listeners)) {
          listener.write(sseFormatted);
        }
      };

      res.on('close', () => {
        clearInterval(keepAlive);
        session.listeners.delete(primaryListener);
      });

      (async () => {
        try {
          await engine.run(
            {
              query: safeQuery,
              center: safeCenter,
              radiusMeters: safeRadiusMeters,
              erfNo: safeErfNo,
              suburb: safeSuburb,
            },
            {
              userId: verifiedUserId,
              tenantId: verifiedTenantId,
              sessionId: runId,
              traceId: crypto.randomUUID(),
              budgetRemainingCent: 200,
              signal: abortController.signal,
            },
            onStreamEvent
          );

          if (!session.canceled) {
            session.completed = true;
          }
        } catch (err) {
          session.completed = true;
          if (!session.canceled) {
            session.error = err instanceof Error ? err.message : String(err);
          }
        } finally {
          primaryListener.close();
          closeSessionListeners(session);
        }
      })();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: 'Stream setup failed', code: 'STREAM_ERROR', message });
    }
  };

  const cancelHandler = (req: Request, res: Response) => {
    const caller = extractIdentity(req);
    if (!caller) {
      return res.status(401).json({
        error: 'Authentication required',
        code: 'UNAUTHENTICATED',
      });
    }
    const { verifiedUserId, verifiedTenantId } = caller;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const runId =
      typeof body.runId === 'string' && body.runId.trim().length > 0
        ? body.runId.trim().slice(0, 128)
        : '';

    if (!runId) {
      return res.status(400).json({ error: 'runId is required', code: 'INVALID_RUN_ID' });
    }

    pruneSessions();

    const scopedKey = buildSessionKey(verifiedTenantId, verifiedUserId, runId);
    const session = sessions.get(scopedKey);
    if (!session) {
      if (hasForeignSessionWithRunId(runId, verifiedTenantId, verifiedUserId)) {
        return res.status(403).json({
          error: 'Forbidden: stream belongs to another user or tenant',
          code: 'FORBIDDEN',
        });
      }
      return res.status(404).json({
        error: 'Agent run session not found',
        code: 'SESSION_NOT_FOUND',
      });
    }

    if (session.tenantId !== verifiedTenantId || session.userId !== verifiedUserId) {
      return res.status(403).json({
        error: 'Forbidden: stream belongs to another user or tenant',
        code: 'FORBIDDEN',
      });
    }

    if (session.completed) {
      return res.status(200).json({
        ok: true,
        runId,
        status: session.canceled ? 'canceled' : 'completed',
        alreadyCompleted: true,
      });
    }

    session.canceled = true;
    session.completed = true;
    session.error = 'Canceled by user';
    session.abortController.abort(new Error('Canceled by user'));

    const cancelFrame = formatSseFrame(null, {
      type: 'session_status',
      runId: session.runId,
      status: 'canceled',
      replayedCount: 0,
      totalEvents: session.events.length,
      code: 'RUN_CANCELED',
      message: 'Agent run was canceled.',
      timestamp: new Date(now()).toISOString(),
    });

    for (const listener of Array.from(session.listeners)) {
      listener.write(cancelFrame);
      listener.close();
    }
    session.listeners.clear();

    return res.status(200).json({
      ok: true,
      runId,
      status: 'canceled',
    });
  };

  return {
    streamHandler,
    cancelHandler,
    sessions,
    pruneSessions,
    shutdown,
  };
}
