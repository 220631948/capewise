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
 *   - 2026-12-31: Added WGS84/Null-Island corridor geometry parsing, vertex cap
 *     validation, fingerprinting, and forwarding into AgentEngine.run.
 *   - 2027-01-01: Added durable tenant-scoped Firestore activity persistence
 *     on run completion, error, and cancellation.
 *
 * AI AGENT NOTES:
 *   - Keep the 5-minute TTL pruning bound to prevent unbounded memory growth.
 *   - Always enforce session.tenantId and session.userId checks before replaying
 *     or canceling any session.
 * ============================================================
 */

import crypto from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import type { Request, Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import {
  createEngine,
  parseCorridorInput,
  type AgentEngineDeps,
  type AgentStreamEvent,
  type HostResolver,
  type LngLat,
} from '../../agent-core/index.ts';
import type { AuthedRequest } from '../authGuard.ts';
import type { PlanningAgentActivity } from '../../types/planning.ts';
import { createAgentGeocoderAdapter } from '../services/geocodingAdapter.ts';
import {
  recordPlanningAgentActivity,
  type RecordPlanningAgentActivityMeta,
} from '../services/planningAgentActivityStore.ts';

export const AGENT_SESSION_TTL_MS = 5 * 60 * 1000;

export interface AgentStreamFingerprintInput {
  query?: string;
  center?: [number, number];
  radiusMeters?: number;
  erfNo?: string;
  suburb?: string;
  corridorCoordinates?: LngLat[];
  corridorHalfWidthMeters?: number;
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
  query: string;
  suburb?: string;
  erfNo?: string;
  toolsInvoked: string[];
  activityRecorded: boolean;
  fingerprint: string;
  createdAt: number;
  events: BufferedAgentEvent[];
  completed: boolean;
  canceled: boolean;
  abortController: AbortController;
  finalResult?: unknown;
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
  geocoder?: AgentEngineDeps['geocoder'];
  getDb?: () => Firestore | null;
  recordActivity?: (
    tenantId: string,
    entry: PlanningAgentActivity,
    meta?: RecordPlanningAgentActivityMeta
  ) => Promise<void>;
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

  const normalizedCorridorCoords =
    Array.isArray(input.corridorCoordinates) && input.corridorCoordinates.length >= 2
      ? input.corridorCoordinates.map(([lng, lat]) => [
          Number(lng.toFixed(6)),
          Number(lat.toFixed(6)),
        ])
      : null;

  const normalizedCorridorHalfWidth =
    typeof input.corridorHalfWidthMeters === 'number' &&
    Number.isFinite(input.corridorHalfWidthMeters) &&
    input.corridorHalfWidthMeters > 0
      ? Math.round(input.corridorHalfWidthMeters * 100) / 100
      : null;

  const canonical = JSON.stringify({
    query: normalizedQuery,
    center: normalizedCenter,
    radiusMeters: normalizedRadius,
    erfNo: normalizedErfNo,
    suburb: normalizedSuburb,
    ...(normalizedCorridorCoords ? { corridorCoordinates: normalizedCorridorCoords } : {}),
    ...(normalizedCorridorHalfWidth !== null
      ? { corridorHalfWidthMeters: normalizedCorridorHalfWidth }
      : {}),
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
  const persistActivity =
    deps.recordActivity ??
    (deps.getDb
      ? (tenantId: string, entry: PlanningAgentActivity, meta?: RecordPlanningAgentActivityMeta) =>
          recordPlanningAgentActivity(deps.getDb!(), tenantId, entry, meta)
      : null);

  const recordSessionActivity = (
    session: AgentRunSession,
    status: PlanningAgentActivity['status'],
    message: string,
    evidenceRefId?: string
  ) => {
    if (!persistActivity || session.activityRecorded) {
      return;
    }
    session.activityRecorded = true;
    const uniqueTools = Array.from(new Set(session.toolsInvoked.filter(Boolean)));
    const toolLabel =
      uniqueTools.length > 0 ? uniqueTools.slice(0, 4).join(', ') : 'agent_stream';
    const contextParts = [session.erfNo ? `Erf ${session.erfNo}` : '', session.suburb || ''].filter(
      Boolean
    );
    const summaryPrefix = contextParts.length > 0 ? `[${contextParts.join(' · ')}] ` : '';
    const entry: PlanningAgentActivity = {
      id: `stream-${session.runId}`,
      timestamp: new Date(now()).toISOString(),
      action:
        status === 'success'
          ? 'Completed planning agent stream'
          : 'Planning agent stream ended with warning',
      toolInvoked: toolLabel,
      inputParamsSummary: `${summaryPrefix}${session.query}`.slice(0, 160),
      status,
      message: message.slice(0, 300),
      ...(evidenceRefId ? { evidenceRefId } : {}),
    };
    void persistActivity(session.tenantId, entry, {
      userId: session.userId,
      source: 'agent_stream',
    }).catch(() => {
      // Never fail or abort an SSE response due to audit log persistence errors
    });
  };

  const sessions = new Map<string, AgentRunSession>();

  const pruneSessions = () => {
    const currentNow = now();
    for (const [runId, session] of sessions.entries()) {
      if (currentNow - session.createdAt > ttlMs) {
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
      const parsedCorridor = parseCorridorInput(body);
      if (parsedCorridor.error) {
        return res.status(400).json({
          error: parsedCorridor.error,
          code: 'INVALID_CORRIDOR',
        });
      }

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
          corridorCoordinates: parsedCorridor.corridorCoordinates,
          corridorHalfWidthMeters: parsedCorridor.corridorHalfWidthMeters,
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
        corridorCoordinates: parsedCorridor.corridorCoordinates,
        corridorHalfWidthMeters: parsedCorridor.corridorHalfWidthMeters,
      });

      const abortController = new AbortController();
      const session: AgentRunSession = {
        runId,
        userId: verifiedUserId,
        tenantId: verifiedTenantId,
        query: safeQuery,
        suburb: safeSuburb,
        erfNo: safeErfNo,
        toolsInvoked: [],
        activityRecorded: false,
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

      const abortableFetch = createAbortableFetch(baseFetch, abortController.signal);
      const engine = createEngineImpl({
        fetch: abortableFetch,
        now: () => new Date(now()),
        newId: () => crypto.randomUUID(),
        ...(deps.bylawRagSearch ? { bylawRagSearch: deps.bylawRagSearch } : {}),
        geocoder:
          deps.geocoder ?? createAgentGeocoderAdapter({ fetchImpl: abortableFetch }),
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
        if (event.type === 'step_complete' && event.toolName) {
          session.toolsInvoked.push(event.toolName);
        } else if (event.type === 'run_start' && Array.isArray(event.plan?.steps)) {
          for (const step of event.plan.steps) {
            if (step.toolName) session.toolsInvoked.push(step.toolName);
          }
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

      (async () => {
        try {
          const run = await engine.run(
            {
              query: safeQuery,
              center: safeCenter,
              radiusMeters: safeRadiusMeters,
              erfNo: safeErfNo,
              suburb: safeSuburb,
              corridorCoordinates: parsedCorridor.corridorCoordinates,
              corridorLineString: parsedCorridor.corridorLineString,
              corridorHalfWidthMeters: parsedCorridor.corridorHalfWidthMeters,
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
            session.finalResult = run;
            if (Array.isArray(run?.stepResults)) {
              for (const stepRes of run.stepResults) {
                if (stepRes.toolName) session.toolsInvoked.push(stepRes.toolName);
              }
            }
            const firstEvidenceId = Array.isArray(run?.evidence) ? run.evidence[0]?.id : undefined;
            const stepCount = Array.isArray(run?.stepResults) ? run.stepResults.length : 0;
            const failedSteps = Array.isArray(run?.stepResults)
              ? run.stepResults.filter((s) => !s.ok).length
              : 0;
            const status: PlanningAgentActivity['status'] =
              failedSteps > 0 && failedSteps === stepCount ? 'warning' : 'success';
            const areaSuffix = safeSuburb ? ` for ${safeSuburb}` : '';
            recordSessionActivity(
              session,
              status,
              `Completed ${stepCount} step(s)${areaSuffix}`,
              firstEvidenceId
            );
          }
        } catch (err) {
          session.completed = true;
          if (!session.canceled) {
            session.error = err instanceof Error ? err.message : String(err);
            recordSessionActivity(
              session,
              'warning',
              `Stream failed: ${session.error}`
            );
          }
        } finally {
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

    session.canceled = true;
    session.completed = true;
    session.error = 'Canceled by user';
    session.abortController.abort(new Error('Canceled by user'));
    recordSessionActivity(session, 'warning', 'Agent run canceled by user.');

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
