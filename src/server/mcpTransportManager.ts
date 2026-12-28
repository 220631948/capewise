/**
 * ============================================================
 * FILE: src/server/mcpTransportManager.ts
 * PURPOSE:
 *   Dedicated lifecycle and DNS-rebinding-protection manager for outbound
 *   MCP Streamable HTTP transports (`StreamableHTTPServerTransport`).
 *
 * RESPONSIBILITIES:
 *   - Derive exact `allowedHosts` and `allowedOrigins` from server host
 *     configuration and `src/server/corsConfig.ts` allowlists
 *   - Build `StreamableHTTPServerTransportOptions` with
 *     `enableDnsRebindingProtection: true`
 *   - Manage the in-memory `mcpTransports` session registry with configurable
 *     global and per-principal session caps (returning HTTP 429 when reached)
 *   - Run a `.unref()` periodic TTL cleanup interval using
 *     `isMcpSessionExpired` and `DEFAULT_MCP_SSE_SESSION_TTL_MS`
 *   - Provide a timeout-bounded `closeAll()` shutdown hook that clears the
 *     cleanup timer and closes all active transports cleanly
 *
 * ARCHITECTURE ROLE:
 *   Server-side MCP transport lifecycle module imported by `server.ts` and
 *   verified offline by `src/server/mcpTransportManager.test.ts`.
 *
 * KEY ELEMENTS:
 *   - PRODUCTION_API_HOSTS, DEFAULT_MCP_MAX_SESSIONS,
 *     DEFAULT_MCP_MAX_SESSIONS_PER_PRINCIPAL,
 *     DEFAULT_MCP_SESSION_PRUNE_INTERVAL_MS,
 *     DEFAULT_MCP_SHUTDOWN_CLOSE_TIMEOUT_MS
 *   - resolveMcpAllowedHosts, resolveMcpAllowedOrigins, buildMcpTransportOptions
 *   - createMcpTransportManager
 *
 * DEPENDENCIES:
 *   - @modelcontextprotocol/sdk/server/streamableHttp.js (type-only import)
 *   - ./corsConfig.ts (getAllowedApiCorsOrigins, getDevCorsOrigins)
 *   - ./mcpSessionOwnership.ts (McpSseCallerPrincipal, McpSseSessionRecord,
 *     DEFAULT_MCP_SSE_SESSION_TTL_MS, isMcpSessionExpired)
 *
 * DATA FLOW:
 *   Input:  Runtime host/CORS config, principal metadata, and transport instances
 *   Output: Hardened transport options, bounded session store, capacity checks,
 *           periodic expiry pruning, and graceful shutdown cleanup
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from `server.ts` to add DNS rebinding protection,
 *     global/per-principal session caps, periodic `.unref()` TTL pruning, and
 *     bounded `closeAll()` shutdown cleanup.
 *
 * AI AGENT NOTES:
 *   - Never enable wildcard `*` hosts or origins.
 *   - Keep non-browser clients (missing `Origin` header) permitted while still
 *     enforcing `Host` header validation via `allowedHosts`.
 *   - Always clear the prune interval in `closeAll()` and bound transport close
 *     awaits with a short timeout so stuck sockets cannot stall process exit.
 * ============================================================
 */

import type {
  StreamableHTTPServerTransport,
  StreamableHTTPServerTransportOptions,
} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  getAllowedApiCorsOrigins,
  getDevCorsOrigins,
  type ApiCorsConfig,
} from './corsConfig.ts';
import {
  DEFAULT_MCP_SSE_SESSION_TTL_MS,
  isMcpSessionExpired,
  type McpSseCallerPrincipal,
  type McpSseSessionRecord,
} from './mcpSessionOwnership.ts';

export const PRODUCTION_API_HOSTS: readonly string[] = [
  'capewise-fd-dev-api.azurewebsites.net',
];

export const DEFAULT_MCP_MAX_SESSIONS = 100;
export const DEFAULT_MCP_MAX_SESSIONS_PER_PRINCIPAL = 10;
export const DEFAULT_MCP_SESSION_PRUNE_INTERVAL_MS = 60 * 1000;
export const DEFAULT_MCP_SHUTDOWN_CLOSE_TIMEOUT_MS = 3000;
export const MCP_SESSION_LIMIT_EXCEEDED_CODE = 'MCP_SESSION_LIMIT_EXCEEDED';

export interface McpClosableTransport {
  close(): Promise<void> | void;
}

