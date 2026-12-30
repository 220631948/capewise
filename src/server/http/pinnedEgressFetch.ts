/**
 * ============================================================
 * FILE: src/server/http/pinnedEgressFetch.ts
 * PURPOSE:
 *   Reusable Node/undici egress transport with a custom socket-level DNS
 *   `lookup` hook that resolves hostnames, validates every returned IP
 *   against the canonical `isPrivateIpAddress` classifier, and pins the
 *   validated IP directly on the outbound TCP/TLS connection while
 *   preserving TLS SNI (`servername`) and HTTP `Host` headers.
 *
 * RESPONSIBILITIES:
 *   - defaultResolveHost: standard Node `dns.lookup(hostname, { all: true })`
 *     adapter conforming to `HostResolver`.
 *   - createPinnedLookup: Node `LookupFunction` enforcing fail-closed DNS
 *     validation via `isPrivateIpAddress` and preventing DNS rebinding TOCTOU.
 *   - createPinnedEgressAgent: constructs an `undici` `Agent` wired to the
 *     pinned `lookup` hook.
 *   - createPinnedEgressFetch / getSharedPinnedEgressFetch: `typeof fetch`
 *     wrappers backed by `undici`'s pinned `Agent`.
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side outbound HTTP transport for `/api/agent/run` and
 *   `/api/agent/stream` (via `src/server/routes/agentRouteHelpers.ts`).
 *   Maintains one-way dependency flow: imports `isPrivateIpAddress` and
 *   `EgressPolicyError` from `src/agent-core/security/egressGuard.ts`.
 *
 * KEY ELEMENTS:
 *   - defaultResolveHost
 *   - createPinnedLookup
 *   - createPinnedEgressAgent
 *   - createPinnedEgressFetch, getSharedPinnedEgressFetch
 *
 * DEPENDENCIES:
 *   - node:dns (LookupAddress, LookupOneOptions, LookupAllOptions)
 *   - node:dns/promises (lookup)
 *   - undici (Agent, fetch as undiciFetch, type Dispatcher)
 *   - ../../agent-core/security/egressGuard.ts (EgressPolicyError, isPrivateIpAddress)
 *   - ../../agent-core/types.ts (HostResolver, ResolvedHostAddress)
 *
 * DATA FLOW:
 *   Input:
 *     Outbound fetch(input, init) request from a server-side agent route.
 *   Output:
 *     Response from the validated, IP-pinned TLS socket, or a rejected fetch
 *     error caused by EgressPolicyError on private/reserved/empty DNS results.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial implementation unifying pinned-IP SSRF protection
 *     for server-side agent routes using Node 24 built-in undici.
 *
 * AI AGENT NOTES:
 *   - Never log raw credentials or request authorization headers.
 *   - Always validate EVERY resolved IP before returning any address to the
 *     socket layer so mixed public/private DNS responses fail closed.
 * ============================================================
 */

import type { LookupAddress, LookupAllOptions, LookupOneOptions } from 'node:dns';
import { lookup as dnsLookup } from 'node:dns/promises';
import { Agent, fetch as undiciFetch, type Dispatcher, type RequestInfo as UndiciRequestInfo, type RequestInit as UndiciRequestInit } from 'undici';
import { EgressPolicyError, isPrivateIpAddress } from '../../agent-core/security/egressGuard.ts';
import type { HostResolver, ResolvedHostAddress } from '../../agent-core/types.ts';

export const defaultResolveHost: HostResolver = (hostname: string) =>
  dnsLookup(hostname, { all: true });

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number
) => void;

export type PinnedLookupFunction = (
  hostname: string,
  options: LookupOneOptions | LookupAllOptions | number | undefined,
  callback: LookupCallback
) => void;

function normalizeResolved(
  resolved: ResolvedHostAddress | ResolvedHostAddress[]
): ResolvedHostAddress[] {
  return Array.isArray(resolved) ? resolved : [resolved];
}

/**
 * Builds a Node-compatible `lookup` hook for `undici.Agent({ connect: { lookup } })`.
 * Resolves `hostname` via `resolveHost`, validates EVERY returned IP with the
 * canonical `isPrivateIpAddress` classifier, and hands the validated IP(s)
 * directly to the socket layer so `undici` connects to the pinned IP while
 * preserving TLS SNI and the HTTP `Host` header.
 */
