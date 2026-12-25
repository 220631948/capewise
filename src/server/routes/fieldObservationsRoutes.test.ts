/**
 * ============================================================
 * FILE: src/server/routes/fieldObservationsRoutes.test.ts
 * PURPOSE:
 *   Characterization tests for the /api/db/field-observations/:propertyId handlers,
 *   written against a real HTTP server before the registration moved out of
 *   server.ts, so the extraction has something to be measured against.
 *
 * RESPONSIBILITIES:
 *   - Pin the read-side tenancy scope the handler forwards to the db operation
 *   - Pin the fail-closed Firebase Admin / Firestore guard on both verbs
 *   - Pin the create payload defaults, coordinate stringification, and both
 *     success and error response envelopes
 *   - Prove these assertions can actually fail (positive controls)
 *
 * ARCHITECTURE ROLE:
 *   Test surface for src/server/routes/fieldObservationsRoutes.ts. Runs fully
 *   offline: a fake Firestore plus stubbed service functions; no Firebase Admin,
 *   no Postgres, no network.
 *
 * KEY ELEMENTS:
 *   - makeFixture / start helpers build deps and mount an ephemeral Express app
 *   - tenancy-scope assertions (the security-critical behavior)
 *   - positive-control tests against deliberately mutant handlers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express, node:http
 *   - ./fieldObservationsRoutes.ts
 *
 * DATA FLOW:
 *   Input: HTTP requests with test headers standing in for the verified token.
 *   Output: status/body assertions plus the arguments recorded on the stubs.
 *
 * CHANGE NOTES:
 *   - realFetch is captured at module load. The tests stub nothing globally, but
 *     any future fetch stubbing must not intercept these client calls or every
 *     assertion below would pass without reaching the server.
 *   - The production requireAuth guard is NOT mounted here; a stub writes
 *     req.auth from test headers. server.ts keeps requireAuth inline at these
 *     same registration sites, and scripts/route-auth-parity.test.ts does not
 *     list this family, so the tenancy assertions below are the only executable
 *     protection this route has.
 *   - Positive controls matter here: an assertion like "scope.uid is the caller"
 *     is worthless unless a handler that hardcodes it is shown to fail the same
 *     assertion.
 *
 * AI AGENT NOTES:
 *   - Do not relax the coordinate tests: lat/lng pass through `lat ? ... :
 *     undefined`, so 0 and '' are dropped. That asymmetry is the documented
 *     current behavior, not a bug to fix from a test.
 *   - If you add a body-supplied identity field to the handler, the injection
 *     tests must fail; make them fail rather than editing the expectation.
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { RequestHandler } from 'express';
import http from 'node:http';
import {
  createListFieldObservationsHandler,
  createSaveFieldObservationHandler,
  type FieldObservationsRouteDependencies,
} from './fieldObservationsRoutes.ts';

const realFetch = globalThis.fetch;

type Calls = Record<string, unknown[]>;

function makeCalls(): Calls {
  return { getFieldObservations: [], saveFieldObservation: [] };
}

interface FixtureOpts {
  db?: unknown;
  admin?: unknown;
  getFieldObservations?: (id: string, db: unknown, scope: unknown) => Promise<unknown>;
  saveFieldObservation?: (id: string, payload: unknown, db: unknown) => Promise<unknown>;
}

function makeFixture(opts: FixtureOpts = {}) {
  const calls = makeCalls();

  // `!== undefined`, not `??`: an explicit `db: null` must stay null so the
  // fail-closed branch is genuinely exercised rather than silently replaced.
  const db: any = opts.db !== undefined ? opts.db : { collection: () => ({}) };

  const deps: FieldObservationsRouteDependencies = {
    getDb: () => db,
    getAdminApp: () =>
      opts.admin === undefined ? ({ name: 'test', options: {} } as any) : (opts.admin as any),
    getFieldObservations: (async (id: any, _d: any, scope: any) => {
      calls.getFieldObservations.push([id, scope]);
      return opts.getFieldObservations
        ? opts.getFieldObservations(id, _d, scope)
        : [{ id: 'obs-1', propertyId: id }];
    }) as FieldObservationsRouteDependencies['getFieldObservations'],
    saveFieldObservation: (async (id: any, payload: any, _d: any) => {
      calls.saveFieldObservation.push([id, payload]);
      return opts.saveFieldObservation
        ? opts.saveFieldObservation(id, payload, _d)
        : { id: 'obs-saved', ...payload };
    }) as FieldObservationsRouteDependencies['saveFieldObservation'],
  };

  return { deps, calls };
}

let server: http.Server | undefined;
let baseUrl = '';

/**
 * Mount the two routes with a stub guard that writes req.auth from test headers,
 * standing in for the verified token server.ts's requireAuth() would resolve.
 */
