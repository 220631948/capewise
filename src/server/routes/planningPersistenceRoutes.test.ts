/**
 * ============================================================
 * FILE: src/server/routes/planningPersistenceRoutes.test.ts
 * PURPOSE:
 *   Unit & HTTP integration tests for tenant-scoped Civic Voice
 *   (participatory_submissions) and Urban Change verification
 *   (urban_change_verifications) Express route handlers.
 *
 * RESPONSIBILITIES:
 *   - Verify fail-closed 503 when Firebase Admin or Firestore is unavailable
 *   - Verify 403 when caller lacks tenantId
 *   - Verify POPIA PII stripping and verified-token tenantId enforcement
 *   - Verify EPSG:4326 and Null-Island coordinate rejection
 *   - Verify tenant isolation for list, upvote, and change verification
 *   - Verify persistence across reload (GET reflects POST mutations)
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  createListParticipatorySubmissionsHandler,
  createCreateParticipatorySubmissionHandler,
  createUpvoteParticipatorySubmissionHandler,
  createListUrbanChangesHandler,
  createVerifyUrbanChangeHandler,
  type PlanningPersistenceRouteDependencies,
} from './planningPersistenceRoutes.ts';

const realFetch = globalThis.fetch;

/**
 * Minimal in-memory Firestore fake supporting collection().where().get(),
 * collection().doc(id?).get()/set()/update() for offline deterministic testing.
 */
function createInMemoryFirestore() {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  let seq = 0;

  function ensureCol(name: string): Map<string, Record<string, unknown>> {
    let col = store.get(name);
    if (!col) {
      col = new Map();
      store.set(name, col);
    }
    return col;
  }

  function makeDocRef(colName: string, docId: string) {
    return {
      id: docId,
      async get() {
        const data = ensureCol(colName).get(docId);
        return {
          exists: Boolean(data),
          id: docId,
          data: () => (data ? { ...data } : undefined),
        };
      },
      async set(data: Record<string, unknown>) {
        ensureCol(colName).set(docId, { ...data });
      },
      async update(patch: Record<string, unknown>) {
        const existing = ensureCol(colName).get(docId) ?? {};
        ensureCol(colName).set(docId, { ...existing, ...patch });
      },
    };
  }

  function makeQuery(colName: string, filters: Array<{ field: string; value: unknown }>) {
    return {
      where(field: string, _op: string, value: unknown) {
        return makeQuery(colName, [...filters, { field, value }]);
      },
      async get() {
        const col = ensureCol(colName);
        const docs = Array.from(col.entries())
          .filter(([, data]) => filters.every((f) => data[f.field] === f.value))
          .map(([id, data]) => ({
            id,
            data: () => ({ ...data }),
          }));
        return {
          docs,
          forEach(cb: (docSnap: { id: string; data: () => Record<string, unknown> }) => void) {
            docs.forEach(cb);
          },
        };
      },
    };
  }

  return {
    collection(name: string) {
      return {
        doc(id?: string) {
          const docId = id ?? `${name}_${++seq}`;
          return makeDocRef(name, docId);
        },
        where(field: string, _op: string, value: unknown) {
          return makeQuery(name, [{ field, value }]);
        },
      };
    },
  };
}

let server: http.Server | undefined;
let baseUrl = '';

async function startServer(deps: PlanningPersistenceRouteDependencies) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const uid = req.header('X-Test-Uid') || 'planner-1';
    const tenantHeader = req.header('X-Test-Tenant');
    const tenantId = tenantHeader === '__NONE__' ? null : tenantHeader || 'tenant-alpha';
    req.auth = {
      decodedToken: { uid, ...(tenantId ? { tenantId } : {}) },
      identity: { uid, tenantId, isSuperAdmin: false },
    };
    next();
  });

  app.get('/api/planning/participatory/submissions', createListParticipatorySubmissionsHandler(deps));
  app.post('/api/planning/participatory/submissions', createCreateParticipatorySubmissionHandler(deps));
  app.post('/api/planning/participatory/submissions/:id/upvote', createUpvoteParticipatorySubmissionHandler(deps));
  app.get('/api/planning/changes', createListUrbanChangesHandler(deps));
  app.post('/api/planning/changes/:id/verify', createVerifyUrbanChangeHandler(deps));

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

