/**
 * ============================================================
 * FILE: src/server/routes/propertyNotesRoutes.test.ts
 * PURPOSE:
 *   Characterization tests for the authenticated /api/db/property-notes/*
 *   family extracted from server.ts into propertyNotesRoutes.ts. They pin the
 *   security-relevant contract the extraction must not disturb: fail-closed
 *   behaviour when Firebase is absent, the read-scope identity handed to the
 *   service layer, the save validation caps and defaults, and the delete
 *   ownership check that must reject before anything is written.
 *
 * RESPONSIBILITIES:
 *   - Assert every route answers 500 "Firebase Admin not initialized" when the
 *     Firestore handle or the admin app is missing, without touching a service
 *   - Assert GET forwards String(propertyId) and { uid, isSuperAdmin } scope
 *   - Assert super_admin elevation is read from the verified identity, not the
 *     request body
 *   - Assert POST title/content caps return the exact 400 bodies and that the
 *     field defaults are applied
 *   - Assert DELETE 404s a missing note and 403s another user's note, and that
 *     deletePropertyNote is NOT called in either case
 *   - Assert a note with no userUid is treated as NOT owned (deny, not match)
 *   - Assert service/DB throws become 500 with message or the fallback string
 *
 * ARCHITECTURE ROLE:
 *   Golden-master safety net for refactoring slice F. The real requireAuth()
 *   guard is NOT exercised here — it stays at the registration site in
 *   server.ts, where scripts/route-auth-parity.test.ts asserts on it. This file
 *   installs a stub guard that only populates req.auth, so the handler's own
 *   authorization decisions are what is under test.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real test server on an ephemeral port)
 *   - ./propertyNotesRoutes.ts (the three handler factories)
 *
 * DATA FLOW:
 *   Input: requests carrying a test identity via X-Test-Uid / X-Test-Super.
 *   Output: status codes and JSON bodies asserted against the pre-extraction
 *   contract, plus recorded calls into fake service/db collaborators.
 *
 * CHANGE NOTES:
 *   - 2026-11-06: Created with the propertyNotesRoutes.ts extraction. No
 *     Firestore client is ever constructed: db and the three operations are
 *     injected fakes.
 *   - The delete-order assertions (calls.length === 0) are the point of this
 *     file: a regression that deletes first and authorizes second would pass a
 *     status-code-only test.
 *
 * AI AGENT NOTES:
 *   - If you move requireAuth() out of the server.ts registration site, this
 *     file does NOT catch it — the parity test does. Keep both green.
 *   - Do not relax the missing-userUid case into an allow; it must stay 403.
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  createListPropertyNotesHandler,
  createSavePropertyNoteHandler,
  createDeletePropertyNoteHandler,
  type PropertyNotesRouteDependencies,
} from './propertyNotesRoutes.ts';

const realFetch = globalThis.fetch;

/** Recorded collaborator calls, per test. */
type Calls = Record<string, unknown[]>;

function makeCalls(): Calls {
  return { getPropertyNotes: [], savePropertyNote: [], deletePropertyNote: [], docGet: [] };
}

interface FixtureOpts {
  uid?: string;
  isSuperAdmin?: boolean;
  db?: unknown;
  admin?: unknown;
  note?: { exists: boolean; data?: Record<string, unknown> | null };
  getPropertyNotes?: (id: string, db: unknown, scope: unknown) => Promise<unknown>;
  savePropertyNote?: (id: string, payload: unknown, db: unknown) => Promise<unknown>;
  deletePropertyNote?: (id: string, db: unknown) => Promise<unknown>;
}

/**
 * Build deps + a fake Firestore whose collection('property_notes').doc(id).get()
 * resolves the configured note document, recording the read.
 */
function makeFixture(opts: FixtureOpts = {}) {
  const calls = makeCalls();
  const note = opts.note ?? { exists: true, data: { userUid: 'uid-owner' } };

  // NOTE: `!== undefined`, not `??` — an explicit `db: null` must stay null so
  // the fail-closed branch is genuinely exercised. With `??` the fake would
  // silently replace it and the 500 assertion would pass for the wrong reason.
  const db: any =
    opts.db !== undefined
      ? opts.db
      : {
          collection(name: string) {
            return {
              doc(id: string) {
                return {
                  get: async () => {
                    calls.docGet.push([name, id]);
                    return {
                      exists: note.exists,
                      data: () => (note.exists ? (note.data ?? null) : undefined),
                    };
                  },
                };
              },
            };
          },
        };

  const deps: PropertyNotesRouteDependencies = {
    getDb: () => db,
    getAdminApp: () =>
      opts.admin === undefined ? ({ name: 'test', options: {} } as any) : (opts.admin as any),
    getPropertyNotes: (async (id: any, d: any, scope: any) => {
      calls.getPropertyNotes.push([id, scope]);
      return opts.getPropertyNotes ? opts.getPropertyNotes(id, d, scope) : [{ id: 'n1' }];
    }) as PropertyNotesRouteDependencies['getPropertyNotes'],
    savePropertyNote: (async (id: any, payload: any, d: any) => {
      calls.savePropertyNote.push([id, payload]);
      return opts.savePropertyNote
        ? opts.savePropertyNote(id, payload, d)
        : { id: 'saved', ...payload };
    }) as PropertyNotesRouteDependencies['savePropertyNote'],
    deletePropertyNote: (async (id: any, d: any) => {
      calls.deletePropertyNote.push([id]);
      return opts.deletePropertyNote ? opts.deletePropertyNote(id, d) : undefined;
    }) as PropertyNotesRouteDependencies['deletePropertyNote'],
  };

  return { deps, calls };
}

