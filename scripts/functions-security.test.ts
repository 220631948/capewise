/**
 * ============================================================
 * FILE: scripts/functions-security.test.ts
 * PURPOSE:
 *   Unit tests for Cloud Functions security hardening:
 *   - gisAgent Bearer ID token verification, token claim binding, and payload bounds
 *   - watchlistAlerts ownerUid tenant-membership verification and fail-closed isolation
 *   - invite.ts custom claims merge preserving existing superadmin/plan claims
 *
 * RESPONSIBILITIES:
 *   - Exercise handleGisAgentRequest, checkWatchlists, and mergeInviteCustomClaims
 *     directly with isolated in-memory mocks (zero network or emulator calls)
 *   - Verify regression guards against unauthenticated requests, forged userId/tenantId,
 *     cross-tenant alert leakage, and custom-claim overwrite
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added unit tests for GIS Firestore worker lifecycle,
 *     idempotent duplicate-trigger handling, bounded Gemini timeout, nested
 *     catch-block Firestore error handling, fail-closed invite `expiresAt`
 *     validation, sanitized internal errors, watchlist trigger telemetry, and
 *     zero-`console.error` / `@sentry/node` static guards.
 *   - 2026-12-24: Updated watched-field mutation fixture for municipality,
 *     propertyType, and parcelType added to WATCHED_PROPERTY_FIELDS.
 *   - 2026-12-21: Added watchlistAlerts tests for watched-field update gating,
 *     filter-first evaluation, batched user/match_logs lookups, chunked batch commits,
 *     and instrumented RPC-count regression checks.
 *   - 2026-12-11: Initial suite created for Cloud Functions & Firestore hardening.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  handleGisAgentRequest,
  handleGisReportCreated,
  type GisAgentDeps,
  type GisAgentResponse,
  type GisReportWorkerDeps,
} from '../functions/src/gisAgent.js';
import {
  checkWatchlists,
  createFirestoreAdapter,
  handleOnPropertyCreated,
  handleOnPropertyUpdated,
  handlePropertyUpdated,
  hasWatchedPropertyFieldsChanged,
  WATCHED_PROPERTY_FIELDS,
  type WatchlistDbAdapter,
  type WatchlistUserDoc,
} from '../functions/src/watchlistAlerts.js';
import {
  assertInviteEmailLock,
  assertInviteNotExpired,
  GENERIC_INVITE_INTERNAL_ERROR,
  handleValidateInviteCode,
  mergeInviteCustomClaims,
} from '../functions/src/invite.js';
import {
  captureFunctionException,
  flushTelemetry,
  sanitizeTelemetryFields,
  setTelemetryOverridesForTests,
  type TelemetrySentryClient,
} from '../functions/src/telemetry.js';

function createMockResponse() {
  const state: {
    statusCode: number;
    jsonBody: unknown;
    sentBody: unknown;
  } = {
    statusCode: 200,
    jsonBody: undefined,
    sentBody: undefined,
  };

  const res: GisAgentResponse = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    send(body: unknown) {
      state.sentBody = body;
      return res;
    },
    json(body: unknown) {
      state.jsonBody = body;
      return res;
    },
  };

  return { res, state };
}

function createMockGisDeps(overrides: Partial<GisAgentDeps> = {}) {
  const records: Array<{ op: 'set' | 'update'; data: Record<string, unknown> }> = [];
  let verifyCalls: Array<{ token: string; checkRevoked: boolean }> = [];

  const deps: GisAgentDeps = {
    verifyIdToken: async (token, checkRevoked) => {
      verifyCalls.push({ token, checkRevoked });
      return { uid: 'verified-uid-1', tenantId: 'tenant-alpha' };
    },
    createReportDoc: () => ({
      id: 'report-123',
      set: async (data) => {
        records.push({ op: 'set', data });
      },
      update: async (data) => {
        records.push({ op: 'update', data });
      },
    }),
    serverTimestamp: () => 'SERVER_TS',
    generateContent: async () => 'Spatial recommendation text',
    ...overrides,
  };

  return { deps, records, getVerifyCalls: () => verifyCalls };
}

test('gisAgent rejects non-POST requests with 405', async () => {
  const { res, state } = createMockResponse();
  const { deps } = createMockGisDeps();

  await handleGisAgentRequest({ method: 'GET' }, res, deps);
  assert.equal(state.statusCode, 405);
});

test('gisAgent rejects missing or non-Bearer Authorization header with 401', async () => {
  const { deps } = createMockGisDeps();

  for (const headers of [
    undefined,
    {},
    { authorization: 'Basic abc123' },
    { authorization: 'Bearer   ' },
  ]) {
    const { res, state } = createMockResponse();
    await handleGisAgentRequest(
      { method: 'POST', headers, body: { query: 'Analyze Erf 123' } },
      res,
      deps
    );
    assert.equal(state.statusCode, 401);
  }
});

test('gisAgent calls verifyIdToken(token, true) and returns 401 on invalid/revoked token', async () => {
  const { res, state } = createMockResponse();
  let observedCheckRevoked: boolean | undefined;

  const { deps } = createMockGisDeps({
    verifyIdToken: async (_token, checkRevoked) => {
      observedCheckRevoked = checkRevoked;
      throw new Error('auth/id-token-revoked');
    },
  });

  await handleGisAgentRequest(
    {
      method: 'POST',
      headers: { authorization: 'Bearer revoked-jwt' },
      body: { query: 'Analyze Erf 123' },
    },
    res,
    deps
  );

  assert.equal(observedCheckRevoked, true);
  assert.equal(state.statusCode, 401);
});

test('gisAgent ignores forged body userId/tenantId and binds verified token claims', async () => {
  const { res, state } = createMockResponse();
  const { deps, records, getVerifyCalls } = createMockGisDeps({
    verifyIdToken: async (token, checkRevoked) => {
      assert.equal(token, 'valid-jwt');
      assert.equal(checkRevoked, true);
      return { uid: 'real-user-99', tenantId: 'tenant-real' };
    },
  });

  await handleGisAgentRequest(
    {
      method: 'POST',
      headers: { authorization: 'Bearer valid-jwt' },
      body: {
        query: 'Check zoning envelope for Erf 456',
        userId: 'forged-admin-uid',
        tenantId: 'forged-other-tenant',
        phase: 'feasibility',
      },
    },
    res,
    deps
  );

  await new Promise((r) => setTimeout(r, 10));

  assert.equal(state.statusCode, 200);
  assert.deepEqual(state.jsonBody, { reportId: 'report-123' });
  assert.equal(getVerifyCalls().length, 0); // custom override ran

  const initialSet = records.find((r) => r.op === 'set');
  assert.ok(initialSet, 'expected initial report set()');
  assert.equal(initialSet.data.userId, 'real-user-99');
  assert.equal(initialSet.data.ownerUid, 'real-user-99');
  assert.equal(initialSet.data.tenantId, 'tenant-real');
  assert.equal(initialSet.data.phase, 'feasibility');
});

test('gisAgent sets tenantId to null when verified token has no tenantId claim', async () => {
  const { res, state } = createMockResponse();
  const { deps, records } = createMockGisDeps({
    verifyIdToken: async () => ({ uid: 'solo-user-1' }),
  });

  await handleGisAgentRequest(
    {
      method: 'POST',
      headers: { authorization: 'Bearer solo-jwt' },
      body: { query: 'Inspect flood risk', userId: 'forged' },
    },
    res,
    deps
  );

  await new Promise((r) => setTimeout(r, 10));

  assert.equal(state.statusCode, 200);
  const initialSet = records.find((r) => r.op === 'set');
  assert.ok(initialSet);
  assert.equal(initialSet.data.userId, 'solo-user-1');
  assert.equal(initialSet.data.ownerUid, 'solo-user-1');
  assert.equal(initialSet.data.tenantId, null);
});

test('gisAgent enforces bounded request body size and string limits', async () => {
  const { deps } = createMockGisDeps();

  // Oversized rawBody -> 413
  {
    const { res, state } = createMockResponse();
    await handleGisAgentRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        rawBody: Buffer.alloc(17 * 1024, 'a'),
        body: { query: 'ok' },
      },
      res,
      deps
    );
    assert.equal(state.statusCode, 413);
  }

  // Query > 2000 chars -> 400
  {
    const { res, state } = createMockResponse();
    await handleGisAgentRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { query: 'x'.repeat(2001) },
      },
      res,
      deps
    );
    assert.equal(state.statusCode, 400);
  }

  // Phase > 64 chars -> 400
  {
    const { res, state } = createMockResponse();
    await handleGisAgentRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { query: 'Valid query', phase: 'p'.repeat(65) },
      },
      res,
      deps
    );
    assert.equal(state.statusCode, 400);
  }
});

test('watchlistAlerts verifies ownerUid tenant membership, caches lookups, and fails closed cross-tenant', async () => {
  const userLookupCounts = new Map<string, number>();
  const committedBatches: Array<Array<Record<string, unknown>>> = [];

  const users: Record<string, { tenantId?: string }> = {
    'user-a1': { tenantId: 'tenant-a' },
    'user-b1': { tenantId: 'tenant-b' },
    'user-solo': {},
  };

  const watchlists = [
    // Same tenant as property (tenant-a) — ownerUid-only doc (no tenantId field on watchlist)
    { id: 'wl-a1', data: () => ({ ownerUid: 'user-a1', filters: { allotmentArea: 'Sea Point' } }) },
    // Second watchlist for same user-a1 — verifies cache prevents duplicate user lookup
    { id: 'wl-a2', data: () => ({ ownerUid: 'user-a1', filters: { zoning: 'GR4' } }) },
    // Different tenant (tenant-b) — MUST fail closed
    { id: 'wl-b1', data: () => ({ ownerUid: 'user-b1', filters: { allotmentArea: 'Sea Point' } }) },
    // Solo user without tenantId — MUST fail closed for tenant-scoped property
    { id: 'wl-solo', data: () => ({ ownerUid: 'user-solo', filters: { allotmentArea: 'Sea Point' } }) },
    // Missing /users/{ownerUid} doc — MUST fail closed for tenant-scoped property
    { id: 'wl-ghost', data: () => ({ ownerUid: 'user-missing', filters: { allotmentArea: 'Sea Point' } }) },
    // Missing ownerUid — MUST fail closed
    { id: 'wl-no-owner', data: () => ({ filters: { allotmentArea: 'Sea Point' } }) },
  ];

  const adapter: WatchlistDbAdapter = {
    getWatchlists: async () => watchlists,
    getUserDoc: async (uid) => {
      userLookupCounts.set(uid, (userLookupCounts.get(uid) ?? 0) + 1);
      const user = users[uid];
      return {
        exists: Boolean(user),
        data: () => user,
      };
    },
    hasExistingMatchLog: async () => false,
    commitMatchLogs: async (entries) => {
      committedBatches.push(entries);
    },
  };

  const created = await checkWatchlists(
    {
      erfNumber: '1234',
      allotmentArea: 'Sea Point',
      zoning: 'GR4',
      tenantId: 'tenant-a',
    },
    'erf-1234',
    adapter
  );

  assert.equal(created.length, 2);
  assert.deepEqual(
    created.map((m) => m.watchlistId),
    ['wl-a1', 'wl-a2']
  );
  assert.equal(created[0].ownerUid, 'user-a1');
  assert.equal(created[0].tenantId, 'tenant-a');
  assert.equal(committedBatches.length, 1);
  assert.equal(userLookupCounts.get('user-a1'), 1, 'must cache /users/{ownerUid} lookups per invocation');
});

test('watchlistAlerts preserves ownerUid watchlists for legacy/public erfs without property.tenantId', async () => {
  const committedBatches: Array<Array<Record<string, unknown>>> = [];
  const adapter: WatchlistDbAdapter = {
    getWatchlists: async () => [
      { id: 'wl-solo', data: () => ({ ownerUid: 'user-solo', filters: { allotmentArea: 'Claremont' } }) },
    ],
    getUserDoc: async () => ({
      exists: true,
      data: () => ({}),
    }),
    hasExistingMatchLog: async () => false,
    commitMatchLogs: async (entries) => {
      committedBatches.push(entries);
    },
  };

  const created = await checkWatchlists(
    { erfNumber: '999', allotmentArea: 'Claremont' },
    'erf-999',
    adapter
  );

  assert.equal(created.length, 1);
  assert.equal(created[0].watchlistId, 'wl-solo');
  assert.equal(created[0].ownerUid, 'user-solo');
  assert.equal('tenantId' in created[0], false);
  assert.equal(committedBatches.length, 1);
});

test('watchlistAlerts does not filter watchlists query with .where(tenantId, ...)', () => {
  const src = fs.readFileSync(path.resolve('functions/src/watchlistAlerts.ts'), 'utf8');
  assert.equal(
    /\.collection\(['"]watchlists['"]\)\s*\.where\(\s*['"]tenantId['"]/.test(src),
    false,
    'watchlistAlerts.ts must not filter /watchlists with .where("tenantId", ...)'
  );
});

test('watchlistAlerts onPropertyUpdated skips checkWatchlists when only unwatched fields change', async () => {
  let getWatchlistsCalls = 0;
  let getUserDocCalls = 0;
  let getUserDocsCalls = 0;
  let matchLogCalls = 0;

  const adapter: WatchlistDbAdapter = {
    getWatchlists: async () => {
      getWatchlistsCalls += 1;
      return [
        { id: 'wl-1', data: () => ({ ownerUid: 'user-1', filters: { allotmentArea: 'Sea Point' } }) },
      ];
    },
    getUserDoc: async () => {
      getUserDocCalls += 1;
      return { exists: true, data: () => ({ tenantId: 'tenant-a' }) };
    },
    getUserDocs: async (uids) => {
      getUserDocsCalls += 1;
      return new Map(uids.map((uid) => [uid, { exists: true, data: () => ({ tenantId: 'tenant-a' }) }]));
    },
    hasExistingMatchLog: async () => {
      matchLogCalls += 1;
      return false;
    },
    getExistingMatchLogWatchlistIds: async () => {
      matchLogCalls += 1;
      return new Set();
    },
    commitMatchLogs: async () => {},
  };

  const baseProperty = {
    erfNumber: '1234',
    allotmentArea: 'Sea Point',
    municipality: 'City of Cape Town',
    zoning: 'GR4',
    propertyType: 'residential',
    parcelType: 'full_title',
    askingPrice: 5_000_000,
    lastValuation: 4_500_000,
    landValue: 3_000_000,
    tenantId: 'tenant-a',
    updatedAt: '2026-12-20T00:00:00Z',
    notes: 'Initial note',
  };

  // Unwatched metadata change only -> 0 Firestore reads
  const unchangedAfter = {
    ...baseProperty,
    updatedAt: '2026-12-21T00:00:00Z',
    notes: 'Updated metadata only',
    viewCount: 42,
  };
  assert.equal(hasWatchedPropertyFieldsChanged(baseProperty, unchangedAfter), false);

  const skipped = await handlePropertyUpdated(baseProperty, unchangedAfter, 'erf-1234', adapter);
  assert.deepEqual(skipped, []);
  assert.equal(getWatchlistsCalls, 0);
  assert.equal(getUserDocCalls, 0);
  assert.equal(getUserDocsCalls, 0);
  assert.equal(matchLogCalls, 0);

  // Every watched field must trigger checkWatchlists when changed
  const watchedMutations: Record<(typeof WATCHED_PROPERTY_FIELDS)[number], unknown> = {
    allotmentArea: 'Green Point',
    municipality: 'Stellenbosch',
    zoning: 'GB5',
    propertyType: 'commercial',
    parcelType: 'sectional_title',
    askingPrice: 5_250_000,
    lastValuation: 4_750_000,
    landValue: 3_100_000,
    tenantId: 'tenant-b',
    erfNumber: '1235',
  };

  let expectedWatchlistCalls = 0;
  for (const field of WATCHED_PROPERTY_FIELDS) {
    const mutated = { ...baseProperty, [field]: watchedMutations[field] };
    assert.equal(
      hasWatchedPropertyFieldsChanged(baseProperty, mutated),
      true,
      `expected watched field ${field} change to be detected`
    );
    expectedWatchlistCalls += 1;
    await handlePropertyUpdated(baseProperty, mutated, 'erf-1234', adapter);
    assert.equal(getWatchlistsCalls, expectedWatchlistCalls);
  }
});

test('watchlistAlerts makes 0 user and match_logs reads when no watchlist passes in-memory filters', async () => {
  let getUserDocCalls = 0;
  let getUserDocsCalls = 0;
  let hasExistingMatchLogCalls = 0;
  let getExistingMatchLogWatchlistIdsCalls = 0;
  let commitCalls = 0;

  const watchlists = [
    { id: 'wl-area', data: () => ({ ownerUid: 'user-1', filters: { allotmentArea: 'Claremont' } }) },
    { id: 'wl-zoning', data: () => ({ ownerUid: 'user-2', filters: { zoning: 'SR1' } }) },
    { id: 'wl-min-price', data: () => ({ ownerUid: 'user-3', filters: { minPrice: 10_000_000 } }) },
    { id: 'wl-max-price', data: () => ({ ownerUid: 'user-4', filters: { maxPrice: 1_000_000 } }) },
    { id: 'wl-no-owner', data: () => ({ filters: { allotmentArea: 'Sea Point' } }) },
  ];

  const adapter: WatchlistDbAdapter = {
    getWatchlists: async () => watchlists,
    getUserDoc: async () => {
      getUserDocCalls += 1;
      return { exists: true, data: () => ({ tenantId: 'tenant-a' }) };
    },
    getUserDocs: async () => {
      getUserDocsCalls += 1;
      return new Map();
    },
    hasExistingMatchLog: async () => {
      hasExistingMatchLogCalls += 1;
      return false;
    },
    getExistingMatchLogWatchlistIds: async () => {
      getExistingMatchLogWatchlistIdsCalls += 1;
      return new Set();
    },
    commitMatchLogs: async () => {
      commitCalls += 1;
    },
  };

  const created = await checkWatchlists(
    {
      erfNumber: '555',
      allotmentArea: 'Sea Point',
      zoning: 'GR4',
      askingPrice: 5_000_000,
      tenantId: 'tenant-a',
    },
    'erf-555',
    adapter
  );

  assert.deepEqual(created, []);
  assert.equal(getUserDocCalls, 0);
  assert.equal(getUserDocsCalls, 0);
  assert.equal(hasExistingMatchLogCalls, 0);
  assert.equal(getExistingMatchLogWatchlistIdsCalls, 0);
  assert.equal(commitCalls, 0);
});

test('watchlistAlerts fetches unique candidate owners once and deduplicates matches in a single erfNumber query', async () => {
  const fetchedUserBatches: string[][] = [];
  const queriedErfNumbers: string[] = [];
  let sequentialUserCalls = 0;
  let sequentialMatchLogCalls = 0;
  const committedBatches: Array<Array<Record<string, unknown>>> = [];

  const users: Record<string, { tenantId?: string }> = {
    'owner-a1': { tenantId: 'tenant-a' },
    'owner-a2': { tenantId: 'tenant-a' },
    'owner-b1': { tenantId: 'tenant-b' },
    'owner-nonmatch': { tenantId: 'tenant-a' },
  };

  const watchlists = [
    { id: 'wl-1', data: () => ({ ownerUid: 'owner-a1', filters: { allotmentArea: 'Sea Point' } }) },
    { id: 'wl-2', data: () => ({ ownerUid: 'owner-a1', filters: { zoning: 'GR4' } }) },
    { id: 'wl-3', data: () => ({ ownerUid: 'owner-a2', filters: { maxPrice: 6_000_000 } }) },
    { id: 'wl-cross', data: () => ({ ownerUid: 'owner-b1', filters: { allotmentArea: 'Sea Point' } }) },
    { id: 'wl-nonmatch', data: () => ({ ownerUid: 'owner-nonmatch', filters: { allotmentArea: 'Constantia' } }) },
  ];

  const adapter: WatchlistDbAdapter = {
    getWatchlists: async () => watchlists,
    getUserDoc: async () => {
      sequentialUserCalls += 1;
      return { exists: false, data: () => undefined };
    },
    getUserDocs: async (uids) => {
      fetchedUserBatches.push(uids);
      const map = new Map<string, WatchlistUserDoc>();
      for (const uid of uids) {
        const user = users[uid];
        map.set(uid, { exists: Boolean(user), data: () => user });
      }
      return map;
    },
    hasExistingMatchLog: async () => {
      sequentialMatchLogCalls += 1;
      return false;
    },
    getExistingMatchLogWatchlistIds: async (erfNumber) => {
      queriedErfNumbers.push(erfNumber);
      return new Set(['wl-2']);
    },
    commitMatchLogs: async (entries) => {
      committedBatches.push(entries);
    },
  };

  const created = await checkWatchlists(
    {
      erfNumber: '777',
      allotmentArea: 'Sea Point',
      zoning: 'GR4',
      askingPrice: 5_000_000,
      tenantId: 'tenant-a',
    },
    'erf-777',
    adapter
  );

  assert.equal(sequentialUserCalls, 0);
  assert.equal(sequentialMatchLogCalls, 0);
  assert.equal(fetchedUserBatches.length, 1);
  assert.deepEqual(fetchedUserBatches[0], ['owner-a1', 'owner-a2', 'owner-b1']);
  assert.deepEqual(queriedErfNumbers, ['777']);
  assert.deepEqual(
    created.map((m) => m.watchlistId),
    ['wl-1', 'wl-3']
  );
  assert.equal(committedBatches.length, 1);
});

test('watchlistAlerts skips match_logs query when no filter-matching candidate passes tenant check', async () => {
  let matchLogQueries = 0;
  const adapter: WatchlistDbAdapter = {
    getWatchlists: async () => [
      { id: 'wl-b', data: () => ({ ownerUid: 'owner-b', filters: { allotmentArea: 'Sea Point' } }) },
    ],
    getUserDoc: async () => ({ exists: true, data: () => ({ tenantId: 'tenant-b' }) }),
    getUserDocs: async () => new Map([['owner-b', { exists: true, data: () => ({ tenantId: 'tenant-b' }) }]]),
    hasExistingMatchLog: async () => {
      matchLogQueries += 1;
      return false;
    },
    getExistingMatchLogWatchlistIds: async () => {
      matchLogQueries += 1;
      return new Set();
    },
    commitMatchLogs: async () => {
      throw new Error('commitMatchLogs must not be called when 0 candidates pass tenant verification');
    },
  };

  const created = await checkWatchlists(
    { erfNumber: '888', allotmentArea: 'Sea Point', tenantId: 'tenant-a' },
    'erf-888',
    adapter
  );
  assert.deepEqual(created, []);
  assert.equal(matchLogQueries, 0);
});

test('watchlistAlerts createFirestoreAdapter chunks db.getAll and 500-write batch commits', async () => {
  const getAllChunkSizes: number[] = [];
  const committedBatchSizes: number[] = [];
  const queriedMatchLogErfs: string[] = [];

  const mockDb = {
    collection: (name: string) => {
      if (name === 'users') {
        return {
          doc: (uid: string) => ({ uid }),
        };
      }
      if (name === 'match_logs') {
        return {
          doc: () => ({ id: 'auto-id' }),
          where: (field: string, op: string, value: string) => {
            assert.equal(field, 'erfNumber');
            assert.equal(op, '==');
            queriedMatchLogErfs.push(value);
            return {
              get: async () => ({
                docs: [
                  { data: () => ({ watchlistId: 'wl-existing-1' }) },
                  { data: () => ({ watchlistId: 'wl-existing-2' }) },
                ],
              }),
            };
          },
        };
      }
      return {
        get: async () => ({ docs: [] }),
      };
    },
    getAll: async (...refs: Array<{ uid: string }>) => {
      getAllChunkSizes.push(refs.length);
      return refs.map((ref) => ({
        exists: true,
        data: () => ({ tenantId: `tenant-${ref.uid}` }),
      }));
    },
    batch: () => {
      let count = 0;
      return {
        set: () => {
          count += 1;
        },
        commit: async () => {
          committedBatchSizes.push(count);
        },
      };
    },
  };

  const adapter = createFirestoreAdapter(mockDb as never);

  // 205 UIDs -> 3 chunked getAll calls (100, 100, 5)
  const uids = Array.from({ length: 205 }, (_, i) => `u-${i}`);
  const userMap = await adapter.getUserDocs!(uids);
  assert.equal(userMap.size, 205);
  assert.deepEqual(getAllChunkSizes, [100, 100, 5]);
  assert.equal(userMap.get('u-204')?.data()?.tenantId, 'tenant-u-204');

  // Empty UID list -> 0 getAll calls
  const emptyMap = await adapter.getUserDocs!([]);
  assert.equal(emptyMap.size, 0);
  assert.deepEqual(getAllChunkSizes, [100, 100, 5]);

  // Single erfNumber query for match_logs dedup
  const existingIds = await adapter.getExistingMatchLogWatchlistIds!('1234');
  assert.deepEqual(queriedMatchLogErfs, ['1234']);
  assert.deepEqual(Array.from(existingIds).sort(), ['wl-existing-1', 'wl-existing-2']);

  // 1005 entries -> 3 batches (500, 500, 5)
  const entries = Array.from({ length: 1005 }, (_, i) => ({ watchlistId: `wl-${i}` }));
  await adapter.commitMatchLogs(entries);
  assert.deepEqual(committedBatchSizes, [500, 500, 5]);
});

test('watchlistAlerts RPC benchmark guards against sequential N+1 owner and match_log reads', async () => {
  const totalWatchlists = 200;
  const totalOwners = 80;
  const matchingWatchlists = 25;
  const matchingOwners = 12;
  const alreadyMatchedCount = 5;

  const watchlists = Array.from({ length: totalWatchlists }, (_, idx) => {
    const isMatch = idx < matchingWatchlists;
    const ownerUid = isMatch
      ? `match-owner-${idx % matchingOwners}`
      : `other-owner-${idx % (totalOwners - matchingOwners)}`;
    return {
      id: `wl-${idx}`,
      data: () => ({
        ownerUid,
        filters: isMatch
          ? { allotmentArea: 'Sea Point', maxPrice: 6_000_000 }
          : { allotmentArea: 'Constantia', minPrice: 20_000_000 },
      }),
    };
  });

  const alreadyMatchedIds = new Set(
    Array.from({ length: alreadyMatchedCount }, (_, idx) => `wl-${idx}`)
  );

  const rpcs = {
    getWatchlists: 0,
    getUserDoc: 0,
    getUserDocs: 0,
    hasExistingMatchLog: 0,
    getExistingMatchLogWatchlistIds: 0,
    commitMatchLogs: 0,
  };

  const adapter: WatchlistDbAdapter = {
    getWatchlists: async () => {
      rpcs.getWatchlists += 1;
      return watchlists;
    },
    getUserDoc: async () => {
      rpcs.getUserDoc += 1;
      return { exists: true, data: () => ({ tenantId: 'tenant-bench' }) };
    },
    getUserDocs: async (uids) => {
      rpcs.getUserDocs += 1;
      return new Map(
        uids.map((uid) => [uid, { exists: true, data: () => ({ tenantId: 'tenant-bench' }) }])
      );
    },
    hasExistingMatchLog: async () => {
      rpcs.hasExistingMatchLog += 1;
      return false;
    },
    getExistingMatchLogWatchlistIds: async () => {
      rpcs.getExistingMatchLogWatchlistIds += 1;
      return alreadyMatchedIds;
    },
    commitMatchLogs: async () => {
      rpcs.commitMatchLogs += 1;
    },
  };

  const created = await checkWatchlists(
    {
      erfNumber: '9001',
      allotmentArea: 'Sea Point',
      askingPrice: 5_000_000,
      tenantId: 'tenant-bench',
    },
    'erf-9001',
    adapter
  );

  const baselineSequentialReadRpcs = 1 + totalOwners + matchingWatchlists; // 1 + U + M = 106
  const actualReadRpcs =
    rpcs.getWatchlists +
    rpcs.getUserDoc +
    rpcs.getUserDocs +
    rpcs.hasExistingMatchLog +
    rpcs.getExistingMatchLogWatchlistIds;

  assert.equal(created.length, matchingWatchlists - alreadyMatchedCount);
  assert.equal(rpcs.getUserDoc, 0, 'sequential getUserDoc must not be called when getUserDocs exists');
  assert.equal(
    rpcs.hasExistingMatchLog,
    0,
    'sequential hasExistingMatchLog must not be called when getExistingMatchLogWatchlistIds exists'
  );
  assert.equal(actualReadRpcs, 3, `expected 3 batched read RPCs vs ${baselineSequentialReadRpcs} sequential`);
  assert.ok(actualReadRpcs < baselineSequentialReadRpcs);
  assert.equal(rpcs.commitMatchLogs, 1);
});

test('invite.ts mergeInviteCustomClaims preserves existing isSuperAdmin and plan claims', async () => {
  let writtenClaims: Record<string, unknown> | null = null;

  const merged = await mergeInviteCustomClaims(
    {
      getUser: async (uid) => {
        assert.equal(uid, 'uid-admin-1');
        return {
          customClaims: {
            isSuperAdmin: true,
            superadmin: true,
            plan: 'enterprise',
            customMeta: 'keep-me',
          },
        };
      },
      setCustomUserClaims: async (uid, claims) => {
        assert.equal(uid, 'uid-admin-1');
        writtenClaims = claims;
      },
    },
    'uid-admin-1',
    'tenant-cape-1',
    'tenant_admin'
  );

  assert.deepEqual(merged, {
    isSuperAdmin: true,
    superadmin: true,
    plan: 'enterprise',
    customMeta: 'keep-me',
    tenantId: 'tenant-cape-1',
    role: 'tenant_admin',
  });
  assert.deepEqual(writtenClaims, merged);
});

test('invite.ts mergeInviteCustomClaims handles empty customClaims and defaults role to standard_user', async () => {
  let writtenClaims: Record<string, unknown> | null = null;

  const merged = await mergeInviteCustomClaims(
    {
      getUser: async () => ({ customClaims: undefined }),
      setCustomUserClaims: async (_uid, claims) => {
        writtenClaims = claims;
      },
    },
    'uid-new-1',
    'tenant-cape-2',
    ''
  );

  assert.deepEqual(merged, {
    tenantId: 'tenant-cape-2',
    role: 'standard_user',
  });
  assert.deepEqual(writtenClaims, merged);
});

test('invite.ts assertInviteEmailLock enforces email_verified and redacts raw target email', () => {
  // 1. Open invite (null/empty/whitespace) allows unverified callers
  assert.doesNotThrow(() => assertInviteEmailLock(null, undefined, false));
  assert.doesNotThrow(() => assertInviteEmailLock('', 'user@example.test', false));
  assert.doesNotThrow(() => assertInviteEmailLock('   ', 'user@example.test', false));

  // 2. Unverified matching email throws permission-denied and omits raw target email
  assert.throws(
    () => assertInviteEmailLock('invitee@example.test', 'invitee@example.test', false),
    (err: any) => {
      assert.equal(err.code, 'permission-denied');
      assert.equal(err.message.includes('invitee@example.test'), false);
      return true;
    }
  );

  // 3. Mismatched verified email throws permission-denied and omits raw target email
  assert.throws(
    () => assertInviteEmailLock('invitee@example.test', 'other@example.test', true),
    (err: any) => {
      assert.equal(err.code, 'permission-denied');
      assert.equal(err.message.includes('invitee@example.test'), false);
      return true;
    }
  );

  // 4. Verified matching email (case-insensitive) succeeds
  assert.doesNotThrow(() =>
    assertInviteEmailLock('invitee@example.test', 'INVITEE@example.test', true)
  );
});

test('functions/src/ uses modular Firebase SDK subpath imports without root namespace imports', () => {
  const functionsSrcDir = path.resolve('functions/src');
  const tsFiles = fs
    .readdirSync(functionsSrcDir)
    .filter((entry) => entry.endsWith('.ts'))
    .sort();

  assert.ok(tsFiles.length > 0, 'expected TypeScript source files in functions/src/');

  const rootAdminImportPattern = /(?:from\s+|require\(\s*)['"]firebase-admin['"]/;
  const rootFunctionsImportPattern = /(?:from\s+|require\(\s*)['"]firebase-functions['"]/;

  for (const file of tsFiles) {
    const content = fs.readFileSync(path.join(functionsSrcDir, file), 'utf8');
    assert.equal(
      rootAdminImportPattern.test(content),
      false,
      `functions/src/${file} must not import the root 'firebase-admin' namespace`
    );
    assert.equal(
      rootFunctionsImportPattern.test(content),
      false,
      `functions/src/${file} must not import the root 'firebase-functions' namespace`
    );
  }
});

function createMockTelemetryHarness(env: Record<string, string | undefined> = {}) {
  const logs: Array<{ level: 'info' | 'warn' | 'error'; message: string; fields: Record<string, unknown> }> = [];
  const initCalls: Array<{ dsn: string; environment: string; release?: string; tracesSampleRate: number }> = [];
  const captured: Array<{ error: unknown; tags: Record<string, string>; contexts: Record<string, Record<string, unknown>> }> = [];
  let flushCalls = 0;

  let activeTags: Record<string, string> = {};
  let activeContexts: Record<string, Record<string, unknown>> = {};

  const sentry: TelemetrySentryClient = {
    init(options) {
      initCalls.push(options);
    },
    withScope(callback) {
      activeTags = {};
      activeContexts = {};
      callback({
        setTag(key, value) {
          activeTags[key] = value;
        },
        setContext(name, ctx) {
          activeContexts[name] = ctx;
        },
      });
    },
    captureException(error) {
      captured.push({
        error,
        tags: { ...activeTags },
        contexts: { ...activeContexts },
      });
      return 'evt-1';
    },
    async flush() {
      flushCalls += 1;
      return true;
    },
  };

  setTelemetryOverridesForTests({
    logger: {
      info: (message, fields) => logs.push({ level: 'info', message, fields }),
      warn: (message, fields) => logs.push({ level: 'warn', message, fields }),
      error: (message, fields) => logs.push({ level: 'error', message, fields }),
    },
    sentry,
    env,
  });

  return {
    logs,
    initCalls,
    captured,
    getFlushCalls: () => flushCalls,
    restore: () => setTelemetryOverridesForTests(null),
  };
}

test('gisAgent HTTP intake persists pending doc and returns reportId without running post-response Gemini work', async () => {
  const harness = createMockTelemetryHarness();
  try {
    let generateContentCalled = false;
    const { res, state } = createMockResponse();
    const { deps, records } = createMockGisDeps({
      generateContent: async () => {
        generateContentCalled = true;
        return 'should not run during HTTP intake';
      },
    });

    await handleGisAgentRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { query: 'Inspect zoning for Erf 42', phase: 'feasibility' },
      },
      res,
      deps
    );

    await new Promise((r) => setTimeout(r, 20));

    assert.equal(state.statusCode, 200);
    assert.deepEqual(state.jsonBody, { reportId: 'report-123' });
    assert.equal(generateContentCalled, false, 'HTTP intake must not invoke generateContent');
    assert.equal(records.length, 1, 'HTTP intake must only perform the initial pending set()');
    assert.equal(records[0].op, 'set');
    assert.equal(records[0].data.status, 'pending');
  } finally {
    harness.restore();
  }
});

test('processGisReport worker transitions pending -> processing -> complete and skips duplicate triggers idempotently', async () => {
  const harness = createMockTelemetryHarness({
    SENTRY_DSN: 'https://public@sentry.example.test/1',
    NODE_ENV: 'test',
  });
  try {
    let docStatus: string = 'pending';
    const updates: Array<Record<string, unknown>> = [];
    let geminiCalls = 0;

    const workerDeps: GisReportWorkerDeps = {
      claimPendingReport: async () => {
        if (docStatus !== 'pending') {
          return { claimed: false, reason: 'not_pending', status: docStatus };
        }
        docStatus = 'processing';
        return {
          claimed: true,
          data: {
            status: 'pending',
            query: 'Evaluate solar zoning envelope for Erf 77',
            userId: 'uid-analyst-1',
            tenantId: 'tenant-cape',
            phase: 'feasibility',
          },
        };
      },
      updateReport: async (_reportId, data) => {
        updates.push(data);
        if (typeof data.status === 'string') {
          docStatus = data.status;
        }
      },
      serverTimestamp: () => 'SERVER_TS',
      generateContent: async (prompt, options) => {
        geminiCalls += 1;
        assert.ok(prompt.includes('Evaluate solar zoning envelope for Erf 77'));
        assert.ok(options?.signal instanceof AbortSignal);
        return 'Spatial recommendation: GR4 compliant.';
      },
    };

    const first = await handleGisReportCreated('report-abc', workerDeps);
    assert.equal(first.status, 'complete');
    assert.equal(docStatus, 'complete');
    assert.equal(geminiCalls, 1);
    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0], {
      status: 'complete',
      result: 'Spatial recommendation: GR4 compliant.',
      completedAt: 'SERVER_TS',
    });

    // Duplicate event delivery must skip idempotently without re-running Gemini
    const duplicate = await handleGisReportCreated('report-abc', workerDeps);
    assert.equal(duplicate.status, 'skipped');
    assert.equal(duplicate.reason, 'not_pending');
    assert.equal(geminiCalls, 1);
    assert.equal(updates.length, 1);
  } finally {
    harness.restore();
  }
});

test('processGisReport enforces bounded Gemini timeout and captures timeout telemetry', async () => {
  const harness = createMockTelemetryHarness({
    SENTRY_DSN: 'https://public@sentry.example.test/1',
    NODE_ENV: 'test',
  });
  try {
    const updates: Array<Record<string, unknown>> = [];
    let observedAborted = false;

    const workerDeps: GisReportWorkerDeps = {
      claimPendingReport: async () => ({
        claimed: true,
        data: {
          status: 'pending',
          query: 'Slow spatial query',
          userId: 'uid-1',
          tenantId: 'tenant-1',
          phase: 'analysis',
        },
      }),
      updateReport: async (_reportId, data) => {
        updates.push(data);
      },
      serverTimestamp: () => 'SERVER_TS',
      geminiTimeoutMs: 25,
      generateContent: async (_prompt, options) => {
        options?.signal?.addEventListener('abort', () => {
          observedAborted = true;
        });
        return new Promise<string>(() => {
          // Intentionally never resolves to trigger timeout
        });
      },
    };

    const result = await handleGisReportCreated('report-timeout', workerDeps);
    assert.equal(result.status, 'error');
    assert.equal(observedAborted, true, 'AbortSignal must be aborted when Gemini call times out');
    assert.equal(updates.length, 1);
    assert.equal(updates[0].status, 'error');
    assert.match(String(updates[0].error), /timed out/i);
    assert.equal(harness.captured.length, 1);
    assert.equal(harness.captured[0].tags.function_name, 'processGisReport');
    assert.equal(harness.captured[0].tags.document_id, 'report-timeout');
    assert.equal(harness.getFlushCalls(), 1);
  } finally {
    harness.restore();
  }
});

test('processGisReport guards catch-block Firestore error updates and logs secondary write failures', async () => {
  const harness = createMockTelemetryHarness({
    SENTRY_DSN: 'https://public@sentry.example.test/1',
    NODE_ENV: 'test',
  });
  try {
    const workerDeps: GisReportWorkerDeps = {
      claimPendingReport: async () => ({
        claimed: true,
        data: {
          status: 'pending',
          query: 'Trigger error and secondary write failure',
          userId: 'uid-2',
          tenantId: 'tenant-2',
          phase: 'analysis',
        },
      }),
      updateReport: async () => {
        throw new Error('Firestore permission denied on error update');
      },
      serverTimestamp: () => 'SERVER_TS',
      generateContent: async () => {
        throw new Error('Gemini upstream 503');
      },
    };

    const result = await handleGisReportCreated('report-double-fail', workerDeps);
    assert.equal(result.status, 'error');
    assert.equal(harness.captured.length, 2, 'must capture both primary and secondary Firestore write failures');
    assert.equal(harness.captured[0].tags.operation, 'process_report');
    assert.equal(harness.captured[1].tags.operation, 'persist_error_status');
    assert.equal(harness.logs.filter((l) => l.level === 'error').length, 2);
    assert.equal(harness.getFlushCalls(), 1);
  } finally {
    harness.restore();
  }
});

test('invite.ts assertInviteNotExpired fails closed on malformed or NaN expiresAt values', () => {
  const now = new Date('2026-12-27T12:00:00.000Z');

  // Absent expiration is allowed
  assert.doesNotThrow(() => assertInviteNotExpired(undefined, now));
  assert.doesNotThrow(() => assertInviteNotExpired(null, now));

  // Valid future dates are allowed (ISO string, Date, Timestamp-like)
  assert.doesNotThrow(() => assertInviteNotExpired('2027-01-01T00:00:00.000Z', now));
  assert.doesNotThrow(() => assertInviteNotExpired(new Date('2027-01-01T00:00:00.000Z'), now));
  assert.doesNotThrow(() =>
    assertInviteNotExpired({ toDate: () => new Date('2027-01-01T00:00:00.000Z') }, now)
  );

  // Malformed / NaN / corrupt values must throw failed-precondition
  const malformedValues: unknown[] = [
    'not-a-valid-date',
    '',
    NaN,
    false,
    {},
    new Date('invalid'),
    { toDate: () => new Date('invalid') },
    { toDate: () => { throw new Error('corrupt timestamp'); } },
  ];

  for (const badValue of malformedValues) {
    assert.throws(
      () => assertInviteNotExpired(badValue, now),
      (err: unknown) => {
        assert.equal((err as { code?: string }).code, 'failed-precondition');
        return true;
      },
      `expected malformed expiresAt ${String(badValue)} to fail closed`
    );
  }

  // Expired dates must throw failed-precondition
  assert.throws(
    () => assertInviteNotExpired('2026-01-01T00:00:00.000Z', now),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'failed-precondition');
      return true;
    }
  );
});

test('invite.ts handleValidateInviteCode sanitizes unexpected internal errors and captures telemetry', async () => {
  const harness = createMockTelemetryHarness({
    SENTRY_DSN: 'https://public@sentry.example.test/1',
    NODE_ENV: 'test',
  });
  try {
    const rawInternalMessage = 'INTERNAL_DB_SECRET_LEAK: postgres://admin:pass@10.0.0.5/capewise';
    const mockDb = {
      collection: () => ({ doc: () => ({}) }),
      runTransaction: async () => {
        throw new Error(rawInternalMessage);
      },
    };

    await assert.rejects(
      () =>
        handleValidateInviteCode(
          {
            auth: { uid: 'uid-1', token: { email: 'analyst@example.test', email_verified: true } },
            data: { inviteCode: 'CAPE-1234' },
          },
          {
            getDb: () => mockDb as never,
            getAuth: () => ({
              getUser: async () => ({}),
              setCustomUserClaims: async () => {},
            }),
            serverTimestamp: () => 'SERVER_TS',
          }
        ),
      (err: unknown) => {
        const httpsErr = err as { code?: string; message?: string };
        assert.equal(httpsErr.code, 'internal');
        assert.equal(httpsErr.message, GENERIC_INVITE_INTERNAL_ERROR);
        assert.equal(httpsErr.message?.includes('INTERNAL_DB_SECRET_LEAK'), false);
        return true;
      }
    );

    assert.equal(harness.captured.length, 1);
    assert.equal(harness.captured[0].tags.function_name, 'validateInviteCode');
    assert.equal((harness.captured[0].error as Error).message, rawInternalMessage);
    assert.equal(harness.getFlushCalls(), 1);
  } finally {
    harness.restore();
  }
});

test('telemetry degrades gracefully without SENTRY_DSN and scrubs sensitive fields when capturing', async () => {
  // 1. Without SENTRY_DSN: logs still emitted, Sentry never initialized/called
  const noDsnHarness = createMockTelemetryHarness({});
  try {
    captureFunctionException(
      new Error('local emulator error'),
      { functionName: 'gisAgent', documentId: 'doc-1' },
      { query: 'secret user prompt', authorization: 'Bearer jwt-123', phase: 'analysis' }
    );
    const flushed = await flushTelemetry();
    assert.equal(flushed, false);
    assert.equal(noDsnHarness.initCalls.length, 0);
    assert.equal(noDsnHarness.captured.length, 0);
    assert.equal(noDsnHarness.logs.length, 1);
    assert.equal(noDsnHarness.logs[0].fields.phase, 'analysis');
    assert.equal('query' in noDsnHarness.logs[0].fields, false);
    assert.equal('authorization' in noDsnHarness.logs[0].fields, false);
  } finally {
    noDsnHarness.restore();
  }

  // 2. Sanitizer strips prompts, tokens, emails, invite codes, and Bearer values
  const cleaned = sanitizeTelemetryFields({
    query: 'raw prompt',
    prompt: 'raw llm prompt',
    authorization: 'Bearer secret-token',
    email: 'user@example.test',
    inviteCode: 'INV-999',
    note: 'Bearer leaked-header',
    phase: 'feasibility',
    matchCount: 3,
  });
  assert.deepEqual(cleaned, {
    note: '[REDACTED]',
    phase: 'feasibility',
    matchCount: 3,
  });
});

test('watchlistAlerts trigger wrappers emit structured logs and capture exceptions to Sentry', async () => {
  const harness = createMockTelemetryHarness({
    SENTRY_DSN: 'https://public@sentry.example.test/1',
    NODE_ENV: 'test',
  });
  try {
    const failingAdapter: WatchlistDbAdapter = {
      getWatchlists: async () => {
        throw new Error('Firestore watchlists unavailable');
      },
      getUserDoc: async () => ({ exists: false, data: () => undefined }),
      hasExistingMatchLog: async () => false,
      commitMatchLogs: async () => {},
    };

    await assert.rejects(
      () =>
        handleOnPropertyCreated(
          { erfNumber: '404', allotmentArea: 'Sea Point', tenantId: 'tenant-a' },
          'erf-404',
          failingAdapter
        ),
      /Firestore watchlists unavailable/
    );

    assert.equal(harness.captured.length, 1);
    assert.equal(harness.captured[0].tags.function_name, 'onPropertyCreated');
    assert.equal(harness.captured[0].tags.document_id, 'erf-404');
    assert.equal(harness.getFlushCalls(), 1);

    await assert.rejects(
      () =>
        handleOnPropertyUpdated(
          { erfNumber: '404', allotmentArea: 'Sea Point', askingPrice: 1_000_000 },
          { erfNumber: '404', allotmentArea: 'Sea Point', askingPrice: 2_000_000 },
          'erf-404',
          failingAdapter
        ),
      /Firestore watchlists unavailable/
    );

    assert.equal(harness.captured.length, 2);
    assert.equal(harness.captured[1].tags.function_name, 'onPropertyUpdated');
    assert.equal(harness.captured[1].tags.document_id, 'erf-404');
    assert.equal(harness.getFlushCalls(), 2);
  } finally {
    harness.restore();
  }
});

test('functions/src/ has zero raw console.error calls, declares @sentry/node, and exports processGisReport', () => {
  const functionsSrcDir = path.resolve('functions/src');
  const tsFiles = fs
    .readdirSync(functionsSrcDir)
    .filter((entry) => entry.endsWith('.ts'))
    .sort();

  for (const file of tsFiles) {
    const content = fs.readFileSync(path.join(functionsSrcDir, file), 'utf8');
    assert.equal(
      /\bconsole\.error\s*\(/.test(content),
      false,
      `functions/src/${file} must not contain raw console.error() calls`
    );
    assert.equal(
      /['"]\.\.\/.*src\/backend/.test(content),
      false,
      `functions/src/${file} must not import from root src/backend/`
    );
  }

  const fnPkg = JSON.parse(fs.readFileSync(path.resolve('functions/package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  assert.ok(fnPkg.dependencies?.['@sentry/node'], 'functions/package.json must include @sentry/node');

  const indexSrc = fs.readFileSync(path.join(functionsSrcDir, 'index.ts'), 'utf8');
  assert.ok(indexSrc.includes('processGisReport'), 'functions/src/index.ts must export processGisReport');
});
