/**
 * ============================================================
 * FILE: src/server/routes/agentRouteHelpers.ts
 * PURPOSE:
 *   Shared security, identity, abort-propagation, and engine-construction
 *   helpers consumed by both `POST /api/agent/run` (`agentRunRoutes.ts`) and
 *   `POST /api/agent/stream` (`agentStreamRoutes.ts`). Eliminates drift on
 *   live `identity.tenantId` precedence, empty/`anonymous` UID rejection,
 *   pinned-IP SSRF egress transport, and `AbortSignal` propagation.
 *
 * RESPONSIBILITIES:
 *   - extractAgentIdentity: validates authenticated caller UID (rejecting
 *     missing, empty, whitespace, or `anonymous` UIDs) and resolves live
 *     `identity.tenantId` before `decodedToken.tenantId` or `uid`.
 *   - createAbortableFetch: binds an `AbortSignal` onto every outbound tool
 *     fetch call using `AbortSignal.any` when available.
 *   - buildServerAgentEngine: instantiates `AgentEngine` with pinned-IP
 *     egress fetch, abort propagation, and mandatory `resolveHost`.
 *   - sanitizeAgentQuery / parseSafeCenter: shared input sanitizers.
 *
 * ARCHITECTURE ROLE:
 *   Server-side route utility layer under `src/server/routes/` bridging
 *   Express request auth (`AuthedRequest`), pinned egress transport
 *   (`pinnedEgressFetch.ts`), and framework-free `src/agent-core/`.
 *
 * KEY ELEMENTS:
 *   - ExtractedAgentIdentity, extractAgentIdentity
 *   - createAbortableFetch
 *   - BuildServerAgentEngineOptions, buildServerAgentEngine
 *   - sanitizeAgentQuery, parseSafeCenter
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - express (Request)
 *   - ../../agent-core/index.ts (createEngine, AgentEngineDeps, HostResolver)
 *   - ../authGuard.ts (AuthedRequest)
 *   - ../http/pinnedEgressFetch.ts (defaultResolveHost, createPinnedEgressFetch, getSharedPinnedEgressFetch)
 *
 * DATA FLOW:
 *   Input:
 *     Authenticated Express Request and route dependency overrides.
 *   Output:
 *     Verified caller identity or null, abortable pinned fetch, and a
 *     per-request AgentEngine instance.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from agentStreamRoutes.ts and server.ts to unify
 *     identity extraction, pinned egress, and abort propagation across all
 *     server-side agent routes.
 *
 * AI AGENT NOTES:
 *   - Always prioritize `identity.tenantId` (live Firebase Auth custom claims)
 *     over `decodedToken.tenantId` (potentially stale JWT claim) and `uid`.
 *   - Never allow empty or `anonymous` UIDs to pass `extractAgentIdentity`.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request } from 'express';
import {
  createEngine,
  type AgentEngine,
  type AgentEngineDeps,
  type HostResolver,
} from '../../agent-core/index.ts';
import type { AuthedRequest } from '../authGuard.ts';
import {
  createPinnedEgressFetch,
  defaultResolveHost,
  getSharedPinnedEgressFetch,
} from '../http/pinnedEgressFetch.ts';

export interface ExtractedAgentIdentity {
  verifiedUserId: string;
  verifiedTenantId: string;
  isSuperAdmin: boolean;
}

/**
 * Extracts and validates the authenticated agent caller from `req.auth`.
 * Rejects missing, empty, whitespace-only, or `anonymous` UIDs, and resolves
 * `verifiedTenantId` with live `identity.tenantId` taking precedence over
 * `decodedToken.tenantId` and `uid`.
 */
export function extractAgentIdentity(req: Request): ExtractedAgentIdentity | null {
  const auth = (req as AuthedRequest).auth;
  const decodedToken = auth?.decodedToken;
  const identity = auth?.identity;
  const rawUid =
    typeof decodedToken?.uid === 'string' ? decodedToken.uid.trim() : '';
  if (!rawUid || rawUid.toLowerCase() === 'anonymous') {
    return null;
  }

  const tokenRecord = decodedToken as Record<string, unknown> | undefined;
  const tokenTenantId = tokenRecord?.tenantId;
  const rawTenantId =
    (typeof identity?.tenantId === 'string' ? identity.tenantId.trim() : '') ||
    (typeof tokenTenantId === 'string' ? tokenTenantId.trim() : '') ||
    rawUid;

  const isSuperAdmin =
    identity?.role === 'super_admin' ||
    tokenRecord?.role === 'super_admin' ||
    tokenRecord?.isSuperAdmin === true;

  return {
    verifiedUserId: rawUid,
    verifiedTenantId: rawTenantId,
    isSuperAdmin,
  };
}

/**
 * Wraps `baseFetch` so that aborting `signal` immediately rejects new calls
 * and cancels in-flight requests via `AbortSignal.any`.
 */
export function createAbortableFetch(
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

export function sanitizeAgentQuery(raw: unknown): string {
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

export interface BuildServerAgentEngineOptions {
  createEngine?: typeof createEngine;
  fetchImpl?: typeof fetch;
  resolveHost?: HostResolver;
  signal: AbortSignal;
  now?: () => number;
  newId?: () => string;
  bylawRagSearch?: AgentEngineDeps['bylawRagSearch'];
}

/**
 * Constructs a per-request `AgentEngine` wired with:
 * - Pinned-IP `undici` egress fetch (unless overridden by `fetchImpl` in tests),
 * - `AbortSignal` propagation via `createAbortableFetch`, and
 * - Mandatory `resolveHost` DNS validator.
 */
export function buildServerAgentEngine(
  options: BuildServerAgentEngineOptions
): AgentEngine {
  const createEngineImpl = options.createEngine ?? createEngine;
  const now = options.now ?? (() => Date.now());
  const newId = options.newId ?? (() => crypto.randomUUID());
  const resolveHost: HostResolver = options.resolveHost ?? defaultResolveHost;

  const baseFetch: typeof fetch =
    options.fetchImpl ??
    (options.resolveHost
      ? createPinnedEgressFetch({ resolveHost }).fetch
      : getSharedPinnedEgressFetch());

  return createEngineImpl({
    fetch: createAbortableFetch(baseFetch, options.signal),
    now: () => new Date(now()),
    newId,
    resolveHost,
    ...(options.bylawRagSearch ? { bylawRagSearch: options.bylawRagSearch } : {}),
  });
}
