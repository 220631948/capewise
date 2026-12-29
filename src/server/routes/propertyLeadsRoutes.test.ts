/**
 * ============================================================
 * FILE: src/server/routes/propertyLeadsRoutes.test.ts
 * PURPOSE:
 *   Characterization and security tests for the extracted CRM-lead handlers.
 *   Written against the behavior of the ORIGINAL inline handlers in server.ts
 *   (lines 5471-5516 at the time of extraction) so that the splice is proven
 *   behavior-preserving rather than merely plausible.
 * RESPONSIBILITIES:
 *   - Pin caller-scoped reads and the super_admin elevation path
 *   - Pin identity attribution from the verified token, never the body
 *   - Pin the save defaults and the two budgetZar coercion quirks
 *   - Pin fail-closed 500 when admin/db is unavailable
 *   - Prove with mutant handlers that the security assertions can fail
 * ARCHITECTURE ROLE:
 *   HTTP-level test for propertyLeadsRoutes.ts, mirroring
 *   propertyNotesRoutes.test.ts. Not part of test:quality; run explicitly or via
 *   a future aggregated server-routes script.
 * KEY ELEMENTS:
 *   - makeDeps / start / get / post helpers
 *   - three POSITIVE CONTROL tests
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - propertyLeadsRoutes.ts handler factories
 *
 * DATA FLOW:
 *   Input: real HTTP requests against an ephemeral port, with a stub guard that
 *   populates req.auth from test headers.
 *   Output: status/body assertions plus recorded dependency-call arguments.
 *
 * CHANGE NOTES:
 *   - realFetch is captured before anything can stub fetch, so the suite cannot
 *     intercept itself.
 *   - The db fixture uses `!== undefined`, not `??`, so an explicit `db: null`
 *     stays null and genuinely exercises the fail-closed branch.
 *   - The bodyless-POST test asserts the ORIGINAL failure shape (throw before the
 *     try, so no JSON error contract), not a nicer one.
 *
 * AI AGENT NOTES:
 *   - The stub guard is deliberately not requireAuth; server.ts keeps that inline
 *     at these registration sites and route-reachability.test.ts covers the real
 *     401 path.
 *   - Do not weaken a positive control to make it pass; it exists to show the
 *     assertion is reachable.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

const realFetch = globalThis.fetch;

import {
  createListPropertyLeadsHandler,
  createSavePropertyLeadHandler,
  type PropertyLeadsRouteDependencies,
} from './propertyLeadsRoutes.ts';
import {
  getPropertyLeads as getPropertyLeadsFromDb,
  savePropertyLead as savePropertyLeadToDb,
} from '../../db/operations.ts';

const VALID_POPIA = {
  source: 'direct_from_subject',
  lawfulBasis: 'consent',
} as const;

type Calls = {
  getPropertyLeads: unknown[][];
  savePropertyLead: unknown[][];
};

function makeDeps(opts: {
  admin?: unknown;
  db?: unknown;
  getPropertyLeads?: (...a: any[]) => any;
  savePropertyLead?: (...a: any[]) => any;
} = {}) {
  const calls: Calls = { getPropertyLeads: [], savePropertyLead: [] };
  const db = opts.db !== undefined ? opts.db : { fake: 'firestore' };

  const deps: PropertyLeadsRouteDependencies = {
    getDb: () => db,
    getAdminApp: () => (opts.admin === undefined ? ({ name: 'test', options: {} } as any) : (opts.admin as any)),
    getPropertyLeads: (async (id: unknown, d: unknown, scope: any) => {
      calls.getPropertyLeads.push([id, scope]);
      return opts.getPropertyLeads ? opts.getPropertyLeads(id, d, scope) : [{ id: 'l1' }];
    }) as PropertyLeadsRouteDependencies['getPropertyLeads'],
    savePropertyLead: (async (id: unknown, item: unknown, d: any, tenantId?: string) => {
      calls.savePropertyLead.push([id, item, tenantId]);
      return opts.savePropertyLead ? opts.savePropertyLead(id, item, d, tenantId) : { id: 'saved', ...(item as any), tenantId };
    }) as PropertyLeadsRouteDependencies['savePropertyLead'],
  };

  return { deps, calls };
}

let server: http.Server | undefined;
let baseUrl = '';

/**
 * Mount both routes with a stub guard that fills req.auth from test headers. The
 * production guard is not involved here; server.ts keeps requireAuth() inline at
 * these same registration sites.
 */