async function start(
  deps: FieldObservationsRouteDependencies,
  caller: { uid: string; isSuperAdmin: boolean },
  handlers: { list: RequestHandler; save: RequestHandler } = {
    list: createListFieldObservationsHandler(deps),
    save: createSaveFieldObservationHandler(deps),
  }
) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.auth = {
      decodedToken: {
        uid: req.header('X-Test-Uid') || caller.uid,
        ...(req.header('X-Test-NoEmail') === '1' ? {} : { email: `${caller.uid}@example.test` }),
      },
      identity: {
        uid: req.header('X-Test-Uid') || caller.uid,
        tenantId: 'tenant-a',
        isSuperAdmin: req.header('X-Test-Super') === '1' ? true : caller.isSuperAdmin,
      },
    };
    next();
  });
  app.get('/api/db/field-observations/:propertyId', handlers.list);
  app.post('/api/db/field-observations/:propertyId', handlers.save);

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

afterEach(() => {
  server?.close();
  server = undefined;
});

function get(path: string, headers: Record<string, string> = {}) {
  return realFetch(`${baseUrl}${path}`, { headers });
}
function post(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return realFetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? JSON.stringify({}) : JSON.stringify(body),
  });
}
/** POST with no content-type and no body at all — exercises the bodyless path. */
function postEmpty(path: string) {
  return realFetch(`${baseUrl}${path}`, { method: 'POST' });
}

function recordedScope(calls: Calls) {
  const entry = calls.getFieldObservations[0] as [string, { uid: string; isSuperAdmin: boolean }];
  return entry[1];
}

function recordedPayload(calls: Calls) {
  const entry = calls.saveFieldObservation[0] as [string, Record<string, unknown>];
  return entry[1];
}

// ---------------------------------------------------------------- GET / list

test('GET returns the service payload verbatim as a JSON array', async () => {
  const { deps } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  const res = await get('/api/db/field-observations/ERP123');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /^application\/json/);
  assert.deepEqual(await res.json(), [{ id: 'obs-1', propertyId: 'ERP123' }]);
});

test('GET scopes reads to the caller uid and denies elevation by default', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  await get('/api/db/field-observations/ERP123');
  const scope = recordedScope(calls);
  assert.equal(scope.uid, 'uid-a', 'scope must carry the verified caller uid');
  assert.equal(
    scope.isSuperAdmin,
    false,
    'a standard_user must never arrive scoped as super_admin'
  );
});

test('GET forwards the propertyId path param unchanged', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  await get('/api/db/field-observations/CA-EGP-1234567');
  assert.equal((calls.getFieldObservations[0] as [string])[0], 'CA-EGP-1234567');
});

test('GET grants super_admin scope only from the resolved identity', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-root', isSuperAdmin: true });

  await get('/api/db/field-observations/ERP123');
  assert.equal(recordedScope(calls).isSuperAdmin, true);
});

test('GET ignores a caller-supplied identity in the query string', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  await get('/api/db/field-observations/ERP123?uid=victim&isSuperAdmin=true');
  const scope = recordedScope(calls);
  assert.equal(scope.uid, 'uid-a', 'query uid must not override the verified token');
  assert.equal(scope.isSuperAdmin, false, 'query isSuperAdmin must not elevate');
});

// ------------------------------------------------------- GET fail-closed 500s

test('GET fails closed with 500 when Firestore is unavailable', async () => {
  const { deps, calls } = makeFixture({ db: null });
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  const res = await get('/api/db/field-observations/ERP123');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'Firebase Admin not initialized' });
  assert.equal(calls.getFieldObservations.length, 0, 'no query may run without a database handle');
});

