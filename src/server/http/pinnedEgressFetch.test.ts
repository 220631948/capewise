/**
 * ============================================================
 * FILE: src/server/http/pinnedEgressFetch.test.ts
 * PURPOSE:
 *   Unit tests for `src/server/http/pinnedEgressFetch.ts` and fail-closed
 *   DNS resolver enforcement in `createToolEgressFetch`. Verifies that DNS
 *   rebinding to a private IP is blocked at the socket `lookup` hook, mixed
 *   public/private DNS responses fail closed, empty DNS responses reject with
 *   `EGRESS_DNS_EMPTY`, and omitted `resolveHost` throws
 *   `EGRESS_DNS_RESOLVER_REQUIRED`.
 *
 * RESPONSIBILITIES:
 *   - Test `createPinnedLookup` for single-address and `{ all: true }` modes.
 *   - Test DNS rebinding (public IP on first lookup, private IP on socket
 *     lookup) via `createPinnedEgressFetch` against an `undici` `Agent`.
 *   - Test reserved/NAT64/non-canonical IPv6 blocking at the socket hook.
 *   - Test fail-closed `EGRESS_DNS_RESOLVER_REQUIRED` when `resolveHost` is
 *     omitted.
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for `src/server/http/pinnedEgressFetch.ts`.
 *   Uses deterministic mock resolvers with zero live internet egress.
 *
 * KEY ELEMENTS:
 *   - createPinnedLookup unit tests
 *   - createPinnedEgressFetch DNS rebinding integration test
 *   - createToolEgressFetch omitted resolveHost fail-closed test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./pinnedEgressFetch.ts
 *   - ../../agent-core/security/egressGuard.ts
 *
 * DATA FLOW:
 *   Input: Mock HostResolver responses (public, rebinding, private, empty).
 *   Output: Assertions verifying pinned IP return values and EgressPolicyError codes.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial test suite for pinned-IP undici egress transport.
 *
 * AI AGENT NOTES:
 *   - Always close created `PinnedEgressTransport` instances in `finally`
 *     blocks so `undici` pools do not keep the Node event loop alive.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { LookupAddress, LookupAllOptions, LookupOneOptions } from 'node:dns';
import {
  createPinnedEgressFetch,
  createPinnedLookup,
} from './pinnedEgressFetch.ts';
import {
  createToolEgressFetch,
  EgressPolicyError,
} from '../../agent-core/security/egressGuard.ts';
import type { HostResolver } from '../../agent-core/types.ts';

function invokeLookup(
  lookup: ReturnType<typeof createPinnedLookup>,
  hostname: string,
  options?: LookupOneOptions | LookupAllOptions
): Promise<{ address: string | LookupAddress[]; family?: number }> {
  return new Promise((resolve, reject) => {
    lookup(hostname, options, (err, address, family) => {
      if (err) {
        reject(err);
        return;
      }
      resolve({ address, family });
    });
  });
}

describe('pinnedEgressFetch socket-level DNS pinning', () => {
  it('returns pinned public IP for single and all-records lookup modes', async () => {
    const lookup = createPinnedLookup(async () => [
      { address: '104.18.2.3', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);

    const single = await invokeLookup(lookup, 'services6.arcgis.com', { family: 4 });
    assert.equal(single.address, '104.18.2.3');
    assert.equal(single.family, 4);

    const all = await invokeLookup(lookup, 'services6.arcgis.com', { all: true });
    assert.deepEqual(all.address, [
      { address: '104.18.2.3', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
  });

  it('blocks DNS rebinding to a private IP at the socket lookup hook', async () => {
    // Simulate a DNS-rebinding attacker:
    // 1st resolution (e.g., pre-flight check in createToolEgressFetch) -> public IP
    // 2nd resolution (socket connect in undici Agent) -> private loopback/metadata IP
    let lookupAttempt = 0;
    const rebindingResolver: HostResolver = async () => {
      lookupAttempt += 1;
      if (lookupAttempt === 1) {
        return [{ address: '104.18.2.3', family: 4 }];
      }
      return [{ address: '169.254.169.254', family: 4 }];
    };

    const transport = createPinnedEgressFetch({ resolveHost: rebindingResolver });
    try {
      const guardedFetch = createToolEgressFetch({
        toolName: 'cct_parcels',
        allowedHosts: ['services6.arcgis.com'],
        baseFetch: transport.fetch,
        resolveHost: rebindingResolver,
      });

      await assert.rejects(
        () => guardedFetch('https://services6.arcgis.com/query'),
        (err: unknown) => {
          const cause =
            err instanceof Error && 'cause' in err
              ? (err as { cause?: unknown }).cause
              : err;
          return (
            cause instanceof EgressPolicyError &&
            cause.code === 'EGRESS_PRIVATE_IP'
          );
        }
      );
      assert.equal(lookupAttempt, 2, 'Socket lookup hook must re-validate on connect');
    } finally {
      await transport.close();
    }
  });

  it('fails closed when DNS returns mixed public and private/reserved IPs', async () => {
    const lookup = createPinnedLookup(async () => [
      { address: '104.18.2.3', family: 4 },
      { address: '64:ff9b::127.0.0.1', family: 6 },
    ]);

    await assert.rejects(
      () => invokeLookup(lookup, 'services6.arcgis.com', { all: true }),
      (err: unknown) =>
        err instanceof EgressPolicyError && err.code === 'EGRESS_PRIVATE_IP'
    );
  });

  it('rejects empty DNS responses with EGRESS_DNS_EMPTY', async () => {
    const lookup = createPinnedLookup(async () => []);
    await assert.rejects(
      () => invokeLookup(lookup, 'services6.arcgis.com'),
      (err: unknown) =>
        err instanceof EgressPolicyError && err.code === 'EGRESS_DNS_EMPTY'
    );
  });

  it('throws EGRESS_DNS_RESOLVER_REQUIRED when resolveHost is omitted', async () => {
    const guardedFetch = createToolEgressFetch({
      toolName: 'cct_parcels',
      allowedHosts: ['services6.arcgis.com'],
      baseFetch: (async () => new Response('{}')) as unknown as typeof fetch,
      resolveHost: undefined as unknown as HostResolver,
    });

    await assert.rejects(
      () => guardedFetch('https://services6.arcgis.com/query'),
      (err: unknown) =>
        err instanceof EgressPolicyError &&
        err.code === 'EGRESS_DNS_RESOLVER_REQUIRED'
    );

    const lookup = createPinnedLookup(null as unknown as HostResolver);
    await assert.rejects(
      () => invokeLookup(lookup, 'services6.arcgis.com'),
      (err: unknown) =>
        err instanceof EgressPolicyError &&
        err.code === 'EGRESS_DNS_RESOLVER_REQUIRED'
    );
  });
});