let server: http.Server | undefined;
let baseUrl = '';

/**
 * Mount the three routes with a stub guard that populates req.auth from test
 * headers. The production guard (requireAuth) is deliberately not involved;
 * server.ts keeps it inline at these same registration sites.
 */
async function start(
  deps: PropertyNotesRouteDependencies,
  caller: { uid: string; isSuperAdmin: boolean }
) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.auth = {
      decodedToken: {
        uid: req.header('X-Test-Uid') || caller.uid,
        email: `${caller.uid}@example.test`,
      },
      identity: {
        uid: req.header('X-Test-Uid') || caller.uid,
        tenantId: 'tenant-a',
        isSuperAdmin: req.header('X-Test-Super') === '1' ? true : caller.isSuperAdmin,
      },
    };
    next();
  });
  app.get('/api/db/property-notes/:propertyId', createListPropertyNotesHandler(deps));
  app.post('/api/db/property-notes/:propertyId', createSavePropertyNoteHandler(deps));
  app.delete('/api/db/property-notes/:noteId', createDeletePropertyNoteHandler(deps));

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
function del(path: string, headers: Record<string, string> = {}) {
  return realFetch(`${baseUrl}${path}`, { method: 'DELETE', headers });
}

// ---------------------------------------------------------------------------
// Fail-closed when Firebase is not initialized
// ---------------------------------------------------------------------------

test('all three routes fail closed with 500 when the Firestore handle is absent', async () => {
  const { deps, calls } = makeFixture({ db: null });
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const results = await Promise.all([
    get('/api/db/property-notes/P1'),
    post('/api/db/property-notes/P1', { title: 'x' }),
    del('/api/db/property-notes/N1'),
  ]);

  for (const res of results) {
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'Firebase Admin not initialized' });
  }
  assert.equal(calls.getPropertyNotes.length, 0, 'no service call after the guard trips');
  assert.equal(calls.savePropertyNote.length, 0);
  assert.equal(calls.deletePropertyNote.length, 0);
  assert.equal(calls.docGet.length, 0, 'the ownership read must not happen either');
});

test('all three routes fail closed when the admin app is absent', async () => {
  const { deps, calls } = makeFixture({ admin: null });
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  for (const res of await Promise.all([
    get('/api/db/property-notes/P1'),
    post('/api/db/property-notes/P1', { title: 'x' }),
    del('/api/db/property-notes/N1'),
  ])) {
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'Firebase Admin not initialized' });
  }
  assert.equal(Object.values(calls).flat().length, 0);
});

// ---------------------------------------------------------------------------
// List, with identity scoping
// ---------------------------------------------------------------------------

test('list forwards the property id and the caller scope to the service', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await get('/api/db/property-notes/P123');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [{ id: 'n1' }]);
  assert.deepEqual(calls.getPropertyNotes, [['P123', { uid: 'uid-owner', isSuperAdmin: false }]]);
});

test('list propagates super_admin elevation from the verified identity', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'root', isSuperAdmin: true });

  await get('/api/db/property-notes/P123');
  assert.deepEqual(calls.getPropertyNotes, [['P123', { uid: 'root', isSuperAdmin: true }]]);
});

test('list rejects elevation supplied only in the request, absent from identity', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  // The header path only ever sets isSuperAdmin from X-Test-Super; a body/query
  // "isSuperAdmin" must have no effect because identity comes from req.auth.
  await get('/api/db/property-notes/P123?isSuperAdmin=true');
  const scope = (calls.getPropertyNotes[0] as [string, { isSuperAdmin: boolean }])[1];
  assert.equal(scope.isSuperAdmin, false, 'elevation must come from verified claims only');
});

test('list surfaces a service failure as 500 with its message', async () => {
  const { deps } = makeFixture({
    getPropertyNotes: async () => {
      throw new Error('read denied by policy');
    },
  });
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await get('/api/db/property-notes/P1');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'read denied by policy', code: 'INTERNAL_ERROR' });
});

test('list falls back to the static message when the error carries none', async () => {
  const { deps } = makeFixture({
    getPropertyNotes: (async () => {
      throw {};
    }) as never,
  });
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await get('/api/db/property-notes/P1');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), {
    error: 'Failed to load property notes.',
    code: 'INTERNAL_ERROR',
  });
});

