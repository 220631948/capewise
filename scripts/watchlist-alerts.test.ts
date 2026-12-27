/**
 * ============================================================
 * FILE: scripts/watchlist-alerts.test.ts
 * PURPOSE:
 *   Unit and instrumented read-count / RPC benchmark tests for
 *   `functions/src/watchlistAlerts.ts`:
 *   - Watched-field diff guard on `onPropertyUpdated` (`handlePropertyUpdated`)
 *   - Tenant-scoped `/users` -> chunked `watchlists` `in` queries (<= 30 UIDs)
 *   - Legacy/public property filter-first fallback with batched owner reads
 *   - Single-query `match_logs` deduplication preserving legacy random-ID docs
 *   - Fail-closed tenant isolation and zero cross-tenant watchlist reads
 *
 * RESPONSIBILITIES:
 *   - Exercise `checkWatchlists`, `handlePropertyUpdated`, `hasWatchedFieldsChanged`,
 *     and `createFirestoreAdapter` with instrumented in-memory Firestore mocks
 *   - Fail if cross-tenant watchlist reads, unbounded scans, or per-match
 *     sequential `match_logs` queries regress
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Added unit tests for `matchesPropertyFilters` covering
 *     `allotmentAreas`, `municipalities`, `propertyTypes`, `zonings`, and
 *     backward-compatible legacy single-value filters.
 *   - 2026-12-21: Created to verify tenant-scoped watchlist queries, batched
 *     deduplication, and watched-field diff guard.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkWatchlists,
  createFirestoreAdapter,
  handlePropertyUpdated,
  hasWatchedFieldsChanged,
  matchesPropertyFilters,
  FIRESTORE_IN_QUERY_LIMIT,
  MAX_CONCURRENT_CHUNK_QUERIES,
  WATCHED_PROPERTY_FIELDS,
  type WatchlistDbAdapter,
} from '../functions/src/watchlistAlerts.js';

interface InstrumentedCounters {
  userQueryRpcs: number;
  userDocsRead: number;
  userGetAllRpcs: number;
  watchlistFullScans: number;
  watchlistInQueryRpcs: number;
  watchlistInChunkSizes: number[];
  watchlistDocsRead: number;
  crossTenantWatchlistDocsRead: number;
  matchLogSingleQueryRpcs: number;
  matchLogPerWatchlistRpcs: number;
  matchLogDocsRead: number;
  batchCommits: number;
  maxInFlightWatchlistChunks: number;
}

interface MockFirestoreOptions {
  users: Record<string, { tenantId?: string }>;
  watchlists: Array<{ id: string; ownerUid?: string; filters?: Record<string, any> }>;
  matchLogs?: Array<{ id: string; watchlistId: string; erfNumber: string }>;
  expectedTenantId?: string;
  chunkDelayMs?: number;
}

function createInstrumentedMockFirestore(options: MockFirestoreOptions) {
  const counters: InstrumentedCounters = {
    userQueryRpcs: 0,
    userDocsRead: 0,
    userGetAllRpcs: 0,
    watchlistFullScans: 0,
    watchlistInQueryRpcs: 0,
    watchlistInChunkSizes: [],
    watchlistDocsRead: 0,
    crossTenantWatchlistDocsRead: 0,
    matchLogSingleQueryRpcs: 0,
    matchLogPerWatchlistRpcs: 0,
    matchLogDocsRead: 0,
    batchCommits: 0,
    maxInFlightWatchlistChunks: 0,
  };

  const writtenMatchLogs: Array<Record<string, unknown>> = [];
  let inFlightWatchlistChunks = 0;

  const db: any = {
    collection(name: string) {
      if (name === 'users') {
        return {
          where(field: string, op: string, value: unknown) {
            assert.equal(field, 'tenantId');
            assert.equal(op, '==');
            return {
              async get() {
                counters.userQueryRpcs += 1;
                const docs = Object.entries(options.users)
                  .filter(([, data]) => data.tenantId === value)
                  .map(([id, data]) => ({ id, exists: true, data: () => data }));
                counters.userDocsRead += docs.length;
                return { docs };
              },
            };
          },
          doc(uid: string) {
            return {
              id: uid,
              __collection: 'users',
              async get() {
                counters.userDocsRead += 1;
                const data = options.users[uid];
                return { id: uid, exists: Boolean(data), data: () => data };
              },
            };
          },
        };
      }

      if (name === 'watchlists') {
        return {
          async get() {
            counters.watchlistFullScans += 1;
            const docs = options.watchlists.map((wl) => ({
              id: wl.id,
              data: () => ({ ownerUid: wl.ownerUid, filters: wl.filters }),
            }));
            counters.watchlistDocsRead += docs.length;
            if (options.expectedTenantId) {
              for (const wl of options.watchlists) {
                const ownerTenant = wl.ownerUid ? options.users[wl.ownerUid]?.tenantId : undefined;
                if (ownerTenant !== options.expectedTenantId) {
                  counters.crossTenantWatchlistDocsRead += 1;
                }
              }
            }
            return { docs };
          },
          where(field: string, op: string, value: unknown) {
            assert.notEqual(
              field,
              'tenantId',
              'watchlists query must NEVER filter by tenantId'
            );
            assert.equal(field, 'ownerUid');
            assert.equal(op, 'in');
            const uidList = value as string[];
            assert.ok(
              uidList.length > 0 && uidList.length <= FIRESTORE_IN_QUERY_LIMIT,
              `Firestore 'in' query chunk size must be 1..${FIRESTORE_IN_QUERY_LIMIT}, got ${uidList.length}`
            );
            return {
              async get() {
                counters.watchlistInQueryRpcs += 1;
                counters.watchlistInChunkSizes.push(uidList.length);
                inFlightWatchlistChunks += 1;
                counters.maxInFlightWatchlistChunks = Math.max(
                  counters.maxInFlightWatchlistChunks,
                  inFlightWatchlistChunks
                );
                if (options.chunkDelayMs) {
                  await new Promise((resolve) => setTimeout(resolve, options.chunkDelayMs));
                }
                inFlightWatchlistChunks -= 1;

                const uidSet = new Set(uidList);
                const matching = options.watchlists.filter(
                  (wl) => wl.ownerUid && uidSet.has(wl.ownerUid)
                );
                counters.watchlistDocsRead += matching.length;
                if (options.expectedTenantId) {
                  for (const wl of matching) {
                    const ownerTenant = wl.ownerUid ? options.users[wl.ownerUid]?.tenantId : undefined;
                    if (ownerTenant !== options.expectedTenantId) {
                      counters.crossTenantWatchlistDocsRead += 1;
                    }
                  }
                }
                return {
                  docs: matching.map((wl) => ({
                    id: wl.id,
                    data: () => ({ ownerUid: wl.ownerUid, filters: wl.filters }),
                  })),
                };
              },
            };
          },
        };
      }

      if (name === 'match_logs') {
        const buildQuery = (filters: Array<{ field: string; value: unknown }>) => ({
          where(field: string, op: string, value: unknown) {
            assert.equal(op, '==');
            return buildQuery([...filters, { field, value }]);
          },
          limit() {
            return buildQuery(filters);
          },
          async get() {
            const hasWatchlistFilter = filters.some((f) => f.field === 'watchlistId');
            if (hasWatchlistFilter) {
              counters.matchLogPerWatchlistRpcs += 1;
            } else {
              counters.matchLogSingleQueryRpcs += 1;
            }
            const rows = (options.matchLogs ?? []).filter((row) =>
              filters.every((f) => (row as Record<string, unknown>)[f.field] === f.value)
            );
            counters.matchLogDocsRead += rows.length;
            return {
              empty: rows.length === 0,
              docs: rows.map((row) => ({
                id: row.id,
                data: () => ({ watchlistId: row.watchlistId, erfNumber: row.erfNumber }),
              })),
            };
          },
        });

        return {
          where(field: string, op: string, value: unknown) {
            assert.equal(op, '==');
            return buildQuery([{ field, value }]);
          },
          doc() {
            return { id: `auto-${writtenMatchLogs.length + 1}` };
          },
        };
      }

      throw new Error(`Unexpected collection: ${name}`);
    },

    async getAll(...refs: Array<{ id: string }>) {
      assert.ok(refs.length > 0, 'db.getAll must not be called with 0 refs');
      counters.userGetAllRpcs += 1;
      counters.userDocsRead += refs.length;
      return refs.map((ref) => {
        const data = options.users[ref.id];
        return {
          id: ref.id,
          exists: Boolean(data),
          data: () => data,
        };
      });
    },

    batch() {
      const staged: Array<Record<string, unknown>> = [];
      return {
        set(_ref: unknown, data: Record<string, unknown>) {
          staged.push(data);
        },
        async commit() {
          counters.batchCommits += 1;
          writtenMatchLogs.push(...staged);
        },
      };
    },
  };

  return { db, counters, writtenMatchLogs };
}

test('onPropertyUpdated diff guard returns early with 0 Firestore reads when watched fields are unchanged', async () => {
  const baseProperty = {
    erfNumber: '4201',
    allotmentArea: 'Sea Point',
    zoning: 'GR4',
    askingPrice: 4_500_000,
    lastValuation: 4_200_000,
    landValue: 2_100_000,
    tenantId: 'tenant-alpha',
    notes: 'Original note',
    updatedAt: '2026-12-20T10:00:00Z',
  };

  const updatedNonWatched = {
    ...baseProperty,
    notes: 'Updated broker note',
    updatedAt: '2026-12-21T10:00:00Z',
    tags: ['featured'],
  };

  assert.equal(hasWatchedFieldsChanged(baseProperty, updatedNonWatched), false);

  let anyFirestoreCall = false;
  const failOnCallAdapter: WatchlistDbAdapter = {
    getWatchlists: async () => {
      anyFirestoreCall = true;
      throw new Error('Must not query watchlists');
    },
    getTenantOwnerUids: async () => {
      anyFirestoreCall = true;
      throw new Error('Must not query users');
    },
    getWatchlistsByOwners: async () => {
      anyFirestoreCall = true;
      throw new Error('Must not query watchlists by owners');
    },
    getUserDoc: async () => {
      anyFirestoreCall = true;
      throw new Error('Must not read user doc');
    },
    getUserDocs: async () => {
      anyFirestoreCall = true;
      throw new Error('Must not batch-read user docs');
    },
    hasExistingMatchLog: async () => {
      anyFirestoreCall = true;
      throw new Error('Must not query match_logs');
    },
    getExistingMatchLogWatchlistIds: async () => {
      anyFirestoreCall = true;
      throw new Error('Must not query match_logs');
    },
    commitMatchLogs: async () => {
      anyFirestoreCall = true;
      throw new Error('Must not commit match_logs');
    },
  };

  const result = await handlePropertyUpdated(baseProperty, updatedNonWatched, 'erf-4201', failOnCallAdapter);
  assert.deepEqual(result, []);
  assert.equal(anyFirestoreCall, false);

  // Missing after snapshot also returns early with 0 reads
  const deletedResult = await handlePropertyUpdated(baseProperty, undefined, 'erf-4201', failOnCallAdapter);
  assert.deepEqual(deletedResult, []);
  assert.equal(anyFirestoreCall, false);
});

test('hasWatchedFieldsChanged detects changes across every watched field', () => {
  const base: Record<string, any> = {
    allotmentArea: 'Sea Point',
    zoning: 'GR4',
    askingPrice: 4_500_000,
    lastValuation: 4_200_000,
    landValue: 2_100_000,
    tenantId: 'tenant-alpha',
    erfNumber: '4201',
  };

  assert.equal(hasWatchedFieldsChanged(undefined, base), true);

  for (const field of WATCHED_PROPERTY_FIELDS) {
    const mutated = {
      ...base,
      [field]: typeof base[field] === 'number' ? base[field] + 1 : `${base[field]}-changed`,
    };
    assert.equal(
      hasWatchedFieldsChanged(base, mutated),
      true,
      `Expected change in watched field "${field}" to trigger re-evaluation`
    );
  }
});

test('instrumented multi-tenant benchmark verifies zero cross-tenant watchlist reads and single match_logs dedup query', async () => {
  // Simulate 5 tenants: tenant-a has 5 users & 10 watchlists (8 match, 2 already matched);
  // 4 other tenants have 95 users & 490 watchlists that would match the same property filters.
  const users: Record<string, { tenantId?: string }> = {};
  const watchlists: Array<{ id: string; ownerUid?: string; filters?: Record<string, any> }> = [];
  const matchLogs: Array<{ id: string; watchlistId: string; erfNumber: string }> = [];

  for (let i = 1; i <= 5; i++) {
    users[`user-a-${i}`] = { tenantId: 'tenant-a' };
  }
  for (let i = 1; i <= 10; i++) {
    const ownerUid = `user-a-${((i - 1) % 5) + 1}`;
    watchlists.push({
      id: `wl-a-${i}`,
      ownerUid,
      filters: i <= 8 ? { allotmentArea: 'Sea Point', zoning: 'GR4' } : { allotmentArea: 'Constantia' },
    });
  }
  // Legacy random-ID match_logs for 2 of the 8 matching watchlists
  matchLogs.push(
    { id: 'rand-legacy-1', watchlistId: 'wl-a-1', erfNumber: '7777' },
    { id: 'rand-legacy-2', watchlistId: 'wl-a-2', erfNumber: '7777' }
  );

  // Other tenants: 95 users, 490 watchlists all matching Sea Point + GR4
  for (let t = 1; t <= 4; t++) {
    for (let u = 1; u <= 24; u++) {
      const uid = `user-other-t${t}-${u}`;
      if (Object.keys(users).length < 100) {
        users[uid] = { tenantId: `tenant-other-${t}` };
      }
    }
  }
  const otherUids = Object.keys(users).filter((uid) => users[uid].tenantId !== 'tenant-a');
  for (let i = 1; i <= 490; i++) {
    watchlists.push({
      id: `wl-other-${i}`,
      ownerUid: otherUids[(i - 1) % otherUids.length],
      filters: { allotmentArea: 'Sea Point', zoning: 'GR4' },
    });
  }

  const { db, counters, writtenMatchLogs } = createInstrumentedMockFirestore({
    users,
    watchlists,
    matchLogs,
    expectedTenantId: 'tenant-a',
  });

  const adapter = createFirestoreAdapter(db);
  const created = await checkWatchlists(
    {
      erfNumber: '7777',
      allotmentArea: 'Sea Point',
      zoning: 'GR4',
      askingPrice: 5_000_000,
      tenantId: 'tenant-a',
    },
    'erf-7777',
    adapter
  );

  // Verify correctness and legacy dedup preservation
  assert.equal(created.length, 6, 'should create 6 new match logs (8 matches minus 2 existing)');
  assert.deepEqual(
    created.map((m) => m.watchlistId),
    ['wl-a-3', 'wl-a-4', 'wl-a-5', 'wl-a-6', 'wl-a-7', 'wl-a-8']
  );
  assert.equal(writtenMatchLogs.length, 6);
  for (const entry of created) {
    assert.equal(entry.tenantId, 'tenant-a');
    assert.equal(entry.erfNumber, '7777');
    assert.equal(entry.read, false);
  }

  // Verify isolation and read/RPC budgets vs old O(W_all + U_all + M) baseline
  assert.equal(counters.watchlistFullScans, 0, 'must not full-scan watchlists for tenant-scoped erf');
  assert.equal(counters.crossTenantWatchlistDocsRead, 0, 'must read 0 watchlists from other tenants');
  assert.equal(counters.userQueryRpcs, 1, 'must run 1 /users query for the tenant');
  assert.equal(counters.userDocsRead, 5, 'must read only the 5 users in tenant-a');
  assert.equal(counters.watchlistInQueryRpcs, 1, 'must fetch tenant watchlists in 1 chunked in-query');
  assert.equal(counters.watchlistDocsRead, 10, 'must read only tenant-a watchlists');
  assert.equal(counters.matchLogSingleQueryRpcs, 1, 'must deduplicate in 1 match_logs query');
  assert.equal(counters.matchLogPerWatchlistRpcs, 0, 'must not issue per-match sequential queries');
  assert.equal(counters.batchCommits, 1, 'must commit new matches in 1 batch');

  // Compare against pre-optimization baseline:
  // Baseline reads: W_all (500) + U_all (100) + M (8) = 608 reads; RPCs: 1 + 100 + 8 = 109 RPCs
  // Optimized reads: U_tenant (5) + W_tenant (10) + existing match_logs (2) = 17 reads; RPCs: 1 + 1 + 1 = 3 read RPCs
  const totalReadDocs = counters.userDocsRead + counters.watchlistDocsRead + counters.matchLogDocsRead;
  const totalReadRpcs = counters.userQueryRpcs + counters.watchlistInQueryRpcs + counters.matchLogSingleQueryRpcs;
  assert.ok(totalReadDocs < 25, `Expected < 25 total docs read, got ${totalReadDocs}`);
  assert.equal(totalReadRpcs, 3, `Expected 3 read RPCs (users, watchlists, match_logs), got ${totalReadRpcs}`);
});

test('tenant with zero users returns immediately with 0 watchlists and 0 match_logs reads', async () => {
  const { db, counters } = createInstrumentedMockFirestore({
    users: { 'user-other': { tenantId: 'tenant-other' } },
    watchlists: [{ id: 'wl-other', ownerUid: 'user-other', filters: { allotmentArea: 'Sea Point' } }],
    expectedTenantId: 'tenant-empty',
  });

  const created = await checkWatchlists(
    { erfNumber: '100', allotmentArea: 'Sea Point', tenantId: 'tenant-empty' },
    'erf-100',
    createFirestoreAdapter(db)
  );

  assert.deepEqual(created, []);
  assert.equal(counters.userQueryRpcs, 1);
  assert.equal(counters.userDocsRead, 0);
  assert.equal(counters.watchlistFullScans, 0);
  assert.equal(counters.watchlistInQueryRpcs, 0);
  assert.equal(counters.watchlistDocsRead, 0);
  assert.equal(counters.matchLogSingleQueryRpcs, 0);
  assert.equal(counters.batchCommits, 0);
});

test('createFirestoreAdapter chunks > 30 tenant ownerUids into <= 30 in-queries with bounded concurrency', async () => {
  const users: Record<string, { tenantId?: string }> = {};
  const watchlists: Array<{ id: string; ownerUid?: string; filters?: Record<string, any> }> = [];

  // 250 owners -> 9 chunks (8 chunks of 30 + 1 chunk of 10)
  for (let i = 1; i <= 250; i++) {
    const uid = `user-big-${i}`;
    users[uid] = { tenantId: 'tenant-big' };
    if (i % 50 === 0) {
      watchlists.push({
        id: `wl-big-${i}`,
        ownerUid: uid,
        filters: { allotmentArea: 'Green Point' },
      });
    }
  }

  const { db, counters } = createInstrumentedMockFirestore({
    users,
    watchlists,
    expectedTenantId: 'tenant-big',
    chunkDelayMs: 5,
  });

  const created = await checkWatchlists(
    { erfNumber: '888', allotmentArea: 'Green Point', tenantId: 'tenant-big' },
    'erf-888',
    createFirestoreAdapter(db)
  );

  assert.equal(created.length, 5);
  assert.equal(counters.watchlistInQueryRpcs, 9);
  assert.deepEqual(counters.watchlistInChunkSizes, [30, 30, 30, 30, 30, 30, 30, 30, 10]);
  assert.ok(
    counters.maxInFlightWatchlistChunks <= MAX_CONCURRENT_CHUNK_QUERIES,
    `Expected max concurrency <= ${MAX_CONCURRENT_CHUNK_QUERIES}, got ${counters.maxInFlightWatchlistChunks}`
  );
  assert.ok(
    counters.maxInFlightWatchlistChunks > 1,
    'Expected chunk queries to run in parallel'
  );
});

test('legacy/public property without tenantId uses filter-first path and batches owner reads only for matches', async () => {
  const users: Record<string, { tenantId?: string }> = {};
  const watchlists: Array<{ id: string; ownerUid?: string; filters?: Record<string, any> }> = [];

  // 50 owners with 50 watchlists; only 3 match Claremont
  for (let i = 1; i <= 50; i++) {
    const uid = `user-pub-${i}`;
    users[uid] = i === 1 ? { tenantId: 'tenant-x' } : {};
    watchlists.push({
      id: `wl-pub-${i}`,
      ownerUid: uid,
      filters: i <= 3 ? { allotmentArea: 'Claremont' } : { allotmentArea: 'Noordhoek' },
    });
  }

  const { db, counters } = createInstrumentedMockFirestore({
    users,
    watchlists,
    matchLogs: [{ id: 'legacy-existing', watchlistId: 'wl-pub-2', erfNumber: '555' }],
  });

  const created = await checkWatchlists(
    { erfNumber: '555', allotmentArea: 'Claremont' },
    'erf-555',
    createFirestoreAdapter(db)
  );

  assert.equal(created.length, 2);
  assert.deepEqual(
    created.map((m) => m.watchlistId),
    ['wl-pub-1', 'wl-pub-3']
  );
  // Tenant user preserves tenantId; solo user omits tenantId
  assert.equal(created[0].tenantId, 'tenant-x');
  assert.equal('tenantId' in created[1], false);

  // Filter-first: only the 3 matching watchlists' owners were batch-read via db.getAll (1 RPC, 3 docs)
  assert.equal(counters.watchlistFullScans, 1);
  assert.equal(counters.userGetAllRpcs, 1);
  assert.equal(counters.userDocsRead, 3, 'must only read owner docs for filter-matching watchlists');
  assert.equal(counters.matchLogSingleQueryRpcs, 1);
  assert.equal(counters.matchLogPerWatchlistRpcs, 0);
});

test('tenant-scoped path fails closed if adapter returns a watchlist for an unauthorized owner', async () => {
  const committed: Array<Array<Record<string, unknown>>> = [];
  const adapter: WatchlistDbAdapter = {
    getWatchlists: async () => {
      throw new Error('Should not call full scan');
    },
    getTenantOwnerUids: async () => ['user-a1'],
    getWatchlistsByOwners: async () => [
      { id: 'wl-a1', data: () => ({ ownerUid: 'user-a1', filters: { allotmentArea: 'Sea Point' } }) },
      { id: 'wl-rogue', data: () => ({ ownerUid: 'user-other', filters: { allotmentArea: 'Sea Point' } }) },
      { id: 'wl-empty', data: () => ({ filters: { allotmentArea: 'Sea Point' } }) },
    ],
    getUserDoc: async () => {
      throw new Error('Should not call getUserDoc on tenant fast path');
    },
    hasExistingMatchLog: async () => {
      throw new Error('Should not call per-watchlist dedup');
    },
    getExistingMatchLogWatchlistIds: async () => new Set<string>(),
    commitMatchLogs: async (entries) => {
      committed.push(entries);
    },
  };

  const created = await checkWatchlists(
    { erfNumber: '9001', allotmentArea: 'Sea Point', tenantId: 'tenant-a' },
    'erf-9001',
    adapter
  );

  assert.equal(created.length, 1);
  assert.equal(created[0].watchlistId, 'wl-a1');
  assert.equal(created[0].ownerUid, 'user-a1');
  assert.equal(created[0].tenantId, 'tenant-a');
  assert.equal(committed.length, 1);
});

test('matchesPropertyFilters evaluates allotmentAreas, municipalities, propertyTypes, and zonings with backward compatibility', () => {
  const sampleProperty = {
    allotmentArea: 'Camps Bay',
    municipality: 'City of Cape Town',
    zoning: 'SR1 - Single Residential 1',
    propertyType: 'Erf',
    askingPrice: 6_500_000,
  };

  // Multi-value array matching
  assert.equal(
    matchesPropertyFilters(
      {
        allotmentAreas: ['SEA POINT', 'CAMPS BAY'],
        municipalities: ['Stellenbosch', 'City of Cape Town'],
        propertyTypes: ['Farm', 'Erf'],
        zonings: ['GR4', 'SR1'],
        minPrice: 5_000_000,
        maxPrice: 10_000_000,
      },
      sampleProperty
    ),
    true
  );

  // Fails when municipality does not match
  assert.equal(
    matchesPropertyFilters({ municipalities: ['Stellenbosch', 'George'] }, sampleProperty),
    false
  );

  // Fails when propertyType does not match
  assert.equal(
    matchesPropertyFilters({ propertyTypes: ['Farm', 'Agricultural'] }, sampleProperty),
    false
  );

  // Matches parcelType fallback when propertyType is absent
  assert.equal(
    matchesPropertyFilters(
      { municipalities: ['City of Cape Town'], propertyTypes: ['Farm'] },
      { municipality: 'City of Cape Town', parcelType: 'Farm', askingPrice: 4_000_000 }
    ),
    true
  );

  // Fails when allotmentAreas does not include property allotmentArea
  assert.equal(
    matchesPropertyFilters({ allotmentAreas: ['CLAREMONT', 'CONSTANTIA'] }, sampleProperty),
    false
  );

  // Legacy single-value allotmentArea + zoning + price still work identically
  assert.equal(
    matchesPropertyFilters(
      { allotmentArea: 'camps bay', zoning: 'sr1', minPrice: 6_000_000, maxPrice: 7_000_000 },
      sampleProperty
    ),
    true
  );
  assert.equal(
    matchesPropertyFilters({ allotmentArea: 'camps bay', zoning: 'GB1' }, sampleProperty),
    false
  );
  assert.equal(
    matchesPropertyFilters({ minPrice: 7_000_000 }, sampleProperty),
    false
  );
});

test('emailAlerts: false in user_profiles suppresses outbound email while still committing match_logs', async () => {
  const queuedMail: Array<{ outboxId: string; doc: Record<string, unknown> }> = [];
  const committedLogs: Array<Record<string, unknown>> = [];
  let profileBatchCalls = 0;

  const adapter: WatchlistDbAdapter = {
    getWatchlists: async () => [],
    getTenantOwnerUids: async () => ['owner-muted', 'owner-enabled', 'owner-default'],
    getWatchlistsByOwners: async () => [
      {
        id: 'wl-muted',
        data: () => ({
          ownerUid: 'owner-muted',
          name: 'Muted Watchlist',
          alertsEnabled: true,
          filters: { allotmentArea: 'Sea Point' },
        }),
      },
      {
        id: 'wl-enabled',
        data: () => ({
          ownerUid: 'owner-enabled',
          name: 'Sea Point Alerts',
          alertsEnabled: true,
          filters: { allotmentArea: 'Sea Point' },
        }),
      },
      {
        id: 'wl-default',
        data: () => ({
          ownerUid: 'owner-default',
          name: 'Default Pref Watchlist',
          alertsEnabled: true,
          filters: { allotmentArea: 'Sea Point' },
        }),
      },
      {
        id: 'wl-per-list-off',
        data: () => ({
          ownerUid: 'owner-enabled',
          name: 'Silent Watchlist',
          alertsEnabled: false,
          filters: { allotmentArea: 'Sea Point' },
        }),
      },
    ],
    getUserDoc: async () => ({ exists: false, data: () => undefined }),
    getCachedUserEmail: (uid: string) => `${uid}@example.com`,
    getUserProfileDocs: async (uids: string[]) => {
      profileBatchCalls += 1;
      const map = new Map();
      for (const uid of uids) {
        if (uid === 'owner-muted') {
          map.set(uid, {
            exists: true,
            data: () => ({ notificationPreferences: { emailAlerts: false } }),
          });
        } else if (uid === 'owner-enabled') {
          map.set(uid, {
            exists: true,
            data: () => ({ notificationPreferences: { emailAlerts: true } }),
          });
        } else {
          // owner-default has no notificationPreferences set -> defaults to true
          map.set(uid, { exists: true, data: () => ({}) });
        }
      }
      return map;
    },
    enqueueMail: async (outboxId, doc) => {
      queuedMail.push({ outboxId, doc });
    },
    hasExistingMatchLog: async () => false,
    getExistingMatchLogWatchlistIds: async () => new Set<string>(),
    commitMatchLogs: async (entries) => {
      committedLogs.push(...entries);
    },
  };

  const created = await checkWatchlists(
    { erfNumber: '5010', allotmentArea: 'Sea Point', tenantId: 'tenant-alerts' },
    'erf-5010',
    adapter,
    { env: {} }
  );

  // All 4 matching watchlists still record in-app match_logs
  assert.equal(created.length, 4);
  assert.equal(committedLogs.length, 4);

  // user_profiles batch-fetched once (no N+1 reads)
  assert.equal(profileBatchCalls, 1);

  // Only owner-enabled (wl-enabled) and owner-default (wl-default) get emails;
  // owner-muted (emailAlerts: false) and wl-per-list-off (alertsEnabled: false) are suppressed.
  assert.equal(queuedMail.length, 2);
  const recipients = queuedMail.map((m) => (m.doc.to as string[])[0]).sort();
  assert.deepEqual(recipients, ['owner-default@example.com', 'owner-enabled@example.com']);

  for (const mail of queuedMail) {
    const message = mail.doc.message as { subject: string; text: string; html: string };
    assert.match(message.subject, /5010/);
    assert.match(message.text, /\/app\/watchlists/);
    assert.match(message.text, /\/app\/profile/);
    assert.match(message.html, /\/app\/watchlists/);
    assert.match(message.html, /\/app\/profile/);
  }
});

test('RESEND_API_KEY sends deduplicated watchlist alert via Resend and falls back to firestore_mail_queue on failure without blocking match_logs', async () => {
  const resendCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const queuedMail: Array<{ outboxId: string; doc: Record<string, unknown> }> = [];
  const committedLogs: Array<Record<string, unknown>> = [];
  const loggedErrors: string[] = [];

  const makeAdapter = (existingIds: Set<string>, failQueue = false): WatchlistDbAdapter => ({
    getWatchlists: async () => [
      {
        id: 'wl-resend-1',
        data: () => ({
          ownerUid: 'owner-1',
          name: 'Camps Bay Deals',
          alertsEnabled: true,
          filters: { allotmentArea: 'Camps Bay' },
        }),
      },
    ],
    getUserDoc: async () => ({
      exists: true,
      data: () => ({ email: 'analyst@capewise.co.za' }),
    }),
    getUserDocs: async () =>
      new Map([
        ['owner-1', { exists: true, data: () => ({ email: 'analyst@capewise.co.za' }) }],
      ]),
    getUserProfileDocs: async () =>
      new Map([
        [
          'owner-1',
          { exists: true, data: () => ({ notificationPreferences: { emailAlerts: true } }) },
        ],
      ]),
    enqueueMail: async (outboxId, doc) => {
      if (failQueue) {
        throw new Error('Simulated /mail write failure');
      }
      queuedMail.push({ outboxId, doc });
    },
    hasExistingMatchLog: async (wlId) => existingIds.has(wlId),
    getExistingMatchLogWatchlistIds: async () => existingIds,
    commitMatchLogs: async (entries) => {
      committedLogs.push(...entries);
    },
  });

  // 1. Successful Resend delivery
  await checkWatchlists(
    { erfNumber: '900', allotmentArea: 'Camps Bay' },
    'erf-900',
    makeAdapter(new Set()),
    {
      env: { RESEND_API_KEY: 're_test_key', APP_BASE_URL: 'https://app.capewise.co.za' },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        resendCalls.push({
          url: String(url),
          body: JSON.parse(String(init?.body || '{}')),
        });
        return new Response(JSON.stringify({ id: 'email-1' }), { status: 200 });
      }) as typeof fetch,
    }
  );
  assert.equal(committedLogs.length, 1);
  assert.equal(resendCalls.length, 1);
  assert.equal(resendCalls[0].url, 'https://api.resend.com/emails');
  assert.deepEqual(resendCalls[0].body.to, ['analyst@capewise.co.za']);
  assert.equal(queuedMail.length, 0);

  // 2. Duplicate property update for same (watchlistId, erfNumber) sends 0 additional emails
  await checkWatchlists(
    { erfNumber: '900', allotmentArea: 'Camps Bay' },
    'erf-900',
    makeAdapter(new Set(['wl-resend-1'])),
    {
      env: { RESEND_API_KEY: 're_test_key' },
      fetchImpl: (async () => {
        throw new Error('Must not call Resend for deduplicated match');
      }) as typeof fetch,
    }
  );
  assert.equal(resendCalls.length, 1);

  // 3. Resend 500 falls back to firestore_mail_queue
  await checkWatchlists(
    { erfNumber: '901', allotmentArea: 'Camps Bay' },
    'erf-901',
    makeAdapter(new Set()),
    {
      env: { RESEND_API_KEY: 're_test_key' },
      fetchImpl: (async () => new Response('upstream error', { status: 500 })) as typeof fetch,
      logger: {
        warn: () => {},
        error: (...args: unknown[]) => loggedErrors.push(args.map(String).join(' ')),
      },
    }
  );
  assert.equal(committedLogs.length, 2);
  assert.equal(queuedMail.length, 1);
  assert.equal(queuedMail[0].outboxId, 'watchlist_wl-resend-1_901');

  // 4. Even if both Resend and /mail queue fail, match_logs commit still succeeds
  const createdOnTotalMailFailure = await checkWatchlists(
    { erfNumber: '902', allotmentArea: 'Camps Bay' },
    'erf-902',
    makeAdapter(new Set(), true),
    {
      env: { RESEND_API_KEY: 're_test_key' },
      fetchImpl: (async () => {
        throw new Error('network down');
      }) as typeof fetch,
      logger: {
        warn: () => {},
        error: (...args: unknown[]) => loggedErrors.push(args.map(String).join(' ')),
      },
    }
  );
  assert.equal(createdOnTotalMailFailure.length, 1);
  assert.equal(committedLogs.length, 3);
  assert.ok(loggedErrors.length >= 2);
});

test('createFirestoreAdapter batch-fetches user_profiles via db.getAll and writes fallback mail docs', async () => {
  const getAllCollections: string[][] = [];
  const writtenMail: Record<string, Record<string, unknown>> = {};
  const writtenLogs: Array<Record<string, unknown>> = [];

  const users: Record<string, { tenantId: string; email: string }> = {
    'u-1': { tenantId: 'tenant-z', email: 'u1@example.com' },
    'u-2': { tenantId: 'tenant-z', email: 'u2@example.com' },
  };
  const profiles: Record<string, { notificationPreferences?: { emailAlerts?: boolean } }> = {
    'u-1': { notificationPreferences: { emailAlerts: true } },
    'u-2': { notificationPreferences: { emailAlerts: false } },
  };

  const db: any = {
    collection(name: string) {
      if (name === 'users') {
        return {
          where: () => ({
            get: async () => ({
              docs: Object.entries(users).map(([id, data]) => ({
                id,
                exists: true,
                data: () => data,
              })),
            }),
          }),
          doc: (id: string) => ({ id, __collection: 'users' }),
        };
      }
      if (name === 'user_profiles') {
        return {
          doc: (id: string) => ({ id, __collection: 'user_profiles' }),
        };
      }
      if (name === 'watchlists') {
        return {
          where: () => ({
            get: async () => ({
              docs: [
                {
                  id: 'wl-z1',
                  data: () => ({
                    ownerUid: 'u-1',
                    name: 'Z1',
                    alertsEnabled: true,
                    filters: { allotmentArea: 'Newlands' },
                  }),
                },
                {
                  id: 'wl-z2',
                  data: () => ({
                    ownerUid: 'u-2',
                    name: 'Z2',
                    alertsEnabled: true,
                    filters: { allotmentArea: 'Newlands' },
                  }),
                },
              ],
            }),
          }),
        };
      }
      if (name === 'match_logs') {
        return {
          where: () => ({ get: async () => ({ docs: [] }) }),
          doc: () => ({ id: `log-${writtenLogs.length + 1}` }),
        };
      }
      if (name === 'mail') {
        return {
          doc: (id: string) => ({
            set: async (doc: Record<string, unknown>) => {
              writtenMail[id] = doc;
            },
          }),
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
    async getAll(...refs: Array<{ id: string; __collection: string }>) {
      getAllCollections.push(refs.map((r) => `${r.__collection}/${r.id}`));
      return refs.map((r) => {
        const data = r.__collection === 'user_profiles' ? profiles[r.id] : users[r.id];
        return { id: r.id, exists: Boolean(data), data: () => data };
      });
    },
    batch() {
      const staged: Array<Record<string, unknown>> = [];
      return {
        set: (_ref: unknown, data: Record<string, unknown>) => staged.push(data),
        commit: async () => {
          writtenLogs.push(...staged);
        },
      };
    },
  };

  const created = await checkWatchlists(
    { erfNumber: '3301', allotmentArea: 'Newlands', tenantId: 'tenant-z' },
    'erf-3301',
    createFirestoreAdapter(db),
    { env: {} }
  );

  assert.equal(created.length, 2);
  assert.equal(writtenLogs.length, 2);
  assert.equal(getAllCollections.length, 1, 'Expected 1 batched db.getAll RPC for user_profiles');
  assert.deepEqual(getAllCollections[0].sort(), ['user_profiles/u-1', 'user_profiles/u-2']);
  assert.deepEqual(Object.keys(writtenMail), ['watchlist_wl-z1_3301']);
  assert.deepEqual(writtenMail['watchlist_wl-z1_3301'].to, ['u1@example.com']);
});
