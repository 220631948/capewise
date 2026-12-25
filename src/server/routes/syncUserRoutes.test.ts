/**
 * ============================================================
 * FILE: src/server/routes/syncUserRoutes.test.ts
 * PURPOSE:
 *   Characterization and security tests for the extracted sync-user handler,
 *   written against the ORIGINAL inline behavior in server.ts (POST
 *   /api/db/sync-user at line 5425 at the time of extraction) so the splice is
 *   proven behavior-preserving rather than plausible.
 * RESPONSIBILITIES:
 *   - Pin that identity reaches syncUser only from the verified token
 *   - Pin the email -> '' fallback
 *   - Pin fail-closed 500 with no service call
 *   - Pin the response envelope and both error-contract paths
 *   - Prove with mutants that the identity and guard assertions can fail
 * ARCHITECTURE ROLE:
 *   HTTP-level test for syncUserRoutes.ts, mirroring propertyLeadsRoutes.test.ts.
 * KEY ELEMENTS:
 *   - makeDeps / start / post helpers
 *   - identityRegression() predicate used by both the controls and their
 *     no-false-alarm case
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *
 * DATA FLOW:
 *   Input: real HTTP requests on an ephemeral port against a stub guard that fills
 *   req.auth from test headers.
 *   Output: status/body assertions plus recorded syncUser arguments.
 *
 * CHANGE NOTES:
 *   - realFetch is captured before anything can stub fetch, so the suite cannot
 *     intercept itself.
 *   - The db fixture uses `!== undefined`, not `??`, so an explicit `db: null`
 *     stays null and genuinely exercises the fail-closed branch.
 *   - A bodyless POST asserts 200 here. That is the opposite of the
 *     property-leads POST, which throws before its try because it destructures
 *     req.body — the two routes differ in the original, and both are pinned in
 *     their own suites rather than "unified".
 *
 * AI AGENT NOTES:
 *   - The stub guard is not requireAuth; server.ts keeps that inline and
 *     scripts/route-reachability.test.ts asserts the live 401.
 *   - Do not weaken a positive control to make it pass.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

const realFetch = globalThis.fetch;

import { createSyncUserHandler, type SyncUserRouteDependencies } from './syncUserRoutes.ts';

type Calls = { syncUser: unknown[][] };

function makeDeps(opts: { admin?: unknown; db?: unknown; syncUser?: (...a: any[]) => any } = {}) {
  const calls: Calls = { syncUser: [] };
  const db = opts.db !== undefined ? opts.db : { fake: 'firestore' };

  const deps: SyncUserRouteDependencies = {
    getDb: () => db,
    getAdminApp: () =>
      opts.admin === undefined ? ({ name: 'test', options: {} } as any) : (opts.admin as any),
    syncUser: (async (uid: any, email: any, d: any) => {
      calls.syncUser.push([uid, email]);
      return opts.syncUser ? opts.syncUser(uid, email, d) : { uid, email, synced: true };
    }) as SyncUserRouteDependencies['syncUser'],
  };

  return { deps, calls };
}

let server: http.Server | undefined;
let baseUrl = '';

async function start(
  deps: SyncUserRouteDependencies,
  caller: { uid: string; email?: string | null }
) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    // One uid resolution used for both fields, so the fixture cannot hand the
    // handler a header-derived uid paired with a default-derived email.
    const uid = req.header('X-Test-Uid') || caller.uid;
    // `null` means "the verified token carries no email" (i.e. the property is
    // absent). `undefined` cannot express that here because it is also "derive a
    // default", which is exactly the conflation that made the first run fail.
    const email = caller.email === null ? undefined : (caller.email ?? `${uid}@example.test`);
    req.auth = { decodedToken: { uid, email } };
    next();
  });
  app.post('/api/db/sync-user', createSyncUserHandler(deps));

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

function post(body?: unknown, headers: Record<string, string> = {}) {
  return realFetch(`${baseUrl}/api/db/sync-user`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? JSON.stringify({}) : JSON.stringify(body),
  });
}

function stop() {
  server?.close();
  server = undefined;
}

/**
 * The predicate the identity tests rely on: exactly the verified token uid and
 * email must reach the service. Controls apply it to broken handlers and assert it
 * reports a regression; one control applies it to the correct handler and asserts
 * it does NOT — otherwise the controls could pass for the wrong reason.
 */
function identityRegression(args: any[], expectedUid: string, expectedEmail: string): boolean {
  try {
    assert.deepEqual(args, [expectedUid, expectedEmail]);
    return false;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// identity
// ---------------------------------------------------------------------------

test('POST syncs the verified token uid and email', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100' });
  try {
    const res = await post({});
    assert.equal(res.status, 200);
    assert.deepEqual(calls.syncUser, [['u-100', 'u-100@example.test']]);
  } finally {
    stop();
  }
});

test('POST ignores a body-supplied uid and email entirely', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100' });
  try {
    const res = await post({ uid: 'victim-uid', email: 'victim@evil.test' });
    assert.equal(res.status, 200);
    assert.deepEqual(
      calls.syncUser,
      [['u-100', 'u-100@example.test']],
      'no body value may reach the service'
    );
  } finally {
    stop();
  }
});