async function start(deps: PropertyLeadsRouteDependencies, caller: { uid: string; isSuperAdmin: boolean }) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    // One uid resolution, used for BOTH fields: the real requireAuth populates
    // decodedToken from a single verified token, so a stub that mixed a header uid
    // with a default-derived email would be testing the fixture, not the handler.
    const uid = req.header('X-Test-Uid') || caller.uid;
    req.auth = {
      decodedToken: { uid, email: `${uid}@example.test` },
      identity: { uid, tenantId: 'tenant-a', isSuperAdmin: req.header('X-Test-Super') === '1' ? true : caller.isSuperAdmin },
    };
    next();
  });
  app.get('/api/db/property-leads/:propertyId', createListPropertyLeadsHandler(deps));
  app.post('/api/db/property-leads/:propertyId', createSavePropertyLeadHandler(deps));

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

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

function stop() {
  server?.close();
  server = undefined;
}

// ---------------------------------------------------------------------------
// GET — read scoping
// ---------------------------------------------------------------------------

test('GET scopes reads to the caller uid and denies elevation by default', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await get('/api/db/property-leads/PROP-1');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), [{ id: 'l1' }]);
    assert.deepEqual(calls.getPropertyLeads, [['PROP-1', { uid: 'u-100', isSuperAdmin: false }]]);
  } finally { stop(); }
});

test('GET grants super_admin scope only from the resolved identity', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-admin', isSuperAdmin: true });
  try {
    const res = await get('/api/db/property-leads/PROP-1');
    assert.equal(res.status, 200);
    assert.equal((calls.getPropertyLeads[0] as any[])[1].isSuperAdmin, true);
  } finally { stop(); }
});

test('GET ignores a caller-supplied identity in the query string', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await get('/api/db/property-leads/PROP-1?uid=u-999&isSuperAdmin=true');
    assert.equal(res.status, 200);
    assert.deepEqual((calls.getPropertyLeads[0] as any[])[1], { uid: 'u-100', isSuperAdmin: false });
  } finally { stop(); }
});

test('GET honors a different token uid taken from the header stub', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await get('/api/db/property-leads/PROP-2', { 'X-Test-Uid': 'u-200' });
    assert.equal(res.status, 200);
    assert.equal((calls.getPropertyLeads[0] as any[])[1].uid, 'u-200');
  } finally { stop(); }
});

test('GET passes the propertyId through as a string', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    await get('/api/db/property-leads/PROP-WITH-DASHES');
    assert.equal((calls.getPropertyLeads[0] as any[])[0], 'PROP-WITH-DASHES');
  } finally { stop(); }
});

test('GET returns the service payload verbatim, including an empty array', async () => {
  const { deps } = makeDeps({ getPropertyLeads: async () => [] });
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await get('/api/db/property-leads/PROP-1');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), []);
  } finally { stop(); }
});

test('GET surfaces a service failure as 500 with the service message', async () => {
  const { deps } = makeDeps({ getPropertyLeads: async () => { throw new Error('boom from db'); } });
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await get('/api/db/property-leads/PROP-1');
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'boom from db', code: 'INTERNAL_ERROR' });
  } finally { stop(); }
});

test('GET falls back to the documented safe message when the error has none', async () => {
  const { deps } = makeDeps({ getPropertyLeads: async () => { throw {}; } });
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await get('/api/db/property-leads/PROP-1');
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'Failed to fetch property leads.', code: 'INTERNAL_ERROR' });
  } finally { stop(); }
});