// ---------------------------------------------------------------------------
// Save: validation caps and defaults
// ---------------------------------------------------------------------------

test('save rejects an over-long title before calling the service', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await post('/api/db/property-notes/P1', { title: 'x'.repeat(201) });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Note title too long (max 200 characters).' });
  assert.equal(calls.savePropertyNote.length, 0);
});

test('save accepts a title at exactly the 200-character cap', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await post('/api/db/property-notes/P1', { title: 'x'.repeat(200) });
  assert.equal(res.status, 200);
  assert.equal(calls.savePropertyNote.length, 1, 'the boundary is exclusive of 400');
});

test('save rejects an over-long content body before calling the service', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await post('/api/db/property-notes/P1', { content: 'y'.repeat(10001) });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Note content too long (max 10000 characters).' });
  assert.equal(calls.savePropertyNote.length, 0);
});

test('save applies the documented defaults and stamps the caller identity', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await post('/api/db/property-notes/P1', {});
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.equal(body.success, true);

  const [propertyId, payload] = calls.savePropertyNote[0] as [string, Record<string, unknown>];
  assert.equal(propertyId, 'P1');
  assert.equal(payload.title, 'Untitled Note');
  assert.equal(payload.content, '');
  assert.equal(payload.color, 'white');
  assert.equal(payload.isPinned, false);
  assert.equal(payload.userUid, 'uid-owner');
  assert.match(String(payload.userEmail), /@example\.test$/);
});

test('save coerces isPinned to a boolean and preserves supplied fields', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  await post('/api/db/property-notes/P1', {
    title: 'T',
    content: 'C',
    color: 'yellow',
    isPinned: 'truthy',
  });
  const [, payload] = calls.savePropertyNote[0] as [string, Record<string, unknown>];
  assert.deepEqual(payload, {
    userUid: 'uid-owner',
    userEmail: 'uid-owner@example.test',
    title: 'T',
    content: 'C',
    color: 'yellow',
    isPinned: true,
  });
});

test('save tolerates a bodyless POST', async () => {
  const { deps, calls } = makeFixture();
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await realFetch(`${baseUrl}/api/db/property-notes/P1`, { method: 'POST' });
  assert.equal(res.status, 200);
  assert.equal(calls.savePropertyNote.length, 1);
});

test('save surfaces a service failure as 500 with fallback text', async () => {
  const { deps } = makeFixture({
    savePropertyNote: async () => {
      throw new Error('write rejected');
    },
  });
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await post('/api/db/property-notes/P1', { title: 'ok' });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'write rejected', code: 'INTERNAL_ERROR' });
});

// ---------------------------------------------------------------------------
// Delete: ownership enforced BEFORE any write
// ---------------------------------------------------------------------------

test('delete 404s a missing note and never calls the delete service', async () => {
  const { deps, calls } = makeFixture({ note: { exists: false } });
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await del('/api/db/property-notes/N9');
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Property note not found' });
  assert.equal(calls.deletePropertyNote.length, 0);
  assert.deepEqual(calls.docGet, [['property_notes', 'N9']], 'only the ownership read happens');
});

test('delete 403s another user note and never calls the delete service', async () => {
  const { deps, calls } = makeFixture({
    note: { exists: true, data: { userUid: 'someone-else' } },
  });
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await del('/api/db/property-notes/N1');
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), {
    error: 'Forbidden: Cannot delete property note belonging to another user',
  });
  assert.equal(calls.deletePropertyNote.length, 0, 'authorization must precede mutation');
});

test('delete treats a note with no userUid as not owned', async () => {
  const { deps, calls } = makeFixture({ note: { exists: true, data: {} } });
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await del('/api/db/property-notes/N1');
  assert.equal(res.status, 403, 'a missing owner stamp must deny, never match');
  assert.equal(calls.deletePropertyNote.length, 0);
});

test('delete allows the owner and calls the service with the note id', async () => {
  const { deps, calls } = makeFixture({ note: { exists: true, data: { userUid: 'uid-owner' } } });
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await del('/api/db/property-notes/N1');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true });
  assert.deepEqual(calls.deletePropertyNote, [['N1']]);
});

test('delete allows super_admin on another user note', async () => {
  const { deps, calls } = makeFixture({
    note: { exists: true, data: { userUid: 'someone-else' } },
  });
  await start(deps, { uid: 'root', isSuperAdmin: true });

  const res = await del('/api/db/property-notes/N1');
  assert.equal(res.status, 200);
  assert.equal(calls.deletePropertyNote.length, 1);
});

test('delete surfaces a store failure as 500 with fallback text', async () => {
  const { deps } = makeFixture({
    deletePropertyNote: async () => {
      throw new Error('collection unavailable');
    },
  });
  await start(deps, { uid: 'uid-owner', isSuperAdmin: false });

  const res = await del('/api/db/property-notes/N1');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'collection unavailable', code: 'INTERNAL_ERROR' });
});