test('POST uses the header-resolved token uid', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100' });
  try {
    await post({}, { 'X-Test-Uid': 'u-777' });
    assert.deepEqual(calls.syncUser, [['u-777', 'u-777@example.test']]);
  } finally {
    stop();
  }
});

test('POST sends an empty string, not undefined, when the token has no email', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', email: null });
  try {
    const res = await post({});
    assert.equal(res.status, 200);
    assert.equal(calls.syncUser[0][1], '');
    assert.notEqual(
      calls.syncUser[0][1],
      undefined,
      'the original coerced a missing email to an empty string'
    );
  } finally {
    stop();
  }
});

// ---------------------------------------------------------------------------
// response contract
// ---------------------------------------------------------------------------

test('POST returns the success envelope with the synced record', async () => {
  const { deps } = makeDeps({ syncUser: async (uid: string) => ({ uid, rows: 2 }) });
  await start(deps, { uid: 'u-100' });
  try {
    const body: any = await (await post({})).json();
    assert.deepEqual(body, { success: true, user: { uid: 'u-100', rows: 2 } });
  } finally {
    stop();
  }
});

test('POST surfaces a service failure as 500 with the service message', async () => {
  const { deps } = makeDeps({
    syncUser: async () => {
      throw new Error('cloud sql down');
    },
  });
  await start(deps, { uid: 'u-100' });
  try {
    const res = await post({});
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'cloud sql down', code: 'INTERNAL_ERROR' });
  } finally {
    stop();
  }
});

test('POST falls back to the documented safe message when the error has none', async () => {
  const { deps } = makeDeps({
    syncUser: async () => {
      throw {};
    },
  });
  await start(deps, { uid: 'u-100' });
  try {
    const res = await post({});
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'Failed to sync user.', code: 'INTERNAL_ERROR' });
  } finally {
    stop();
  }
});

test('POST with no body at all succeeds (this route never reads req.body)', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100' });
  try {
    const res = await realFetch(`${baseUrl}/api/db/sync-user`, { method: 'POST' });
    assert.equal(
      res.status,
      200,
      'unlike property-leads, there is no req.body destructure to throw'
    );
    assert.equal(calls.syncUser.length, 1);
  } finally {
    stop();
  }
});

// ---------------------------------------------------------------------------
// fail-closed guard
// ---------------------------------------------------------------------------

for (const [name, fixture] of [
  ['adminApp null', { admin: null }],
  ['adminApp false', { admin: false }],
  ['db null', { db: null }],
] as const) {
  test(`fail-closed: ${name} answers 500 and syncUser must not be called`, async () => {
    const { deps, calls } = makeDeps(fixture as any);
    await start(deps, { uid: 'u-100' });
    try {
      const res = await post({});
      assert.equal(res.status, 500);
      assert.deepEqual(await res.json(), { error: 'Firebase Admin not initialized' });
      assert.deepEqual(calls.syncUser, [], 'no dual-store write may run when the guard fails');
    } finally {
      stop();
    }
  });
}

// ---------------------------------------------------------------------------
// POSITIVE CONTROLS
// ---------------------------------------------------------------------------

test('POSITIVE CONTROL: the identity predicate flags a handler that trusts the body', async () => {
  const seen: any[] = [];
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.auth = { decodedToken: { uid: 'u-100', email: 'u-100@example.test' } };
    next();
  });
  // Mutant: takes the target identity from the request body — the exact
  // self-escalation class the migration brief names for the Firebase Function.
  app.post('/api/db/sync-user', async (req: any, res) => {
    seen.push([
      req.body?.uid ?? req.auth.decodedToken.uid,
      req.body?.email ?? req.auth.decodedToken.email,
    ]);
    res.json({ success: true, user: {} });
  });
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((r) => srv.once('listening', r));
  try {
    await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/db/sync-user`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ uid: 'victim-uid', email: 'victim@evil.test' }),
      }
    );
    assert.equal(
      identityRegression(seen, 'u-100', 'u-100@example.test'),
      true,
      'the mutant must actually sync the body-supplied identity, or the real test proves nothing'
    );
  } finally {
    srv.close();
  }
});

test('POSITIVE CONTROL: the identity predicate still passes the correct handler', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100' });
  try {
    await post({ uid: 'victim-uid' });
    assert.equal(
      identityRegression(calls.syncUser[0] as any[], 'u-100', 'u-100@example.test'),
      false,
      'the predicate must not flag the real handler'
    );
  } finally {
    stop();
  }
});

test('POSITIVE CONTROL: a handler that skips the admin/db guard is detected', async () => {
  const reached: any[] = [];
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.auth = { decodedToken: { uid: 'u-100', email: 'e' } };
    next();
  });
  // Mutant: same route, no guard, so a null db reaches the dual-store write.
  app.post('/api/db/sync-user', async (req: any, res) => {
    reached.push(req.auth.decodedToken.uid);
    res.json({ success: true, user: {} });
  });
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((r) => srv.once('listening', r));
  try {
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/db/sync-user`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }
    );
    assert.equal(reached.length, 1, 'the mutant must actually reach the write with a null db');
    assert.notEqual(
      res.status,
      500,
      'reaching the write instead of failing closed is what the guard tests forbid'
    );
  } finally {
    srv.close();
  }
});