// ---------------------------------------------------------------------------
// fail-closed guard
// ---------------------------------------------------------------------------

// Three distinct falsy shapes, each built explicitly rather than by omission:
// makeDeps treats `admin === undefined` as "use the default truthy stub", so a
// falsy guard input must be passed as an actual value or the branch is never hit.
for (const [name, fixture] of [
  ['adminApp null', { admin: null }],
  ['adminApp false', { admin: false }],
  ['db null', { db: null }],
] as const) {
  test(`fail-closed: ${name} answers 500 and no query or write may run`, async () => {
    const { deps, calls } = makeDeps(fixture as any);
    await start(deps, { uid: 'u-100', isSuperAdmin: true });
    try {
      const g = await get('/api/db/property-leads/PROP-1');
      assert.equal(g.status, 500);
      assert.deepEqual(await g.json(), { error: 'Firebase Admin not initialized' });

      const p = await post('/api/db/property-leads/PROP-1', { clientName: 'X' });
      assert.equal(p.status, 500);
      assert.deepEqual(await p.json(), { error: 'Firebase Admin not initialized' });

      assert.deepEqual(calls.getPropertyLeads, [], 'no read may run when the guard fails');
      assert.deepEqual(calls.savePropertyLead, [], 'no write may run when the guard fails');
    } finally { stop(); }
  });
}

// ---------------------------------------------------------------------------
// POST — identity attribution and defaults
// ---------------------------------------------------------------------------

test('POST attributes the lead to the verified token, not the body', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', {
      ...VALID_POPIA,
      clientName: 'Acme',
      userUid: 'attacker-uid',
      userEmail: 'attacker@evil.test',
      tenantId: 'attacker-tenant',
    });
    assert.equal(res.status, 200);
    const item = (calls.savePropertyLead[0] as any[])[1];
    const tenantArg = (calls.savePropertyLead[0] as any[])[2];
    assert.equal(item.userUid, 'u-100');
    assert.equal(item.userEmail, 'u-100@example.test');
    assert.equal(tenantArg, 'tenant-a');
    assert.ok(!('attacker-uid' in item), 'body-supplied identity must not reach the service');
  } finally { stop(); }
});

test('POST uses the header-stubbed token uid when present', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA, clientName: 'Acme' }, { 'X-Test-Uid': 'u-777' });
    const item = (calls.savePropertyLead[0] as any[])[1];
    assert.equal(item.userUid, 'u-777');
    assert.equal(item.userEmail, 'u-777@example.test');
  } finally { stop(); }
});

test('POST applies the defaults for absent optional fields when POPIA fields are supplied', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA });
    assert.equal(res.status, 200);
    const expected: Record<string, unknown> = {
      userUid: 'u-100',
      userEmail: 'u-100@example.test',
      clientName: '',
      clientContact: '',
      interestLevel: 'cold',
      notes: '',
      source: 'direct_from_subject',
      lawfulBasis: 'consent',
      noticeSentAt: null,
      marketingOptIn: false,
      marketingOptOutAt: null,
    };
    expected.budgetZar = undefined;
    assert.deepEqual((calls.savePropertyLead[0] as any[])[1], expected);
    assert.equal((calls.savePropertyLead[0] as any[])[2], 'tenant-a');
  } finally { stop(); }
});

test('POST keeps a supplied interestLevel instead of forcing cold', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA, interestLevel: 'hot', notes: 'visit Monday' });
    const item = (calls.savePropertyLead[0] as any[])[1];
    assert.equal(item.interestLevel, 'hot');
    assert.equal(item.notes, 'visit Monday');
  } finally { stop(); }
});

test('POST coerces a numeric-string budgetZar with Number()', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA, budgetZar: '1500000' });
    const item = (calls.savePropertyLead[0] as any[])[1];
    assert.equal(item.budgetZar, 1500000);
    assert.equal(typeof item.budgetZar, 'number');
  } finally { stop(); }
});

