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
 *
 * AI AGENT NOTES:
 *   - Keep the 5-minute TTL pruning bound to prevent unbounded memory growth.
 *   - Always enforce session.tenantId and session.userId checks before replaying
 *     or canceling any session.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  createEngine,
  type AgentConversationTurn,
  type AgentRunResult,
  type AgentStepResult,
  type AgentStreamEvent,
} from '../../agent-core/index.ts';
import type { AuthedRequest } from '../authGuard.ts';
import { scrubObject } from '../middleware/llmPayloadScrubber.ts';

export const AGENT_SESSION_TTL_MS = 5 * 60 * 1000;
export const MAX_CONVERSATION_TURNS = 10;
export const MAX_WORKING_PARCEL_IDS = 100;
export const MAX_CONVERSATIONS = 500;

export interface AgentStreamFingerprintInput {
  query?: string;
  center?: [number, number];
  radiusMeters?: number;
  erfNo?: string;
  suburb?: string;
  conversationId?: string;
  conversationHistory?: AgentConversationTurn[];
  workingParcelIds?: string[];
}

export interface AgentConversationMemory {
  conversationId: string;
  userId: string;
  tenantId: string;
  turns: AgentConversationTurn[];
  workingParcelIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface AgentConversationStore {
  get(conversationId: string): AgentConversationMemory | undefined;
  set(conversationId: string, memory: AgentConversationMemory): void;
  delete(conversationId: string): void;
  prune(nowMs: number, ttlMs: number): void;
}

export class InMemoryAgentConversationStore implements AgentConversationStore {
  private readonly store = new Map<string, AgentConversationMemory>();
  private readonly maxEntries: number;

  constructor(maxEntries: number = MAX_CONVERSATIONS) {
    this.maxEntries = maxEntries > 0 ? maxEntries : MAX_CONVERSATIONS;
  }

  get(conversationId: string): AgentConversationMemory | undefined {
    return this.store.get(conversationId);
  }

  set(conversationId: string, memory: AgentConversationMemory): void {
    if (!this.store.has(conversationId) && this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(conversationId, memory);
  }

  delete(conversationId: string): void {
    this.store.delete(conversationId);
  }

  prune(nowMs: number, ttlMs: number): void {
    for (const [id, entry] of this.store.entries()) {
      if (nowMs - entry.updatedAt > ttlMs) {
        this.store.delete(id);
      }
    }
  }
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
  finalResult?: unknown;
  error?: string;
  listeners: Set<AgentStreamListener>;
  conversationId?: string;
  conversationHistorySnapshot?: AgentConversationTurn[];
  workingParcelIdsSnapshot?: string[];
}

export interface AgentStreamRouteDeps {
  createEngine?: typeof createEngine;
  now?: () => number;
  fetchImpl?: typeof fetch;
  ttlMs?: number;
  conversationStore?: AgentConversationStore;
  conversationTtlMs?: number;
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

export function parseSafeWorkingParcelIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const deduped = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string') {
      const cleaned = sanitizeStreamQuery(item).trim().slice(0, 64);
      if (cleaned.length > 0) {
        deduped.add(cleaned);
        if (deduped.size >= MAX_WORKING_PARCEL_IDS) break;
      }
    }
  }
  return [...deduped];
}

export function parseSafeConversationHistory(
  raw: unknown
): AgentConversationTurn[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const turns: AgentConversationTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const role = rec.role === 'user' || rec.role === 'assistant' ? rec.role : null;
    const content = sanitizeStreamQuery(rec.content).trim();
    if (!role || content.length === 0) continue;
    const timestamp =
      typeof rec.timestamp === 'string' && rec.timestamp.trim().length > 0
        ? rec.timestamp.trim().slice(0, 64)
        : undefined;
    turns.push(timestamp ? { role, content, timestamp } : { role, content });
  }
  return turns.slice(-MAX_CONVERSATION_TURNS);
}

