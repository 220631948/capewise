/**
 * ============================================================
 * FILE: src/server/routes/agentRunRoutes.ts
 * PURPOSE:
 *   Express handler for synchronous `POST /api/agent/run` requests.
 *   Shares caller identity extraction, live `identity.tenantId` precedence,
 *   pinned-IP egress transport, and `AbortController` disconnect cancellation
 *   with `agentStreamRoutes.ts` via `agentRouteHelpers.ts`.
 *
 * RESPONSIBILITIES:
 *   - Authenticate and validate caller identity via `extractAgentIdentity`,
 *     returning HTTP 401 `UNAUTHENTICATED` for missing, empty, or `anonymous` UIDs.
 *   - Validate and sanitize `query`, `center`, `radiusMeters`, `erfNo`,
 *     `suburb`, and `sessionId` preserving existing HTTP 400/413/200/500 contracts.
 *   - Wire `req.on('close')` and `res.on('close')` to an `AbortController`
 *     propagated into both `ctx.signal` and `buildServerAgentEngine`.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in `server.ts` at `app.post('/api/agent/run', geminiLimiter, requireAuth(), ...)`.
 *   Extracted from `server.ts` to eliminate security drift against `/api/agent/stream`
 *   and enable deterministic offline HTTP integration testing.
 *
 * KEY ELEMENTS:
 *   - AgentRunRouteDeps
 *   - createAgentRunHandler
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - express (Request, Response, RequestHandler)
 *   - ../../agent-core/index.ts (createEngine, AgentToolContext, BylawRagSearchInput, BylawRagSearchResult, HostResolver)
 *   - ./agentRouteHelpers.ts (extractAgentIdentity, buildServerAgentEngine, sanitizeAgentQuery, parseSafeCenter, ExtractedAgentIdentity)
 *
 * DATA FLOW:
 *   Input:
 *     Authenticated JSON POST to `/api/agent/run`.
 *   Output:
 *     JSON `{ run }` on success, or structured JSON error (400/401/413/500).
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from server.ts; unified identity extraction,
 *     pinned egress transport, and disconnect abort propagation with
 *     agentStreamRoutes.ts.
 *
 * AI AGENT NOTES:
 *   - Preserve exact HTTP status codes and JSON error payloads for existing
 *     API clients.
 *   - Guard `req.on('close')` against Node 18+/24's post-body-read close event
 *     (`req.complete === true` while the socket remains open) so normal POST
 *     requests are never falsely aborted.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import type {
  AgentToolContext,
  BylawRagSearchInput,
  BylawRagSearchResult,
  createEngine,
  HostResolver,
} from '../../agent-core/index.ts';
import {
  buildServerAgentEngine,
  extractAgentIdentity,
  parseSafeCenter,
  sanitizeAgentQuery,
  type ExtractedAgentIdentity,
} from './agentRouteHelpers.ts';

export interface AgentRunRouteDeps {
  createEngine?: typeof createEngine;
  now?: () => number;
  newId?: () => string;
  fetchImpl?: typeof fetch;
  resolveHost?: HostResolver;
  bylawRagSearch?: (
    input: BylawRagSearchInput,
    ctx: AgentToolContext,
    caller: ExtractedAgentIdentity
  ) => Promise<BylawRagSearchResult>;
}

export function createAgentRunHandler(deps: AgentRunRouteDeps = {}): RequestHandler {
  const newId = deps.newId ?? (() => crypto.randomUUID());

  return async (req: Request, res: Response) => {
    const caller = extractAgentIdentity(req);
    if (!caller) {
      return res.status(401).json({
        error: 'Authentication required',
        code: 'UNAUTHENTICATED',
      });
    }
    const { verifiedUserId, verifiedTenantId } = caller;

    const abortController = new AbortController();
    const triggerAbort = () => {
      if (!res.writableEnded && !abortController.signal.aborted) {
        abortController.abort(new Error('Client disconnected'));
      }
    };

    const onReqClose = () => {
      // In Node 18+/24, IncomingMessage emits 'close' once the request body
      // stream finishes reading (req.complete === true) while the socket stays
      // open for the response. Abort on req 'close' when the request was
      // aborted/incomplete, the socket is destroyed, or in unit tests using a
      // synthetic EventEmitter without req.complete === true.
      if (!req.complete || req.aborted || req.socket?.destroyed) {
        triggerAbort();
      }
    };
    const onResClose = () => {
      triggerAbort();
    };

    req.on('close', onReqClose);
    res.on('close', onResClose);

    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const query = body.query;
      if (!query || typeof query !== 'string' || query.trim().length === 0) {
        return res.status(400).json({
          error: 'Query is required as a non-empty string',
          code: 'INVALID_QUERY',
        });
      }
      if (query.length > 2000) {
        return res.status(413).json({
          error: 'Query too long (max 2000 chars)',
          code: 'PAYLOAD_TOO_LARGE',
        });
      }

      const safeQuery = sanitizeAgentQuery(query);
      const safeCenter = parseSafeCenter(body.center);

      const engine = buildServerAgentEngine({
        createEngine: deps.createEngine,
        fetchImpl: deps.fetchImpl,
        resolveHost: deps.resolveHost,
        signal: abortController.signal,
        now: deps.now,
        newId,
        ...(deps.bylawRagSearch
          ? {
              bylawRagSearch: (ragInput, ragCtx) =>
                deps.bylawRagSearch!(ragInput, ragCtx, caller),
            }
          : {}),
      });

      const run = await engine.run(
        {
          query: safeQuery,
          center: safeCenter,
          radiusMeters:
            typeof body.radiusMeters === 'number' &&
            Number.isFinite(body.radiusMeters) &&
            body.radiusMeters > 0
              ? body.radiusMeters
              : undefined,
          erfNo: typeof body.erfNo === 'string' ? body.erfNo.slice(0, 64) : undefined,
          suburb: typeof body.suburb === 'string' ? body.suburb.slice(0, 64) : undefined,
        },
        {
          userId: verifiedUserId,
          tenantId: verifiedTenantId,
          sessionId: String(typeof body.sessionId === 'string' ? body.sessionId : 'cli').slice(0, 64),
          traceId: newId(),
          budgetRemainingCent: 200,
          signal: abortController.signal,
        }
      );

      if (res.writableEnded || res.headersSent) {
        return;
      }
      return res.json({ run });
    } catch (err) {
      if (res.writableEnded || res.headersSent || abortController.signal.aborted) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      return res.status(500).json({
        error: 'Agent run failed',
        code: 'AGENT_RUN_ERROR',
        message,
      });
    } finally {
      req.off('close', onReqClose);
      res.off('close', onResClose);
    }
  };
}
