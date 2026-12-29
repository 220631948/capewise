/**
 * ============================================================
 * FILE: src/server/routes/agentStreamSessionStore.ts
 * PURPOSE:
 *   Bounded in-memory session store for POST /api/agent/stream and
 *   POST /api/agent/stream/cancel. Enforces global, per-tenant, and per-user
 *   session caps, bounds per-session replay buffers by event count and
 *   serialized byte size, compacts duplicate tool payloads in buffered
 *   step_complete and done events, sweeps expired sessions on a periodic
 *   unref'd timer, and supports graceful shutdown cleanup.
 *
 * RESPONSIBILITIES:
 *   - Mint server-owned session runIds via injectable UUID generator.
 *   - Enforce global active-and-retained session cap, per-tenant active run
 *     cap, and per-user active run cap.
 *   - Bound per-session event replay buffers by count and UTF-8 byte size.
 *   - Compact buffered step_complete and done events to avoid retaining
 *     duplicate full tool payloads in memory.
 *   - Periodically prune expired sessions on an unref'd background timer.
 *   - Abort active runs, notify/close open SSE listeners, clear timers, and
 *     empty the store during server shutdown.
 *
 * ARCHITECTURE ROLE:
 *   Extracted session state manager consumed by agentStreamRoutes.ts.
 *   Framework-free (no Express imports) with injectable clock, ID generator,
 *   and limit configuration for deterministic unit and integration testing.
 *
 * KEY ELEMENTS:
 *   - AGENT_SESSION_TTL_MS and default cap constants
 *   - AgentRunSession, BufferedAgentEvent, AgentStreamListener
 *   - compactEventForReplay, formatSseFrame
 *   - AgentStreamSessionStore
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - ../../agent-core/index.ts (AgentStreamEvent, AgentStepResult, ToolResult)
 *
 * DATA FLOW:
 *   Input:  Session creation requests, AgentStreamEvent emissions, cancel and
 *           shutdown signals.
 *   Output: Bounded AgentRunSession records, compacted replay events, and
 *           capacity rejection descriptors.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from agentStreamRoutes.ts with global/tenant/user
 *     caps, event count + byte bounds, replay compaction, periodic unref'd
 *     sweep timer, and graceful shutdown cleanup.
 *
 * AI AGENT NOTES:
 *   - Never retain unused full run results (no session.finalResult field).
 *   - Always call .unref() on the background sweep timer so CLI/test processes
 *     exit cleanly even if shutdown() is not invoked.
 * ============================================================
 */

import crypto from 'node:crypto';
import type {
  AgentStepResult,
  AgentStreamEvent,
  ToolResult,
} from '../../agent-core/index.ts';

export const AGENT_SESSION_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_MAX_TOTAL_SESSIONS = 100;
export const DEFAULT_MAX_ACTIVE_RUNS_PER_TENANT = 10;
export const DEFAULT_MAX_ACTIVE_RUNS_PER_USER = 3;
export const DEFAULT_MAX_EVENTS_PER_SESSION = 200;
export const DEFAULT_MAX_BYTES_PER_SESSION = 512 * 1024;
export const DEFAULT_SWEEP_INTERVAL_MS = 30 * 1000;
export const DEFAULT_RETRY_AFTER_SECONDS = 15;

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

export interface AgentStreamSessionStoreOptions {
  now?: () => number;
  newId?: () => string;
  ttlMs?: number;
  maxTotalSessions?: number;
  maxActiveRunsPerTenant?: number;
  maxActiveRunsPerUser?: number;
  maxEventsPerSession?: number;
  maxBytesPerSession?: number;
  sweepIntervalMs?: number;
  retryAfterSeconds?: number;
}

export type CapacityRejectionReason = 'global_limit' | 'tenant_limit' | 'user_limit';

export type CreateSessionResult =
  | { ok: true; session: AgentRunSession }
  | {
      ok: false;
      code: 'CAPACITY_EXCEEDED';
      reason: CapacityRejectionReason;
      message: string;
      retryAfterSeconds: number;
    };