test('POST drops a falsy budgetZar to undefined rather than storing 0', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA, budgetZar: 0 });
    const zero = (calls.savePropertyLead[0] as any[])[1];
    assert.equal('budgetZar' in zero, true);
    assert.equal(zero.budgetZar, undefined, 'the original uses a truthiness test, so 0 becomes undefined');

    await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA, budgetZar: '' });
    const empty = (calls.savePropertyLead[1] as any[])[1];
    assert.equal(empty.budgetZar, undefined);
  } finally { stop(); }
});

test('POST forwards a non-numeric budgetZar as NaN (pre-existing, not validated)', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA, budgetZar: 'not-a-number' });
    assert.equal(res.status, 200, 'the route performs no budgetZar validation, so the request succeeds');
    assert.ok(Number.isNaN((calls.savePropertyLead[0] as any[])[1].budgetZar));
  } finally { stop(); }
});

test('POST returns the success envelope with the saved lead', async () => {
  const { deps } = makeDeps({ savePropertyLead: async (_id: unknown, item: any) => ({ id: 'lead-9', ...item }) });
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA, clientName: 'Acme' });
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.lead.id, 'lead-9');
    assert.equal(body.lead.clientName, 'Acme');
  } finally { stop(); }
});

test('POST surfaces a service failure as 500 with the service message', async () => {
  const { deps } = makeDeps({ savePropertyLead: async () => { throw new Error('write rejected'); } });
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA, clientName: 'Acme' });
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'write rejected', code: 'INTERNAL_ERROR' });
  } finally { stop(); }
});

test('POST falls back to the documented safe message when the error has none', async () => {
  const { deps } = makeDeps({ savePropertyLead: async () => { throw {}; } });
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA, clientName: 'Acme' });
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'Failed to record lead.', code: 'INTERNAL_ERROR' });
  } finally { stop(); }
});

test('POST with no body at all throws before the try, preserving the original shape', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await realFetch(`${baseUrl}/api/db/property-leads/PROP-1`, { method: 'POST' });
    assert.equal(res.status, 500, 'the original destructured req.body outside the try');
    const text = await res.text();
    assert.ok(
      !text.includes('Failed to record lead.'),
      'the throw happens before the try, so the JSON error contract must NOT be produced',
    );
    assert.deepEqual(calls.savePropertyLead, [], 'the write must not have been attempted');
  } finally { stop(); }
});

test('POST rejects missing or invalid POPIA source and lawfulBasis with HTTP 400', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const missingBoth = await post('/api/db/property-leads/PROP-1', { clientName: 'Acme' });
    assert.equal(missingBoth.status, 400);
    assert.equal(((await missingBoth.json()) as any).code, 'VALIDATION_ERROR');

    const invalidSource = await post('/api/db/property-leads/PROP-1', {
      source: 'scraped_list',
      lawfulBasis: 'consent',
    });
    assert.equal(invalidSource.status, 400);

    const invalidBasis = await post('/api/db/property-leads/PROP-1', {
      source: 'direct_from_subject',
      lawfulBasis: 'just_because',
    });
    assert.equal(invalidBasis.status, 400);

    const invalidTimestamp = await post('/api/db/property-leads/PROP-1', {
      ...VALID_POPIA,
      noticeSentAt: 'not-a-date',
    });
    assert.equal(invalidTimestamp.status, 400);

    assert.deepEqual(calls.savePropertyLead, [], 'invalid POPIA payloads must never reach persistence');
  } finally { stop(); }
});

