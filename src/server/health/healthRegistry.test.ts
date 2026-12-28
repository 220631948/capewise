/**
 * ============================================================
 * FILE: src/server/health/healthRegistry.test.ts
 * PURPOSE:
 *   Unit tests for the unified HealthRegistry module verifying per-probe
 *   timeout enforcement, TTL caching, in-flight coalescing, required vs.
 *   optional failure aggregation, draining state, and error sanitization.
 *
 * RESPONSIBILITIES:
 *   - Assert slow probes fail cleanly at timeoutMs with reason 'timeout'
 *   - Assert cached results are served within TTL and refreshed after expiry
 *   - Assert concurrent probe calls coalesce into a single upstream execution
 *   - Assert required failure -> ready=false, status='unhealthy'
 *   - Assert optional failure -> ready=true, status='degraded'
 *   - Assert draining state -> ready=false, status='unhealthy'
 *   - Assert raw error details / secrets never leak in public checks
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite discovered automatically by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - createHealthRegistry, createDefaultHealthRegistry
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./healthRegistry.ts
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createDefaultHealthRegistry,
  createHealthRegistry,
} from './healthRegistry.ts';

test('HealthRegistry enforces per-probe timeout and returns sanitized timeout reason', async () => {
  const registry = createHealthRegistry({ defaultTimeoutMs: 40, defaultTtlMs: 15_000 });
  registry.registerProbe({
    name: 'slowUpstream',
    required: true,
    timeoutMs: 40,
    check: async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return { healthy: true };
    },
  });

  const summary = await registry.evaluateReadiness();
  assert.equal(summary.ready, false);
  assert.equal(summary.status, 'unhealthy');
  assert.equal(summary.checks.slowUpstream.status, 'unhealthy');
  assert.equal(summary.checks.slowUpstream.reason, 'timeout');
});

test('HealthRegistry caches probe results within TTL and refreshes after TTL expires', async () => {
  let nowMs = 1_000_000;
  let invocations = 0;

  const registry = createHealthRegistry({
    defaultTtlMs: 15_000,
    now: () => nowMs,
  });

  registry.registerProbe({
    name: 'firestore',
    required: true,
    check: async () => {
      invocations += 1;
      return { healthy: true };
    },
  });

  const first = await registry.runProbe('firestore');
  assert.equal(first.healthy, true);
  assert.equal(first.cached, false);
  assert.equal(invocations, 1);

  // Within TTL (10s later): must serve from cache without re-invoking probe
  nowMs += 10_000;
  const second = await registry.runProbe('firestore');
  assert.equal(second.healthy, true);
  assert.equal(second.cached, true);
  assert.equal(invocations, 1);

  // After TTL expires (16s total): must re-execute probe
  nowMs += 6_000;
  const third = await registry.runProbe('firestore');
  assert.equal(third.healthy, true);
  assert.equal(third.cached, false);
  assert.equal(invocations, 2);
});

test('HealthRegistry coalesces concurrent in-flight probe calls', async () => {
  let invocations = 0;
  const registry = createHealthRegistry({ defaultTtlMs: 15_000 });

  registry.registerProbe({
    name: 'firestore',
    required: true,
    check: async () => {
      invocations += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return { healthy: true };
    },
  });

  const [r1, r2, r3] = await Promise.all([
    registry.runProbe('firestore'),
    registry.runProbe('firestore'),
    registry.runProbe('firestore'),
  ]);

  assert.equal(invocations, 1, 'concurrent callers must share one in-flight probe');
  assert.equal(r1.healthy, true);
  assert.equal(r2.healthy, true);
  assert.equal(r3.healthy, true);
});

test('HealthRegistry aggregates required vs optional failures accurately', async () => {
  const registry = createHealthRegistry({ defaultTtlMs: 0 });
  registry.registerProbe({
    name: 'firebaseAdmin',
    required: true,
    check: () => ({ healthy: true }),
  });
  registry.registerProbe({
    name: 'optionalAnalytics',
    required: false,
    check: () => ({ healthy: false, reason: 'unavailable' }),
  });

  const degraded = await registry.evaluateReadiness();
  assert.equal(degraded.ready, true, 'optional probe failure must keep ready=true');
  assert.equal(degraded.status, 'degraded');
  assert.equal(degraded.checks.firebaseAdmin.status, 'ok');
  assert.equal(degraded.checks.optionalAnalytics.status, 'unhealthy');
  assert.equal(degraded.checks.optionalAnalytics.required, false);

  // Now register a failing required probe
  registry.registerProbe({
    name: 'firestore',
    required: true,
    check: () => ({ healthy: false, reason: 'unavailable' }),
  });

  const unhealthy = await registry.evaluateReadiness();
  assert.equal(unhealthy.ready, false, 'required probe failure must set ready=false');
  assert.equal(unhealthy.status, 'unhealthy');
});

test('HealthRegistry flips ready to false when draining even if all probes pass', async () => {
  const registry = createHealthRegistry({ defaultTtlMs: 0 });
  registry.registerProbe({
    name: 'firebaseAdmin',
    required: true,
    check: () => ({ healthy: true }),
  });

  const beforeDrain = await registry.evaluateReadiness();
  assert.equal(beforeDrain.ready, true);
  assert.equal(beforeDrain.draining, false);
  assert.equal(beforeDrain.status, 'ok');

  registry.markDraining();

  const duringDrain = await registry.evaluateReadiness();
  assert.equal(duringDrain.ready, false);
  assert.equal(duringDrain.draining, true);
  assert.equal(duringDrain.status, 'unhealthy');
});

test('HealthRegistry sanitizes thrown errors so secrets never leak in public checks', async () => {
  const registry = createHealthRegistry({ defaultTtlMs: 0 });
  registry.registerProbe({
    name: 'firestore',
    required: true,
    check: async () => {
      throw new Error('Connection failed with secret=sk_live_supersecret_token');
    },
  });

  const summary = await registry.evaluateReadiness();
  const serialized = JSON.stringify(summary);
  assert.ok(!serialized.includes('sk_live_supersecret_token'), 'secret must never appear in public health payload');
  assert.equal(summary.checks.firestore.reason, 'probe_failed');
});

test('createDefaultHealthRegistry registers firebaseAdmin, firestore, and cadastreTiles', async () => {
  const registry = createDefaultHealthRegistry({
    getAdminApp: () => ({ name: 'default' } as any),
    getDb: () => ({
      collection: () => ({
        limit: () => ({
          get: async () => ({ empty: true }),
        }),
      }),
    }),
    createCadastreService: () => ({
      getHeader: async () => ({ tileType: 'mvt', rootDirectoryLength: 256 }),
    }),
  });

  const summary = await registry.evaluateReadiness();
  assert.equal(summary.ready, true);
  assert.equal(summary.status, 'ok');
  assert.equal(summary.hasAdmin, true);
  assert.deepEqual(Object.keys(summary.checks).sort(), [
    'cadastreTiles',
    'firebaseAdmin',
    'firestore',
  ]);
});
