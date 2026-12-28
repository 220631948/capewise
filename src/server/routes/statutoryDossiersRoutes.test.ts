/**
 * ============================================================
 * FILE: src/server/routes/statutoryDossiersRoutes.test.ts
 * PURPOSE:
 *   Integration tests for auth- and tenant-scoped statutory dossier persistence
 *   endpoints (`GET`/`POST /api/projects/:projectId/statutory-dossiers` and
 *   `GET /api/projects/:projectId/statutory-dossiers/:dossierId`) and client
 *   error handling when persistence fails.
 *
 * RESPONSIBILITIES:
 *   - Verify fail-closed 500 when Firestore / Firebase Admin is uninitialized.
 *   - Verify versioned creation (v1) and authorized update (v2) of rezoning,
 *     heritage, and valuation appeal dossiers.
 *   - Verify strict cross-tenant and cross-user 403 isolation on reads & writes.
 *   - Verify super_admin access across tenants.
 *   - Verify input validation (invalid dossierType, provenance, payload size).
 *   - Verify frontend client surfaces honest errors on persistence failure.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response as ExpressResponse } from 'express';
import type { App } from 'firebase-admin/app';
import {
  createListStatutoryDossiersHandler,
  createGetStatutoryDossierHandler,
  createSaveStatutoryDossierHandler,
} from './statutoryDossiersRoutes.ts';
import { listStatutoryDossiers, saveStatutoryDossier } from '../../services/statutoryDossierClient.ts';

interface MockQueryState {
  filters: Array<{ field: string; op: string; value: unknown }>;
  orderByField: string | null;
  orderByDirection: 'asc' | 'desc';
  limitCount: number | null;
  selectFields: string[] | null;
}

class MockFirestoreDb {
  private collections = new Map<string, Map<string, Record<string, unknown>>>();
  public lastQuery: MockQueryState | null = null;

  public seed(collectionName: string, docId: string, data: Record<string, unknown>) {
    if (!this.collections.has(collectionName)) {
      this.collections.set(collectionName, new Map());
    }
    this.collections.get(collectionName)!.set(docId, { ...data });
  }

  private buildQuery(store: Map<string, Record<string, unknown>>, state: MockQueryState) {
    const query = {
      where: (field: string, op: string, value: unknown) =>
        this.buildQuery(store, {
          ...state,
          filters: [...state.filters, { field, op, value }],
        }),
      orderBy: (field: string, direction: 'asc' | 'desc' = 'asc') =>
        this.buildQuery(store, {
          ...state,
          orderByField: field,
          orderByDirection: direction,
        }),
      limit: (count: number) =>
        this.buildQuery(store, {
          ...state,
          limitCount: count,
        }),
      select: (...fields: string[]) =>
        this.buildQuery(store, {
          ...state,
          selectFields: fields,
        }),
      get: async () => {
        this.lastQuery = {
          filters: [...state.filters],
          orderByField: state.orderByField,
          orderByDirection: state.orderByDirection,
          limitCount: state.limitCount,
          selectFields: state.selectFields ? [...state.selectFields] : null,
        };

        let entries: Array<[string, Record<string, unknown>]> = [];
        for (const [id, data] of store.entries()) {
          const matches = state.filters.every((f) => f.op === '==' && data[f.field] === f.value);
          if (matches) {
            entries.push([id, data]);
          }
        }

        if (state.orderByField) {
          const field = state.orderByField;
          const dir = state.orderByDirection === 'desc' ? -1 : 1;
          entries.sort(([, a], [, b]) => {
            const aVal = a[field];
            const bVal = b[field];
            if (typeof aVal === 'number' && typeof bVal === 'number') {
              return (aVal - bVal) * dir;
            }
            return String(aVal ?? '').localeCompare(String(bVal ?? '')) * dir;
          });
        }

        if (typeof state.limitCount === 'number') {
          entries = entries.slice(0, state.limitCount);
        }

        const docs = entries.map(([id, data]) => {
          const projected: Record<string, unknown> = state.selectFields
            ? Object.fromEntries(
                state.selectFields
                  .filter((field) => Object.prototype.hasOwnProperty.call(data, field))
                  .map((field) => [field, structuredClone(data[field])])
              )
            : { ...data };
          return {
            id,
            data: () => ({ ...projected }),
          };
        });

        return { docs };
      },
    };
    return query;
  }

  public collection(name: string) {
    if (!this.collections.has(name)) {
      this.collections.set(name, new Map());
    }
    const store = this.collections.get(name)!;
    const baseQuery = this.buildQuery(store, {
      filters: [],
      orderByField: null,
      orderByDirection: 'asc',
      limitCount: null,
      selectFields: null,
    });
    return {
      doc: (id: string) => ({
        get: async () => ({
          exists: store.has(id),
          id,
          data: () => (store.has(id) ? { ...store.get(id)! } : undefined),
        }),
        set: async (data: Record<string, unknown>) => {
          // Ensure no undefined values reach Firestore
          const checkNoUndefined = (obj: unknown, path = ''): void => {
            if (obj === undefined) throw new Error(`Undefined value at ${path}`);
            if (obj && typeof obj === 'object') {
              for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
                checkNoUndefined(v, `${path}.${k}`);
              }
            }
          };
          checkNoUndefined(data);
          store.set(id, structuredClone(data));
        },
      }),
      where: baseQuery.where,
      orderBy: baseQuery.orderBy,
      limit: baseQuery.limit,
      select: baseQuery.select,
      get: baseQuery.get,
    };
  }
}

function makeMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
  } as unknown as ExpressResponse;
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

function makeAuthedReq(options: {
  uid: string;
  tenantId?: string | null;
  isSuperAdmin?: boolean;
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}): Request {
  return {
    params: options.params ?? {},
    query: options.query ?? {},
    body: options.body ?? {},
    auth: {
      decodedToken: { uid: options.uid, email: `${options.uid}@capewise.test` },
      identity: {
        uid: options.uid,
        email: `${options.uid}@capewise.test`,
        role: options.isSuperAdmin ? 'super_admin' : 'standard_user',
        isSuperAdmin: Boolean(options.isSuperAdmin),
        tenantId: options.tenantId ?? null,
      },
    },
  } as unknown as Request;
}

describe('statutoryDossiersRoutes auth isolation & persistence', () => {
  it('fails closed with 500 when Firebase Admin or Firestore is unavailable', async () => {
    const deps = { getDb: () => null, getAdminApp: () => null };
    const handler = createSaveStatutoryDossierHandler(deps);
    const req = makeAuthedReq({
      uid: 'user-a',
      tenantId: 'tenant-a',
      params: { projectId: 'proj-1' },
      body: {},
    });
    const mockRes = makeMockRes();
    await handler(req, mockRes.res, () => {});
    assert.strictEqual(mockRes.getStatus(), 500);
    assert.strictEqual(mockRes.getBody().code, 'PERSISTENCE_UNAVAILABLE');
  });

  it('persists versioned rezoning dossiers and increments version on authorized update', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-alpha', { ownerUid: 'user-a', tenantId: 'tenant-a' });
    const deps = {
      getDb: () => db,
      getAdminApp: () => ({} as any),
      now: () => new Date('2026-12-25T10:00:00.000Z'),
      generateId: () => 'sd-rezoning-001',
    };

    const saveHandler = createSaveStatutoryDossierHandler(deps);
    const getHandler = createGetStatutoryDossierHandler(deps);
    const listHandler = createListStatutoryDossiersHandler(deps);

    // Create v1
    const createRes = makeMockRes();
    await saveHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha' },
        body: {
          dossierId: null,
          dossierType: 'rezoning',
          erfNumber: '1423',
          parcelId: 'cct-1423',
          suburb: 'Bo-Kaap',
          title: 'Rezoning SR1 to GR2 — Erf 1423',
          provenance: {
            parcelSource: 'live-cadastre',
            heritageSource: null,
            datasetId: 'cct-property-featureserver',
            retrievedAt: '2026-12-25T10:00:00.000Z',
          },
          payload: { currentZoning: 'SR1', proposedZoning: 'GR2', notes: null },
        },
      }),
      createRes.res,
      () => {}
    );

    assert.strictEqual(createRes.getStatus(), 201);
    assert.strictEqual(createRes.getBody().dossier.id, 'sd-rezoning-001');
    assert.strictEqual(createRes.getBody().dossier.version, 1);

    // Update to v2 by same tenant colleague
    const updateRes = makeMockRes();
    await saveHandler(
      makeAuthedReq({
        uid: 'user-a2',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha' },
        body: {
          dossierId: 'sd-rezoning-001',
          dossierType: 'rezoning',
          erfNumber: '1423',
          parcelId: 'cct-1423',
          suburb: 'Bo-Kaap',
          title: 'Rezoning SR1 to GR4 — Erf 1423',
          provenance: {
            parcelSource: 'live-cadastre',
            heritageSource: null,
            datasetId: 'cct-property-featureserver',
            retrievedAt: '2026-12-25T10:05:00.000Z',
          },
          payload: { currentZoning: 'SR1', proposedZoning: 'GR4' },
        },
      }),
      updateRes.res,
      () => {}
    );

    assert.strictEqual(updateRes.getStatus(), 200);
    assert.strictEqual(updateRes.getBody().dossier.version, 2);

    // Hydrate by ID
    const getRes = makeMockRes();
    await getHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha', dossierId: 'sd-rezoning-001' },
      }),
      getRes.res,
      () => {}
    );
    assert.strictEqual(getRes.getStatus(), 200);
    assert.strictEqual(getRes.getBody().dossier.payload.proposedZoning, 'GR4');

    // List dossiers in project
    const listRes = makeMockRes();
    await listHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha' },
        query: { dossierType: 'rezoning' },
      }),
      listRes.res,
      () => {}
    );
    assert.strictEqual(listRes.getStatus(), 200);
    assert.strictEqual(listRes.getBody().dossiers.length, 1);
  });

  it('enforces strict tenant isolation (403) across workspaces and allows super_admin', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-alpha', { ownerUid: 'user-a', tenantId: 'tenant-a' });
    db.seed('statutory_dossiers', 'sd-secret-1', {
      id: 'sd-secret-1',
      projectId: 'proj-alpha',
      ownerUid: 'user-a',
      tenantId: 'tenant-a',
      dossierType: 'heritage',
      erfNumber: '1423',
      parcelId: 'wcgp-1423',
      suburb: 'Bo-Kaap',
      title: 'Heritage Screening — Erf 1423',
      version: 1,
      provenance: {
        parcelSource: 'DEMO_FIXTURE_CADASTRE',
        heritageSource: 'cct-odp-split3-live',
        datasetId: 'DATA-022',
        retrievedAt: '2026-12-25T10:00:00.000Z',
      },
      payload: { verdict: 'INSIDE_MAPPED_HPOZ' },
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    });

    const deps = { getDb: () => db, getAdminApp: () => ({} as any) };
    const listHandler = createListStatutoryDossiersHandler(deps);
    const getHandler = createGetStatutoryDossierHandler(deps);
    const saveHandler = createSaveStatutoryDossierHandler(deps);

    // Cross-tenant list denied
    const listDenied = makeMockRes();
    await listHandler(
      makeAuthedReq({
        uid: 'user-b',
        tenantId: 'tenant-b',
        params: { projectId: 'proj-alpha' },
      }),
      listDenied.res,
      () => {}
    );
    assert.strictEqual(listDenied.getStatus(), 403);

    // Cross-tenant GET denied
    const getDenied = makeMockRes();
    await getHandler(
      makeAuthedReq({
        uid: 'user-b',
        tenantId: 'tenant-b',
        params: { projectId: 'proj-alpha', dossierId: 'sd-secret-1' },
      }),
      getDenied.res,
      () => {}
    );
    assert.strictEqual(getDenied.getStatus(), 403);

    // Cross-tenant overwrite denied
    const saveDenied = makeMockRes();
    await saveHandler(
      makeAuthedReq({
        uid: 'user-b',
        tenantId: 'tenant-b',
        params: { projectId: 'proj-alpha' },
        body: {
          dossierId: 'sd-secret-1',
          dossierType: 'heritage',
          erfNumber: '1423',
          parcelId: 'wcgp-1423',
          suburb: 'Bo-Kaap',
          title: 'Tampered',
          provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
          payload: { tampered: true },
        },
      }),
      saveDenied.res,
      () => {}
    );
    assert.strictEqual(saveDenied.getStatus(), 403);

    // Super admin permitted
    const superGet = makeMockRes();
    await getHandler(
      makeAuthedReq({
        uid: 'admin-1',
        tenantId: null,
        isSuperAdmin: true,
        params: { projectId: 'proj-alpha', dossierId: 'sd-secret-1' },
      }),
      superGet.res,
      () => {}
    );
    assert.strictEqual(superGet.getStatus(), 200);
    assert.strictEqual(superGet.getBody().dossier.id, 'sd-secret-1');
  });

  it('rejects invalid dossierType and invalid provenance with 400', async () => {
    const db = new MockFirestoreDb();
    const deps = { getDb: () => db, getAdminApp: () => ({} as any) };
    const saveHandler = createSaveStatutoryDossierHandler(deps);

    const badTypeRes = makeMockRes();
    await saveHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-1' },
        body: {
          dossierType: 'unknown_type',
          erfNumber: '1423',
          parcelId: 'cct-1423',
          provenance: { parcelSource: 'live-cadastre' },
          payload: {},
        },
      }),
      badTypeRes.res,
      () => {}
    );
    assert.strictEqual(badTypeRes.getStatus(), 400);

    const badProvRes = makeMockRes();
    await saveHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-1' },
        body: {
          dossierType: 'rezoning',
          erfNumber: '1423',
          parcelId: 'cct-1423',
          provenance: { parcelSource: 'fabricated-source' },
          payload: {},
        },
      }),
      badProvRes.res,
      () => {}
    );
    assert.strictEqual(badProvRes.getStatus(), 400);
  });

  it('client surfaces honest error when backend persistence fails or user is unauthenticated', async () => {
    await assert.rejects(
      () =>
        saveStatutoryDossier(
          'proj-1',
          {
            dossierId: null,
            dossierType: 'rezoning',
            erfNumber: '1423',
            parcelId: 'cct-1423',
            suburb: 'Bo-Kaap',
            title: 'Test',
            provenance: {
              parcelSource: 'live-cadastre',
              heritageSource: null,
              datasetId: null,
              retrievedAt: '2026-12-25T10:00:00.000Z',
            },
            payload: {},
          },
          { getToken: async () => null }
        ),
      /Sign in required/
    );

    await assert.rejects(
      () =>
        saveStatutoryDossier(
          'proj-1',
          {
            dossierId: null,
            dossierType: 'rezoning',
            erfNumber: '1423',
            parcelId: 'cct-1423',
            suburb: 'Bo-Kaap',
            title: 'Test',
            provenance: {
              parcelSource: 'live-cadastre',
              heritageSource: null,
              datasetId: null,
              retrievedAt: '2026-12-25T10:00:00.000Z',
            },
            payload: {},
          },
          {
            getToken: async () => 'valid-token',
            apiBaseUrl: 'http://localhost:3000',
            fetchImpl: async () =>
              new globalThis.Response(JSON.stringify({ error: 'Database unavailable' }), {
                status: 500,
                headers: { 'Content-Type': 'application/json' },
              }),
          }
        ),
      /Database unavailable/
    );
  });

  it('projects metadata-only fields on list, pushes filters/order/limit to Firestore, and preserves payload on detail', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-alpha', { ownerUid: 'user-a', tenantId: 'tenant-a' });

    const largeBlob = 'x'.repeat(20_000);
    const seedDossier = (
      id: string,
      dossierType: 'rezoning' | 'heritage' | 'valuation_appeal',
      erfNumber: string,
      updatedAt: string
    ) => {
      db.seed('statutory_dossiers', id, {
        id,
        projectId: 'proj-alpha',
        ownerUid: 'user-a',
        tenantId: 'tenant-a',
        dossierType,
        erfNumber,
        parcelId: `cct-${erfNumber}`,
        suburb: 'Claremont',
        title: `${dossierType} — Erf ${erfNumber}`,
        version: 2,
        provenance: {
          parcelSource: 'live-cadastre',
          heritageSource: null,
          datasetId: 'cct-property-featureserver',
          retrievedAt: updatedAt,
        },
        payload: { draftNotes: largeBlob, erfNumber },
        createdAt: '2026-12-20T08:00:00.000Z',
        updatedAt,
      });
    };

    // Seed intentionally out of chronological order
    seedDossier('sd-1', 'rezoning', '1423', '2026-12-21T10:00:00.000Z');
    seedDossier('sd-2', 'heritage', '1423', '2026-12-24T10:00:00.000Z');
    seedDossier('sd-3', 'rezoning', '2415', '2026-12-25T10:00:00.000Z');
    seedDossier('sd-4', 'rezoning', '1423', '2026-12-23T10:00:00.000Z');
    seedDossier('sd-5', 'valuation_appeal', '2415', '2026-12-22T10:00:00.000Z');

    const deps = { getDb: () => db, getAdminApp: () => ({} as unknown as App) };
    const listHandler = createListStatutoryDossiersHandler(deps);
    const getHandler = createGetStatutoryDossierHandler(deps);

    // 1. Default list: metadata-only, descending updatedAt, default limit 50
    const defaultRes = makeMockRes();
    await listHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha' },
      }),
      defaultRes.res,
      () => {}
    );
    assert.strictEqual(defaultRes.getStatus(), 200);
    const allSummaries = defaultRes.getBody().dossiers as Array<Record<string, unknown>>;
    assert.deepStrictEqual(
      allSummaries.map((d) => d.id),
      ['sd-3', 'sd-2', 'sd-4', 'sd-5', 'sd-1']
    );
    for (const summary of allSummaries) {
      assert.strictEqual('payload' in summary, false);
      assert.strictEqual(summary.ownerUid, 'user-a');
      assert.strictEqual(summary.tenantId, 'tenant-a');
      assert.ok(summary.provenance);
    }
    assert.strictEqual(db.lastQuery?.orderByField, 'updatedAt');
    assert.strictEqual(db.lastQuery?.orderByDirection, 'desc');
    assert.strictEqual(db.lastQuery?.limitCount, 50);
    assert.ok(db.lastQuery?.selectFields?.includes('ownerUid'));
    assert.ok(db.lastQuery?.selectFields?.includes('tenantId'));
    assert.strictEqual(db.lastQuery?.selectFields?.includes('payload'), false);
    assert.ok(Buffer.byteLength(JSON.stringify(defaultRes.getBody()), 'utf8') < 5_000);

    // 2. Combined dossierType + erfNumber filters pushed to Firestore
    const filteredRes = makeMockRes();
    await listHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha' },
        query: { dossierType: 'rezoning', erfNumber: '1423' },
      }),
      filteredRes.res,
      () => {}
    );
    assert.strictEqual(filteredRes.getStatus(), 200);
    assert.deepStrictEqual(
      filteredRes.getBody().dossiers.map((d: Record<string, unknown>) => d.id),
      ['sd-4', 'sd-1']
    );
    assert.deepStrictEqual(db.lastQuery?.filters, [
      { field: 'projectId', op: '==', value: 'proj-alpha' },
      { field: 'dossierType', op: '==', value: 'rezoning' },
      { field: 'erfNumber', op: '==', value: '1423' },
    ]);

    // 3. Explicit limit and clamping of invalid/excessive limits to [1, 100]
    const limitedRes = makeMockRes();
    await listHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha' },
        query: { limit: '2' },
      }),
      limitedRes.res,
      () => {}
    );
    assert.strictEqual(limitedRes.getStatus(), 200);
    assert.deepStrictEqual(
      limitedRes.getBody().dossiers.map((d: Record<string, unknown>) => d.id),
      ['sd-3', 'sd-2']
    );
    assert.strictEqual(db.lastQuery?.limitCount, 2);

    const zeroLimitRes = makeMockRes();
    await listHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha' },
        query: { limit: '0' },
      }),
      zeroLimitRes.res,
      () => {}
    );
    assert.strictEqual(zeroLimitRes.getStatus(), 200);
    assert.strictEqual(db.lastQuery?.limitCount, 1);
    assert.strictEqual(zeroLimitRes.getBody().dossiers.length, 1);

    const excessiveLimitRes = makeMockRes();
    await listHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha' },
        query: { limit: '999' },
      }),
      excessiveLimitRes.res,
      () => {}
    );
    assert.strictEqual(excessiveLimitRes.getStatus(), 200);
    assert.strictEqual(db.lastQuery?.limitCount, 100);

    const invalidLimitRes = makeMockRes();
    await listHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha' },
        query: { limit: 'not-a-number' },
      }),
      invalidLimitRes.res,
      () => {}
    );
    assert.strictEqual(invalidLimitRes.getStatus(), 200);
    assert.strictEqual(db.lastQuery?.limitCount, 50);

    // 4. Detail endpoint still returns full payload intact
    const detailRes = makeMockRes();
    await getHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-alpha', dossierId: 'sd-3' },
      }),
      detailRes.res,
      () => {}
    );
    assert.strictEqual(detailRes.getStatus(), 200);
    assert.strictEqual(detailRes.getBody().dossier.payload.draftNotes, largeBlob);
  });

  it('listStatutoryDossiers client forwards optional limit query parameter', async () => {
    let capturedUrl = '';
    const result = await listStatutoryDossiers(
      'proj-alpha',
      { dossierType: 'rezoning', erfNumber: '1423', limit: 25 },
      {
        getToken: async () => 'valid-token',
        apiBaseUrl: 'http://localhost:3000',
        fetchImpl: async (input) => {
          capturedUrl = String(input);
          return new globalThis.Response(JSON.stringify({ success: true, dossiers: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      }
    );
    assert.deepStrictEqual(result, []);
    const parsed = new URL(capturedUrl);
    assert.strictEqual(parsed.pathname, '/api/projects/proj-alpha/statutory-dossiers');
    assert.strictEqual(parsed.searchParams.get('dossierType'), 'rezoning');
    assert.strictEqual(parsed.searchParams.get('erfNumber'), '1423');
    assert.strictEqual(parsed.searchParams.get('limit'), '25');
  });
});
