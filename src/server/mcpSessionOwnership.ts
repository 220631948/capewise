/**
 * ============================================================
 * FILE: src/server/mcpSessionOwnership.ts
 * PURPOSE:
 *   Caller-to-session ownership binding and authorization helpers for
 *   outbound MCP SSE sessions (GET /api/mcp/sse, POST /api/mcp/messages,
 *   POST /api/mcp/message).
 *
 * RESPONSIBILITIES:
 *   - Represent MCP SSE session ownership metadata (authMode, ownerUid, tenantId, TTL)
 *   - Extract normalized caller principal from verified Firebase ID tokens or API-key auth
 *   - Enforce strict same-principal ownership before routing POST messages to an SSE transport
 *   - Fail closed on cross-user, cross-tenant, mismatched-auth-mode, or missing-uid requests
 *
 * ARCHITECTURE ROLE:
 *   Server-side security boundary imported by server.ts and tested directly
 *   by scripts/mcp-sse-session-ownership.test.ts.
 *
 * KEY ELEMENTS:
 *   - McpSseAuthMode, McpSseCallerPrincipal, McpSseSessionRecord
 *   - MCP_SESSION_FORBIDDEN_BODY, DEFAULT_MCP_SSE_SESSION_TTL_MS
 *   - extractMcpCallerPrincipal, isMcpSessionOwner, isMcpSessionExpired
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript module)
 *
 * DATA FLOW:
 *   Input: Verified auth result from authenticateMcp + stored session record
 *   Output: Boolean authorization decision and normalized principal metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial implementation binding MCP SSE sessions to their opening caller
 *     to prevent cross-user/cross-tenant session hijacking (CWE-639).
 *
 * AI AGENT NOTES:
 *   - Bearer sessions must always carry a non-empty ownerUid; never allow null === null matching
 *   - Cross-mode posting (API key -> Bearer session or Bearer -> API key session) must always fail closed
 * ============================================================
 */

export type McpSseAuthMode = 'bearer' | 'api_key';

export interface McpSseCallerPrincipal {
  authMode: McpSseAuthMode;
  ownerUid: string | null;
  tenantId: string | null;
}

export interface McpSseSessionRecord<TTransport = unknown> extends McpSseCallerPrincipal {
  transport: TTransport;
  createdAt: number;
  expiresAt: number;
}

export const DEFAULT_MCP_SSE_SESSION_TTL_MS = 3600 * 1000;
export const DEFAULT_MAX_MCP_SESSIONS = 200;
export const DEFAULT_MCP_SWEEP_INTERVAL_MS = 60 * 1000;

export interface ClosableMcpTransport {
  close: () => Promise<void>;
}

/**
 * Evicts all expired MCP sessions from `transports` and closes their transports.
 */
export function pruneExpiredMcpSessionsFromMap<TTransport extends ClosableMcpTransport>(
  transports: Map<string, McpSseSessionRecord<TTransport>>,
  now: number = Date.now(),
): number {
  let evicted = 0;
  for (const [sid, record] of transports.entries()) {
    if (isMcpSessionExpired(record, now)) {
      transports.delete(sid);
      evicted += 1;
      void record.transport.close().catch(() => {});
    }
  }
  return evicted;
}

/**
 * Enforces an upper bound on live MCP sessions by pruning expired sessions first
 * and then evicting the oldest active sessions (closing each evicted transport)
 * until `transports.size < maxSessions`.
 */
export function enforceMcpSessionBounds<TTransport extends ClosableMcpTransport>(
  transports: Map<string, McpSseSessionRecord<TTransport>>,
  maxSessions: number = DEFAULT_MAX_MCP_SESSIONS,
  now: number = Date.now(),
): number {
  const cap = Math.max(1, maxSessions);
  let evicted = pruneExpiredMcpSessionsFromMap(transports, now);

  while (transports.size >= cap) {
    const oldestEntry = transports.entries().next().value as
      | [string, McpSseSessionRecord<TTransport>]
      | undefined;
    if (!oldestEntry) break;
    const [oldestSid, oldestRecord] = oldestEntry;
    transports.delete(oldestSid);
    evicted += 1;
    void oldestRecord.transport.close().catch(() => {});
  }

  return evicted;
}

/**
 * Starts a periodic `.unref()` sweep timer that reclaims expired MCP sessions
 * even when no new `POST /api/mcp` requests arrive.
 */
export function startMcpSessionSweepTimer<TTransport extends ClosableMcpTransport>(
  transports: Map<string, McpSseSessionRecord<TTransport>>,
  intervalMs: number = DEFAULT_MCP_SWEEP_INTERVAL_MS,
  now: () => number = () => Date.now(),
): ReturnType<typeof setInterval> {
  const timer = setInterval(() => {
    pruneExpiredMcpSessionsFromMap(transports, now());
  }, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}

export const MCP_SESSION_FORBIDDEN_BODY = {
  error: 'Forbidden: MCP session belongs to another principal',
  code: 'MCP_SESSION_FORBIDDEN',
} as const;

function normalizeNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Extracts a normalized MCP caller principal from the authenticateMcp result.
 * When `decoded` is present (Firebase ID token), the caller is classified as
 * `'bearer'` with `ownerUid` derived from `decoded.uid` even if downstream
 * profile/role resolution fails. Otherwise the caller is `'api_key'`.
 */
export function extractMcpCallerPrincipal(
  decoded?: { uid?: unknown; tenantId?: unknown } | null,
  resolvedTenantId?: string | null
): McpSseCallerPrincipal {
  if (decoded) {
    return {
      authMode: 'bearer',
      ownerUid: normalizeNonEmptyString(decoded.uid),
      tenantId: normalizeNonEmptyString(resolvedTenantId) ?? normalizeNonEmptyString(decoded.tenantId),
    };
  }
  return {
    authMode: 'api_key',
    ownerUid: null,
    tenantId: null,
  };
}

/**
 * Verifies whether `caller` is allowed to POST JSON-RPC messages to `session`.
 * Fails closed on mismatched auth modes, missing/mismatched Bearer UIDs,
 * or conflicting non-null tenant IDs.
 */
export function isMcpSessionOwner(
  session: Pick<McpSseSessionRecord, 'authMode' | 'ownerUid' | 'tenantId'>,
  caller: McpSseCallerPrincipal
): boolean {
  if (session.authMode !== caller.authMode) {
    return false;
  }

  if (session.authMode === 'bearer') {
    if (!session.ownerUid || !caller.ownerUid) {
      return false;
    }
    if (session.ownerUid !== caller.ownerUid) {
      return false;
    }
    if (session.tenantId && caller.tenantId && session.tenantId !== caller.tenantId) {
      return false;
    }
    return true;
  }

  // Both session and caller authenticated via API key
  return true;
}

/**
 * Returns true if the session has exceeded its TTL.
 */
export function isMcpSessionExpired(
  session: Pick<McpSseSessionRecord, 'expiresAt'>,
  now: number = Date.now()
): boolean {
  return now > session.expiresAt;
}