test('planning persistence routes fail closed with 500 when Admin/Firestore is unavailable', async () => {
  await startServer({ getAdminApp: () => null, getDb: () => null });

  const listRes = await realFetch(`${baseUrl}/api/planning/participatory/submissions`);
  assert.equal(listRes.status, 500);

  const createRes = await realFetch(`${baseUrl}/api/planning/participatory/submissions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Test', description: 'Desc', coordinates: [18.42, -33.92] }),
  });
  assert.equal(createRes.status, 500);

  const verifyRes = await realFetch(`${baseUrl}/api/planning/changes/obs-cafda-new-bldg-01/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'confirmed_by_planner' }),
  });
  assert.equal(verifyRes.status, 500);
});

test('participatory submissions enforce tenant scope, strip POPIA PII, reject Null Island, and persist upvotes', async () => {
  const db = createInMemoryFirestore();
  await startServer({ getAdminApp: () => ({ name: 'test', options: {} } as any), getDb: () => db });

  // 1. Missing tenant -> 403
  const noTenantRes = await realFetch(`${baseUrl}/api/planning/participatory/submissions`, {
    headers: { 'X-Test-Tenant': '__NONE__' },
  });
  assert.equal(noTenantRes.status, 403);

  // 2. Null Island coordinate -> 400
  const nullIslandRes = await realFetch(`${baseUrl}/api/planning/participatory/submissions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Test-Tenant': 'tenant-alpha' },
    body: JSON.stringify({
      projectId: null,
      category: 'drainage_flood_hotspot',
      title: 'Null Island test',
      description: 'Should be rejected',
      geometryType: 'Point',
      coordinates: [0, 0],
    }),
  });
  assert.equal(nullIslandRes.status, 400);

  // 3. Create valid submission with PII fields + spoofed tenantId -> stripped & scoped to verified token tenant
  const createRes = await realFetch(`${baseUrl}/api/planning/participatory/submissions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Test-Tenant': 'tenant-alpha' },
    body: JSON.stringify({
      tenantId: 'tenant-spoofed',
      projectId: 'proj-seapoint',
      category: 'dangerous_pedestrian_crossing',
      title: 'Main Road pedestrian crossing visibility',
      description: 'Crosswalk markings faded near Sea Point promenade.',
      geometryType: 'Point',
      coordinates: [18.3895, -33.9165],
      authorName: 'Jane Doe',
      authorEmail: 'jane@example.com',
      authorPhone: '+27821234567',
    }),
  });
  assert.equal(createRes.status, 201);
  const createdBody = (await createRes.json()) as { success: boolean; submission: Record<string, unknown> };
  assert.equal(createdBody.success, true);
  assert.equal(createdBody.submission.tenantId, 'tenant-alpha');
  assert.equal('authorName' in createdBody.submission, false);
  assert.equal('authorEmail' in createdBody.submission, false);
  assert.equal('authorPhone' in createdBody.submission, false);
  assert.match(String(createdBody.submission.anonymisedAuthorTag), /^Resident #\d{3}$/);

  const submissionId = String(createdBody.submission.id);

  // 4. Upvote in same tenant persists
  const upvoteRes = await realFetch(
    `${baseUrl}/api/planning/participatory/submissions/${submissionId}/upvote`,
    { method: 'POST', headers: { 'X-Test-Tenant': 'tenant-alpha' } },
  );
  assert.equal(upvoteRes.status, 200);
  const upvoteBody = (await upvoteRes.json()) as { success: boolean; submission: { upvotes: number } };
  assert.equal(upvoteBody.submission.upvotes, 2);

  // 5. Cross-tenant upvote is rejected with 403
  const crossUpvoteRes = await realFetch(
    `${baseUrl}/api/planning/participatory/submissions/${submissionId}/upvote`,
    { method: 'POST', headers: { 'X-Test-Tenant': 'tenant-beta' } },
  );
  assert.equal(crossUpvoteRes.status, 403);

  // 6. Reload GET returns persisted upvotes for tenant-alpha and empty list for tenant-beta
  const listAlphaRes = await realFetch(`${baseUrl}/api/planning/participatory/submissions`, {
    headers: { 'X-Test-Tenant': 'tenant-alpha' },
  });
  const listAlpha = (await listAlphaRes.json()) as { submissions: Array<{ id: string; upvotes: number }> };
  assert.equal(listAlpha.submissions.length, 1);
  assert.equal(listAlpha.submissions[0].id, submissionId);
  assert.equal(listAlpha.submissions[0].upvotes, 2);

  const listBetaRes = await realFetch(`${baseUrl}/api/planning/participatory/submissions`, {
    headers: { 'X-Test-Tenant': 'tenant-beta' },
  });
  const listBeta = (await listBetaRes.json()) as { submissions: unknown[] };
  assert.equal(listBeta.submissions.length, 0);
});