export interface McpTransportSecurityConfig extends ApiCorsConfig {
  /** Azure App Service `WEBSITE_HOSTNAME` or deployed server host. */
  websiteHostname?: string;
  /** Optional `API_BASE_URL` (URL or host). */
  apiBaseUrl?: string;
  /** Optional `APP_BASE_URL` (URL or host). */
  appBaseUrl?: string;
  /** Optional comma-separated `MCP_ALLOWED_HOSTS` explicit host overrides. */
  allowedHostsEnv?: string;
}

export interface McpTransportManagerConfig extends McpTransportSecurityConfig {
  /** Maximum concurrent active MCP sessions across all principals. */
  maxSessions?: number;
  /** Maximum concurrent active MCP sessions per caller principal. */
  maxSessionsPerPrincipal?: number;
  /** Session TTL in milliseconds. Defaults to `DEFAULT_MCP_SSE_SESSION_TTL_MS`. */
  sessionTtlMs?: number;
  /** Periodic TTL cleanup interval in milliseconds. */
  pruneIntervalMs?: number;
  /** Maximum time to wait for active transports to close during `closeAll()`. */
  shutdownCloseTimeoutMs?: number;
}

export type McpTransportCallbacks = Pick<
  StreamableHTTPServerTransportOptions,
  'sessionIdGenerator' | 'onsessioninitialized' | 'onsessionclosed'
>;

export type McpSessionCapacityResult =
  | { allowed: true }
  | {
      allowed: false;
      status: 429;
      reason: 'global_cap' | 'principal_cap';
      body: {
        error: string;
        code: typeof MCP_SESSION_LIMIT_EXCEEDED_CODE;
      };
    };

export interface McpTransportManager<
  TTransport extends McpClosableTransport = StreamableHTTPServerTransport,
> {
  readonly allowedHosts: readonly string[];
  readonly allowedOrigins: readonly string[];
  readonly maxSessions: number;
  readonly maxSessionsPerPrincipal: number;
  readonly sessionTtlMs: number;
  readonly size: number;
  readonly isPruneTimerActive: boolean;
  buildTransportOptions(callbacks: McpTransportCallbacks): StreamableHTTPServerTransportOptions;
  checkSessionCapacity(principal: McpSseCallerPrincipal, now?: number): McpSessionCapacityResult;
  registerSession(
    sessionId: string,
    transport: TTransport,
    principal: McpSseCallerPrincipal,
    now?: number,
  ): McpSseSessionRecord<TTransport>;
  getSession(sessionId: string, now?: number): McpSseSessionRecord<TTransport> | undefined;
  hasSession(sessionId: string): boolean;
  deleteSession(sessionId: string): boolean;
  pruneExpired(now?: number): number;
  closeAll(timeoutMs?: number): Promise<void>;
}

/**
 * Parses a positive integer env/config value, falling back to `fallback` when
 * missing, non-numeric, or <= 0.
 */
export function parsePositiveIntConfig(
  raw: number | string | undefined,
  fallback: number,
): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
  return fallback;
}

/**
 * Normalizes a host candidate (either a full URL like `https://api.example.com`
 * or a bare `host[:port]` string) to an exact lowercase `Host` header value.
 * Rejects empty strings, wildcards (`*`), whitespace, paths, and credentials.
 */
