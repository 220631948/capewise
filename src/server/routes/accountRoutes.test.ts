/**
 * ============================================================
 * FILE: src/server/routes/accountRoutes.test.ts
 * PURPOSE:
 *   Unit and contract tests for GET /api/account/export,
 *   GET /api/account/deletion-preflight, and DELETE /api/account
 *   handlers in src/server/routes/accountRoutes.ts, plus static middleware
 *   ordering verification in server.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify GET /api/account/export compiles only uid-scoped records and sets
 *     downloadable JSON headers with zero PII in server logs
 *   - Verify GET /api/account/deletion-preflight blocks solo paid plans and
 *     sole workspace admins while allowing canceled paid, multi-admin, and free solo users
 *   - Verify DELETE /api/account enforces auth_time <= 5 minutes (403 REAUTH_REQUIRED)
 *     and pre-flight blockers (409 ACTIVE_PAID_SUBSCRIPTION / SOLE_WORKSPACE_ADMIN)
 *   - Verify DELETE /api/account removes Firestore docs, decrements tenants/{tenantId}.currentUsers
 *     atomically (clamped at 0), removes collections/blobs/avatars, revokes tokens, and deletes Auth user
 *   - Verify partial cleanup failure returns 500 without deleting Auth credentials
 *     and retry idempotency does not decrement currentUsers twice
 *   - Verify server.ts mounts accountLimiter ahead of requireAuth() on all account routes
 *
 * ARCHITECTURE ROLE:
 *   Automated server route regression suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - In-memory Firestore (with runTransaction), Azure Blob, Firebase Storage, and Admin Auth fakes
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ./accountRoutes
 *
 * DATA FLOW:
 *   Input: Mock Express req/res with verified req.auth.decodedToken
 *   Output: HTTP status, headers, JSON bodies, and side-effect assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Updated createFakeDb with select(), limit(), and batch(), and added
 *     regression tests for concurrent cleanup overlap, >500-doc WriteBatch pagination,
 *     deterministic partial-failure ordering, and bounded storage concurrency pools.
 *   - 2026-12-31: Added deletion pre-flight, HTTP 409 blocker enforcement, and
 *     transactional tenant currentUsers decrement regression tests.
 *   - 2026-12-30: Created test suite for POPIA export and self-serve account deletion.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  createAccountExportHandler,
  createAccountDeletionPreflightHandler,
  createAccountDeleteHandler,
  runBoundedAsyncPool,
  FIRESTORE_DELETE_BATCH_SIZE,
  RECENT_AUTH_WINDOW_SECONDS,
  STORAGE_DELETE_CONCURRENCY,
  type AccountRoutesDeps,
  type FirestoreDbLike,
  type FirestoreDocRefLike,
  type FirestoreQueryLike,
} from './accountRoutes';

interface MockResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
  rawText: string | null;
  status: (code: number) => MockResponse;
  json: (payload: unknown) => MockResponse;
  send: (payload: string) => MockResponse;
  setHeader: (name: string, value: string) => void;
}

function createMockRes(): MockResponse {
  const res: MockResponse = {
    statusCode: 200,
    headers: {},
    body: null,
    rawText: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    send(payload: string) {
      this.rawText = payload;
      return this;
    },
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
    },
  };
  return res;
}

function createFakeDb(seed: Record<string, Record<string, Record<string, unknown>>>) {
  const store: Record<string, Map<string, Record<string, unknown>>> = {};
  for (const [col, docs] of Object.entries(seed)) {
    const map = new Map<string, Record<string, unknown>>();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, { ...data });
    }
    store[col] = map;
  }
  const deletedPaths: string[] = [];
  const batchCommits: Array<{ size: number; paths: string[] }> = [];
  const queryCalls: Array<{ collection: string; selectedFields: string[] | null; limit: number | null }> = [];
  let directQueryRefDeletes = 0;

  type TaggedDocRef = FirestoreDocRefLike & { _col: string; _id: string };
  type QueryDocRef = { _col: string; _id: string; delete: () => Promise<unknown> };

  const db: FirestoreDbLike = {
    collection(name: string) {
      const colMap = store[name] ?? (store[name] = new Map());
      return {
        doc(id: string): TaggedDocRef {
          return {
            _col: name,
            _id: id,
            async get() {
              const data = colMap.get(id);
              return {
                id,
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
            },
            async delete() {
              if (!colMap.has(id)) {
                const err = new Error('NOT_FOUND') as Error & { code?: string };
                err.code = 'not-found';
                throw err;
              }
              colMap.delete(id);
              deletedPaths.push(`${name}/${id}`);
            },
            async update(updates: Record<string, unknown>) {
              const existing = colMap.get(id);
              if (!existing) {
                const err = new Error('NOT_FOUND') as Error & { code?: string };
                err.code = 'not-found';
                throw err;
              }
              colMap.set(id, { ...existing, ...updates });
            },
          };
        },
        where(field: string, _op: '==', value: string): FirestoreQueryLike {
          const buildQuery = (selectedFields: string[] | null, limitCount: number | null): FirestoreQueryLike => ({
            select(...fields: string[]) {
              return buildQuery(fields, limitCount);
            },
            limit(n: number) {
              return buildQuery(selectedFields, n);
            },
            async get() {
              queryCalls.push({ collection: name, selectedFields, limit: limitCount });
              const filtered = Array.from(colMap.entries()).filter(([, data]) => data[field] === value);
              const sliced = limitCount !== null ? filtered.slice(0, limitCount) : filtered;
              const matched = sliced.map(([id, data]) => {
                const ref: QueryDocRef = {
                  _col: name,
                  _id: id,
                  async delete() {
                    directQueryRefDeletes += 1;
                    colMap.delete(id);
                    deletedPaths.push(`${name}/${id}`);
                  },
                };
                return {
                  id,
                  data: () => (selectedFields && selectedFields.length === 0 ? {} : { ...data }),
                  ref,
                };
              });
              return {
                empty: matched.length === 0,
                docs: matched,
              };
            },
          });
          return buildQuery(null, null);
        },
      };
    },
    batch() {
      const pendingDeletes: QueryDocRef[] = [];
      return {
        delete(ref: { delete: () => Promise<unknown> }) {
          pendingDeletes.push(ref as QueryDocRef);
        },
        async commit() {
          const paths: string[] = [];
          for (const ref of pendingDeletes) {
            const colMap = store[ref._col];
            if (colMap?.has(ref._id)) {
              colMap.delete(ref._id);
              const docPath = `${ref._col}/${ref._id}`;
              deletedPaths.push(docPath);
              paths.push(docPath);
            }
          }
          batchCommits.push({ size: pendingDeletes.length, paths });
        },
      };
    },
    async runTransaction<T>(
      updateFunction: (tx: {
        get: (ref: FirestoreDocRefLike) => Promise<{ id: string; exists: boolean; data: () => Record<string, unknown> | undefined }>;
        delete: (ref: FirestoreDocRefLike) => void;
        update: (ref: FirestoreDocRefLike, data: Record<string, unknown>) => void;
      }) => Promise<T>,
    ): Promise<T> {
      const pendingOps: Array<() => void> = [];
      const tx = {
        async get(ref: FirestoreDocRefLike) {
          return ref.get();
        },
        delete(ref: FirestoreDocRefLike) {
          const tagged = ref as TaggedDocRef;
          pendingOps.push(() => {
            const colMap = store[tagged._col];
            if (colMap?.has(tagged._id)) {
              colMap.delete(tagged._id);
              deletedPaths.push(`${tagged._col}/${tagged._id}`);
            }
          });
        },
        update(ref: FirestoreDocRefLike, updates: Record<string, unknown>) {
          const tagged = ref as TaggedDocRef;
          pendingOps.push(() => {
            const colMap = store[tagged._col];
            const existing = colMap?.get(tagged._id);
            if (colMap && existing) {
              colMap.set(tagged._id, { ...existing, ...updates });
            }
          });
        },
      };
      const result = await updateFunction(tx);
      for (const op of pendingOps) {
        op();
      }
      return result;
    },
  };

  return {
    db,
    store,
    deletedPaths,
    batchCommits,
    queryCalls,
    getDirectQueryRefDeletes: () => directQueryRefDeletes,
  };
}

describe('Account POPIA Export & Self-Serve Deletion APIs', () => {
  it('GET /api/account/export compiles only the signed-in user records with no PII in logs', async () => {
    const { db } = createFakeDb({
      users: {
        'uid-1': { email: 'alice@example.com', displayName: 'Alice' },
        'uid-2': { email: 'bob@example.com', displayName: 'Bob' },
      },
      user_profiles: {
        'uid-1': { fullName: 'Alice', defaultZoom: 14 },
        'uid-2': { fullName: 'Bob', defaultZoom: 12 },
      },
      layer_preferences: {
        'uid-1': { ownerUid: 'uid-1', defaultViews: ['parcels'] },
      },
      saved_projects: {
        'proj-1': { ownerUid: 'uid-1', name: 'Sea Point Study' },
        'proj-2': { ownerUid: 'uid-2', name: 'Other User Project' },
      },
      bookmarks: {
        'bm-1': { ownerUid: 'uid-1', label: 'Erf 1029' },
        'bm-2': { ownerUid: 'uid-2', label: 'Erf 9999' },
      },
      watchlists: {
        'wl-1': { ownerUid: 'uid-1', name: 'Atlantic Seaboard' },
      },
      support_tickets: {
        'tkt-1': { uid: 'uid-1', category: 'general', message: 'Help with zoning' },
        'tkt-2': { uid: 'uid-2', category: 'general', message: 'Other ticket' },
      },
    });

    const logLines: string[] = [];
    const deps: AccountRoutesDeps = {
      getDb: () => db,
      getAdminAuth: () => null,
      listUserBlobs: async (uid) => [
        {
          name: `users/${uid}/import.geojson`,
          sizeBytes: 2048,
          contentType: 'application/geo+json',
          lastModified: '2026-12-30T10:00:00.000Z',
        },
      ],
      purgeUserBlobs: async () => ({ deletedCount: 0, configured: false }),
      purgeUserAvatars: async () => ({ deletedCount: 0, configured: false }),
      logger: {
        log: (...args: unknown[]) => logLines.push(args.map(String).join(' ')),
        warn: (...args: unknown[]) => logLines.push(args.map(String).join(' ')),
        error: (...args: unknown[]) => logLines.push(args.map(String).join(' ')),
      },
    };

    const handler = createAccountExportHandler(deps);
    const req = {
      auth: { decodedToken: { uid: 'uid-1', auth_time: 1000 } },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response);

    assert.strictEqual(res.statusCode, 200);
    assert.match(res.headers['content-type'] || '', /application\/json/);
    assert.match(res.headers['content-disposition'] || '', /attachment; filename="capewise-data-export-/);
    assert.strictEqual(res.headers['cache-control'], 'no-store');
    assert.ok(res.rawText, 'Export must send JSON text');

    const parsed = JSON.parse(res.rawText!);
    assert.strictEqual(parsed.uid, 'uid-1');
    assert.strictEqual(parsed.account.email, 'alice@example.com');
    assert.strictEqual(parsed.profile.fullName, 'Alice');
    assert.strictEqual(parsed.savedProjects.length, 1);
    assert.strictEqual(parsed.savedProjects[0].id, 'proj-1');
    assert.strictEqual(parsed.bookmarks.length, 1);
    assert.strictEqual(parsed.bookmarks[0].id, 'bm-1');
    assert.strictEqual(parsed.watchlists.length, 1);
    assert.strictEqual(parsed.supportTickets.length, 1);
    assert.strictEqual(parsed.uploadedFiles.length, 1);
    assert.strictEqual(parsed.uploadedFiles[0].name, 'users/uid-1/import.geojson');

    // PII discipline: never log email or payload contents
    const combinedLogs = logLines.join('\n');
    assert.ok(!combinedLogs.includes('alice@example.com'), 'Logs must not include personal email');
    assert.ok(!combinedLogs.includes('Sea Point Study'), 'Logs must not include exported payload');
  });

  it('DELETE /api/account rejects stale auth_time (> 5 minutes) with 403 REAUTH_REQUIRED', async () => {
    const { db } = createFakeDb({
      users: { 'uid-1': { email: 'alice@example.com' } },
    });
    let deleteUserCalled = false;
    const handler = createAccountDeleteHandler({
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {},
        deleteUser: async () => {
          deleteUserCalled = true;
        },
      }),
      listUserBlobs: async () => [],
      purgeUserBlobs: async () => ({ deletedCount: 0, configured: false }),
      purgeUserAvatars: async () => ({ deletedCount: 0, configured: false }),
      nowSeconds: () => 2000,
    });

    const req = {
      auth: { decodedToken: { uid: 'uid-1', auth_time: 2000 - RECENT_AUTH_WINDOW_SECONDS - 10 } },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response);

    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual((res.body as { code?: string }).code, 'REAUTH_REQUIRED');
    assert.strictEqual(deleteUserCalled, false);
  });

  it('DELETE /api/account removes Firestore, Azure blobs, avatars, revokes tokens, and deletes Auth user', async () => {
    const { db, store, deletedPaths } = createFakeDb({
      users: { 'uid-1': { email: 'alice@example.com' }, 'uid-2': { email: 'bob@example.com' } },
      user_profiles: { 'uid-1': { fullName: 'Alice' } },
      layer_preferences: { 'uid-1': { ownerUid: 'uid-1' } },
      saved_projects: { 'proj-1': { ownerUid: 'uid-1' }, 'proj-2': { ownerUid: 'uid-2' } },
      bookmarks: { 'bm-1': { ownerUid: 'uid-1' } },
      watchlists: { 'wl-1': { ownerUid: 'uid-1' } },
    });

    const authCalls: string[] = [];
    const handler = createAccountDeleteHandler({
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async (uid) => {
          authCalls.push(`revoke:${uid}`);
        },
        deleteUser: async (uid) => {
          authCalls.push(`delete:${uid}`);
        },
      }),
      listUserBlobs: async () => [],
      purgeUserBlobs: async (uid) => {
        assert.strictEqual(uid, 'uid-1');
        return { deletedCount: 2, configured: true };
      },
      purgeUserAvatars: async (uid) => {
        assert.strictEqual(uid, 'uid-1');
        return { deletedCount: 1, configured: true };
      },
      nowSeconds: () => 2000,
    });

    const req = {
      auth: { decodedToken: { uid: 'uid-1', auth_time: 1950 } },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual((res.body as { deleted?: boolean }).deleted, true);
    assert.ok(deletedPaths.includes('users/uid-1'));
    assert.ok(deletedPaths.includes('user_profiles/uid-1'));
    assert.ok(deletedPaths.includes('layer_preferences/uid-1'));
    assert.ok(deletedPaths.includes('saved_projects/proj-1'));
    assert.ok(deletedPaths.includes('bookmarks/bm-1'));
    assert.ok(deletedPaths.includes('watchlists/wl-1'));
    // Other user's data must remain untouched
    assert.ok(store.users.has('uid-2'));
    assert.ok(store.saved_projects.has('proj-2'));
    assert.deepStrictEqual(authCalls, ['revoke:uid-1', 'delete:uid-1']);
  });

  it('DELETE /api/account does not delete Auth on partial storage failure and succeeds idempotently on retry', async () => {
    const { db } = createFakeDb({
      users: { 'uid-1': { email: 'alice@example.com' } },
      user_profiles: { 'uid-1': { fullName: 'Alice' } },
      layer_preferences: { 'uid-1': { ownerUid: 'uid-1' } },
    });

    let failBlobs = true;
    let authDeleted = false;

    const handler = createAccountDeleteHandler({
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {},
        deleteUser: async () => {
          if (authDeleted) {
            const err = new Error('not found') as Error & { code?: string };
            err.code = 'auth/user-not-found';
            throw err;
          }
          authDeleted = true;
        },
      }),
      listUserBlobs: async () => [],
      purgeUserBlobs: async () => {
        if (failBlobs) throw new Error('Transient Azure timeout');
        return { deletedCount: 1, configured: true };
      },
      purgeUserAvatars: async () => ({ deletedCount: 0, configured: false }),
      nowSeconds: () => 2000,
    });

    const req = {
      auth: { decodedToken: { uid: 'uid-1', auth_time: 1990 } },
    } as unknown as Request;

    // First attempt fails transiently on Azure Blob purge -> Auth must NOT be deleted yet.
    const res1 = createMockRes();
    await handler(req, res1 as unknown as Response);
    assert.strictEqual(res1.statusCode, 500);
    assert.strictEqual((res1.body as { code?: string }).code, 'PARTIAL_CLEANUP_FAILURE');
    assert.strictEqual(authDeleted, false);

    // Retry after transient storage error clears -> completes idempotently.
    failBlobs = false;
    const res2 = createMockRes();
    await handler(req, res2 as unknown as Response);
    assert.strictEqual(res2.statusCode, 200);
    assert.strictEqual((res2.body as { deleted?: boolean }).deleted, true);
    assert.strictEqual(authDeleted, true);
  });

  it('blocks solo user on an active paid plan in preflight and returns 409 ACTIVE_PAID_SUBSCRIPTION on DELETE', async () => {
    const { db, store, deletedPaths } = createFakeDb({
      users: {
        'uid-solo': { email: 'solo@example.com', tenantId: 'tenant-paid', role: 'tenant_admin' },
      },
      tenants: {
        'tenant-paid': { id: 'tenant-paid', currentUsers: 1, maxUsers: 50 },
      },
      subscriptions: {
        'tenant-paid': {
          tenantId: 'tenant-paid',
          planId: 'enterprise',
          status: 'active',
          billingCycle: 'annual',
          cancelAtPeriodEnd: false,
          gatewaySubscriptionToken: 'pf-secret-token-123',
        },
      },
    });

    const logLines: string[] = [];
    let authDeleted = false;
    const deps: AccountRoutesDeps = {
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {},
        deleteUser: async () => {
          authDeleted = true;
        },
      }),
      listUserBlobs: async () => [],
      purgeUserBlobs: async () => ({ deletedCount: 0, configured: true }),
      purgeUserAvatars: async () => ({ deletedCount: 0, configured: true }),
      nowSeconds: () => 2000,
      logger: {
        log: (...args: unknown[]) => logLines.push(args.map(String).join(' ')),
        warn: (...args: unknown[]) => logLines.push(args.map(String).join(' ')),
        error: (...args: unknown[]) => logLines.push(args.map(String).join(' ')),
      },
    };

    const req = {
      auth: { decodedToken: { uid: 'uid-solo', auth_time: 1990 } },
    } as unknown as Request;

    const preflightRes = createMockRes();
    await createAccountDeletionPreflightHandler(deps)(req, preflightRes as unknown as Response);
    assert.strictEqual(preflightRes.statusCode, 200);
    assert.strictEqual(preflightRes.headers['cache-control'], 'no-store');
    const preflightBody = preflightRes.body as {
      canDelete: boolean;
      blockers: Array<{ code: string; planId?: string; planName?: string; remediationPath: string }>;
    };
    assert.strictEqual(preflightBody.canDelete, false);
    assert.strictEqual(preflightBody.blockers.length, 1);
    assert.strictEqual(preflightBody.blockers[0].code, 'ACTIVE_PAID_SUBSCRIPTION');
    assert.strictEqual(preflightBody.blockers[0].planId, 'enterprise');
    assert.strictEqual(preflightBody.blockers[0].planName, 'Enterprise');
    assert.strictEqual(preflightBody.blockers[0].remediationPath, '/app/services/billing');

    const deleteRes = createMockRes();
    await createAccountDeleteHandler(deps)(req, deleteRes as unknown as Response);
    assert.strictEqual(deleteRes.statusCode, 409);
    const deleteBody = deleteRes.body as {
      code: string;
      canDelete: boolean;
      blockers: Array<{ code: string; remediationPath: string }>;
    };
    assert.strictEqual(deleteBody.code, 'ACTIVE_PAID_SUBSCRIPTION');
    assert.strictEqual(deleteBody.canDelete, false);
    assert.strictEqual(deleteBody.blockers[0].remediationPath, '/app/services/billing');

    // Nothing was deleted or decremented
    assert.deepStrictEqual(deletedPaths, []);
    assert.strictEqual(authDeleted, false);
    assert.ok(store.users.has('uid-solo'));
    assert.strictEqual(store.tenants.get('tenant-paid')?.currentUsers, 1);

    // PII & token discipline in logs
    const combinedLogs = logLines.join('\n');
    assert.ok(!combinedLogs.includes('solo@example.com'));
    assert.ok(!combinedLogs.includes('pf-secret-token-123'));
  });

  it('unblocks solo paid user after cancelAtPeriodEnd=true or status=canceled and allows deletion', async () => {
    for (const subState of [
      { planId: 'pro', status: 'active', cancelAtPeriodEnd: true },
      { planId: 'team', status: 'canceled', cancelAtPeriodEnd: false },
    ]) {
      const { db, store } = createFakeDb({
        users: {
          'uid-solo': { email: 'solo@example.com', tenantId: 'tenant-1', role: 'tenant_admin' },
        },
        tenants: {
          'tenant-1': { id: 'tenant-1', currentUsers: 1, maxUsers: 5 },
        },
        subscriptions: {
          'tenant-1': { tenantId: 'tenant-1', ...subState },
        },
      });

      const deps: AccountRoutesDeps = {
        getDb: () => db,
        getAdminAuth: () => ({
          revokeRefreshTokens: async () => {},
          deleteUser: async () => {},
        }),
        listUserBlobs: async () => [],
        purgeUserBlobs: async () => ({ deletedCount: 0, configured: false }),
        purgeUserAvatars: async () => ({ deletedCount: 0, configured: false }),
        nowSeconds: () => 2000,
      };
      const req = {
        auth: { decodedToken: { uid: 'uid-solo', auth_time: 1990 } },
      } as unknown as Request;

      const preflightRes = createMockRes();
      await createAccountDeletionPreflightHandler(deps)(req, preflightRes as unknown as Response);
      assert.strictEqual(preflightRes.statusCode, 200);
      assert.strictEqual((preflightRes.body as { canDelete: boolean }).canDelete, true);
      assert.deepStrictEqual((preflightRes.body as { blockers: unknown[] }).blockers, []);

      const deleteRes = createMockRes();
      await createAccountDeleteHandler(deps)(req, deleteRes as unknown as Response);
      assert.strictEqual(deleteRes.statusCode, 200);
      assert.strictEqual((deleteRes.body as { deleted: boolean }).deleted, true);
      assert.strictEqual(store.tenants.get('tenant-1')?.currentUsers, 0);
    }
  });

  it('blocks sole tenant_admin or owner in a multi-member workspace with 409 SOLE_WORKSPACE_ADMIN', async () => {
    for (const adminRole of ['tenant_admin', 'owner'] as const) {
      const { db, store, deletedPaths } = createFakeDb({
        users: {
          'uid-admin': { email: 'admin@example.com', tenantId: 'tenant-team', role: adminRole },
          'uid-member': { email: 'member@example.com', tenantId: 'tenant-team', role: 'standard_user' },
        },
        tenants: {
          'tenant-team': { id: 'tenant-team', currentUsers: 2, maxUsers: 15 },
        },
        subscriptions: {
          'tenant-team': { tenantId: 'tenant-team', planId: 'team', status: 'active', cancelAtPeriodEnd: false },
        },
      });

      let authDeleted = false;
      const deps: AccountRoutesDeps = {
        getDb: () => db,
        getAdminAuth: () => ({
          revokeRefreshTokens: async () => {},
          deleteUser: async () => {
            authDeleted = true;
          },
        }),
        listUserBlobs: async () => [],
        purgeUserBlobs: async () => ({ deletedCount: 0, configured: false }),
        purgeUserAvatars: async () => ({ deletedCount: 0, configured: false }),
        nowSeconds: () => 2000,
      };
      const req = {
        auth: { decodedToken: { uid: 'uid-admin', auth_time: 1990 } },
      } as unknown as Request;

      const preflightRes = createMockRes();
      await createAccountDeletionPreflightHandler(deps)(req, preflightRes as unknown as Response);
      assert.strictEqual(preflightRes.statusCode, 200);
      const preflightBody = preflightRes.body as {
        canDelete: boolean;
        blockers: Array<{ code: string; remediationPath: string }>;
      };
      assert.strictEqual(preflightBody.canDelete, false);
      assert.strictEqual(preflightBody.blockers.length, 1);
      assert.strictEqual(preflightBody.blockers[0].code, 'SOLE_WORKSPACE_ADMIN');
      assert.strictEqual(preflightBody.blockers[0].remediationPath, '/app/team');

      const deleteRes = createMockRes();
      await createAccountDeleteHandler(deps)(req, deleteRes as unknown as Response);
      assert.strictEqual(deleteRes.statusCode, 409);
      assert.strictEqual((deleteRes.body as { code: string }).code, 'SOLE_WORKSPACE_ADMIN');
      assert.deepStrictEqual(deletedPaths, []);
      assert.strictEqual(authDeleted, false);
      assert.strictEqual(store.tenants.get('tenant-team')?.currentUsers, 2);
    }
  });

  it('allows admin deletion in multi-admin workspace and decrements currentUsers atomically', async () => {
    const { db, store } = createFakeDb({
      users: {
        'uid-admin-1': { email: 'admin1@example.com', tenantId: 'tenant-team', role: 'tenant_admin' },
        'uid-admin-2': { email: 'admin2@example.com', tenantId: 'tenant-team', role: 'owner' },
        'uid-member': { email: 'member@example.com', tenantId: 'tenant-team', role: 'standard_user' },
      },
      tenants: {
        'tenant-team': { id: 'tenant-team', currentUsers: 3, maxUsers: 15 },
      },
      subscriptions: {
        'tenant-team': { tenantId: 'tenant-team', planId: 'team', status: 'active', cancelAtPeriodEnd: false },
      },
    });

    const deps: AccountRoutesDeps = {
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {},
        deleteUser: async () => {},
      }),
      listUserBlobs: async () => [],
      purgeUserBlobs: async () => ({ deletedCount: 0, configured: false }),
      purgeUserAvatars: async () => ({ deletedCount: 0, configured: false }),
      nowSeconds: () => 2000,
    };
    const req = {
      auth: { decodedToken: { uid: 'uid-admin-1', auth_time: 1990 } },
    } as unknown as Request;

    const preflightRes = createMockRes();
    await createAccountDeletionPreflightHandler(deps)(req, preflightRes as unknown as Response);
    assert.strictEqual(preflightRes.statusCode, 200);
    assert.strictEqual((preflightRes.body as { canDelete: boolean }).canDelete, true);

    const deleteRes = createMockRes();
    await createAccountDeleteHandler(deps)(req, deleteRes as unknown as Response);
    assert.strictEqual(deleteRes.statusCode, 200);
    assert.strictEqual(store.tenants.get('tenant-team')?.currentUsers, 2);
    assert.strictEqual(store.users.has('uid-admin-1'), false);
    assert.strictEqual(store.users.has('uid-admin-2'), true);
  });

  it('allows free solo user deletion and clamps tenants.currentUsers at 0', async () => {
    const { db, store } = createFakeDb({
      users: {
        'uid-free': { email: 'free@example.com', tenantId: 'tenant-free', role: 'tenant_admin' },
      },
      tenants: {
        'tenant-free': { id: 'tenant-free', currentUsers: 0, maxUsers: 2 },
      },
      subscriptions: {
        'tenant-free': { tenantId: 'tenant-free', planId: 'free', status: 'active' },
      },
    });

    const deps: AccountRoutesDeps = {
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {},
        deleteUser: async () => {},
      }),
      listUserBlobs: async () => [],
      purgeUserBlobs: async () => ({ deletedCount: 0, configured: false }),
      purgeUserAvatars: async () => ({ deletedCount: 0, configured: false }),
      nowSeconds: () => 2000,
    };
    const req = {
      auth: { decodedToken: { uid: 'uid-free', auth_time: 1990 } },
    } as unknown as Request;

    const preflightRes = createMockRes();
    await createAccountDeletionPreflightHandler(deps)(req, preflightRes as unknown as Response);
    assert.strictEqual(preflightRes.statusCode, 200);
    assert.strictEqual((preflightRes.body as { canDelete: boolean }).canDelete, true);

    const deleteRes = createMockRes();
    await createAccountDeleteHandler(deps)(req, deleteRes as unknown as Response);
    assert.strictEqual(deleteRes.statusCode, 200);
    assert.strictEqual(store.tenants.get('tenant-free')?.currentUsers, 0);
  });

  it('does not decrement tenants.currentUsers twice when retrying after partial storage failure', async () => {
    const { db, store } = createFakeDb({
      users: {
        'uid-member': { email: 'member@example.com', tenantId: 'tenant-team', role: 'standard_user' },
        'uid-admin': { email: 'admin@example.com', tenantId: 'tenant-team', role: 'tenant_admin' },
      },
      tenants: {
        'tenant-team': { id: 'tenant-team', currentUsers: 3, maxUsers: 15 },
      },
    });

    let failBlobs = true;
    const deps: AccountRoutesDeps = {
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {},
        deleteUser: async () => {},
      }),
      listUserBlobs: async () => [],
      purgeUserBlobs: async () => {
        if (failBlobs) throw new Error('Transient blob error');
        return { deletedCount: 1, configured: true };
      },
      purgeUserAvatars: async () => ({ deletedCount: 0, configured: false }),
      nowSeconds: () => 2000,
    };
    const req = {
      auth: { decodedToken: { uid: 'uid-member', auth_time: 1990 } },
    } as unknown as Request;

    const res1 = createMockRes();
    await createAccountDeleteHandler(deps)(req, res1 as unknown as Response);
    assert.strictEqual(res1.statusCode, 500);
    assert.strictEqual(store.tenants.get('tenant-team')?.currentUsers, 2);

    failBlobs = false;
    const res2 = createMockRes();
    await createAccountDeleteHandler(deps)(req, res2 as unknown as Response);
    assert.strictEqual(res2.statusCode, 200);
    assert.strictEqual(store.tenants.get('tenant-team')?.currentUsers, 2);
  });

  it('server.ts mounts accountLimiter ahead of requireAuth() on all /api/account routes', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    const exportMatch = /app\.get\(\s*['"]\/api\/account\/export['"]([\s\S]*?)\);/.exec(serverSrc);
    assert.ok(exportMatch, 'GET /api/account/export must be registered in server.ts');
    const exportChain = exportMatch[1];
    assert.ok(exportChain.includes('accountLimiter'), 'GET /api/account/export must mount accountLimiter');
    assert.ok(exportChain.includes('requireAuth('), 'GET /api/account/export must mount requireAuth()');
    assert.ok(
      exportChain.indexOf('accountLimiter') < exportChain.indexOf('requireAuth('),
      'accountLimiter must be mounted ahead of requireAuth() on GET /api/account/export',
    );

    const preflightMatch = /app\.get\(\s*['"]\/api\/account\/deletion-preflight['"]([\s\S]*?)\);/.exec(serverSrc);
    assert.ok(preflightMatch, 'GET /api/account/deletion-preflight must be registered in server.ts');
    const preflightChain = preflightMatch[1];
    assert.ok(preflightChain.includes('accountLimiter'), 'GET /api/account/deletion-preflight must mount accountLimiter');
    assert.ok(preflightChain.includes('requireAuth('), 'GET /api/account/deletion-preflight must mount requireAuth()');
    assert.ok(
      preflightChain.indexOf('accountLimiter') < preflightChain.indexOf('requireAuth('),
      'accountLimiter must be mounted ahead of requireAuth() on GET /api/account/deletion-preflight',
    );

    const deleteMatch = /app\.delete\(\s*['"]\/api\/account['"]([\s\S]*?)\);/.exec(serverSrc);
    assert.ok(deleteMatch, 'DELETE /api/account must be registered in server.ts');
    const deleteChain = deleteMatch[1];
    assert.ok(deleteChain.includes('accountLimiter'), 'DELETE /api/account must mount accountLimiter');
    assert.ok(deleteChain.includes('requireAuth('), 'DELETE /api/account must mount requireAuth()');
    assert.ok(
      deleteChain.indexOf('accountLimiter') < deleteChain.indexOf('requireAuth('),
      'accountLimiter must be mounted ahead of requireAuth() on DELETE /api/account',
    );
  });

  it('DELETE /api/account runs independent cleanup units concurrently and uses WriteBatch instead of per-doc deletes', async () => {
    const { db: baseDb, batchCommits, queryCalls, getDirectQueryRefDeletes } = createFakeDb({
      users: { 'uid-1': { email: 'alice@example.com' } },
      user_profiles: { 'uid-1': { fullName: 'Alice' } },
      layer_preferences: { 'uid-1': { ownerUid: 'uid-1' } },
      saved_projects: {
        'proj-1': { ownerUid: 'uid-1' },
        'proj-2': { ownerUid: 'uid-1' },
      },
      bookmarks: { 'bm-1': { ownerUid: 'uid-1' } },
      watchlists: { 'wl-1': { ownerUid: 'uid-1' } },
    });

    let activeUnits = 0;
    let maxConcurrentUnits = 0;
    const trackAsync = async <T>(fn: () => Promise<T>): Promise<T> => {
      activeUnits += 1;
      maxConcurrentUnits = Math.max(maxConcurrentUnits, activeUnits);
      await new Promise((resolve) => setTimeout(resolve, 15));
      try {
        return await fn();
      } finally {
        activeUnits -= 1;
      }
    };

    const instrumentedDb: FirestoreDbLike = {
      collection(name: string) {
        const col = baseDb.collection(name);
        return {
          doc(id: string) {
            const ref = col.doc(id);
            return {
              get: () => ref.get(),
              delete: () => trackAsync(() => ref.delete()),
              update: ref.update ? (data) => ref.update!(data) : undefined,
            };
          },
          where(field: string, op: '==', value: string): FirestoreQueryLike {
            const wrapQuery = (q: FirestoreQueryLike): FirestoreQueryLike => ({
              select: (...fields: string[]) => wrapQuery(q.select(...fields)),
              limit: (n: number) => wrapQuery(q.limit(n)),
              get: () => trackAsync(() => q.get()),
            });
            return wrapQuery(col.where(field, op, value));
          },
        };
      },
      batch: () => baseDb.batch(),
      runTransaction: (fn) => trackAsync(() => baseDb.runTransaction(fn)),
    };

    const handler = createAccountDeleteHandler({
      getDb: () => instrumentedDb,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {},
        deleteUser: async () => {},
      }),
      listUserBlobs: async () => [],
      purgeUserBlobs: () => trackAsync(async () => ({ deletedCount: 3, configured: true })),
      purgeUserAvatars: () => trackAsync(async () => ({ deletedCount: 2, configured: true })),
      nowSeconds: () => 2000,
    });

    const req = {
      auth: { decodedToken: { uid: 'uid-1', auth_time: 1990 } },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response);

    assert.strictEqual(res.statusCode, 200);
    assert.ok(maxConcurrentUnits >= 4, `Expected independent cleanup units to overlap in flight, got maxConcurrent=${maxConcurrentUnits}`);
    assert.strictEqual(getDirectQueryRefDeletes(), 0, 'Must not call docSnap.ref.delete() directly in a per-doc loop');
    assert.strictEqual(batchCommits.length, 3, 'Expected one WriteBatch commit per non-empty owned collection');

    const ownedQueries = queryCalls.filter((q) => ['saved_projects', 'bookmarks', 'watchlists'].includes(q.collection));
    assert.strictEqual(ownedQueries.length, 3);
    for (const q of ownedQueries) {
      assert.deepStrictEqual(q.selectedFields, [], 'Owned collection purge must use fieldless .select()');
      assert.strictEqual(q.limit, FIRESTORE_DELETE_BATCH_SIZE, 'Owned collection purge must cap page size at 500');
    }
  });

  it('DELETE /api/account paginates WriteBatch deletion across multiple 500-doc batches when >500 owned docs exist', async () => {
    const savedProjects: Record<string, Record<string, unknown>> = {};
    for (let i = 0; i < 1250; i += 1) {
      savedProjects[`proj-${i}`] = { ownerUid: 'uid-1', name: `Project ${i}` };
    }
    savedProjects['other-user-proj'] = { ownerUid: 'uid-2', name: 'Other User' };

    const { db, store, batchCommits, getDirectQueryRefDeletes } = createFakeDb({
      users: { 'uid-1': { email: 'power@example.com' } },
      saved_projects: savedProjects,
    });

    const handler = createAccountDeleteHandler({
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {},
        deleteUser: async () => {},
      }),
      listUserBlobs: async () => [],
      purgeUserBlobs: async () => ({ deletedCount: 0, configured: false }),
      purgeUserAvatars: async () => ({ deletedCount: 0, configured: false }),
      nowSeconds: () => 2000,
    });

    const req = {
      auth: { decodedToken: { uid: 'uid-1', auth_time: 1990 } },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response);

    assert.strictEqual(res.statusCode, 200);
    const body = res.body as { summary: { savedProjectsDeleted: number } };
    assert.strictEqual(body.summary.savedProjectsDeleted, 1250);
    assert.strictEqual(getDirectQueryRefDeletes(), 0);
    assert.deepStrictEqual(
      batchCommits.map((b) => b.size),
      [500, 500, 250],
      'Expected 1,250 documents to be deleted in chunks of 500, 500, and 250',
    );
    assert.strictEqual(store.saved_projects.size, 1);
    assert.ok(store.saved_projects.has('other-user-proj'), 'Other user records must remain intact');
  });

  it('DELETE /api/account collects failedSteps in deterministic order across concurrent rejections and skips Auth deletion', async () => {
    const { db: baseDb } = createFakeDb({
      users: { 'uid-1': { email: 'alice@example.com' } },
      user_profiles: { 'uid-1': { fullName: 'Alice' } },
      layer_preferences: { 'uid-1': { ownerUid: 'uid-1' } },
      bookmarks: { 'bm-1': { ownerUid: 'uid-1' } },
    });

    const failingDb: FirestoreDbLike = {
      collection(name: string) {
        const col = baseDb.collection(name);
        return {
          doc(id: string) {
            const ref = col.doc(id);
            return {
              get: () => ref.get(),
              delete: async () => {
                if (name === 'user_profiles') {
                  await new Promise((resolve) => setTimeout(resolve, 20));
                  throw new Error('user_profiles unavailable');
                }
                return ref.delete();
              },
              update: ref.update,
            };
          },
          where(field: string, op: '==', value: string): FirestoreQueryLike {
            const wrap = (q: FirestoreQueryLike): FirestoreQueryLike => ({
              select: (...fields: string[]) => wrap(q.select(...fields)),
              limit: (n: number) => wrap(q.limit(n)),
              get: async () => {
                if (name === 'bookmarks') {
                  await new Promise((resolve) => setTimeout(resolve, 5));
                  throw new Error('bookmarks query failed');
                }
                return q.get();
              },
            });
            return wrap(col.where(field, op, value));
          },
        };
      },
      batch: () => baseDb.batch(),
      runTransaction: (fn) => baseDb.runTransaction(fn),
    };

    let authDeleteCalled = false;
    const handler = createAccountDeleteHandler({
      getDb: () => failingDb,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {},
        deleteUser: async () => {
          authDeleteCalled = true;
        },
      }),
      listUserBlobs: async () => [],
      purgeUserBlobs: async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        throw new Error('azure failed');
      },
      purgeUserAvatars: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        throw new Error('avatars failed');
      },
      nowSeconds: () => 2000,
    });

    const req = {
      auth: { decodedToken: { uid: 'uid-1', auth_time: 1990 } },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response);

    assert.strictEqual(res.statusCode, 500);
    const body = res.body as { code: string; failedSteps: string[] };
    assert.strictEqual(body.code, 'PARTIAL_CLEANUP_FAILURE');
    assert.deepStrictEqual(body.failedSteps, [
      'firestore:user_profiles',
      'firestore:bookmarks',
      'storage:azure_blobs',
      'storage:firebase_avatars',
    ]);
    assert.strictEqual(authDeleteCalled, false, 'Firebase Auth user must not be deleted on partial cleanup failure');
  });

  it('runBoundedAsyncPool bounds in-flight deletions to STORAGE_DELETE_CONCURRENCY and propagates failures', async () => {
    async function* asyncBlobGenerator(count: number) {
      for (let i = 0; i < count; i += 1) {
        yield `blob-${i}`;
      }
    }

    let inFlight = 0;
    let maxInFlight = 0;
    const results = await runBoundedAsyncPool(
      asyncBlobGenerator(35),
      async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return 1;
      },
      STORAGE_DELETE_CONCURRENCY,
    );

    assert.strictEqual(results.length, 35);
    assert.strictEqual(STORAGE_DELETE_CONCURRENCY, 10);
    assert.ok(maxInFlight > 1, `Expected concurrent execution, got maxInFlight=${maxInFlight}`);
    assert.ok(maxInFlight <= STORAGE_DELETE_CONCURRENCY, `Expected maxInFlight <= 10, got ${maxInFlight}`);

    // Verify per-item failure propagation on Iterable input
    await assert.rejects(
      () =>
        runBoundedAsyncPool(
          ['a', 'b', 'c', 'd'],
          async (item) => {
            await new Promise((resolve) => setTimeout(resolve, 2));
            if (item === 'c') throw new Error('storage delete failed');
            return 1;
          },
          2,
        ),
      /storage delete failed/,
    );
  });
});
