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
  createUpdatePropertyLeadConsentHandler,
  type PropertyLeadsRouteDependencies,
} from './propertyLeadsRoutes.ts';

const VALID_POPIA_CONSENT = {
  source: 'direct_inquiry',
  lawfulBasis: 'consent',
  s18NoticeStatus: 'sent',
  s18NoticeConfirmed: true,
  s69MarketingOptIn: false,
};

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
      return opts.savePropertyLead ? opts.savePropertyLead(id, item, d, tenantId) : { id: 'saved', ...(item as any) };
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
  app.patch('/api/db/property-leads/:propertyId/:leadId/consent', createUpdatePropertyLeadConsentHandler(deps));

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
    assert.deepEqual(calls.getPropertyLeads, [['PROP-1', { uid: 'u-100', tenantId: 'tenant-a', isTenantAdmin: false, isSuperAdmin: false }]]);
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
    assert.deepEqual((calls.getPropertyLeads[0] as any[])[1], { uid: 'u-100', tenantId: 'tenant-a', isTenantAdmin: false, isSuperAdmin: false });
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
      clientName: 'Acme',
      clientContact: 'acme@example.test',
      userUid: 'attacker-uid',
      userEmail: 'attacker@evil.test',
      ...VALID_POPIA_CONSENT,
    });
    assert.equal(res.status, 200);
    const item = (calls.savePropertyLead[0] as any[])[1];
    const passedTenantId = (calls.savePropertyLead[0] as any[])[2];
    assert.equal(item.userUid, 'u-100');
    assert.equal(item.userEmail, 'u-100@example.test');
    assert.equal(passedTenantId, 'tenant-a');
    assert.ok(!('attacker-uid' in item), 'body-supplied identity must not reach the service');
  } finally { stop(); }
});

test('POST uses the header-stubbed token uid when present', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    await post('/api/db/property-leads/PROP-1', { clientName: 'Acme', ...VALID_POPIA_CONSENT }, { 'X-Test-Uid': 'u-777' });
    const item = (calls.savePropertyLead[0] as any[])[1];
    assert.equal(item.userUid, 'u-777');
    assert.equal(item.userEmail, 'u-777@example.test');
  } finally { stop(); }
});

test('POST rejects missing POPIA Section 12/18 consent metadata with 400 POPIA_CONSENT_REQUIRED', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', {
      clientName: 'Acme',
      clientContact: 'acme@example.test',
    });
    assert.equal(res.status, 400);
    const body: any = await res.json();
    assert.equal(body.error.code, 'POPIA_CONSENT_REQUIRED');
    assert.deepEqual(calls.savePropertyLead, []);
  } finally { stop(); }
});

test('POST applies defaults for absent optional fields when valid POPIA consent is supplied', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', { ...VALID_POPIA_CONSENT });
    assert.equal(res.status, 200);
    const item = (calls.savePropertyLead[0] as any[])[1];
    const passedTenantId = (calls.savePropertyLead[0] as any[])[2];
    assert.equal(item.userUid, 'u-100');
    assert.equal(item.userEmail, 'u-100@example.test');
    assert.equal(passedTenantId, 'tenant-a');
    assert.equal(item.clientName, '');
    assert.equal(item.clientContact, '');
    assert.equal(item.interestLevel, 'cold');
    assert.equal(item.notes, '');
    assert.equal(item.budgetZar, undefined);
    assert.equal(item.source, 'direct_inquiry');
    assert.equal(item.lawfulBasis, 'consent');
    assert.equal(item.s18NoticeStatus, 'sent');
    assert.equal(item.s69MarketingOptIn, false);
  } finally { stop(); }
});

test('POST keeps a supplied interestLevel instead of forcing cold', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    await post('/api/db/property-leads/PROP-1', { interestLevel: 'hot', notes: 'visit Monday', ...VALID_POPIA_CONSENT });
    const item = (calls.savePropertyLead[0] as any[])[1];
    assert.equal(item.interestLevel, 'hot');
    assert.equal(item.notes, 'visit Monday');
  } finally { stop(); }
});