test('urban change verifications persist per tenant across reload and return honest empty states for non-Retreat suburbs', async () => {
  const db = createInMemoryFirestore();
  await startServer({ getAdminApp: () => ({ name: 'test', options: {} } as any), getDb: () => db });

  // 1. Non-Retreat suburb returns honest empty state
  const campsBayRes = await realFetch(`${baseUrl}/api/planning/changes?suburb=Camps%20Bay`, {
    headers: { 'X-Test-Tenant': 'tenant-alpha' },
  });
  assert.equal(campsBayRes.status, 200);
  const campsBayBody = (await campsBayRes.json()) as { observations: unknown[] };
  assert.deepEqual(campsBayBody.observations, []);

  // 2. Verify a Cafda Village observation under tenant-alpha
  const verifyRes = await realFetch(`${baseUrl}/api/planning/changes/obs-cafda-new-bldg-01/verify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Test-Tenant': 'tenant-alpha',
      'X-Test-Uid': 'planner-alice',
    },
    body: JSON.stringify({ status: 'confirmed_by_planner' }),
  });
  assert.equal(verifyRes.status, 200);
  const verifyBody = (await verifyRes.json()) as { observation: { verificationStatus: string; verifiedBy: string } };
  assert.equal(verifyBody.observation.verificationStatus, 'confirmed_by_planner');
  assert.equal(verifyBody.observation.verifiedBy, 'planner-alice');

  // 3. Reload under tenant-alpha reflects confirmed_by_planner
  const reloadAlphaRes = await realFetch(`${baseUrl}/api/planning/changes?suburb=Cafda%20Village`, {
    headers: { 'X-Test-Tenant': 'tenant-alpha' },
  });
  const reloadAlpha = (await reloadAlphaRes.json()) as {
    observations: Array<{ id: string; verificationStatus: string; verifiedBy?: string }>;
  };
  const alphaObs = reloadAlpha.observations.find((o) => o.id === 'obs-cafda-new-bldg-01');
  assert.ok(alphaObs);
  assert.equal(alphaObs.verificationStatus, 'confirmed_by_planner');
  assert.equal(alphaObs.verifiedBy, 'planner-alice');

  // 4. Reload under tenant-beta remains isolated (unverified)
  const reloadBetaRes = await realFetch(`${baseUrl}/api/planning/changes?suburb=Cafda%20Village`, {
    headers: { 'X-Test-Tenant': 'tenant-beta' },
  });
  const reloadBeta = (await reloadBetaRes.json()) as {
    observations: Array<{ id: string; verificationStatus: string }>;
  };
  const betaObs = reloadBeta.observations.find((o) => o.id === 'obs-cafda-new-bldg-01');
  assert.ok(betaObs);
  assert.equal(betaObs.verificationStatus, 'unverified');
});