test('GET fails closed with 500 when Firebase Admin is unavailable', async () => {
  const { deps, calls } = makeFixture({ admin: null });
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  const res = await get('/api/db/field-observations/ERP123');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'Firebase Admin not initialized' });
  assert.equal(calls.getFieldObservations.length, 0);
});

test('GET surfaces a service failure as 500 with its message', async () => {
  const { deps } = makeFixture({
    getFieldObservations: async () => {
      throw new Error('permission denied on field_observations');
    },
  });
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  const res = await get('/api/db/field-observations/ERP123');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), {
    error: 'permission denied on field_observations',
    code: 'INTERNAL_ERROR',
  });
});

test('GET falls back to static text when the thrown error has no message', async () => {
  const { deps } = makeFixture({
    getFieldObservations: async () => {
      throw {};
    },
  });
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  const res = await get('/api/db/field-observations/ERP123');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), {
    error: 'Failed to fetch field observations.',
    code: 'INTERNAL_ERROR',
  });
});

// ------------------------------------------------------------ POST / create

test('POST returns the success envelope with the saved observation', async () => {
  const { deps } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  const res = await post('/api/db/field-observations/ERP123', {
    observationText: 'Roof damage visible',
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { success: boolean; observation: Record<string, unknown> };
  assert.equal(body.success, true);
  assert.equal(body.observation.observationText, 'Roof damage visible');
});

test('POST applies the documented payload defaults', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  await post('/api/db/field-observations/ERP123', {});
  const payload = recordedPayload(calls);
  assert.equal(payload.observationText, '');
  assert.equal(payload.riskRating, 'low', 'missing riskRating must default to low, not high');
  assert.equal(payload.userUid, 'uid-a');
  assert.equal(payload.userEmail, 'uid-a@example.test');
  assert.equal('lat' in payload, true, 'lat key is always present');
  assert.equal(payload.lat, undefined, 'absent lat stays undefined, never 0 or null');
  assert.equal(payload.lng, undefined);
});

test('POST preserves a supplied riskRating instead of forcing the default', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  await post('/api/db/field-observations/ERP123', { riskRating: 'high' });
  assert.equal(recordedPayload(calls).riskRating, 'high');
});

test('POST stringifies numeric coordinates to satisfy the EPSG:4326 interchange contract', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  await post('/api/db/field-observations/ERP123', { lat: -33.9249, lng: 18.4241 });
  const payload = recordedPayload(calls);
  assert.equal(payload.lat, '-33.9249');
  assert.equal(payload.lng, '18.4241');
});

test('POST drops falsy coordinates to undefined rather than storing 0', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  await post('/api/db/field-observations/ERP123', { lat: 0, lng: '' });
  const payload = recordedPayload(calls);
  assert.equal(
    payload.lat,
    undefined,
    'lat 0 is dropped by the truthiness gate (documented behavior)'
  );
  assert.equal(payload.lng, undefined);
});

test('POST attributes the observation to the verified token, not the body', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  await post('/api/db/field-observations/ERP123', {
    observationText: 'hi',
    userUid: 'victim-uid',
    userEmail: 'victim@example.test',
  });
  const payload = recordedPayload(calls);
  assert.equal(payload.userUid, 'uid-a', 'body userUid must never be trusted');
  assert.equal(payload.userEmail, 'uid-a@example.test');
});

test('POST stores an empty email when the token carries none', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  await post(
    '/api/db/field-observations/ERP123',
    { observationText: 'x' },
    { 'X-Test-NoEmail': '1' }
  );
  assert.equal(recordedPayload(calls).userEmail, '');
});

test('POST with no body at all throws before the try block, preserving the original 500', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  // The original inline handler destructured req.body with no `?? {}` fallback and
  // outside the try, so a request with no content-type produced a 500. Pinning that
  // here is what stops a future "robustness" edit from silently turning it into a 200.
  const res = await postEmpty('/api/db/field-observations/ERP123');
  assert.equal(res.status, 500);
  assert.equal(calls.saveFieldObservation.length, 0, 'no write may happen on a bodyless POST');
});

