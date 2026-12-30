/**
 * ============================================================
 * FILE: src/server/routes/agentStreamRoutes.ts
 * PURPOSE:
 *   Express handlers for POST /api/agent/stream and POST /api/agent/stream/cancel.
 *   Validates authentication, query constraints, session capacity, ownership,
 *   and request fingerprints BEFORE flushing HTTP 200 SSE headers, delegates
 *   session lifecycle and bounded replay storage to AgentStreamSessionStore,
 *   mints server-side UUIDs for fresh runs, and propagates AbortSignal
 *   cancellation into AgentEngine and outbound tool fetches.
 *
 * RESPONSIBILITIES:
 *   - Compute deterministic SHA-256 request fingerprints over normalized query,
 *     viewport center, radiusMeters, erfNo, and suburb.
 *   - Fail closed on missing auth and isolate tenantless callers by
 *     decodedToken.uid (matching POST /api/agent/run).
 *   - Validate query presence, 2000-character query limit, session capacity,
 *     session existence, ownership, and request fingerprint before opening SSE.
 *   - Return structured JSON HTTP errors (400, 401, 403, 404, 409, 413, 429
 *     with Retry-After) prior to streaming.
 *   - Mint server-owned runIds returned via X-Agent-Run-Id and normalized SSE
 *     events instead of keying sessions on raw caller runIds.
 *   - Abort active AgentEngine runs and suppress further onStreamEvent emissions
 *     when canceled via POST /api/agent/stream/cancel or shutdown().
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts behind geminiLimiter and requireAuth(). Extracted into
 *   a standalone route module with injectable engine/store/clock dependencies
 *   for deterministic HTTP integration testing.
 *
 * KEY ELEMENTS:
 *   - computeAgentRequestFingerprint
 *   - createAgentStreamHandlers
 *   - AgentStreamRouteDeps
 *   - Re-exports from ./agentStreamSessionStore.ts
 *
 * DEPENDENCIES:
 *   - node:crypto, express
 *   - ../../agent-core/index.ts (createEngine, AgentStreamEvent)
 *   - ../authGuard.ts (AuthedRequest)
 *   - ./agentStreamSessionStore.ts (AgentStreamSessionStore, formatSseFrame)
 *
 * DATA FLOW:
 *   Input: Authenticated JSON POSTs to /api/agent/stream and /api/agent/stream/cancel.
 *   Output: Pre-SSE JSON errors (400/401/403/404/409/413/429), SSE event stream
 *     with X-Agent-Run-Id header (run_start, step_*, evidence_captured, done,
 *     error, session_status), or JSON cancellation response.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Extracted from server.ts and added explicit run/resume modes,
 *     request fingerprinting, structured session_status events, and server-side
 *     AbortController cancellation.
 *   - 2026-12-28: Extracted bounded AgentStreamSessionStore with caps, replay
 *     compaction, periodic sweep timer, shutdown(), fail-closed/UID-isolated
 *     identity extraction, server-minted runIds, and pre-SSE HTTP validation.
 *
 * AI AGENT NOTES:
 *   - Keep all request, capacity, ownership, and fingerprint checks strictly
 *     before res.writeHead(200, ...) so error responses return proper HTTP
 *     status codes with application/json bodies.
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
import {
  AGENT_SESSION_TTL_MS,
  AgentStreamSessionStore,
  formatSseFrame,
  type AgentRunSession,
  type AgentStreamListener,
  type AgentStreamSessionStoreOptions,
  type BufferedAgentEvent,
} from './agentStreamSessionStore.ts';

export {
  AGENT_SESSION_TTL_MS,
  AgentStreamSessionStore,
  type AgentRunSession,
  type AgentStreamListener,
  type AgentStreamSessionStoreOptions,
  type BufferedAgentEvent,
};

export const MAX_AGENT_QUERY_LENGTH = 2000;

export interface AgentStreamFingerprintInput {
  query?: string;
  center?: [number, number];
  radiusMeters?: number;
  erfNo?: string;
  suburb?: string;
}

export interface AgentStreamRouteDeps extends AgentStreamSessionStoreOptions {
  createEngine?: typeof createEngine;
  fetchImpl?: typeof fetch;
  store?: AgentStreamSessionStore;
  resolveHost?: HostResolver;
  bylawRagSearch?: AgentEngineDeps['bylawRagSearch'];
}

export function sanitizeStreamQuery(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let out = '';
  for (let i = 0; i < raw.length && out.length < MAX_AGENT_QUERY_LENGTH; i += 1) {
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

function openSseStream(res: Response, runId: string) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Agent-Run-Id': runId,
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

  return { sendSseMessage, keepAlive, endResponse };
}

export function createAgentStreamHandlers(deps: AgentStreamRouteDeps = {}) {
  const createEngineImpl = deps.createEngine ?? createEngine;
  const now = deps.now ?? (() => Date.now());
  const baseFetch = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const resolveHost: HostResolver =
    deps.resolveHost ?? ((hostname: string) => dnsLookup(hostname, { all: true }));

  const store =
    deps.store ??
    new AgentStreamSessionStore({
      now,
      newId: deps.newId,
      ttlMs: deps.ttlMs,
      maxTotalSessions: deps.maxTotalSessions,
      maxActiveRunsPerTenant: deps.maxActiveRunsPerTenant,
      maxActiveRunsPerUser: deps.maxActiveRunsPerUser,
      maxEventsPerSession: deps.maxEventsPerSession,
      maxBytesPerSession: deps.maxBytesPerSession,
      sweepIntervalMs: deps.sweepIntervalMs,
      retryAfterSeconds: deps.retryAfterSeconds,
    });

  const sessions = store.sessions;
  const pruneSessions = () => store.prune();
  const shutdown = () => store.shutdown();

  const extractIdentity = (
    req: Request
  ): { verifiedUserId: string; verifiedTenantId: string } | null => {
    const auth = (req as Partial<AuthedRequest>).auth;
    const decodedToken = auth?.decodedToken;
    const identity = auth?.identity;
    const verifiedUserId =
      typeof decodedToken?.uid === 'string' ? decodedToken.uid.trim() : '';
    if (!verifiedUserId || verifiedUserId.toLowerCase() === 'anonymous') {
      return null;
    }

    const identityTenant =
      typeof identity?.tenantId === 'string' && identity.tenantId.trim().length > 0
        ? identity.tenantId.trim()
        : undefined;
    const rawTokenTenant = (decodedToken as Record<string, unknown> | undefined)?.tenantId;
    const tokenTenant =
      typeof rawTokenTenant === 'string' && rawTokenTenant.trim().length > 0
        ? rawTokenTenant.trim()
        : undefined;

    const verifiedTenantId = identityTenant || tokenTenant || verifiedUserId;
    return { verifiedUserId, verifiedTenantId };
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

      const rawQuery = body.query;
      if (typeof rawQuery === 'string' && rawQuery.length > MAX_AGENT_QUERY_LENGTH) {
        return res.status(413).json({
          error: `Query too long (max ${MAX_AGENT_QUERY_LENGTH} chars)`,
          code: 'PAYLOAD_TOO_LARGE',
        });
      }

      const safeQuery = sanitizeStreamQuery(rawQuery);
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

      store.prune();

      const isExplicitResume = mode === 'resume';
      const isImplicitResume =
        mode === undefined && Boolean(requestedRunId && store.has(requestedRunId));

      if (isExplicitResume || isImplicitResume) {
        if (!requestedRunId || !store.has(requestedRunId)) {
          return res.status(404).json({
            error: 'Agent run session not found or expired.',
            code: 'SESSION_NOT_FOUND',
          });
        }

        const session = store.get(requestedRunId)!;
        if (session.tenantId !== verifiedTenantId || session.userId !== verifiedUserId) {
          return res.status(403).json({
            error: 'Forbidden: stream belongs to another user or tenant',
            code: 'FORBIDDEN',
          });
        }

        const incomingFingerprint = computeAgentRequestFingerprint({
          query: safeQuery,
          center: safeCenter,
          radiusMeters: safeRadiusMeters,
          erfNo: safeErfNo,
          suburb: safeSuburb,
        });

        if (incomingFingerprint !== session.fingerprint) {
          return res.status(409).json({
            error:
              'Cannot resume run: request parameters do not match the original session.',
            code: 'RUN_FINGERPRINT_MISMATCH',
          });
        }

        // All pre-SSE checks passed — open the SSE stream.
        const { sendSseMessage, keepAlive, endResponse } = openSseStream(
          res,
          session.runId
        );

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

      // Fresh run creation path
      if (typeof rawQuery !== 'string' || safeQuery.trim().length === 0) {
        return res.status(400).json({
          error: 'Query is required as a non-empty string',
          code: 'INVALID_QUERY',
        });
      }

      const fingerprint = computeAgentRequestFingerprint({
        query: safeQuery,
        center: safeCenter,
        radiusMeters: safeRadiusMeters,
        erfNo: safeErfNo,
        suburb: safeSuburb,
      });

      const created = store.createSession({
        userId: verifiedUserId,
        tenantId: verifiedTenantId,
        fingerprint,
      });

      if (created.ok === false) {
        res.setHeader('Retry-After', String(created.retryAfterSeconds));
        return res.status(429).json({
          error: created.message,
          code: created.code,
          retryAfterSeconds: created.retryAfterSeconds,
        });
      }

      const session = created.session;
      const runId = session.runId;

      // All pre-SSE checks passed — open the SSE stream with X-Agent-Run-Id.
      const { keepAlive, endResponse } = openSseStream(res, runId);

      let eventSeq = 0;

      const engine = createEngineImpl({
        fetch: createAbortableFetch(baseFetch, session.abortController.signal),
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
        // Normalize event.runId to the server-owned session runId so clients
        // resuming or canceling from run_start always address the store key.
        const normalizedEvent: AgentStreamEvent = {
          ...event,
          runId: session.runId,
        };
        store.appendEvent(session, eventSeq, normalizedEvent);

        const sseFormatted = formatSseFrame(eventSeq, normalizedEvent);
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
              signal: session.abortController.signal,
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
          for (const listener of Array.from(session.listeners)) {
            listener.close();
          }
          session.listeners.clear();
        }
      })();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Stream setup failed', code: 'STREAM_ERROR', message });
      } else {
        try {
          res.end();
        } catch {
          // Socket already closed
        }
      }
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

    store.prune();

    const session = store.get(runId);
    if (!session) {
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
    store,
    pruneSessions,
    shutdown,
  };
}
