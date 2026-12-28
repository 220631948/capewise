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
 *   - Maintain the 5-minute in-memory AgentRunSession ring buffer with pruning.
 *   - Enforce tenantId and userId authorization on both resume and cancel.
 *   - Support explicit mode ('run' | 'resume') with backwards-compatible defaults.
 *   - Abort active AgentEngine runs and suppress further onStreamEvent emissions
 *     when canceled via POST /api/agent/stream/cancel.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts behind geminiLimiter and requireAuth(). Extracted into
 *   a standalone route module with injectable engine/clock dependencies for
 *   deterministic HTTP integration testing.
 *
 * KEY ELEMENTS:
 *   - computeAgentRequestFingerprint
 *   - createAgentStreamHandlers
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
 *   - 2026-12-28: Added active per-run wall-clock deadlines (AGENT_RUN_DEADLINE_MS)
 *     to /api/agent/stream and exported createAgentRunHandler for /api/agent/run
 *     with AbortSignal.any composition and guaranteed timer cleanup in finally.
 *
 * AI AGENT NOTES:
 *   - Keep the 5-minute TTL pruning bound to prevent unbounded memory growth.
 *   - Always enforce session.tenantId and session.userId checks before replaying
 *     or canceling any session.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { createEngine, type AgentStreamEvent } from '../../agent-core/index.ts';
import type { AuthedRequest } from '../authGuard.ts';

export const AGENT_SESSION_TTL_MS = 5 * 60 * 1000;
export const AGENT_RUN_DEADLINE_MS = 60 * 1000;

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
  completed: boolean;
  canceled: boolean;
  abortController: AbortController;
  deadlineTimer?: ReturnType<typeof setTimeout>;
  finalResult?: unknown;
  error?: string;
  listeners: Set<AgentStreamListener>;
}

export interface AgentStreamRouteDeps {
  createEngine?: typeof createEngine;
  now?: () => number;
  fetchImpl?: typeof fetch;
  ttlMs?: number;
  runTimeoutMs?: number;
}