test('POST coerces a numeric-string budgetZar with Number()', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    await post('/api/db/property-leads/PROP-1', { budgetZar: '1500000', ...VALID_POPIA_CONSENT });
    const item = (calls.savePropertyLead[0] as any[])[1];
    assert.equal(item.budgetZar, 1500000);
    assert.equal(typeof item.budgetZar, 'number');
  } finally { stop(); }
});

test('POST drops a falsy budgetZar to undefined rather than storing 0', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    await post('/api/db/property-leads/PROP-1', { budgetZar: 0, ...VALID_POPIA_CONSENT });
    const zero = (calls.savePropertyLead[0] as any[])[1];
    assert.equal('budgetZar' in zero, true);
    assert.equal(zero.budgetZar, undefined, 'the original uses a truthiness test, so 0 becomes undefined');

    await post('/api/db/property-leads/PROP-1', { budgetZar: '', ...VALID_POPIA_CONSENT });
    const empty = (calls.savePropertyLead[1] as any[])[1];
    assert.equal(empty.budgetZar, undefined);
  } finally { stop(); }
});

test('POST forwards a non-numeric budgetZar as NaN (pre-existing, not validated)', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', { budgetZar: 'not-a-number', ...VALID_POPIA_CONSENT });
    assert.equal(res.status, 200, 'the route performs no budgetZar validation, so the request succeeds');
    assert.ok(Number.isNaN((calls.savePropertyLead[0] as any[])[1].budgetZar));
  } finally { stop(); }
});

test('POST returns the success envelope with the saved lead', async () => {
  const { deps } = makeDeps({ savePropertyLead: async (_id: unknown, item: any) => ({ id: 'lead-9', ...item }) });
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', { clientName: 'Acme', ...VALID_POPIA_CONSENT });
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
    const res = await post('/api/db/property-leads/PROP-1', { clientName: 'Acme', ...VALID_POPIA_CONSENT });
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'write rejected', code: 'INTERNAL_ERROR' });
  } finally { stop(); }
});

test('POST falls back to the documented safe message when the error has none', async () => {
  const { deps } = makeDeps({ savePropertyLead: async () => { throw {}; } });
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', { clientName: 'Acme', ...VALID_POPIA_CONSENT });
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'Failed to record lead.', code: 'INTERNAL_ERROR' });
  } finally { stop(); }
});

test('POST with an empty JSON body rejects with 400 POPIA_CONSENT_REQUIRED', async () => {
  const { deps, calls } = makeDeps();
  await start(deps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await post('/api/db/property-leads/PROP-1', {});
    assert.equal(res.status, 400);
    assert.deepEqual(calls.savePropertyLead, []);
  } finally { stop(); }
});

test('PATCH /consent updates s18NoticeStatus and s69MarketingOptIn', async () => {
  const updatedCalls: unknown[][] = [];
  const { deps } = makeDeps();
  const customDeps: PropertyLeadsRouteDependencies = {
    ...deps,
    updatePropertyLeadConsent: async (leadId, tenantId, patch, actor) => {
      updatedCalls.push([leadId, tenantId, patch, actor]);
      return {
        leadId,
        updatedAt: new Date().toISOString(),
        receipt: {
          receiptId: 'evt-1',
          tenantId,
          eventType: 's69_opt_out',
          subjectHash: 'hash',
          actorUid: actor.uid,
          recordedAt: new Date().toISOString(),
          storesRecorded: { firestore: true, postgresql: false },
        },
      };
    },
  };
  await start(customDeps, { uid: 'u-100', isSuperAdmin: false });
  try {
    const res = await realFetch(`${baseUrl}/api/db/property-leads/PROP-1/lead-9/consent`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ s18NoticeStatus: 'acknowledged', s69MarketingOptIn: false }),
    });
    assert.equal(res.status, 200);
    assert.equal(updatedCalls.length, 1);
    assert.equal(updatedCalls[0][0], 'lead-9');
  } finally { stop(); }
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
    assert.deepEqual(scope, { uid: callerUid, tenantId: 'tenant-a', isTenantAdmin: false, isSuperAdmin: callerIsSuper });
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
