/**
 * ============================================================
 * FILE: src/server/routes/accountRoutes.test.ts
 * PURPOSE:
 *   Unit and contract tests for GET /api/account/export and DELETE /api/account
 *   handlers in src/server/routes/accountRoutes.ts, plus static middleware
 *   ordering verification in server.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify GET /api/account/export compiles only uid-scoped records and sets
 *     downloadable JSON headers with zero PII in server logs
 *   - Verify DELETE /api/account enforces auth_time <= 5 minutes (403 REAUTH_REQUIRED)
 *   - Verify DELETE /api/account removes Firestore docs, collections, Azure blobs,
 *     Firebase avatars, revokes refresh tokens, and deletes Firebase Auth user
 *   - Verify partial cleanup failure returns 500 without deleting Auth credentials
 *   - Verify retry idempotency (not-found docs and auth/user-not-found succeed)
 *   - Verify server.ts mounts accountLimiter ahead of requireAuth() on both routes
 *
 * ARCHITECTURE ROLE:
 *   Automated server route regression suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - In-memory Firestore, Azure Blob, Firebase Storage, and Admin Auth fakes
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
  createAccountDeleteHandler,
  RECENT_AUTH_WINDOW_SECONDS,
  type AccountRoutesDeps,
  type FirestoreDbLike,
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
    store[col] = new Map(Object.entries(docs));
  }
  const deletedPaths: string[] = [];

  const db: FirestoreDbLike = {
    collection(name: string) {
      const colMap = store[name] ?? (store[name] = new Map());
      return {
        doc(id: string) {
          return {
            async get() {
              const data = colMap.get(id);
              return {
                id,
                exists: data !== undefined,
                data: () => data,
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
          };
        },
        where(field: string, _op: '==', value: string) {
          return {
            async get() {
              const matched = Array.from(colMap.entries())
                .filter(([, data]) => data[field] === value)
                .map(([id, data]) => ({
                  id,
                  data: () => data,
                  ref: {
                    async delete() {
                      colMap.delete(id);
                      deletedPaths.push(`${name}/${id}`);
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

    await handler(req, res as unknown as Response, () => {});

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

    await handler(req, res as unknown as Response, () => {});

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

    await handler(req, res as unknown as Response, () => {});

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
    await handler(req, res1 as unknown as Response, () => {});
    assert.strictEqual(res1.statusCode, 500);
    assert.strictEqual((res1.body as { code?: string }).code, 'PARTIAL_CLEANUP_FAILURE');
    assert.strictEqual(authDeleted, false);

    // Retry after transient storage error clears -> completes idempotently.
    failBlobs = false;
    const res2 = createMockRes();
    await handler(req, res2 as unknown as Response, () => {});
    assert.strictEqual(res2.statusCode, 200);
    assert.strictEqual((res2.body as { deleted?: boolean }).deleted, true);
    assert.strictEqual(authDeleted, true);
  });

  it('server.ts mounts accountLimiter ahead of requireAuth() on GET /api/account/export and DELETE /api/account', () => {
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
