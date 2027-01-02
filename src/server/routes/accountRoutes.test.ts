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
 *   - Verify GET /api/account/export compiles only uid-scoped and current-tenant/personal
 *     records and sets downloadable JSON headers with zero PII in server logs
 *   - Verify GET /api/account/deletion-preflight blocks solo paid plans and
 *     sole workspace admins while allowing canceled paid, multi-admin, and free solo users
 *   - Verify DELETE /api/account enforces auth_time <= 5 minutes (403 REAUTH_REQUIRED)
 *     and pre-flight blockers (409 ACTIVE_PAID_SUBSCRIPTION / SOLE_WORKSPACE_ADMIN)
 *   - Verify DELETE /api/account removes Firestore docs, decrements tenants/{tenantId}.currentUsers
 *     atomically (clamped at 0), reassigns shared multi-member tenant saved_projects and bookmarks
 *     to surviving members while deleting solo/personal records, removes watchlists/blobs/avatars,
 *     revokes tokens, and deletes Auth user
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
 *   - 2027-01-01: Added regression tests for multi-member tenant reassignment,
 *     solo tenant deletion, cross-tenant ownership resolution, and tenant-scoped
 *     account export filtering.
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
  RECENT_AUTH_WINDOW_SECONDS,
  type AccountRoutesDeps,
  type FirestoreDbLike,
  type FirestoreDocRefLike,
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

  type TaggedDocRef = FirestoreDocRefLike & { _col: string; _id: string };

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
        where(field: string, _op: '==', value: string) {
          return {
            async get() {
              const matched = Array.from(colMap.entries())
                .filter(([, data]) => data[field] === value)
                .map(([id, data]) => ({
                  id,
                  data: () => ({ ...data }),
                  ref: {
                    async delete() {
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
                  },
                }));
              return {
                empty: matched.length === 0,
                docs: matched,
              };
            },
          };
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

  return { db, store, deletedPaths };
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

  it('DELETE /api/account reassigns shared multi-member tenant saved_projects and bookmarks to a surviving admin while deleting personal records and watchlists', async () => {
    const { db, store, deletedPaths } = createFakeDb({
      users: {
        'uid-member': { email: 'member@example.com', tenantId: 'tenant-team', role: 'standard_user' },
        'uid-teammate': { email: 'teammate@example.com', tenantId: 'tenant-team', role: 'standard_user' },
        'uid-admin': { email: 'admin@example.com', tenantId: 'tenant-team', role: 'tenant_admin' },
      },
      tenants: {
        'tenant-team': { id: 'tenant-team', currentUsers: 3, maxUsers: 15 },
      },
      saved_projects: {
        'proj-shared': { ownerUid: 'uid-member', tenantId: 'tenant-team', name: 'Shared Team Project' },
        'proj-personal-no-tenant': { ownerUid: 'uid-member', name: 'Legacy Personal Project' },
        'proj-personal-uid-tenant': { ownerUid: 'uid-member', tenantId: 'uid-member', name: 'Personal Workspace Project' },
      },
      bookmarks: {
        'bm-shared': { ownerUid: 'uid-member', tenantId: 'tenant-team', label: 'Shared Erf 42' },
        'bm-personal': { ownerUid: 'uid-member', tenantId: 'uid-member', label: 'Personal Erf 7' },
      },
      watchlists: {
        'wl-1': { ownerUid: 'uid-member', tenantId: 'tenant-team', name: 'Personal Watchlist' },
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
      auth: { decodedToken: { uid: 'uid-member', auth_time: 1990 } },
    } as unknown as Request;
    const res = createMockRes();

    await createAccountDeleteHandler(deps)(req, res as unknown as Response);

    assert.strictEqual(res.statusCode, 200);
    const body = res.body as {
      deleted: boolean;
      summary: {
        savedProjectsDeleted: number;
        savedProjectsReassigned: number;
        bookmarksDeleted: number;
        bookmarksReassigned: number;
        watchlistsDeleted: number;
      };
    };
    assert.strictEqual(body.deleted, true);
    assert.strictEqual(body.summary.savedProjectsReassigned, 1);
    assert.strictEqual(body.summary.savedProjectsDeleted, 2);
    assert.strictEqual(body.summary.bookmarksReassigned, 1);
    assert.strictEqual(body.summary.bookmarksDeleted, 1);
    assert.strictEqual(body.summary.watchlistsDeleted, 1);

    // Shared tenant records are preserved and reassigned to surviving workspace admin
    assert.strictEqual(store.saved_projects.get('proj-shared')?.ownerUid, 'uid-admin');
    assert.strictEqual(store.bookmarks.get('bm-shared')?.ownerUid, 'uid-admin');
    assert.ok(!deletedPaths.includes('saved_projects/proj-shared'));
    assert.ok(!deletedPaths.includes('bookmarks/bm-shared'));

    // Personal records and watchlists are deleted
    assert.ok(deletedPaths.includes('saved_projects/proj-personal-no-tenant'));
    assert.ok(deletedPaths.includes('saved_projects/proj-personal-uid-tenant'));
    assert.ok(deletedPaths.includes('bookmarks/bm-personal'));
    assert.ok(deletedPaths.includes('watchlists/wl-1'));
  });

  it('DELETE /api/account falls back to the first surviving member when no surviving admin exists and resolves per-document tenantId', async () => {
    const { db, store, deletedPaths } = createFakeDb({
      users: {
        'uid-departing': { email: 'dep@example.com', tenantId: 'tenant-solo', role: 'standard_user' },
        'uid-former-peer': { email: 'peer@example.com', tenantId: 'tenant-former', role: 'standard_user' },
      },
      tenants: {
        'tenant-solo': { id: 'tenant-solo', currentUsers: 1, maxUsers: 5 },
        'tenant-former': { id: 'tenant-former', currentUsers: 2, maxUsers: 5 },
      },
      saved_projects: {
        'proj-solo': { ownerUid: 'uid-departing', tenantId: 'tenant-solo', name: 'Solo Tenant Project' },
        'proj-former': { ownerUid: 'uid-departing', tenantId: 'tenant-former', name: 'Former Org Project' },
      },
      bookmarks: {
        'bm-solo': { ownerUid: 'uid-departing', tenantId: 'tenant-solo', label: 'Solo Erf' },
        'bm-former': { ownerUid: 'uid-departing', tenantId: 'tenant-former', label: 'Former Org Erf' },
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
      auth: { decodedToken: { uid: 'uid-departing', auth_time: 1990 } },
    } as unknown as Request;
    const res = createMockRes();

    await createAccountDeleteHandler(deps)(req, res as unknown as Response);

    assert.strictEqual(res.statusCode, 200);
    const body = res.body as {
      summary: {
        savedProjectsDeleted: number;
        savedProjectsReassigned: number;
        bookmarksDeleted: number;
        bookmarksReassigned: number;
      };
    };
    assert.strictEqual(body.summary.savedProjectsDeleted, 1);
    assert.strictEqual(body.summary.savedProjectsReassigned, 1);
    assert.strictEqual(body.summary.bookmarksDeleted, 1);
    assert.strictEqual(body.summary.bookmarksReassigned, 1);

    // Solo tenant documents deleted
    assert.ok(deletedPaths.includes('saved_projects/proj-solo'));
    assert.ok(deletedPaths.includes('bookmarks/bm-solo'));

    // Former multi-member tenant documents reassigned to surviving non-admin peer
    assert.strictEqual(store.saved_projects.get('proj-former')?.ownerUid, 'uid-former-peer');
    assert.strictEqual(store.bookmarks.get('bm-former')?.ownerUid, 'uid-former-peer');
  });

  it('DELETE /api/account deletes saved_projects and bookmarks for a solo tenant with zero reassignments', async () => {
    const { db, deletedPaths } = createFakeDb({
      users: {
        'uid-solo': { email: 'solo@example.com', tenantId: 'tenant-solo', role: 'tenant_admin' },
      },
      tenants: {
        'tenant-solo': { id: 'tenant-solo', currentUsers: 1, maxUsers: 2 },
      },
      saved_projects: {
        'proj-1': { ownerUid: 'uid-solo', tenantId: 'tenant-solo', name: 'Solo Project' },
      },
      bookmarks: {
        'bm-1': { ownerUid: 'uid-solo', tenantId: 'tenant-solo', label: 'Solo Bookmark' },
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
    const res = createMockRes();

    await createAccountDeleteHandler(deps)(req, res as unknown as Response);

    assert.strictEqual(res.statusCode, 200);
    const body = res.body as {
      summary: {
        savedProjectsDeleted: number;
        savedProjectsReassigned: number;
        bookmarksDeleted: number;
        bookmarksReassigned: number;
      };
    };
    assert.strictEqual(body.summary.savedProjectsDeleted, 1);
    assert.strictEqual(body.summary.savedProjectsReassigned, 0);
    assert.strictEqual(body.summary.bookmarksDeleted, 1);
    assert.strictEqual(body.summary.bookmarksReassigned, 0);
    assert.ok(deletedPaths.includes('saved_projects/proj-1'));
    assert.ok(deletedPaths.includes('bookmarks/bm-1'));
  });

  it('GET /api/account/export scopes saved_projects and bookmarks to current tenant or personal records', async () => {
    const { db } = createFakeDb({
      users: {
        'uid-1': { email: 'alice@example.com', tenantId: 'tenant-current', role: 'standard_user' },
      },
      saved_projects: {
        'proj-current': { ownerUid: 'uid-1', tenantId: 'tenant-current', name: 'Current Tenant Project' },
        'proj-personal-none': { ownerUid: 'uid-1', name: 'Personal Project Without Tenant' },
        'proj-personal-uid': { ownerUid: 'uid-1', tenantId: 'uid-1', name: 'Personal Project UID Tenant' },
        'proj-former': { ownerUid: 'uid-1', tenantId: 'tenant-former', name: 'Former Tenant Confidential' },
      },
      bookmarks: {
        'bm-current': { ownerUid: 'uid-1', tenantId: 'tenant-current', label: 'Current Tenant Erf' },
        'bm-personal': { ownerUid: 'uid-1', tenantId: 'uid-1', label: 'Personal Erf' },
        'bm-former': { ownerUid: 'uid-1', tenantId: 'tenant-former', label: 'Former Tenant Erf' },
      },
    });

    const deps: AccountRoutesDeps = {
      getDb: () => db,
      getAdminAuth: () => null,
      listUserBlobs: async () => [],
      purgeUserBlobs: async () => ({ deletedCount: 0, configured: false }),
      purgeUserAvatars: async () => ({ deletedCount: 0, configured: false }),
    };

    const req = {
      auth: { decodedToken: { uid: 'uid-1', auth_time: 1000 } },
    } as unknown as Request;
    const res = createMockRes();

    await createAccountExportHandler(deps)(req, res as unknown as Response);

    assert.strictEqual(res.statusCode, 200);
    const parsed = JSON.parse(res.rawText!) as {
      savedProjects: Array<{ id: string }>;
      bookmarks: Array<{ id: string }>;
    };
    const projectIds = parsed.savedProjects.map((p) => p.id).sort();
    const bookmarkIds = parsed.bookmarks.map((b) => b.id).sort();
    assert.deepStrictEqual(projectIds, ['proj-current', 'proj-personal-none', 'proj-personal-uid']);
    assert.deepStrictEqual(bookmarkIds, ['bm-current', 'bm-personal']);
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
});
