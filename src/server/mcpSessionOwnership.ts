/**
 * ============================================================
 * FILE: src/server/mcpSessionOwnership.ts
 * PURPOSE:
 *   Caller-to-session ownership binding and authorization helpers for
 *   outbound MCP SSE sessions (GET /api/mcp/sse, POST /api/mcp/messages,
 *   POST /api/mcp/message).
 *
 * RESPONSIBILITIES:
 *   - Represent MCP session ownership metadata (authMode, ownerUid, tenantId, apiKeyFingerprint, role, isSuperAdmin, TTL)
 *   - Compute deterministic scrypt-derived fingerprints for env-configured MCP API keys
 *   - Extract normalized caller principal from verified Firebase ID tokens or API-key auth
 *   - Enforce strict same-principal ownership before routing POST/GET/DELETE requests to a transport
 *   - Detect live identity drift (tenantId, role, isSuperAdmin) on bearer sessions for immediate eviction
 *   - Fail closed on cross-user, cross-tenant, cross-key, mismatched-auth-mode, or missing-uid requests
 *
 * ARCHITECTURE ROLE:
 *   Server-side security boundary imported by server.ts and tested directly
 *   by scripts/mcp-sse-session-ownership.test.ts.
 *
 * KEY ELEMENTS:
 *   - McpSseAuthMode, McpSseCallerPrincipal, McpSseSessionRecord, McpApiKeyIdentity, McpLiveIdentity
 *   - MCP_SESSION_FORBIDDEN_BODY, DEFAULT_MCP_SSE_SESSION_TTL_MS
 *   - computeMcpApiKeyFingerprint, parseConfiguredMcpApiKeys
 *   - extractMcpCallerPrincipal, isMcpSessionOwner, hasMcpSessionIdentityDrifted, isMcpSessionExpired
 *
 * DEPENDENCIES:
 *   - node:crypto (scrypt KDF deterministic key fingerprinting)
 *
 * DATA FLOW:
 *   Input: Verified auth result from authenticateMcp + stored session record + live resolved identity
 *   Output: Boolean authorization/drift decisions and normalized principal metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial implementation binding MCP SSE sessions to their opening caller
 *     to prevent cross-user/cross-tenant session hijacking (CWE-639).
 *   - 2026-12-28: Added scrypt-derived API-key fingerprinting (apiKeyFingerprint/apiKeyId), strict
 *     symmetric bearer tenantId matching, and live identity drift detection (tenantId/role/isSuperAdmin).
 *
 * AI AGENT NOTES:
 *   - Bearer sessions must always carry a non-empty ownerUid; never allow null === null matching
 *   - API-key sessions must always carry a non-empty apiKeyFingerprint; never allow null === null matching
 *   - Cross-mode posting (API key -> Bearer session or Bearer -> API key session) must always fail closed
 * ============================================================
 */

import crypto from 'node:crypto';

export type McpSseAuthMode = 'bearer' | 'api_key';

export interface McpApiKeyIdentity {
  apiKeyFingerprint?: string | null;
  apiKeyId?: string | null;
}

export interface McpConfiguredApiKey {
  apiKeyId: string;
  secret: string;
  fingerprint: string;
}

export interface McpLiveIdentity {
  tenantId: string | null;
  role: string | null;
  isSuperAdmin: boolean;
}

export interface McpSseCallerPrincipal {
  authMode: McpSseAuthMode;
  ownerUid: string | null;
  tenantId: string | null;
  apiKeyFingerprint: string | null;
  apiKeyId: string | null;
}

export interface McpSseSessionRecord<TTransport = unknown> extends McpSseCallerPrincipal {
  transport: TTransport;
  role: string | null;
  isSuperAdmin: boolean;
  createdAt: number;
  expiresAt: number;
}

export const DEFAULT_MCP_SSE_SESSION_TTL_MS = 3600 * 1000;

export const DEV_MCP_API_KEY_SECRET = 'cw-dev-mcp-key-2026';

export const MCP_SESSION_FORBIDDEN_BODY = {
  error: 'Forbidden: MCP session belongs to another principal',
  code: 'MCP_SESSION_FORBIDDEN',
} as const;

function normalizeNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

const MCP_API_KEY_FINGERPRINT_SALT = 'capewise-mcp-api-key-fingerprint-v1';
const MCP_API_KEY_FINGERPRINT_CACHE_MAX = 128;
const mcpApiKeyFingerprintCache = new Map<string, string>();

/**
 * Computes a deterministic scrypt-derived 64-char hex fingerprint for an
 * already-verified MCP API key. Used as a non-secret session-binding and
 * rate-limit principal identifier. Results are memoized in a bounded map
 * because keys are server-configured environment values.
 */
export function computeMcpApiKeyFingerprint(rawKey: string): string {
  const cached = mcpApiKeyFingerprintCache.get(rawKey);
  if (cached) return cached;

  const derived = crypto.scryptSync(rawKey, MCP_API_KEY_FINGERPRINT_SALT, 32).toString('hex');
  if (mcpApiKeyFingerprintCache.size >= MCP_API_KEY_FINGERPRINT_CACHE_MAX) {
    mcpApiKeyFingerprintCache.clear();
  }
  mcpApiKeyFingerprintCache.set(rawKey, derived);
  return derived;
}

/**
 * Parses configured MCP API keys from environment variables:
 * - Non-production dev key (when isProduction === false)
 * - Primary CAPEWISE_MCP_API_KEY
 * - Optional multi-client CAPEWISE_MCP_API_KEYS (JSON map {"id":"secret"} or
 *   comma-separated "id:secret" / "secret" entries)
 */