export function createPinnedLookup(
  resolveHost: HostResolver = defaultResolveHost
): PinnedLookupFunction {
  return (hostname, options, callback) => {
    if (typeof resolveHost !== 'function') {
      callback(
        new EgressPolicyError(
          'EGRESS_DNS_RESOLVER_REQUIRED',
          'pinned-egress',
          `Pinned egress requires a resolveHost DNS validator for "${hostname}"`
        ) as NodeJS.ErrnoException,
        '',
        4
      );
      return;
    }

    const opts = typeof options === 'number' ? { family: options } : (options ?? {});
    const requestedFamily =
      opts.family === 4 || opts.family === 6 ? opts.family : undefined;
    const returnAll = Boolean('all' in opts && opts.all);

    void Promise.resolve()
      .then(() => resolveHost(hostname))
      .then((resolved) => {
        const records = normalizeResolved(resolved);
        if (records.length === 0) {
          throw new EgressPolicyError(
            'EGRESS_DNS_EMPTY',
            'pinned-egress',
            `Pinned egress DNS lookup returned no addresses for "${hostname}"`
          );
        }

        // Validate EVERY returned IP before selecting any address so mixed
        // public/private DNS responses always fail closed.
        for (const record of records) {
          if (isPrivateIpAddress(record.address, record.family)) {
            throw new EgressPolicyError(
              'EGRESS_PRIVATE_IP',
              'pinned-egress',
              `Pinned egress blocked private/reserved IP resolution ${hostname} -> ${record.address}`
            );
          }
        }

        const matched = requestedFamily
          ? records.filter((record) => record.family === requestedFamily)
          : records;

        if (matched.length === 0) {
          const notFound = new Error(
            `No DNS records matching IPv${requestedFamily} for "${hostname}"`
          ) as NodeJS.ErrnoException;
          notFound.code = 'ENOTFOUND';
          throw notFound;
        }

        if (returnAll) {
          const addresses: LookupAddress[] = matched.map((record) => ({
            address: record.address,
            family: record.family,
          }));
          callback(null, addresses);
        } else {
          callback(null, matched[0].address, matched[0].family);
        }
      })
      .catch((err: unknown) => {
        const error =
          err instanceof Error
            ? (err as NodeJS.ErrnoException)
            : (new Error(String(err)) as NodeJS.ErrnoException);
        callback(error, '', 4);
      });
  };
}

export interface PinnedEgressFetchOptions {
  resolveHost?: HostResolver;
  dispatcher?: Dispatcher;
}

export interface PinnedEgressTransport {
  fetch: typeof fetch;
  agent: Agent;
  close: () => Promise<void>;
}

/**
 * Creates a reusable `undici` `Agent` whose socket `connect.lookup` hook
 * validates and pins resolved IPs before TCP/TLS dial.
 */
export function createPinnedEgressAgent(
  resolveHost: HostResolver = defaultResolveHost
): Agent {
  const pinnedLookup = createPinnedLookup(resolveHost);
  return new Agent({
    connect: {
      lookup: pinnedLookup as unknown as NonNullable<
        NonNullable<ConstructorParameters<typeof Agent>[0]>['connect']
      > extends { lookup?: infer L }
        ? L
        : never,
    },
  });
}

/**
 * Creates a `typeof fetch` function backed by an IP-pinning `undici` `Agent`.
 */
export function createPinnedEgressFetch(
  options: PinnedEgressFetchOptions = {}
): PinnedEgressTransport {
  const resolveHost = options.resolveHost ?? defaultResolveHost;
  const agent =
    options.dispatcher instanceof Agent
      ? options.dispatcher
      : createPinnedEgressAgent(resolveHost);
  const dispatcher = options.dispatcher ?? agent;

  const pinnedFetch = ((
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ): Promise<Response> => {
    return undiciFetch(input as UndiciRequestInfo, {
      ...(init as UndiciRequestInit | undefined),
      dispatcher,
    }) as unknown as Promise<Response>;
  }) as typeof fetch;

  return {
    fetch: pinnedFetch,
    agent,
    close: () => agent.close(),
  };
}

let sharedDefaultTransport: PinnedEgressTransport | null = null;

/**
 * Returns the process-wide reusable pinned-IP `fetch` backed by a single
 * pooled `undici` `Agent` using `defaultResolveHost`.
 */
export function getSharedPinnedEgressFetch(): typeof fetch {
  if (!sharedDefaultTransport) {
    sharedDefaultTransport = createPinnedEgressFetch({
      resolveHost: defaultResolveHost,
    });
  }
  return sharedDefaultTransport.fetch;
}