test('POST forwards full POPIA metadata including marketing opt-in/out and s18 notice timestamp', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', {
      clientName: 'Nadia Patel',
      clientContact: 'nadia@example.org',
      source: 'public_record',
      lawfulBasis: 'legitimate_interest',
      noticeSentAt: '2026-12-28T10:00:00.000Z',
      marketingOptIn: true,
      marketingOptOutAt: null,
    });
    assert.equal(res.status, 200);
    const item = (calls.savePropertyLead[0] as any[])[1];
    assert.equal(item.source, 'public_record');
    assert.equal(item.lawfulBasis, 'legitimate_interest');
    assert.equal(item.noticeSentAt, '2026-12-28T10:00:00.000Z');
    assert.equal(item.marketingOptIn, true);
    assert.equal(item.marketingOptOutAt, null);
    assert.equal((calls.savePropertyLead[0] as any[])[2], 'tenant-a');
  } finally { stop(); }
});

test('db/operations savePropertyLead writes POPIA metadata + tenantId and getPropertyLeads defaults legacy rows cleanly', async () => {
  const storedDocs: Array<{ id: string; data: Record<string, any> }> = [
    {
      id: 'legacy-lead-1',
      data: {
        propertyId: 'PROP-LEGACY',
        userUid: 'u-100',
        userEmail: 'u-100@example.test',
        clientName: 'Legacy Buyer',
        clientContact: '0215551234',
        interestLevel: 'warm',
        notes: 'Pre-POPIA record',
        createdAt: { toDate: () => new Date('2026-01-10T08:00:00.000Z') },
        // Deliberately missing source, lawfulBasis, noticeSentAt, marketingOptIn, marketingOptOutAt
      },
    },
  ];

  const fakeDb = {
    collection: (name: string) => {
      assert.equal(name, 'property_leads');
      const makeQuery = (filters: Array<{ field: string; val: unknown }> = []) => ({
        where: (field: string, _op: string, val: unknown) => makeQuery([...filters, { field, val }]),
        get: async () => {
          const matchedDocs = storedDocs
            .filter((d) => filters.every((f) => d.data[f.field] === f.val))
            .map((d) => ({ id: d.id, data: () => d.data }));
          return {
            docs: matchedDocs,
            forEach: (cb: (doc: { id: string; data: () => Record<string, any> }) => void) => matchedDocs.forEach(cb),
          };
        },
      });
      return {
        where: (field: string, op: string, val: unknown) => makeQuery().where(field, op, val),
        doc: () => {
          const id = `lead-${storedDocs.length + 1}`;
          return {
            id,
            set: async (payload: Record<string, any>) => {
              storedDocs.push({ id, data: payload });
            },
          };
        },
      };
    },
  };

  const saved = await savePropertyLeadToDb(
    'PROP-LEGACY',
    {
      userUid: 'u-100',
      userEmail: 'u-100@example.test',
      clientName: 'New Buyer',
      clientContact: 'buyer@capewise.test',
      interestLevel: 'hot',
      notes: 'Direct inquiry',
      source: 'direct_from_subject',
      lawfulBasis: 'consent',
      noticeSentAt: '2026-12-28T12:00:00.000Z',
      marketingOptIn: false,
      marketingOptOutAt: '2026-12-28T12:05:00.000Z',
    },
    fakeDb,
    'tenant-z',
  );
  assert.equal(saved.id, 'lead-2');
  assert.equal(saved.firestoreId, 'lead-2');

  const writtenDoc = storedDocs[storedDocs.length - 1].data;
  assert.equal(writtenDoc.tenantId, 'tenant-z');
  assert.equal(writtenDoc.source, 'direct_from_subject');
  assert.equal(writtenDoc.lawfulBasis, 'consent');
  assert.equal(writtenDoc.noticeSentAt, '2026-12-28T12:00:00.000Z');
  assert.equal(writtenDoc.marketingOptIn, false);
  assert.equal(writtenDoc.marketingOptOutAt, '2026-12-28T12:05:00.000Z');

  const leads = await getPropertyLeadsFromDb('PROP-LEGACY', fakeDb, { uid: 'u-100', isSuperAdmin: false });
  const legacy = leads.find((l) => l.id === 'legacy-lead-1');
  assert.ok(legacy, 'legacy lead should be returned');
  assert.equal(legacy.source, null);
  assert.equal(legacy.lawfulBasis, null);
  assert.equal(legacy.noticeSentAt, null);
  assert.equal(legacy.marketingOptIn, false);
  assert.equal(legacy.marketingOptOutAt, null);
});