export function sanitizeStreamQuery(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let out = '';
  for (let i = 0; i < raw.length && out.length < 2000; i += 1) {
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

export function createAgentRunHandler(deps: AgentStreamRouteDeps = {}) {
  const createEngineImpl = deps.createEngine ?? createEngine;
  const now = deps.now ?? (() => Date.now());
  const baseFetch = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const runTimeoutMs =
    typeof deps.runTimeoutMs === 'number' &&
    Number.isFinite(deps.runTimeoutMs) &&
    deps.runTimeoutMs > 0
      ? Math.floor(deps.runTimeoutMs)
      : AGENT_RUN_DEADLINE_MS;

  return async (req: Request, res: Response) => {
    const auth = (req as AuthedRequest).auth;
    const decodedToken = auth?.decodedToken;
    const identity = auth?.identity;
    if (!decodedToken) {
      return res.status(401).json({ error: 'Unauthorized', code: 'UNAUTHORIZED' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const query = body.query;
    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      return res.status(400).json({ error: 'Query is required as a non-empty string', code: 'INVALID_QUERY' });
    }
    if (query.length > 2000) {
      return res.status(413).json({ error: 'Query too long (max 2000 chars)', code: 'PAYLOAD_TOO_LARGE' });
    }
    const safeQuery = sanitizeStreamQuery(query);
    const safeCenter = parseSafeCenter(body.center);

    const verifiedUserId = decodedToken.uid;
    const verifiedTenantId =
      identity?.tenantId ||
      ((decodedToken as Record<string, unknown> | undefined)?.tenantId as string | undefined) ||
      decodedToken.uid;

    const deadlineController = new AbortController();
    const clientAbortController = new AbortController();
    let timedOut = false;

    const deadlineTimer = setTimeout(() => {
      timedOut = true;
      const timeoutErr = new Error(`Agent run exceeded deadline of ${runTimeoutMs}ms`);
      timeoutErr.name = 'TimeoutError';
      deadlineController.abort(timeoutErr);
    }, runTimeoutMs);
    if (typeof deadlineTimer.unref === 'function') {
      deadlineTimer.unref();
    }

    const onClientClose = () => {
      if (!res.writableEnded) {
        const abortErr = new Error('Client disconnected');
        abortErr.name = 'AbortError';
        clientAbortController.abort(abortErr);
      }
    };
    res.on('close', onClientClose);

    const runSignal =
      typeof AbortSignal.any === 'function'
        ? AbortSignal.any([deadlineController.signal, clientAbortController.signal])
        : deadlineController.signal;

    try {
      const engine = createEngineImpl({
        fetch: createAbortableFetch(baseFetch, runSignal),
        now: () => new Date(now()),
        newId: () => crypto.randomUUID(),
      });

      const run = await engine.run(
        {
          query: safeQuery,
          center: safeCenter,
          radiusMeters:
            typeof body.radiusMeters === 'number' && body.radiusMeters > 0
              ? body.radiusMeters
              : undefined,
          erfNo: typeof body.erfNo === 'string' ? body.erfNo.slice(0, 64) : undefined,
          suburb: typeof body.suburb === 'string' ? body.suburb.slice(0, 64) : undefined,
        },
        {
          userId: verifiedUserId,
          tenantId: verifiedTenantId,
          sessionId: String(typeof body.sessionId === 'string' ? body.sessionId : 'cli').slice(0, 64),
          traceId: crypto.randomUUID(),
          budgetRemainingCent: 200,
          signal: runSignal,
        }
      );

      if (!res.headersSent) {
        res.json({ run });
      }
    } catch (err) {
      if (res.headersSent) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      if (timedOut || (err instanceof Error && err.name === 'TimeoutError')) {
        res.status(504).json({
          error: 'Agent run timed out',
          code: 'AGENT_RUN_TIMEOUT',
          message,
        });
        return;
      }
      res.status(500).json({ error: 'Agent run failed', code: 'AGENT_RUN_ERROR', message });
    } finally {
      clearTimeout(deadlineTimer);
      res.off('close', onClientClose);
    }
  };
}

export function createAgentStreamHandlers(deps: AgentStreamRouteDeps = {}) {
  const createEngineImpl = deps.createEngine ?? createEngine;
  const now = deps.now ?? (() => Date.now());
  const baseFetch = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const ttlMs = deps.ttlMs ?? AGENT_SESSION_TTL_MS;
  const runTimeoutMs =
    typeof deps.runTimeoutMs === 'number' &&
    Number.isFinite(deps.runTimeoutMs) &&
    deps.runTimeoutMs > 0
      ? Math.floor(deps.runTimeoutMs)
      : AGENT_RUN_DEADLINE_MS;

  const sessions = new Map<string, AgentRunSession>();

  const pruneSessions = () => {
    const currentNow = now();
    for (const [runId, session] of sessions.entries()) {
      if (currentNow - session.createdAt > ttlMs) {
        if (session.deadlineTimer) {
          clearTimeout(session.deadlineTimer);
          session.deadlineTimer = undefined;
        }
        if (!session.completed && !session.abortController.signal.aborted) {
          session.canceled = true;
          session.completed = true;
          session.abortController.abort(new Error('Agent session expired'));
          for (const listener of session.listeners) {
            listener.close();
          }
          session.listeners.clear();
        }
        sessions.delete(runId);
      }
    }
  };

  const extractIdentity = (req: Request) => {
    const auth = (req as AuthedRequest).auth;
    const decodedToken = auth?.decodedToken;
    const identity = auth?.identity;
    const verifiedUserId = decodedToken?.uid || 'anonymous';
    const verifiedTenantId =
      identity?.tenantId || (decodedToken as Record<string, unknown> | undefined)?.tenantId as string | undefined || 'default';
    return { verifiedUserId, verifiedTenantId };
  };

  const streamHandler = async (req: Request, res: Response) => {
    const { verifiedUserId, verifiedTenantId } = extractIdentity(req);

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

      const safeQuery = sanitizeStreamQuery(body.query);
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

      pruneSessions();

      const isExplicitResume = mode === 'resume';
      const isImplicitResume =
        mode === undefined && Boolean(requestedRunId && sessions.has(requestedRunId));

      if (isExplicitResume || isImplicitResume) {
        if (!requestedRunId || !sessions.has(requestedRunId)) {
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

        const session = sessions.get(requestedRunId)!;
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

      const runId =
        requestedRunId && !sessions.has(requestedRunId)
          ? requestedRunId
          : crypto.randomUUID();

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
        completed: false,
        canceled: false,
        abortController,
        listeners: new Set(),
      };
      sessions.set(runId, session);

      let eventSeq = 0;

      const engine = createEngineImpl({
        fetch: createAbortableFetch(baseFetch, abortController.signal),
        now: () => new Date(now()),
        newId: () => crypto.randomUUID(),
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
        const buffered: BufferedAgentEvent = {
          eventId: eventSeq,
          event,
          timestamp: now(),
        };
        session.events.push(buffered);

        const sseFormatted = formatSseFrame(eventSeq, event);
        for (const listener of Array.from(session.listeners)) {
          listener.write(sseFormatted);
        }
      };

      res.on('close', () => {
        clearInterval(keepAlive);
        session.listeners.delete(primaryListener);
      });

      const deadlineTimer = setTimeout(() => {
        if (session.completed || session.canceled) {
          return;
        }
        const timeoutMessage = `Agent run exceeded deadline of ${runTimeoutMs}ms`;
        const timeoutErr = new Error(timeoutMessage);
        timeoutErr.name = 'TimeoutError';

        onStreamEvent({
          type: 'error',
          runId,
          message: timeoutMessage,
          code: 'AGENT_RUN_TIMEOUT',
          timestamp: new Date(now()).toISOString(),
        });

        session.completed = true;
        session.error = timeoutMessage;
        session.abortController.abort(timeoutErr);

        for (const listener of Array.from(session.listeners)) {
          listener.close();
        }
        session.listeners.clear();
      }, runTimeoutMs);
      if (typeof deadlineTimer.unref === 'function') {
        deadlineTimer.unref();
      }
      session.deadlineTimer = deadlineTimer;

      (async () => {
        try {
          const run = await engine.run(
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

          if (!session.canceled && !session.completed) {
            session.completed = true;
            session.finalResult = run;
          }
        } catch (err) {
          session.completed = true;
          if (!session.canceled && !session.error) {
            session.error = err instanceof Error ? err.message : String(err);
          }
        } finally {
          clearTimeout(deadlineTimer);
          session.deadlineTimer = undefined;
          primaryListener.close();
          for (const listener of session.listeners) {
            listener.close();
          }
          session.listeners.clear();
        }
      })();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: 'Stream setup failed', code: 'STREAM_ERROR', message });
    }
  };

  const cancelHandler = (req: Request, res: Response) => {
    const { verifiedUserId, verifiedTenantId } = extractIdentity(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const runId =
      typeof body.runId === 'string' && body.runId.trim().length > 0
        ? body.runId.trim().slice(0, 128)
        : '';

    if (!runId) {
      return res.status(400).json({ error: 'runId is required', code: 'INVALID_RUN_ID' });
    }

    pruneSessions();

    const session = sessions.get(runId);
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

    if (session.deadlineTimer) {
      clearTimeout(session.deadlineTimer);
      session.deadlineTimer = undefined;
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
  };
}
