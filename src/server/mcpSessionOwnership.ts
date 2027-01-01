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
 * - When `decoded` carries a tenant API key principal (`role === 'api_key'` or
 *   `uid` starting with `'apikey:'`), the caller is classified as `'api_key'`
 *   strictly bound to `ownerUid` (`apikey:<keyId>`) and `tenantId`.
 * - When `decoded` is a verified Firebase ID token, the caller is classified as
 *   `'bearer'` with `ownerUid` derived from `decoded.uid` even if downstream
 *   profile/role resolution fails.
 * - Otherwise (legacy shared `CAPEWISE_MCP_API_KEY`), the caller is an unbound
 *   `'api_key'` principal (`ownerUid: null, tenantId: null`).
 */
export function extractMcpCallerPrincipal(
  decoded?: { uid?: unknown; tenantId?: unknown; role?: unknown } | null,
  resolvedTenantId?: string | null
): McpSseCallerPrincipal {
  if (decoded) {
    const ownerUid = normalizeNonEmptyString(decoded.uid);
    const tenantId = normalizeNonEmptyString(resolvedTenantId) ?? normalizeNonEmptyString(decoded.tenantId);
    const isTenantApiKey =
      decoded.role === 'api_key' ||
      (ownerUid !== null && ownerUid.startsWith('apikey:'));
    if (isTenantApiKey) {
      return {
        authMode: 'api_key',
        ownerUid,
        tenantId,
      };
    }
    return {
      authMode: 'bearer',
      ownerUid,
      tenantId,
    };
  }
  return {
    authMode: 'api_key',
    ownerUid: null,
    tenantId: normalizeNonEmptyString(resolvedTenantId),
  };
}

/**
 * Verifies whether `caller` is allowed to POST JSON-RPC messages to `session`.
 * Fails closed on mismatched auth modes, missing/mismatched Bearer UIDs,
 * cross-tenant/cross-key tenant API key requests, or conflicting non-null tenant IDs.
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

  // Both session and caller authenticated via API key.
  // Tenant-bound API keys must match ownerUid (apikey:<keyId>) AND tenantId strictly,
  // and may never cross into legacy shared service-key sessions (or vice versa).
  const isTenantBoundSession = session.ownerUid !== null || session.tenantId !== null;
  const isTenantBoundCaller = caller.ownerUid !== null || caller.tenantId !== null;
  if (isTenantBoundSession || isTenantBoundCaller) {
    if (!session.ownerUid || !caller.ownerUid || !session.tenantId || !caller.tenantId) {
      return false;
    }
    return session.ownerUid === caller.ownerUid && session.tenantId === caller.tenantId;
  }

  // Both session and caller authenticated via legacy shared service API key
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
