/**
 * ============================================================
 * FILE: src/server/services/adminUserSyncService.test.ts
 * PURPOSE:
 *   Unit tests and 500-user round-trip benchmark for batched admin
 *   user synchronization, Auth pagination, diff-skipping, Firestore
 *   batch chunking, concurrent mismatch diagnostics, and transactional
 *   SQL mismatch reconciliation.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  USER_PROFILE_DIAGNOSTIC_FIELDS,
  listAllAuthUsers,
  computeUserSyncPlan,
  syncAdminUserRoles,
  fetchMismatchReportSources,
  reconcileFixUserMismatchSql,
  type AuthUserRecordLike,
  type FirestoreLike,
  type SqlDbLike,
  type SqlUserRow,
} from './adminUserSyncService.ts';

const SUPER_ADMIN_ROLES = ['super_admin', 'superadmin'] as const;

const MOCK_SQL_TABLE = {
  id: 'users.id',
  uid: 'users.uid',
  email: 'users.email',
};

function makeAuthUsers(
  count: number,
  opts?: { inSync?: boolean; driftEvery?: number }
): AuthUserRecordLike[] {
  const inSync = opts?.inSync ?? true;
  const driftEvery = opts?.driftEvery ?? 0;
  return Array.from({ length: count }, (_, i) => {
    const uid = `uid-${String(i).padStart(4, '0')}`;
    const isDrifted = driftEvery > 0 && i % driftEvery === 0;
    const role = i === 0 ? 'super_admin' : 'standard_user';
    const tenantId = i === 0 ? null : 'tenant_companya';
    const isSuperAdmin = i === 0;
    return {
      uid,
      email: `user${i}@capewise.test`,
      displayName: `User ${i}`,
      disabled: false,
      metadata: {
        creationTime: '2026-01-01T00:00:00Z',
        lastSignInTime: '2026-12-01T00:00:00Z',
      },
      customClaims:
        inSync && !isDrifted ? { role, tenantId, isSuperAdmin } : { role: 'standard_user' }, // missing tenantId & isSuperAdmin -> needs update
    };
  });
}

function makeProfileStore(
  users: AuthUserRecordLike[],
  opts?: { inSync?: boolean; driftEvery?: number }
) {
  const inSync = opts?.inSync ?? true;
  const driftEvery = opts?.driftEvery ?? 0;
  const map = new Map<string, Record<string, any>>();
  for (let i = 0; i < users.length; i++) {
    const u = users[i];
    const isDrifted = driftEvery > 0 && i % driftEvery === 0;
    const role = i === 0 ? 'super_admin' : 'standard_user';
    const tenantId = i === 0 ? null : 'tenant_companya';
    const isSuperAdmin = i === 0;
    if (inSync && !isDrifted) {
      map.set(u.uid, {
        uid: u.uid,
        email: u.email,
        fullName: u.displayName,
        role,
        tenantId,
        isSuperAdmin,
      });
    } else {
      map.set(u.uid, {
        uid: u.uid,
        email: u.email,
        fullName: u.displayName,
        role: 'stale_role',
        tenantId: 'stale_tenant',
        isSuperAdmin: false,
      });
    }
  }
  return map;
}

function createMockFirestore(profiles: Map<string, Record<string, any>>) {
  let getAllCalls = 0;
  let singleDocGetCalls = 0;
  let batchCommitCalls = 0;
  const batchWriteCounts: number[] = [];
  const writtenOps: Array<{ collection: string; id: string; data: Record<string, any> }> = [];
  let selectedFields: string[] | null = null;
  let unprojectedCollectionGetCalls = 0;

  const db: FirestoreLike = {
    collection(path: string) {
      return {
        doc(id: string) {
          return {
            __collection: path,
            id,
            async get() {
              singleDocGetCalls += 1;
              const data = profiles.get(id);
              return { id, exists: Boolean(data), data: () => data };
            },
          };
        },
        select(...fields: string[]) {
          selectedFields = fields;
          return {
            async get() {
              const docs = Array.from(profiles.entries()).map(([id, data]) => {
                const projected: Record<string, any> = {};
                for (const f of fields) {
                  if (f in data) projected[f] = data[f];
                }
                return { id, data: () => projected };
              });
              return { docs };
            },
          };
        },
        async get() {
          unprojectedCollectionGetCalls += 1;
          const docs = Array.from(profiles.entries()).map(([id, data]) => ({
            id,
            data: () => data,
          }));
          return { docs };
        },
      };
    },
    async getAll(...docRefs: Array<{ id: string }>) {
      getAllCalls += 1;
      return docRefs.map((ref) => {
        const data = profiles.get(ref.id);
        return {
          id: ref.id,
          exists: Boolean(data),
          data: () => data,
        };
      });
    },
    batch() {
      const pending: Array<{ collection: string; id: string; data: Record<string, any> }> = [];
      return {
        set(docRef: { __collection: string; id: string }, data: Record<string, any>) {
          pending.push({ collection: docRef.__collection, id: docRef.id, data });
          return this;
        },
        async commit() {
          batchCommitCalls += 1;
          batchWriteCounts.push(pending.length);
          writtenOps.push(...pending);
        },
      };
    },
  };

  return {
    db,
    stats: () => ({
      getAllCalls,
      singleDocGetCalls,
      batchCommitCalls,
      batchWriteCounts,
      writtenOps,
      selectedFields,
      unprojectedCollectionGetCalls,
    }),
  };
}

function createMockSqlDb(initialRows: SqlUserRow[] = []) {
  let selectCalls = 0;
  let insertCalls = 0;
  let transactionCalls = 0;
  let standaloneUpdateCalls = 0;
  let txUpdateCalls = 0;
  const insertBatchSizes: number[] = [];
  const updatedIds: Array<{ id: number; uid: string }> = [];

  const sqlDb: SqlDbLike = {
    select() {
      return {
        async from() {
          selectCalls += 1;
          return initialRows;
        },
      };
    },
    insert() {
      return {
        values(rows) {
          return {
            async onConflictDoUpdate() {
              insertCalls += 1;
              insertBatchSizes.push(rows.length);
            },
          };
        },
      };
    },
    update() {
      return {
        set() {
          return {
            async where() {
              standaloneUpdateCalls += 1;
            },
          };
        },
      };
    },
    async transaction(fn) {
      transactionCalls += 1;
      const tx: Pick<SqlDbLike, 'update' | 'insert' | 'select'> = {
        select: sqlDb.select,
        insert: sqlDb.insert,
        update() {
          return {
            set(values: Record<string, any>) {
              return {
                async where() {
                  txUpdateCalls += 1;
                  updatedIds.push({ id: txUpdateCalls, uid: String(values.uid) });
                },
              };
            },
          };
        },
      };
      return fn(tx);
    },
  };

  return {
    sqlDb,
    stats: () => ({
      selectCalls,
      insertCalls,
      transactionCalls,
      standaloneUpdateCalls,
      txUpdateCalls,
      insertBatchSizes,
      updatedIds,
    }),
  };
}

describe('listAllAuthUsers pagination', () => {
  it('pages through > 1,000 users until pageToken is exhausted', async () => {
    const allUsers = makeAuthUsers(2350);
    const seenTokens: Array<string | undefined> = [];

    const authClient = {
      async listUsers(maxResults = 1000, pageToken?: string) {
        seenTokens.push(pageToken);
        const offset = pageToken ? Number(pageToken) : 0;
        const slice = allUsers.slice(offset, offset + maxResults);
        const nextOffset = offset + slice.length;
        return {
          users: slice,
          pageToken: nextOffset < allUsers.length ? String(nextOffset) : undefined,
        };
      },
    };

    const fetched = await listAllAuthUsers(authClient);
    assert.equal(fetched.length, 2350);
    assert.deepEqual(seenTokens, [undefined, '1000', '2000']);
    assert.equal(fetched[0].uid, 'uid-0000');
    assert.equal(fetched[2349].uid, 'uid-2349');
  });
});

describe('computeUserSyncPlan precedence and diffing', () => {
  it('preserves desiredRole > Auth claims > Firestore profile > standard_user and SUPER_ADMIN_ROLES', () => {
    const legacySuper = computeUserSyncPlan(
      { uid: 'sa-1', email: 'sa@example.com', customClaims: { role: 'superadmin' } },
      null,
      undefined,
      SUPER_ADMIN_ROLES
    );
    assert.equal(legacySuper.effectiveRole, 'superadmin');
    assert.equal(legacySuper.isSuperRole, true);
    assert.equal(legacySuper.tenantId, null);
    assert.equal(legacySuper.needsAuthUpdate, true); // isSuperAdmin claim not yet set

    const fromProfile = computeUserSyncPlan(
      { uid: 'u-2', email: 'u2@example.com', customClaims: {} },
      { role: 'tenant_admin', tenantId: 'tenant_x', isSuperAdmin: false },
      undefined,
      SUPER_ADMIN_ROLES
    );
    assert.equal(fromProfile.effectiveRole, 'tenant_admin');
    assert.equal(fromProfile.tenantId, 'tenant_x');
    assert.equal(fromProfile.needsAuthUpdate, true);
    assert.equal(fromProfile.needsFirestoreUpdate, false);

    const floorDefault = computeUserSyncPlan(
      { uid: 'u-3', email: 'superadmin@example.com', customClaims: {} },
      null,
      undefined,
      SUPER_ADMIN_ROLES
    );
    assert.equal(floorDefault.effectiveRole, 'standard_user');
    assert.equal(floorDefault.tenantId, 'tenant_companya');
    assert.equal(floorDefault.isSuperRole, false);
  });
});

describe('syncAdminUserRoles batching, diff-skipping, and concurrency', () => {
  it('issues zero Auth claim writes and zero Firestore writes when all users are already in sync', async () => {
    const users = makeAuthUsers(120, { inSync: true });
    const profiles = makeProfileStore(users, { inSync: true });
    const mockFs = createMockFirestore(profiles);
    const mockSql = createMockSqlDb();
    let claimCalls = 0;

    const result = await syncAdminUserRoles({
      usersToSync: users,
      superAdminRoles: SUPER_ADMIN_ROLES,
      authClient: {
        async setCustomUserClaims() {
          claimCalls += 1;
        },
      },
      db: mockFs.db,
      sqlDb: mockSql.sqlDb,
      sqlUsersTable: MOCK_SQL_TABLE,
      sqlHostConfigured: true,
      timestampFactory: () => 'SERVER_TS',
    });

    assert.equal(result.syncedCount, 120);
    assert.equal(result.updatedAuthCount, 0);
    assert.equal(result.skippedAuthCount, 120);
    assert.equal(result.updatedFirestoreCount, 0);
    assert.equal(result.skippedFirestoreCount, 120);
    assert.equal(claimCalls, 0);
    assert.equal(
      mockFs.stats().singleDocGetCalls,
      0,
      'Must use db.getAll, never per-user .doc().get()'
    );
    assert.equal(mockFs.stats().getAllCalls, 1);
    assert.equal(mockFs.stats().batchCommitCalls, 0);
    assert.equal(mockSql.stats().insertCalls, 1, '120 rows should fit in 1 multi-row SQL upsert');
    assert.deepEqual(mockSql.stats().insertBatchSizes, [120]);
  });

  it('chunks Firestore writes strictly below 500 ops, bounds Auth claim concurrency, and chunks multi-row SQL upserts', async () => {
    const users = makeAuthUsers(520, { inSync: false });
    const profiles = makeProfileStore(users, { inSync: false });
    const mockFs = createMockFirestore(profiles);
    const mockSql = createMockSqlDb();

    let inFlight = 0;
    let maxInFlight = 0;
    let claimCalls = 0;
    const concurrencyLimit = 12;

    const result = await syncAdminUserRoles({
      usersToSync: users,
      superAdminRoles: SUPER_ADMIN_ROLES,
      authClient: {
        async setCustomUserClaims() {
          claimCalls += 1;
          inFlight += 1;
          if (inFlight > maxInFlight) maxInFlight = inFlight;
          await new Promise((r) => setTimeout(r, 1));
          inFlight -= 1;
        },
      },
      db: mockFs.db,
      sqlDb: mockSql.sqlDb,
      sqlUsersTable: MOCK_SQL_TABLE,
      sqlHostConfigured: true,
      claimsConcurrency: concurrencyLimit,
      firestoreReadChunkSize: 200,
      firestoreWriteUsersPerBatch: 200,
      sqlUpsertChunkSize: 250,
      timestampFactory: () => 'SERVER_TS',
    });

    assert.equal(result.syncedCount, 520);
    assert.equal(claimCalls, 520);
    assert.ok(maxInFlight > 1, `Expected concurrent claim updates, got maxInFlight=${maxInFlight}`);
    assert.ok(
      maxInFlight <= concurrencyLimit,
      `Expected maxInFlight <= ${concurrencyLimit}, got ${maxInFlight}`
    );

    const fsStats = mockFs.stats();
    assert.equal(fsStats.singleDocGetCalls, 0);
    assert.equal(fsStats.getAllCalls, 3); // 200 + 200 + 120
    assert.equal(fsStats.batchCommitCalls, 3); // 200 + 200 + 120 users
    for (const writeCount of fsStats.batchWriteCounts) {
      assert.ok(writeCount < 500, `Firestore batch had ${writeCount} writes (must be < 500)`);
    }
    assert.deepEqual(fsStats.batchWriteCounts, [400, 400, 240]);

    const sqlStats = mockSql.stats();
    assert.equal(sqlStats.insertCalls, 3); // 250 + 250 + 20
    assert.deepEqual(sqlStats.insertBatchSizes, [250, 250, 20]);
  });

  it('benchmark (500 mocked users): achieves >= 5x reduction in remote call round-trips vs serial baseline', async () => {
    const USER_COUNT = 500;
    const SERIAL_BASELINE_CALLS = USER_COUNT * 5; // 5 serial remote calls per user = 2,500

    // Realistic drift scenario: 10% of 500 users (50 users) require role/claim updates
    const users = makeAuthUsers(USER_COUNT, { inSync: true, driftEvery: 10 });
    const profiles = makeProfileStore(users, { inSync: true, driftEvery: 10 });
    const mockFs = createMockFirestore(profiles);
    const mockSql = createMockSqlDb();
    let claimCalls = 0;

    await syncAdminUserRoles({
      usersToSync: users,
      superAdminRoles: SUPER_ADMIN_ROLES,
      authClient: {
        async setCustomUserClaims() {
          claimCalls += 1;
        },
      },
      db: mockFs.db,
      sqlDb: mockSql.sqlDb,
      sqlUsersTable: MOCK_SQL_TABLE,
      sqlHostConfigured: true,
      timestampFactory: () => 'SERVER_TS',
    });

    const fsStats = mockFs.stats();
    const sqlStats = mockSql.stats();
    const totalBatchedRoundTrips =
      fsStats.getAllCalls +
      fsStats.singleDocGetCalls +
      claimCalls +
      fsStats.batchCommitCalls +
      sqlStats.insertCalls;

    const reductionFactor = SERIAL_BASELINE_CALLS / totalBatchedRoundTrips;
    assert.equal(fsStats.singleDocGetCalls, 0, 'Serial per-user Firestore reads must not occur');
    assert.ok(
      reductionFactor >= 5,
      `Expected >= 5x round-trip reduction for 500 users, got ${reductionFactor.toFixed(2)}x (${totalBatchedRoundTrips} vs ${SERIAL_BASELINE_CALLS})`
    );
  });
});

describe('fetchMismatchReportSources concurrency and field projection', () => {
  it('runs paginated Auth, SQL, and projected Firestore reads concurrently via Promise.all', async () => {
    const users = makeAuthUsers(1200);
    const profiles = makeProfileStore(users);
    const mockFs = createMockFirestore(profiles);

    let activeSources = 0;
    let peakConcurrentSources = 0;
    const trackConcurrency = async <T>(fn: () => Promise<T>): Promise<T> => {
      activeSources += 1;
      if (activeSources > peakConcurrentSources) peakConcurrentSources = activeSources;
      await new Promise((r) => setTimeout(r, 15));
      try {
        return await fn();
      } finally {
        activeSources -= 1;
      }
    };

    const authClient = {
      async listUsers(maxResults = 1000, pageToken?: string) {
        return trackConcurrency(async () => {
          const offset = pageToken ? Number(pageToken) : 0;
          const slice = users.slice(offset, offset + maxResults);
          const nextOffset = offset + slice.length;
          return {
            users: slice,
            pageToken: nextOffset < users.length ? String(nextOffset) : undefined,
          };
        });
      },
    };

    const delayedSqlDb = {
      select() {
        return {
          async from() {
            return trackConcurrency(async () => [
              { id: 1, uid: users[0].uid, email: users[0].email! },
            ]);
          },
        };
      },
    };

    const baseDb = mockFs.db;
    const delayedDb: FirestoreLike = {
      ...baseDb,
      collection(path: string) {
        const col = baseDb.collection(path);
        return {
          ...col,
          select(...fields: string[]) {
            const q = col.select(...fields);
            return {
              async get() {
                return trackConcurrency(() => q.get());
              },
            };
          },
        };
      },
    };

    const report = await fetchMismatchReportSources({
      authClient,
      db: delayedDb,
      sqlDb: delayedSqlDb,
      sqlUsersTable: MOCK_SQL_TABLE,
      sqlHostConfigured: true,
    });

    assert.equal(report.authUsers.length, 1200);
    assert.equal(report.sqlActive, true);
    assert.equal(report.sqlUsers.length, 1);
    assert.equal(report.firestoreUsers.length, 1200);
    assert.equal(
      peakConcurrentSources,
      3,
      `Expected all 3 sources to execute concurrently, peakConcurrentSources=${peakConcurrentSources}`
    );
    assert.equal(mockFs.stats().unprojectedCollectionGetCalls, 0);
    assert.deepEqual(mockFs.stats().selectedFields, [...USER_PROFILE_DIAGNOSTIC_FIELDS]);
  });
});

describe('reconcileFixUserMismatchSql concurrency, transaction, and multi-row upserts', () => {
  it('loads Auth and SQL concurrently, updates legacy usr- rows in one transaction, and chunks SQL upserts', async () => {
    const authUsers = makeAuthUsers(510);
    const existingSqlUsers: SqlUserRow[] = [
      { id: 3, uid: 'usr-3', email: authUsers[3].email! },
      { id: 7, uid: 'usr-7', email: authUsers[7].email! },
      { id: 10, uid: authUsers[10].uid, email: authUsers[10].email! },
    ];

    let activeReads = 0;
    let peakConcurrentReads = 0;
    const trackRead = async <T>(fn: () => Promise<T>): Promise<T> => {
      activeReads += 1;
      if (activeReads > peakConcurrentReads) peakConcurrentReads = activeReads;
      await new Promise((r) => setTimeout(r, 15));
      try {
        return await fn();
      } finally {
        activeReads -= 1;
      }
    };

    const mockSql = createMockSqlDb(existingSqlUsers);
    const wrappedSqlDb: SqlDbLike = {
      ...mockSql.sqlDb,
      select() {
        return {
          async from(table: any) {
            return trackRead(() => Promise.resolve(mockSql.sqlDb.select().from(table)));
          },
        };
      },
    };

    const result = await reconcileFixUserMismatchSql({
      authClient: {
        async listUsers() {
          return trackRead(async () => ({ users: authUsers }));
        },
      },
      sqlDb: wrappedSqlDb,
      sqlUsersTable: MOCK_SQL_TABLE,
      sqlHostConfigured: true,
      sqlUpsertChunkSize: 250,
    });

    assert.equal(peakConcurrentReads, 2, 'Auth and SQL reads must run concurrently');
    assert.equal(result.legacyUpdatedCount, 2);
    assert.equal(
      mockSql.stats().transactionCalls,
      1,
      'Legacy usr- updates must be grouped in a single transaction'
    );
    assert.equal(
      mockSql.stats().standaloneUpdateCalls,
      0,
      'Must not run standalone per-user SQL updates'
    );
    assert.equal(mockSql.stats().txUpdateCalls, 2);
    assert.equal(mockSql.stats().insertCalls, 3); // 250 + 250 + 10
    assert.deepEqual(mockSql.stats().insertBatchSizes, [250, 250, 10]);
  });
});