// ---------------------------------------------------------------------------
// POSITIVE CONTROLS — the security assertions must be able to fail
// ---------------------------------------------------------------------------

/**
 * The predicate the scoping tests rely on: an unprivileged caller must be passed
 * exactly { uid, isSuperAdmin: false }. Every control below applies THIS predicate
 * to a deliberately broken handler and asserts it reports a regression — otherwise
 * the passing real tests could be passing because the assertion is unreachable.
 */
function scopeRegression(scope: unknown, callerUid: string, callerIsSuper: boolean): boolean {
  try {
    assert.deepEqual(scope, { uid: callerUid, isSuperAdmin: callerIsSuper });
    return false;
  } catch {
    return true;
  }
}

test('POSITIVE CONTROL: the scope predicate flags a handler that omits the scope', async () => {
  const { deps, calls } = makeDeps();
  const mutated: PropertyLeadsRouteDependencies = {
    ...deps,
    getPropertyLeads: (async (id: unknown, _d: any) => {
      // Mutant: calls the service with no third argument at all.
      calls.getPropertyLeads.push([id, undefined]);
      return [];
    }) as any,
  };
  await start(mutated, { uid: 'u-100', isSuperAdmin: false });
  try {
    await get('/api/db/property-leads/PROP-1');
    assert.equal(
      scopeRegression((calls.getPropertyLeads[0] as any[])[1], 'u-100', false),
      true,
      'the mutant must actually break the scope contract, or the real scoping test proves nothing',
    );
  } finally { stop(); }
});

test('POSITIVE CONTROL: the scope predicate flags a handler that fabricates super_admin', async () => {
  const { deps, calls } = makeDeps();
  const mutated: PropertyLeadsRouteDependencies = {
    ...deps,
    getPropertyLeads: (async (id: unknown, _d: unknown, _scope: any) => {
      // Mutant: ignores the resolved identity and grants elevation.
      calls.getPropertyLeads.push([id, { uid: 'u-100', isSuperAdmin: true }]);
      return [];
    }) as any,
  };
  await start(mutated, { uid: 'u-100', isSuperAdmin: false });
  try {
    await get('/api/db/property-leads/PROP-1');
    assert.equal(
      scopeRegression((calls.getPropertyLeads[0] as any[])[1], 'u-100', false),
      true,
      'the mutant must actually elevate, or the elevation test proves nothing',
    );
  } finally { stop(); }
});

test('POSITIVE CONTROL: the scope predicate still passes a correct handler (no false alarm)', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    await get('/api/db/property-leads/PROP-1');
    assert.equal(
      scopeRegression((calls.getPropertyLeads[0] as any[])[1], 'u-100', false),
      false,
      'the predicate must not flag the real handler, or the controls above would pass for the wrong reason',
    );
  } finally { stop(); }
});

test('POSITIVE CONTROL: a handler that skips the admin/db guard is detected', async () => {
  const reached: any[] = [];
  const app = express();
  app.use(express.json());
  // Mutant: same route, no guard, so a null db reaches the query.
  app.get('/api/db/property-leads/:propertyId', async (req: any, res) => {
    reached.push(req.params.propertyId);
    res.json([{ id: 'leaked' }]);
  });
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((r) => srv.once('listening', r));
  try {
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/db/property-leads/PROP-1`;
    const res = await realFetch(url);
    assert.equal(reached.length, 1, 'the mutant must actually reach the query with a null db');
    assert.notEqual(
      res.status,
      500,
      'reaching the query instead of failing closed is exactly what the guard tests forbid',
    );
  } finally { srv.close(); }
});