function extractParcelIdsFromObject(
  value: unknown,
  out: Set<string>,
  depth: number = 0
): void {
  if (depth > 5 || out.size >= MAX_WORKING_PARCEL_IDS || !value || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      extractParcelIdsFromObject(item, out, depth + 1);
      if (out.size >= MAX_WORKING_PARCEL_IDS) break;
    }
    return;
  }
  const rec = value as Record<string, unknown>;
  const parcelKeys = ['erfNo', 'erf', 'ERF', 'ERF_NO', 'PRTY_NMBR', 'parcelId', 'SG26', 'sg26'];
  for (const key of parcelKeys) {
    const candidate = rec[key];
    if (typeof candidate === 'string' || typeof candidate === 'number') {
      const cleaned = String(candidate).trim().slice(0, 64);
      if (cleaned.length > 0) {
        out.add(cleaned);
      }
    }
  }
  for (const entry of Object.values(rec)) {
    if (entry && typeof entry === 'object') {
      extractParcelIdsFromObject(entry, out, depth + 1);
      if (out.size >= MAX_WORKING_PARCEL_IDS) break;
    }
  }
}

function extractDiscoveredParcelIds(stepResults: AgentStepResult[]): string[] {
  const discovered = new Set<string>();
  for (const step of stepResults) {
    if (!step.ok || !step.result) continue;
    for (const content of step.result.content) {
      if (content.type === 'json') {
        extractParcelIdsFromObject(content.data, discovered);
      }
    }
  }
  return [...discovered].slice(0, MAX_WORKING_PARCEL_IDS);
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

  const normalizedConversationId =
    typeof input.conversationId === 'string' && input.conversationId.trim().length > 0
      ? input.conversationId.trim().slice(0, 128).toLowerCase()
      : null;

  const normalizedConversationHistory = Array.isArray(input.conversationHistory)
    ? input.conversationHistory
        .slice(-MAX_CONVERSATION_TURNS)
        .map((turn) => ({
          role: turn.role,
          content: sanitizeStreamQuery(turn.content)
            .trim()
            .replace(/\s+/g, ' ')
            .toLowerCase(),
        }))
    : [];

  const normalizedWorkingParcelIds = Array.isArray(input.workingParcelIds)
    ? [
        ...new Set(
          input.workingParcelIds
            .map((id) => sanitizeStreamQuery(id).trim().slice(0, 64).toLowerCase())
            .filter((id) => id.length > 0)
        ),
      ].sort()
    : [];

  const canonical = JSON.stringify({
    query: normalizedQuery,
    center: normalizedCenter,
    radiusMeters: normalizedRadius,
    erfNo: normalizedErfNo,
    suburb: normalizedSuburb,
    conversationId: normalizedConversationId,
    conversationHistory: normalizedConversationHistory,
    workingParcelIds: normalizedWorkingParcelIds,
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
  const ttlMs = deps.ttlMs ?? AGENT_SESSION_TTL_MS;
  const conversationTtlMs = deps.conversationTtlMs ?? ttlMs;
  const conversationStore: AgentConversationStore =
    deps.conversationStore ?? new InMemoryAgentConversationStore();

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
    conversationStore.prune(currentNow, conversationTtlMs);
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

      const rawConversationId = body.conversationId ?? body.sessionId;
      const requestedConversationId =
        typeof rawConversationId === 'string' && rawConversationId.trim().length > 0
          ? rawConversationId.trim().slice(0, 128)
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
      const explicitWorkingParcelIds = parseSafeWorkingParcelIds(body.workingParcelIds);
      const explicitConversationHistory = parseSafeConversationHistory(body.conversationHistory);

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

        const resumeConversationId =
          requestedConversationId !== undefined
            ? requestedConversationId
            : session.conversationId;
        const matchesSessionConversation =
          resumeConversationId === session.conversationId;

        const incomingFingerprint = computeAgentRequestFingerprint({
          query: safeQuery,
          center: safeCenter,
          radiusMeters: safeRadiusMeters,
          erfNo: safeErfNo,
          suburb: safeSuburb,
          conversationId: resumeConversationId,
          conversationHistory:
            explicitConversationHistory ??
            (matchesSessionConversation ? session.conversationHistorySnapshot : []),
          workingParcelIds:
            explicitWorkingParcelIds ??
            (matchesSessionConversation ? session.workingParcelIdsSnapshot : []),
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

      // Enforce tenant & user ownership on conversational working memory
      let existingMemory: AgentConversationMemory | undefined;
      if (requestedConversationId) {
        existingMemory = conversationStore.get(requestedConversationId);
        if (
          existingMemory &&
          (existingMemory.tenantId !== verifiedTenantId ||
            existingMemory.userId !== verifiedUserId)
        ) {
          sendSseMessage(null, {
            type: 'error',
            runId: requestedRunId ?? '',
            code: 'FORBIDDEN',
            message: 'Forbidden: conversation session belongs to another user or tenant',
            timestamp: new Date(now()).toISOString(),
          });
          return endResponse();
        }
      }

      const effectiveConversationHistory: AgentConversationTurn[] =
        explicitConversationHistory ??
        (existingMemory ? [...existingMemory.turns] : []);

      const mergedParcelSet = new Set<string>(existingMemory?.workingParcelIds ?? []);
      for (const id of explicitWorkingParcelIds ?? []) {
        mergedParcelSet.add(id);
      }
      if (safeErfNo) {
        mergedParcelSet.add(safeErfNo);
      }
      const effectiveWorkingParcelIds = [...mergedParcelSet].slice(
        0,
        MAX_WORKING_PARCEL_IDS
      );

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
        conversationId: requestedConversationId,
        conversationHistory: effectiveConversationHistory,
        workingParcelIds: effectiveWorkingParcelIds,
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
        conversationId: requestedConversationId,
        conversationHistorySnapshot: effectiveConversationHistory,
        workingParcelIdsSnapshot: effectiveWorkingParcelIds,
      };
      sessions.set(runId, session);

      let eventSeq = 0;

      const engine = createEngineImpl({
        fetch: createAbortableFetch(baseFetch, abortController.signal),
        now: () => new Date(now()),
        newId: () => crypto.randomUUID(),
        scrubPayload: <T>(payload: T) => scrubObject(payload),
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

      (async () => {
        try {
          const run: AgentRunResult = await engine.run(
            {
              query: safeQuery,
              center: safeCenter,
              radiusMeters: safeRadiusMeters,
              erfNo: safeErfNo,
              suburb: safeSuburb,
              ...(effectiveConversationHistory.length > 0
                ? { conversationHistory: effectiveConversationHistory }
                : {}),
              ...(effectiveWorkingParcelIds.length > 0
                ? { workingParcelIds: effectiveWorkingParcelIds }
                : {}),
            },
            {
              userId: verifiedUserId,
              tenantId: verifiedTenantId,
              sessionId: requestedConversationId ?? runId,
              traceId: crypto.randomUUID(),
              budgetRemainingCent: 200,
              signal: abortController.signal,
            },
            onStreamEvent
          );

          if (!session.canceled) {
            session.completed = true;
            session.finalResult = run;

            if (requestedConversationId) {
              const currentNow = now();
              const isoNow = new Date(currentNow).toISOString();
              const discoveredParcels = extractDiscoveredParcelIds(
                run.stepResults ?? []
              );
              const updatedParcels = [
                ...new Set([...effectiveWorkingParcelIds, ...discoveredParcels]),
              ].slice(0, MAX_WORKING_PARCEL_IDS);

              const priorMemory = conversationStore.get(requestedConversationId);
              if (
                !priorMemory ||
                (priorMemory.tenantId === verifiedTenantId &&
                  priorMemory.userId === verifiedUserId)
              ) {
                const updatedTurns: AgentConversationTurn[] = [
                  ...(priorMemory?.turns ?? effectiveConversationHistory),
                  { role: 'user' as const, content: safeQuery, timestamp: isoNow },
                  {
                    role: 'assistant' as const,
                    content: sanitizeStreamQuery(run.answer ?? '').slice(0, 2000),
                    timestamp: isoNow,
                  },
                ].slice(-MAX_CONVERSATION_TURNS);

                conversationStore.set(requestedConversationId, {
                  conversationId: requestedConversationId,
                  userId: verifiedUserId,
                  tenantId: verifiedTenantId,
                  turns: updatedTurns,
                  workingParcelIds: updatedParcels,
                  createdAt: priorMemory?.createdAt ?? currentNow,
                  updatedAt: currentNow,
                });
              }
            }
          }
        } catch (err) {
          session.completed = true;
          if (!session.canceled) {
            session.error = err instanceof Error ? err.message : String(err);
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
    conversationStore,
    pruneSessions,
  };
}