test('POST with an explicit empty JSON body succeeds and applies defaults', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  const res = await post('/api/db/field-observations/ERP123', {});
  assert.equal(res.status, 200);
  assert.equal(recordedPayload(calls).riskRating, 'low');
});

test('POST fails closed with 500 when Firestore is unavailable', async () => {
  const { deps, calls } = makeFixture({ db: null });
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  const res = await post('/api/db/field-observations/ERP123', { observationText: 'x' });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'Firebase Admin not initialized' });
  assert.equal(calls.saveFieldObservation.length, 0, 'no write may run without a database handle');
});

test('POST surfaces a service failure as 500 with its message', async () => {
  const { deps } = makeFixture({
    saveFieldObservation: async () => {
      throw new Error('write rejected');
    },
  });
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  const res = await post('/api/db/field-observations/ERP123', { observationText: 'x' });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'write rejected', code: 'INTERNAL_ERROR' });
});

test('POST falls back to static text when the thrown error has no message', async () => {
  const { deps } = makeFixture({
    saveFieldObservation: async () => {
      throw {};
    },
  });
  await start(deps, { uid: 'uid-a', isSuperAdmin: false });

  const res = await post('/api/db/field-observations/ERP123', { observationText: 'x' });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), {
    error: 'Failed to record field observation.',
    code: 'INTERNAL_ERROR',
  });
});

// ------------------------------------------------------- positive controls

test('POSITIVE CONTROL: a handler that drops the scope fails the tenancy assertion', async () => {
  const { deps, calls } = makeFixture();
  // Deliberate mutant: calls the service with no RequesterScope at all.
  const leaking: RequestHandler = async (_req, res) => {
    const scoped = deps.getFieldObservations as any;
    await scoped('ERP123', deps.getDb(), undefined);
    res.json([]);
  };
  await start(
    deps,
    { uid: 'uid-a', isSuperAdmin: false },
    { list: leaking, save: createSaveFieldObservationHandler(deps) }
  );

  await get('/api/db/field-observations/ERP123');
  const mutantScope = (calls.getFieldObservations[0] as [string, unknown])[1];
  assert.notDeepEqual(
    mutantScope,
    { uid: 'uid-a', isSuperAdmin: false },
    'if this passes, the real tenancy assertion above cannot detect a missing scope'
  );
});

test('POSITIVE CONTROL: a handler that hardcodes super_admin fails the elevation assertion', async () => {
  const { deps, calls } = makeFixture();
  const escalated: RequestHandler = async (_req, res) => {
    const scoped = deps.getFieldObservations as any;
    await scoped('ERP123', deps.getDb(), { uid: 'uid-a', isSuperAdmin: true });
    res.json([]);
  };
  await start(
    deps,
    { uid: 'uid-a', isSuperAdmin: false },
    { list: escalated, save: createSaveFieldObservationHandler(deps) }
  );

  await get('/api/db/field-observations/ERP123');
  assert.equal(
    (calls.getFieldObservations[0] as [string, { isSuperAdmin: boolean }])[1].isSuperAdmin,
    true,
    'the mutant must actually elevate, otherwise the control proves nothing'
  );
  // The real handler's assertion (isSuperAdmin === false) fails against this
  // output, which is exactly what makes that assertion non-vacuous.
});

test('POSITIVE CONTROL: a fail-open guard returns 200 where the real handler returns 500', async () => {
  const { deps, calls } = makeFixture({ db: null });
  const failOpen: RequestHandler = async (_req, res) => {
    const scoped = deps.getFieldObservations as any;
    res.json(await scoped('ERP123', null, { uid: 'uid-a', isSuperAdmin: false }));
  };
  await start(
    deps,
    { uid: 'uid-a', isSuperAdmin: false },
    { list: failOpen, save: createSaveFieldObservationHandler(deps) }
  );

  const res = await get('/api/db/field-observations/ERP123');
  assert.equal(res.status, 200, 'the mutant must skip the guard, proving the 500 tests can fail');
  assert.equal(calls.getFieldObservations.length, 1);
});
