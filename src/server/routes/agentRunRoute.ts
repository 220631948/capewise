/**
 * ============================================================
 * FILE: src/server/routes/agentRunRoute.ts
 * PURPOSE:
 *   Express handler factory for POST /api/agent/run with active wall-clock
 *   deadline enforcement, abortable outbound fetch propagation, and shared
 *   tenant GovernanceAdapter wiring.
 *
 * RESPONSIBILITIES:
 *   - Validate and sanitize incoming agent run requests (query, center,
 *     radiusMeters, erfNo, suburb).
 *   - Enforce an active wall-clock deadline via AbortController + setTimeout,
 *     always clearing the timer in a finally block to prevent leaks.
 *   - Inject the shared GovernanceAdapter into createEngine so planning and
 *     tool steps obey persistent tenant quotas.
 *   - Return HTTP 504 AGENT_RUN_TIMEOUT when the wall-clock deadline expires.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts at POST /api/agent/run behind geminiLimiter and
 *   requireAuth(). Extracted into a standalone route module with injectable
 *   dependencies for deterministic offline HTTP testing.
 *
 * KEY ELEMENTS:
 *   - AgentRunRouteDeps
 *   - createAgentRunHandler
 *
 * DEPENDENCIES:
 *   - node:crypto, express
 *   - ../../agent-core/index.ts (createEngine, GOVERNANCE_DEFAULTS, GovernanceAdapter)
 *   - ../authGuard.ts (AuthedRequest)
 *
 * DATA FLOW:
 *   Input: Authenticated JSON POST { query, center?, radiusMeters?, erfNo?, suburb?, sessionId? }
 *   Output: JSON { run } or structured 400/413/500/504 error response.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from server.ts to enforce active wall-clock
 *     deadlines and shared tenant GovernanceAdapter wiring.
 *
 * AI AGENT NOTES:
 *   - Always clear deadline timers in finally blocks.
 *   - Keep requireAuth() and geminiLimiter mounted at the server.ts route registration site.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  createEngine,
  GOVERNANCE_DEFAULTS,
  type GovernanceAdapter,
} from '../../agent-core/index.ts';
import type { AuthedRequest } from '../authGuard.ts';

export interface AgentRunRouteDeps {
  createEngine?: typeof createEngine;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  governance?: GovernanceAdapter;
  runDeadlineMs?: number;
  budgetRemainingCent?: number;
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

export function createAgentRunHandler(deps: AgentRunRouteDeps = {}) {
  const createEngineImpl = deps.createEngine ?? createEngine;
  const baseFetch = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const now = deps.now ?? (() => new Date());
  const runDeadlineMs = deps.runDeadlineMs ?? GOVERNANCE_DEFAULTS.agentRunDeadlineMs;
  const defaultBudgetCent = deps.budgetRemainingCent ?? GOVERNANCE_DEFAULTS.defaultRunBudgetCent;

  return async (req: Request, res: Response) => {
    const auth = (req as AuthedRequest).auth;
    const decodedToken = auth?.decodedToken;
    const identity = auth?.identity;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const query = body.query;
    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      return res
        .status(400)
        .json({ error: 'Query is required as a non-empty string', code: 'INVALID_QUERY' });
    }
    if (query.length > 2000) {
      return res
        .status(413)
        .json({ error: 'Query too long (max 2000 chars)', code: 'PAYLOAD_TOO_LARGE' });
    }
    const safeQuery = Array.from(String(query))
      .filter((ch) => {
        const code = ch.charCodeAt(0);
        return code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
      })
      .join('')
      .slice(0, 2000);

    let safeCenter: [number, number] | undefined;
    if (body.center && typeof body.center === 'object') {
      const candidate = body.center as Record<string, unknown>;
      const lng = Number(candidate.lng ?? candidate.longitude);
      const lat = Number(candidate.lat ?? candidate.latitude);
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        safeCenter = [lng, lat];
      }
    }

    const verifiedUserId = decodedToken?.uid || 'anonymous';
    const verifiedTenantId =
      identity?.tenantId ||
      ((decodedToken as Record<string, unknown> | undefined)?.tenantId as string | undefined) ||
      verifiedUserId;

    const abortController = new AbortController();
    let timedOut = false;
    const deadlineTimer = setTimeout(() => {
      timedOut = true;
      const timeoutErr = new Error(`Agent run exceeded wall-clock deadline (${runDeadlineMs}ms)`);
      timeoutErr.name = 'AbortError';
      abortController.abort(timeoutErr);
    }, runDeadlineMs);
    if (typeof deadlineTimer.unref === 'function') {
      deadlineTimer.unref();
    }

    try {
      const engine = createEngineImpl({
        fetch: createAbortableFetch(baseFetch, abortController.signal),
        now,
        newId: () => crypto.randomUUID(),
        governance: deps.governance,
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
          sessionId: String(typeof body.sessionId === 'string' ? body.sessionId : 'cli').slice(
            0,
            64
          ),
          traceId: crypto.randomUUID(),
          budgetRemainingCent: defaultBudgetCent,
          signal: abortController.signal,
        }
      );

      if (!res.headersSent) {
        return res.json({ run });
      }
    } catch (err) {
      if (timedOut) {
        if (!res.headersSent) {
          return res.status(504).json({
            error: `Agent run exceeded wall-clock deadline (${runDeadlineMs}ms)`,
            code: 'AGENT_RUN_TIMEOUT',
          });
        }
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        return res
          .status(500)
          .json({ error: 'Agent run failed', code: 'AGENT_RUN_ERROR', message });
      }
    } finally {
      clearTimeout(deadlineTimer);
    }
  };
}
