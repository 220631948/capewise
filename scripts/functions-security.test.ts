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
 *   - 2026-12-11: Initial suite created for Cloud Functions & Firestore hardening.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  handleGisAgentRequest,
  type GisAgentDeps,
  type GisAgentResponse,
} from '../functions/src/gisAgent.js';
import { checkWatchlists, type WatchlistDbAdapter } from '../functions/src/watchlistAlerts.js';
import { mergeInviteCustomClaims } from '../functions/src/invite.js';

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
    {
      id: 'wl-solo',
      data: () => ({ ownerUid: 'user-solo', filters: { allotmentArea: 'Sea Point' } }),
    },
    // Missing /users/{ownerUid} doc — MUST fail closed for tenant-scoped property
    {
      id: 'wl-ghost',
      data: () => ({ ownerUid: 'user-missing', filters: { allotmentArea: 'Sea Point' } }),
    },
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
  assert.equal(
    userLookupCounts.get('user-a1'),
    1,
    'must cache /users/{ownerUid} lookups per invocation'
  );
});

test('watchlistAlerts preserves ownerUid watchlists for legacy/public erfs without property.tenantId', async () => {
  const committedBatches: Array<Array<Record<string, unknown>>> = [];
  const adapter: WatchlistDbAdapter = {
    getWatchlists: async () => [
      {
        id: 'wl-solo',
        data: () => ({ ownerUid: 'user-solo', filters: { allotmentArea: 'Claremont' } }),
      },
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