function normalizeAllowedHost(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('*') || /\s/.test(trimmed)) {
    return null;
  }

  try {
    const hasScheme = /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(trimmed);
    const parsed = new URL(hasScheme ? trimmed : `http://${trimmed}`);
    if (parsed.username || parsed.password) {
      return null;
    }
    if (!hasScheme && (parsed.pathname !== '/' || parsed.search || parsed.hash)) {
      return null;
    }
    return parsed.host ? parsed.host.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Parses comma-separated `MCP_ALLOWED_HOSTS` entries into normalized exact host
 * values, dropping empty or wildcard entries.
 */
export function parseExtraAllowedHosts(raw?: string): string[] {
  if (!raw) return [];
  const hosts: string[] = [];
  for (const part of raw.split(',')) {
    const normalized = normalizeAllowedHost(part);
    if (normalized) {
      hosts.push(normalized);
    }
  }
  return Array.from(new Set(hosts));
}

/**
 * Derives the exact `Host` header allowlist for MCP DNS rebinding protection:
 * - Always includes `PRODUCTION_API_HOSTS`, `websiteHostname`, `apiBaseUrl`,
 *   `appBaseUrl`, and explicit `allowedHostsEnv` entries.
 * - Includes loopback hosts (`localhost`, `127.0.0.1`, `[::1]`, port variants,
 *   and hosts from `getDevCorsOrigins(port)`) only when `nodeEnv !== 'production'`.
 */
export function resolveMcpAllowedHosts(config: McpTransportSecurityConfig): string[] {
  const isProduction = config.nodeEnv === 'production';
  const hosts = new Set<string>();

  const addHost = (candidate: string | undefined) => {
    const normalized = normalizeAllowedHost(candidate);
    if (normalized) {
      hosts.add(normalized);
    }
  };

  for (const host of PRODUCTION_API_HOSTS) {
    addHost(host);
  }
  addHost(config.websiteHostname);
  addHost(config.apiBaseUrl);
  addHost(config.appBaseUrl);
  for (const host of parseExtraAllowedHosts(config.allowedHostsEnv)) {
    hosts.add(host);
  }

  if (!isProduction) {
    addHost('localhost');
    addHost('127.0.0.1');
    addHost('[::1]');
    addHost(`localhost:${config.port}`);
    addHost(`127.0.0.1:${config.port}`);
    addHost(`[::1]:${config.port}`);
    for (const devOrigin of getDevCorsOrigins(config.port)) {
      addHost(devOrigin);
    }
  }

  return Array.from(hosts);
}

/**
 * Derives the exact `Origin` header allowlist for MCP DNS rebinding protection
 * directly from `src/server/corsConfig.ts`.
 */
export function resolveMcpAllowedOrigins(config: McpTransportSecurityConfig): string[] {
  return getAllowedApiCorsOrigins(config);
}

/**
 * Builds `StreamableHTTPServerTransportOptions` with DNS rebinding protection
 * enabled and exact `allowedHosts` / `allowedOrigins`.
 */
export function buildMcpTransportOptions(
  config: McpTransportSecurityConfig,
  callbacks: McpTransportCallbacks = {},
): StreamableHTTPServerTransportOptions {
  return {
    ...callbacks,
    enableDnsRebindingProtection: true,
    allowedHosts: resolveMcpAllowedHosts(config),
    allowedOrigins: resolveMcpAllowedOrigins(config),
  };
}

function getPrincipalKey(principal: McpSseCallerPrincipal): string {
  if (principal.authMode === 'bearer') {
    return `bearer:${principal.ownerUid ?? ''}`;
  }
  return 'api_key';
}

function closeTransportQuietly(transport: McpClosableTransport): Promise<void> {
  try {
    return Promise.resolve(transport.close()).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

/**
 * Creates a lifecycle manager for outbound MCP Streamable HTTP transports.
 *
 * - Owns the `mcpTransports` session map with global and per-principal caps.
 * - Runs a `.unref()` periodic TTL cleanup timer using `isMcpSessionExpired`.
 * - Provides `buildTransportOptions` with DNS rebinding protection enabled.
 * - Exposes a timeout-bounded `closeAll()` method for graceful shutdown.
 */
export function createMcpTransportManager<
  TTransport extends McpClosableTransport = StreamableHTTPServerTransport,
>(config: McpTransportManagerConfig): McpTransportManager<TTransport> {
  const allowedHosts = resolveMcpAllowedHosts(config);
  const allowedOrigins = resolveMcpAllowedOrigins(config);
  const maxSessions = parsePositiveIntConfig(config.maxSessions, DEFAULT_MCP_MAX_SESSIONS);
  const maxSessionsPerPrincipal = parsePositiveIntConfig(
    config.maxSessionsPerPrincipal,
    DEFAULT_MCP_MAX_SESSIONS_PER_PRINCIPAL,
  );
  const sessionTtlMs = parsePositiveIntConfig(
    config.sessionTtlMs,
    DEFAULT_MCP_SSE_SESSION_TTL_MS,
  );
  const pruneIntervalMs = parsePositiveIntConfig(
    config.pruneIntervalMs,
    DEFAULT_MCP_SESSION_PRUNE_INTERVAL_MS,
  );
  const defaultShutdownCloseTimeoutMs = parsePositiveIntConfig(
    config.shutdownCloseTimeoutMs,
    DEFAULT_MCP_SHUTDOWN_CLOSE_TIMEOUT_MS,
  );

  const mcpTransports = new Map<string, McpSseSessionRecord<TTransport>>();

  const pruneExpired = (now: number = Date.now()): number => {
    let pruned = 0;
    for (const [sid, record] of mcpTransports.entries()) {
      if (isMcpSessionExpired(record, now)) {
        mcpTransports.delete(sid);
        pruned += 1;
        void closeTransportQuietly(record.transport);
      }
    }
    return pruned;
  };

  let pruneTimer: ReturnType<typeof setInterval> | null = setInterval(() => {
    pruneExpired();
  }, pruneIntervalMs);
  pruneTimer.unref();

  const countSessionsForPrincipal = (principal: McpSseCallerPrincipal): number => {
    const targetKey = getPrincipalKey(principal);
    let count = 0;
    for (const record of mcpTransports.values()) {
      if (getPrincipalKey(record) === targetKey) {
        count += 1;
      }
    }
    return count;
  };

  return {
    get allowedHosts(): readonly string[] {
      return allowedHosts;
    },
    get allowedOrigins(): readonly string[] {
      return allowedOrigins;
    },
    get maxSessions(): number {
      return maxSessions;
    },
    get maxSessionsPerPrincipal(): number {
      return maxSessionsPerPrincipal;
    },
    get sessionTtlMs(): number {
      return sessionTtlMs;
    },
    get size(): number {
      return mcpTransports.size;
    },
    get isPruneTimerActive(): boolean {
      return pruneTimer !== null;
    },

    buildTransportOptions(callbacks: McpTransportCallbacks): StreamableHTTPServerTransportOptions {
      return {
        ...callbacks,
        enableDnsRebindingProtection: true,
        allowedHosts: [...allowedHosts],
        allowedOrigins: [...allowedOrigins],
      };
    },

    checkSessionCapacity(
      principal: McpSseCallerPrincipal,
      now: number = Date.now(),
    ): McpSessionCapacityResult {
      pruneExpired(now);

      if (mcpTransports.size >= maxSessions) {
        return {
          allowed: false,
          status: 429,
          reason: 'global_cap',
          body: {
            error: 'Too many active MCP sessions. Please close an existing session or retry later.',
            code: MCP_SESSION_LIMIT_EXCEEDED_CODE,
          },
        };
      }

      if (countSessionsForPrincipal(principal) >= maxSessionsPerPrincipal) {
        return {
          allowed: false,
          status: 429,
          reason: 'principal_cap',
          body: {
            error: 'Too many active MCP sessions for this caller. Please close an existing session or retry later.',
            code: MCP_SESSION_LIMIT_EXCEEDED_CODE,
          },
        };
      }

      return { allowed: true };
    },

    registerSession(
      sessionId: string,
      transport: TTransport,
      principal: McpSseCallerPrincipal,
      now: number = Date.now(),
    ): McpSseSessionRecord<TTransport> {
      const record: McpSseSessionRecord<TTransport> = {
        transport,
        authMode: principal.authMode,
        ownerUid: principal.ownerUid,
        tenantId: principal.tenantId,
        createdAt: now,
        expiresAt: now + sessionTtlMs,
      };
      mcpTransports.set(sessionId, record);
      return record;
    },

    getSession(
      sessionId: string,
      now: number = Date.now(),
    ): McpSseSessionRecord<TTransport> | undefined {
      const record = mcpTransports.get(sessionId);
      if (!record) {
        return undefined;
      }
      if (isMcpSessionExpired(record, now)) {
        mcpTransports.delete(sessionId);
        void closeTransportQuietly(record.transport);
        return undefined;
      }
      return record;
    },

    hasSession(sessionId: string): boolean {
      return mcpTransports.has(sessionId);
    },

    deleteSession(sessionId: string): boolean {
      return mcpTransports.delete(sessionId);
    },

    pruneExpired,

    async closeAll(timeoutMs: number = defaultShutdownCloseTimeoutMs): Promise<void> {
      if (pruneTimer !== null) {
        clearInterval(pruneTimer);
        pruneTimer = null;
      }

      const activeTransports = Array.from(mcpTransports.values(), (record) => record.transport);
      mcpTransports.clear();

      if (activeTransports.length === 0) {
        return;
      }

      const closePromise = Promise.allSettled(
        activeTransports.map((transport) => closeTransportQuietly(transport)),
      ).then(() => undefined);

      const boundedTimeoutMs = parsePositiveIntConfig(timeoutMs, defaultShutdownCloseTimeoutMs);
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<void>((resolve) => {
        timeoutHandle = setTimeout(resolve, boundedTimeoutMs);
      });

      try {
        await Promise.race([closePromise, timeoutPromise]);
      } finally {
        if (timeoutHandle !== null) {
          clearTimeout(timeoutHandle);
        }
      }
    },
  };
}
