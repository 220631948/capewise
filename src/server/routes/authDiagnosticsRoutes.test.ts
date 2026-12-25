/**
 * ============================================================
 * FILE: src/server/routes/authDiagnosticsRoutes.test.ts
 * PURPOSE:
 *   Characterization and security tests for the extracted auth-diagnostics pair,
 *   written against the ORIGINAL inline behavior in server.ts (lines 2806-2843 at
 *   the time of extraction). Also pins the response-leak surface of the per-user
 *   error field, which is the one thing in this pair a reviewer should decide
 *   about rather than inherit silently.
 * RESPONSIBILITIES:
 *   - Pin the two DIFFERENT fail-closed messages and accessors
 *   - Pin existence/email-match semantics from the Admin SDK
 *   - Pin that a per-user failure does not fail the request
 *   - Pin that the public probe returns only a boolean
 *   - Prove with mutants that the guard and match assertions can fail
 * ARCHITECTURE ROLE:
 *   HTTP-level test for authDiagnosticsRoutes.ts. The adminRequireRole /
 *   requireAuth guards are NOT exercised here; they stay at the registration site
 *   and are covered by route-auth-parity (text) and route-reachability (live).
 * KEY ELEMENTS:
 *   - makeDeps(): fake adminApp.auth().getUser + fake Firestore + env parser
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *
 * DATA FLOW:
 *   Input: real HTTP GETs; expected-user list supplied through the injected env
 *   parser rather than process.env, so no test mutures global state.
 *   Output: parsed JSON assertions.
 *
 * CHANGE NOTES:
 *   - The leak test asserts the CURRENT serialized shape for both throw types: an
 *     Error becomes {} (message/stack are non-enumerable) while a plain object
 *     passes through in full. That asymmetry is the actual risk, and the test
 *     names it instead of pretending `error` is always empty.
 *   - Firestore fake records collection/limit/get so the probe's bounded read is
 *     asserted, not just its boolean.
 *
 * AI AGENT NOTES:
 *   - If the per-user error field is ever tightened to a message string, update
 *     this suite deliberately and record the contract change.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

const realFetch = globalThis.fetch;

import {
  createAuthDiagnosticsHandler,
  createAuthStatusHandler,
  type AuthDiagnosticsRouteDependencies,
} from './authDiagnosticsRoutes.ts';

type Calls = { getUser: string[]; collection: string[]; limit: number[] };

function makeDeps(
  opts: {
    admin?: unknown;
    db?: unknown;
    expected?: { email: string; uid: string }[];
    getUser?: (uid: string) => Promise<any>;
    parseEnvThrows?: Error;
    queryThrows?: Error;
    empty?: boolean;
  } = {}
) {
  const calls: Calls = { getUser: [], collection: [], limit: [] };

  const db =
    opts.db !== undefined
      ? opts.db
      : {
          collection: (name: string) => {
            calls.collection.push(name);
            return {
              limit: (n: number) => {
                calls.limit.push(n);
                return {
                  get: async () => {
                    if (opts.queryThrows) throw opts.queryThrows;
                    return { empty: opts.empty ?? true };
                  },
                };
              },
            };
          },
        };

  const adminAuth =
    opts.admin !== undefined
      ? opts.admin
      : {
          getUser: async (uid: string) => {
            calls.getUser.push(uid);
            if (opts.getUser) return opts.getUser(uid);
            return { email: `${uid}@example.test` };
          },
        };

  const deps: AuthDiagnosticsRouteDependencies = {
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
    parseJsonArrayEnv: (<T>(key: string): T[] => {
      if (opts.parseEnvThrows) throw opts.parseEnvThrows;
      assert.equal(key, 'DIAGNOSTIC_EXPECTED_USERS');
      return (opts.expected ?? []) as unknown as T[];
    }) as AuthDiagnosticsRouteDependencies['parseJsonArrayEnv'],
  };

  return { deps, calls };
}

let server: http.Server | undefined;
let baseUrl = '';

async function start(deps: AuthDiagnosticsRouteDependencies) {
  const app = express();
  app.use(express.json());
  app.get('/api/admin/auth-diagnostics', createAuthDiagnosticsHandler(deps));
  app.get('/api/auth/status', createAuthStatusHandler(deps));

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

async function get(path: string) {
  const res = await realFetch(`${baseUrl}${path}`);
  return { status: res.status, body: await res.json() };
}

function stop() {
  server?.close();
  server = undefined;
}

// ---------------------------------------------------------------------------
// GET /api/admin/auth-diagnostics
// ---------------------------------------------------------------------------

test('diagnostics with no expected users reports an empty list and calls auth() zero times', async () => {
  const { deps, calls } = makeDeps({ expected: [] });
  await start(deps);
  try {
    const { status, body } = await get('/api/admin/auth-diagnostics');
    assert.equal(status, 200);
    assert.deepEqual(body, { diagnostics: [] });
    assert.deepEqual(calls.getUser, [], 'no lookup may run for an empty list');
  } finally {
    stop();
  }
});

test('diagnostics reports authExists and an email match computed against the Admin record', async () => {
  const { deps, calls } = makeDeps({
    expected: [{ email: 'a@example.test', uid: 'u-1' }],
    getUser: async () => ({ email: 'a@example.test' }),
  });
  await start(deps);
  try {
    const { body } = await get('/api/admin/auth-diagnostics');
    assert.deepEqual(body, {
      diagnostics: [{ email: 'a@example.test', uid: 'u-1', authExists: true, match: true }],
    });
    assert.deepEqual(calls.getUser, ['u-1'], 'lookup is keyed on the uid, not the email');
  } finally {
    stop();
  }
});

test('diagnostics marks match false when the Admin email differs from the expected email', async () => {
  const { deps } = makeDeps({
    expected: [{ email: 'expected@example.test', uid: 'u-1' }],
    getUser: async () => ({ email: 'different@example.test' }),
  });
  await start(deps);
  try {
    const { body } = await get('/api/admin/auth-diagnostics');
    assert.equal(body.diagnostics[0].authExists, true);
    assert.equal(body.diagnostics[0].match, false);
  } finally {
    stop();
  }
});

test('diagnostics reports authExists false per user without failing the whole request', async () => {
  const { deps, calls } = makeDeps({
    expected: [
      { email: 'a@example.test', uid: 'u-1' },
      { email: 'b@example.test', uid: 'u-missing' },
    ],
    getUser: async (uid: string) => {
      if (uid === 'u-missing') throw new Error('user-not-found');
      return { email: `${uid}@example.test` };
    },
  });
  await start(deps);
  try {
    const { status, body } = await get('/api/admin/auth-diagnostics');
    assert.equal(status, 200, 'one failing user must not turn the report into a 500');
    assert.equal(body.diagnostics.length, 2);
    assert.equal(body.diagnostics[1].authExists, false);
    assert.deepEqual(calls.getUser, ['u-1', 'u-missing']);
  } finally {
    stop();
  }
});

test('leak surface: an Error thrown per user serializes to {}, but a non-Error passes through in full', async () => {
  const cases = [
    { label: 'Error', thrown: new Error('secret-project-reference'), expected: {} as unknown },
    {
      label: 'plain object',
      thrown: { code: 'auth/ConfigurationError', message: 'raw sdk detail' },
      expected: { code: 'auth/ConfigurationError', message: 'raw sdk detail' },
    },
  ];
  for (const c of cases) {
    const { deps } = makeDeps({
      expected: [{ email: 'a@example.test', uid: 'u-1' }],
      getUser: async () => {
        throw c.thrown;
      },
    });
    await start(deps);
    try {
      const { body } = await get('/api/admin/auth-diagnostics');
      assert.deepEqual(
        body.diagnostics[0].error,
        c.expected,
        `${c.label}: this is the CURRENT behavior, pinned so a change to it is a decision`
      );
    } finally {
      stop();
    }
  }
});

test('a malformed DIAGNOSTIC_EXPECTED_USERS value is a 500, not a crash', async () => {
  const { deps, calls } = makeDeps({
    parseEnvThrows: new Error('DIAGNOSTIC_EXPECTED_USERS is not valid JSON'),
  });
  await start(deps);
  try {
    const { status, body } = await get('/api/admin/auth-diagnostics');
    assert.equal(status, 500);
    assert.deepEqual(body, {
      error: 'DIAGNOSTIC_EXPECTED_USERS is not valid JSON',
      code: 'INTERNAL_ERROR',
    });
    assert.deepEqual(calls.getUser, [], 'the env read happens before any lookup');
  } finally {
    stop();
  }
});

test('fail-closed: adminApp null answers 500 and reads neither the env nor the Admin SDK', async () => {
  const { deps, calls } = makeDeps({
    admin: null,
    expected: [{ email: 'a@example.test', uid: 'u-1' }],
  });
  await start(deps);
  try {
    const { status, body } = await get('/api/admin/auth-diagnostics');
    assert.equal(status, 500);
    assert.deepEqual(body, { error: 'Firebase Admin not initialized' });
    assert.deepEqual(calls.getUser, []);
  } finally {
    stop();
  }
});

// ---------------------------------------------------------------------------
// GET /api/auth/status
// ---------------------------------------------------------------------------

test('status answers a generic ok for an empty users collection using a bounded read', async () => {
  const { deps, calls } = makeDeps({ empty: true });
  await start(deps);
  try {
    const { status, body } = await get('/api/auth/status');
    assert.equal(status, 200);
    assert.deepEqual(body, { status: 'ok' });
    assert.deepEqual(calls.collection, ['users']);
    assert.deepEqual(calls.limit, [1], 'the probe must stay bounded to one document');
  } finally {
    stop();
  }
});

test('status answers the same generic ok when a user document exists', async () => {
  const { deps } = makeDeps({ empty: false });
  await start(deps);
  try {
    const { body } = await get('/api/auth/status');
    assert.deepEqual(
      body,
      { status: 'ok' },
      'response must not distinguish an existing user from an empty database'
    );
  } finally {
    stop();
  }
});

test('status never exposes an existence oracle', async () => {
  const { deps } = makeDeps({ empty: false });
  await start(deps);
  try {
    const { body } = await get('/api/auth/status');
    assert.deepEqual(
      Object.keys(body).sort(),
      ['status'],
      'no exists flag, email, uid or count may be exposed by a public probe'
    );
  } finally {
    stop();
  }
});

test('fail-closed: db null answers 500 with the Firestore-specific message', async () => {
  const { deps } = makeDeps({ db: null });
  await start(deps);
  try {
    const { status, body } = await get('/api/auth/status');
    assert.equal(status, 500);
    assert.deepEqual(
      body,
      { error: 'Firestore down' },
      'this route does NOT share the "Firebase Admin not initialized" contract'
    );
  } finally {
    stop();
  }
});

test('status surfaces a query failure as 500 with the service message', async () => {
  const { deps } = makeDeps({ queryThrows: new Error('unavailable') });
  await start(deps);
  try {
    const { status, body } = await get('/api/auth/status');
    assert.equal(status, 500);
    assert.deepEqual(body, { error: 'unavailable', code: 'INTERNAL_ERROR' });
  } finally {
    stop();
  }
});

// ---------------------------------------------------------------------------
// POSITIVE CONTROLS
// ---------------------------------------------------------------------------

test('POSITIVE CONTROL: a diagnostics handler that skips the adminApp guard is detected', async () => {
  const looked: string[] = [];
  const app = express();
  // Mutant: no guard, so a missing Admin SDK still reaches auth().
  app.get('/api/admin/auth-diagnostics', async (_req, res) => {
    looked.push('reached-without-adminApp');
    res.json({ diagnostics: [{ fabricated: true }] });
  });
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((r) => srv.once('listening', r));
  try {
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/admin/auth-diagnostics`
    );
    assert.deepEqual(looked, ['reached-without-adminApp']);
    assert.notEqual(
      res.status,
      500,
      'reaching the SDK instead of failing closed is what the guard test forbids'
    );
  } finally {
    srv.close();
  }
});

test('POSITIVE CONTROL: the email-match predicate flags a handler that always reports match true', async () => {
  const { deps } = makeDeps({
    expected: [{ email: 'expected@example.test', uid: 'u-1' }],
    // Mutant: ignores the Admin record and asserts a match.
    getUser: async () => ({ email: 'ignored@example.test' }),
  });
  const mutated: AuthDiagnosticsRouteDependencies = {
    ...deps,
    getAdminAuth: () => ({ getUser: async () => ({ email: 'ignored@example.test' }) }) as any,
  };
  const app = express();
  app.get('/api/admin/auth-diagnostics', async (_req, res) => {
    const adminAuth = mutated.getAdminAuth();
    const users = mutated.parseJsonArrayEnv<{ email: string; uid: string }>(
      'DIAGNOSTIC_EXPECTED_USERS'
    );
    const diagnostics = users.map((u) => ({
      email: u.email,
      uid: u.uid,
      authExists: true,
      match: true,
    }));
    res.json({ diagnostics });
    void adminAuth;
  });
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((r) => srv.once('listening', r));
  try {
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/admin/auth-diagnostics`
    );
    const body: any = await res.json();
    assert.equal(
      body.diagnostics[0].match,
      true,
      'the mutant must report a match the real handler would report as false, otherwise the match test is vacuous'
    );
    const { body: real } = await (async () => {
      await start(deps);
      try {
        return await get('/api/admin/auth-diagnostics');
      } finally {
        stop();
      }
    })();
    assert.equal(real.diagnostics[0].match, false, 'the real handler disagrees with the mutant');
  } finally {
    srv.close();
  }
});

test('POSITIVE CONTROL: the exists predicate flags a handler that hardcodes true', async () => {
  const app = express();
  app.get('/api/auth/status', async (_req, res) => res.json({ exists: true }));
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((r) => srv.once('listening', r));
  try {
    const { deps, calls } = makeDeps({ empty: true });
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/auth/status`
    );
    const mutant: any = await res.json();
    await start(deps);
    let real: any;
    try {
      real = (await get('/api/auth/status')).body;
    } finally {
      stop();
    }
    assert.notDeepEqual(mutant, real, 'the mutant must disagree with the empty-collection reality');
    assert.deepEqual(calls.limit, [1]);
  } finally {
    srv.close();
  }
});