export function formatSseFrame(eventId: number | null, event: AgentStreamEvent): string {
  const idLine = eventId !== null ? `id: ${eventId}\n` : '';
  return `${idLine}event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function measureUtf8Bytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function compactStepResultForDone(step: AgentStepResult): AgentStepResult {
  // Drop duplicate full tool result payloads from `done.result.stepResults`
  // because each step's result was already streamed in `step_complete`.
  const compacted: AgentStepResult = {
    stepId: step.stepId,
    toolName: step.toolName,
    ok: step.ok,
  };
  if (step.error !== undefined) {
    compacted.error = step.error;
  }
  return compacted;
}

function compactToolResultForReplay(result: ToolResult, maxBytes: number): ToolResult {
  // Evidence items are already emitted individually via `evidence_captured`,
  // so avoid duplicating them inside buffered `step_complete.result`.
  const withoutDuplicateEvidence: ToolResult = {
    content: result.content,
    evidence: [],
  };
  if (result.annotations !== undefined) {
    withoutDuplicateEvidence.annotations = result.annotations;
  }

  if (measureUtf8Bytes(withoutDuplicateEvidence) <= maxBytes) {
    return withoutDuplicateEvidence;
  }

  return {
    content: [
      {
        type: 'text',
        text: '[tool result omitted from replay buffer due to size limit]',
      },
    ],
    evidence: [],
  };
}

/**
 * Compacts an AgentStreamEvent before storing it in the in-memory replay ring
 * buffer so duplicate full tool results are not retained twice and oversized
 * payloads remain within `maxBytes`.
 */
export function compactEventForReplay(
  event: AgentStreamEvent,
  maxBytes: number
): { event: AgentStreamEvent; byteSize: number } {
  let candidate: AgentStreamEvent = event;

  if (event.type === 'done') {
    const compactedDone: AgentStreamEvent = {
      ...event,
      result: {
        ...event.result,
        stepResults: event.result.stepResults.map(compactStepResultForDone),
        // Evidence items were already emitted individually via `evidence_captured`.
        evidence: [],
      },
    };
    candidate = compactedDone;

    if (measureUtf8Bytes(candidate) > maxBytes) {
      const maxAnswerChars = Math.max(64, Math.floor(maxBytes / 4));
      const truncatedAnswer =
        event.result.answer.length > maxAnswerChars
          ? `${event.result.answer.slice(0, maxAnswerChars)}...`
          : event.result.answer;
      candidate = {
        ...compactedDone,
        result: {
          ...compactedDone.result,
          plan: {
            ...compactedDone.result.plan,
            steps: [],
          },
          answer: truncatedAnswer,
        },
      };
    }
  } else if (event.type === 'step_complete' && event.result) {
    const compactedResult = compactToolResultForReplay(
      event.result,
      Math.max(128, Math.floor(maxBytes * 0.75))
    );
    candidate = {
      ...event,
      result: compactedResult,
    };
    if (measureUtf8Bytes(candidate) > maxBytes) {
      const stripped: AgentStreamEvent = {
        type: 'step_complete',
        runId: event.runId,
        stepId: event.stepId,
        toolName: event.toolName,
        ok: event.ok,
        durationMs: event.durationMs,
        evidenceCount: event.evidenceCount,
        timestamp: event.timestamp,
      };
      if (event.error !== undefined) {
        stripped.error = event.error;
      }
      candidate = stripped;
    }
  } else if (event.type === 'step_start' && measureUtf8Bytes(event) > maxBytes) {
    candidate = {
      ...event,
      input: {},
    };
  }

  return {
    event: candidate,
    byteSize: measureUtf8Bytes(candidate),
  };
}

export class AgentStreamSessionStore {
  readonly sessions = new Map<string, AgentRunSession>();

  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly ttlMs: number;
  private readonly maxTotalSessions: number;
  private readonly maxActiveRunsPerTenant: number;
  private readonly maxActiveRunsPerUser: number;
  private readonly maxEventsPerSession: number;
  private readonly maxBytesPerSession: number;
  private readonly retryAfterSeconds: number;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: AgentStreamSessionStoreOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.ttlMs = options.ttlMs ?? AGENT_SESSION_TTL_MS;
    this.maxTotalSessions = options.maxTotalSessions ?? DEFAULT_MAX_TOTAL_SESSIONS;
    this.maxActiveRunsPerTenant =
      options.maxActiveRunsPerTenant ?? DEFAULT_MAX_ACTIVE_RUNS_PER_TENANT;
    this.maxActiveRunsPerUser =
      options.maxActiveRunsPerUser ?? DEFAULT_MAX_ACTIVE_RUNS_PER_USER;
    this.maxEventsPerSession =
      options.maxEventsPerSession ?? DEFAULT_MAX_EVENTS_PER_SESSION;
    this.maxBytesPerSession =
      options.maxBytesPerSession ?? DEFAULT_MAX_BYTES_PER_SESSION;
    this.retryAfterSeconds =
      options.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS;

    const sweepIntervalMs = options.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS;
    if (sweepIntervalMs > 0) {
      this.sweepTimer = setInterval(() => {
        this.prune();
      }, sweepIntervalMs);
      if (typeof this.sweepTimer.unref === 'function') {
        this.sweepTimer.unref();
      }
    }
  }

  get size(): number {
    return this.sessions.size;
  }

  has(runId: string): boolean {
    return this.sessions.has(runId);
  }

  get(runId: string): AgentRunSession | undefined {
    return this.sessions.get(runId);
  }

  createSession(params: {
    userId: string;
    tenantId: string;
    fingerprint: string;
  }): CreateSessionResult {
    this.prune();

    let activeTenantRuns = 0;
    let activeUserRuns = 0;

    for (const existing of this.sessions.values()) {
      if (!existing.completed && !existing.canceled) {
        if (existing.tenantId === params.tenantId) {
          activeTenantRuns += 1;
          if (existing.userId === params.userId) {
            activeUserRuns += 1;
          }
        }
      }
    }

    if (activeUserRuns >= this.maxActiveRunsPerUser) {
      return {
        ok: false,
        code: 'CAPACITY_EXCEEDED',
        reason: 'user_limit',
        message: 'Too many active agent runs for this user. Please wait and retry.',
        retryAfterSeconds: this.retryAfterSeconds,
      };
    }

    if (activeTenantRuns >= this.maxActiveRunsPerTenant) {
      return {
        ok: false,
        code: 'CAPACITY_EXCEEDED',
        reason: 'tenant_limit',
        message: 'Too many active agent runs for this tenant. Please wait and retry.',
        retryAfterSeconds: this.retryAfterSeconds,
      };
    }

    if (this.sessions.size >= this.maxTotalSessions) {
      return {
        ok: false,
        code: 'CAPACITY_EXCEEDED',
        reason: 'global_limit',
        message: 'Agent stream capacity reached. Please retry shortly.',
        retryAfterSeconds: this.retryAfterSeconds,
      };
    }

    let runId = this.newId();
    while (this.sessions.has(runId)) {
      runId = crypto.randomUUID();
    }

    const session: AgentRunSession = {
      runId,
      userId: params.userId,
      tenantId: params.tenantId,
      fingerprint: params.fingerprint,
      createdAt: this.now(),
      events: [],
      bufferedBytes: 0,
      completed: false,
      canceled: false,
      abortController: new AbortController(),
      listeners: new Set(),
    };

    this.sessions.set(runId, session);
    return { ok: true, session };
  }

  appendEvent(
    session: AgentRunSession,
    eventId: number,
    event: AgentStreamEvent
  ): BufferedAgentEvent | null {
    if (this.maxEventsPerSession <= 0 || this.maxBytesPerSession <= 0) {
      return null;
    }

    const { event: compacted, byteSize } = compactEventForReplay(
      event,
      this.maxBytesPerSession
    );

    if (byteSize > this.maxBytesPerSession) {
      // Single event still exceeds total session byte cap; skip buffering
      // while allowing live streaming to proceed.
      return null;
    }

    while (
      session.events.length > 0 &&
      (session.events.length >= this.maxEventsPerSession ||
        session.bufferedBytes + byteSize > this.maxBytesPerSession)
    ) {
      const evicted = session.events.shift();
      if (evicted) {
        session.bufferedBytes = Math.max(0, session.bufferedBytes - evicted.byteSize);
      }
    }

    const buffered: BufferedAgentEvent = {
      eventId,
      event: compacted,
      timestamp: this.now(),
      byteSize,
    };

    session.events.push(buffered);
    session.bufferedBytes += byteSize;
    return buffered;
  }

  prune(): number {
    const currentNow = this.now();
    let evictedCount = 0;

    for (const [runId, session] of this.sessions.entries()) {
      if (currentNow - session.createdAt > this.ttlMs) {
        if (!session.completed && !session.abortController.signal.aborted) {
          session.canceled = true;
          session.completed = true;
          session.abortController.abort(new Error('Agent session expired'));
        }
        for (const listener of Array.from(session.listeners)) {
          listener.close();
        }
        session.listeners.clear();
        this.sessions.delete(runId);
        evictedCount += 1;
      }
    }

    return evictedCount;
  }

  shutdown(): void {
    if (this.sweepTimer !== null) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }

    const shutdownTs = new Date(this.now()).toISOString();

    for (const session of this.sessions.values()) {
      if (!session.completed && !session.abortController.signal.aborted) {
        session.canceled = true;
        session.completed = true;
        session.error = 'Server shutting down';
        session.abortController.abort(new Error('Server shutting down'));
      }

      if (session.listeners.size > 0) {
        const shutdownFrame = formatSseFrame(null, {
          type: 'session_status',
          runId: session.runId,
          status: 'canceled',
          replayedCount: 0,
          totalEvents: session.events.length,
          code: 'SERVER_SHUTDOWN',
          message: 'Server is shutting down.',
          timestamp: shutdownTs,
        });
        for (const listener of Array.from(session.listeners)) {
          listener.write(shutdownFrame);
          listener.close();
        }
        session.listeners.clear();
      }
    }

    this.sessions.clear();
  }
}
