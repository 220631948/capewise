/**
 * ============================================================
 * FILE: src/server/http/pinnedEgressFetch.ts
 * PURPOSE:
 *   Node-host pinned-lookup fetch transport for agent tool egress.
 *   Uses an `undici` Agent with a custom `connect.lookup` hook that
 *   resolves hostnames through the configured `HostResolver`, validates
 *   every resolved IP via `isPrivateIpAddress`, and hands only validated
 *   IP address(es) to `net.connect` / `tls.connect` so the socket connects
 *   directly to the validated IP while preserving TLS SNI and the HTTP
 *   `Host` header. Closes the DNS rebinding TOCTOU window.
 *
 * RESPONSIBILITIES:
 *   - Validate every DNS record inside the `undici` socket `lookup` hook
 *     with `isPrivateIpAddress` (fail-closed on empty or private/reserved IPs).
 *   - Provide a stateless `fetch` wrapper backed by a lazily initialized
 *     `undici` `Agent` plus an explicit `close()` hook for clean teardown.
 *
 * ARCHITECTURE ROLE:
 *   Server-side Node transport consumed by `POST /api/agent/run` (`server.ts`),
 *   `POST /api/agent/stream` (`src/server/routes/agentStreamRoutes.ts`), and
 *   MCP tool execution (`src/mcp/capewiseMcpServer.ts`). Lives under
 *   `src/server/http/` so `src/agent-core/` remains pure TypeScript with zero
 *   `node:dns` or `undici` imports.
 *
 * KEY ELEMENTS:
 *   - createPinnedEgressFetch
 *   - PinnedEgressFetchOptions, PinnedEgressFetchHandle
 *
 * DEPENDENCIES:
 *   - node:dns/promises (lookup)
 *   - undici (Agent, fetch)
 *   - ../../agent-core/index.ts (EgressPolicyError, isPrivateIpAddress, HostResolver, ResolvedHostAddress)
 *
 * DATA FLOW:
 *   Input:
 *     Outbound fetch(input, init) from createToolEgressFetch.
 *   Output:
 *     Response connected directly to a validated public IP with original
 *     TLS SNI and Host header, or rejected with EgressPolicyError.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial implementation closing the DNS rebinding TOCTOU
 *     window via undici Agent custom lookup IP pinning.
 *
 * AI AGENT NOTES:
 *   - Never import this module from src/agent-core/ (violates pure-TS invariant).
 *   - Keep the underlying Agent stateless across requests.
 * ============================================================
 */

import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress, LookupOptions } from 'node:dns';
import { Agent, fetch as undiciFetch, type RequestInfo as UndiciRequestInfo, type RequestInit as UndiciRequestInit } from 'undici';
import {
  EgressPolicyError,
  isPrivateIpAddress,
  type HostResolver,
  type ResolvedHostAddress,
} from '../../agent-core/index.ts';

export interface PinnedEgressFetchOptions {
  resolveHost?: HostResolver;
  isPrivateIp?: (address: string, family?: number) => boolean;
}

export interface PinnedEgressFetchHandle {
  fetch: typeof fetch;
  close: () => Promise<void>;
}

function normalizeRecords(
  resolved: ResolvedHostAddress | ResolvedHostAddress[]
): ResolvedHostAddress[] {
  return Array.isArray(resolved) ? resolved : [resolved];
}

/**
 * Creates a Node-host `fetch` transport backed by an `undici` `Agent` whose
 * custom `connect.lookup` hook validates every resolved IP with
 * `isPrivateIpAddress` before the TCP/TLS socket connects. Because `undici`
 * dials the IP returned by `lookup` directly while preserving TLS SNI
 * (`servername`) and the HTTP `Host` header, a second OS DNS lookup cannot
 * rebind the connection to a private or reserved IP.
 */
export function createPinnedEgressFetch(
  options: PinnedEgressFetchOptions = {}
): PinnedEgressFetchHandle {
  const resolveHost: HostResolver =
    options.resolveHost ?? ((hostname: string) => dnsLookup(hostname, { all: true }));
  const checkPrivateIp = options.isPrivateIp ?? isPrivateIpAddress;

  let agent: Agent | null = null;

  const getAgent = (): Agent => {
    if (agent) {
      return agent;
    }

    agent = new Agent({
      connect: {
        lookup: (
          hostname: string,
          lookupOpts: LookupOptions,
          callback: (
            err: NodeJS.ErrnoException | null,
            address: string | LookupAddress[],
            family?: number
          ) => void
        ) => {
          void (async () => {
            try {
              const records = normalizeRecords(await resolveHost(hostname));
              if (records.length === 0) {
                callback(
                  new EgressPolicyError(
                    'EGRESS_DNS_EMPTY',
                    'pinned-egress',
                    `DNS resolution returned no addresses for "${hostname}"`
                  ) as unknown as NodeJS.ErrnoException,
                  ''
                );
                return;
              }

              for (const record of records) {
                if (checkPrivateIp(record.address, record.family)) {
                  callback(
                    new EgressPolicyError(
                      'EGRESS_PRIVATE_IP',
                      'pinned-egress',
                      `Blocked private or reserved IP resolution ${hostname} -> ${record.address}`
                    ) as unknown as NodeJS.ErrnoException,
                    ''
                  );
                  return;
                }
              }

              const requestedFamily =
                typeof lookupOpts === 'object' && lookupOpts !== null
                  ? lookupOpts.family
                  : undefined;
              const filtered =
                requestedFamily === 4 || requestedFamily === 6
                  ? records.filter((r) => r.family === requestedFamily)
                  : records;

              if (filtered.length === 0) {
                const err = Object.assign(
                  new Error(`No validated DNS records matching family ${String(requestedFamily)} for "${hostname}"`),
                  { code: 'ENOTFOUND' }
                ) as NodeJS.ErrnoException;
                callback(err, '');
                return;
              }

              if (typeof lookupOpts === 'object' && lookupOpts !== null && lookupOpts.all) {
                const addresses: LookupAddress[] = filtered.map((r) => ({
                  address: r.address,
                  family: r.family,
                }));
                callback(null, addresses);
                return;
              }

              callback(null, filtered[0].address, filtered[0].family);
            } catch (err) {
              callback(err as NodeJS.ErrnoException, '');
            }
          })();
        },
      },
    });

    return agent;
  };

  const pinnedFetch = (async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ): Promise<Response> => {
    const dispatcher = getAgent();
    const response = await undiciFetch(input as UndiciRequestInfo, {
      ...(init as UndiciRequestInit | undefined),
      dispatcher,
    });
    return response as unknown as Response;
  }) as typeof fetch;

  return {
    fetch: pinnedFetch,
    close: async () => {
      if (agent) {
        const current = agent;
        agent = null;
        await current.close();
      }
    },
  };
}