export function parseConfiguredMcpApiKeys(opts: {
  primaryKey?: string | null;
  multiKeys?: string | null;
  isProduction: boolean;
}): McpConfiguredApiKey[] {
  const keys: McpConfiguredApiKey[] = [];

  if (!opts.isProduction) {
    keys.push({
      apiKeyId: 'dev-mcp-key',
      secret: DEV_MCP_API_KEY_SECRET,
      fingerprint: computeMcpApiKeyFingerprint(DEV_MCP_API_KEY_SECRET),
    });
  }

  const primary = normalizeNonEmptyString(opts.primaryKey);
  if (primary) {
    keys.push({
      apiKeyId: 'primary-mcp-key',
      secret: primary,
      fingerprint: computeMcpApiKeyFingerprint(primary),
    });
  }

  const rawMulti = normalizeNonEmptyString(opts.multiKeys);
  if (rawMulti) {
    if (rawMulti.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(rawMulti);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
            const cleanId = normalizeNonEmptyString(id);
            const cleanSecret = normalizeNonEmptyString(value);
            if (cleanId && cleanSecret) {
              keys.push({
                apiKeyId: cleanId,
                secret: cleanSecret,
                fingerprint: computeMcpApiKeyFingerprint(cleanSecret),
              });
            }
          }
        }
      } catch {
        // Ignore malformed JSON in CAPEWISE_MCP_API_KEYS; fail closed for those entries.
      }
    } else {
      const parts = rawMulti.split(',');
      let unnamedIndex = 1;
      for (const part of parts) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          const id = trimmed.slice(0, colonIdx).trim();
          const secret = trimmed.slice(colonIdx + 1).trim();
          if (id && secret) {
            keys.push({
              apiKeyId: id,
              secret,
              fingerprint: computeMcpApiKeyFingerprint(secret),
            });
          }
        } else {
          keys.push({
            apiKeyId: `mcp-key-${unnamedIndex++}`,
            secret: trimmed,
            fingerprint: computeMcpApiKeyFingerprint(trimmed),
          });
        }
      }
    }
  }

  return keys;
}

/**
 * Extracts a normalized MCP caller principal from the authenticateMcp result.
 * When `decoded` is present (Firebase ID token), the caller is classified as
 * `'bearer'` with `ownerUid` derived from `decoded.uid` even if downstream
 * profile/role resolution fails. Otherwise the caller is `'api_key'` bound to
 * its verified `apiKeyFingerprint` and `apiKeyId`.
 */
export function extractMcpCallerPrincipal(
  decoded?: { uid?: unknown; tenantId?: unknown } | null,
  resolvedTenantId?: string | null,
  apiKeyIdentity?: McpApiKeyIdentity | null
): McpSseCallerPrincipal {
  if (decoded) {
    return {
      authMode: 'bearer',
      ownerUid: normalizeNonEmptyString(decoded.uid),
      tenantId: normalizeNonEmptyString(resolvedTenantId) ?? normalizeNonEmptyString(decoded.tenantId),
      apiKeyFingerprint: null,
      apiKeyId: null,
    };
  }
  return {
    authMode: 'api_key',
    ownerUid: null,
    tenantId: null,
    apiKeyFingerprint: normalizeNonEmptyString(apiKeyIdentity?.apiKeyFingerprint),
    apiKeyId: normalizeNonEmptyString(apiKeyIdentity?.apiKeyId),
  };
}

/**
 * Verifies whether `caller` is allowed to access `session`.
 * Fails closed on mismatched auth modes, missing/mismatched Bearer UIDs,
 * asymmetric/mismatched Bearer tenant IDs (strict symmetric equality),
 * or missing/mismatched API-key fingerprints.
 */
export function isMcpSessionOwner(
  session: Pick<McpSseSessionRecord, 'authMode' | 'ownerUid' | 'tenantId' | 'apiKeyFingerprint'>,
  caller: Pick<McpSseCallerPrincipal, 'authMode' | 'ownerUid' | 'tenantId' | 'apiKeyFingerprint'>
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
    // Strict symmetric tenant matching: rejects null vs non-null and tenant-a vs tenant-b
    if (session.tenantId !== caller.tenantId) {
      return false;
    }
    return true;
  }

  // Both session and caller authenticated via API key: require non-empty matching fingerprint
  if (!session.apiKeyFingerprint || !caller.apiKeyFingerprint) {
    return false;
  }
  return session.apiKeyFingerprint === caller.apiKeyFingerprint;
}

/**
 * Detects whether a bearer session's live resolved identity has drifted from
 * the tenantId, role, or isSuperAdmin state captured at session initialization.
 */
export function hasMcpSessionIdentityDrifted(
  session: Pick<McpSseSessionRecord, 'authMode' | 'tenantId' | 'role' | 'isSuperAdmin'>,
  liveIdentity: McpLiveIdentity
): boolean {
  if (session.authMode !== 'bearer') {
    return false;
  }
  const sessionTenantId = normalizeNonEmptyString(session.tenantId);
  const liveTenantId = normalizeNonEmptyString(liveIdentity.tenantId);
  const sessionRole = normalizeNonEmptyString(session.role);
  const liveRole = normalizeNonEmptyString(liveIdentity.role);
  return (
    sessionTenantId !== liveTenantId ||
    sessionRole !== liveRole ||
    Boolean(session.isSuperAdmin) !== Boolean(liveIdentity.isSuperAdmin)
  );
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
