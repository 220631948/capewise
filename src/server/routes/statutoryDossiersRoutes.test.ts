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
import { saveStatutoryDossier } from '../../services/statutoryDossierClient.ts';

class MockFirestoreDb {
  private collections = new Map<string, Map<string, Record<string, unknown>>>();

  public seed(collectionName: string, docId: string, data: Record<string, unknown>) {
    if (!this.collections.has(collectionName)) {
      this.collections.set(collectionName, new Map());
    }
    this.collections.get(collectionName)!.set(docId, { ...data });
  }

  public collection(name: string) {
    if (!this.collections.has(name)) {
      this.collections.set(name, new Map());
    }
    const store = this.collections.get(name)!;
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
      where: (field: string, op: string, value: unknown) => ({
        get: async () => {
          const docs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
          for (const [id, data] of store.entries()) {
            if (op === '==' && data[field] === value) {
              docs.push({ id, data: () => ({ ...data }) });
            }
          }
          return { docs };
        },
      }),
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
  role?: string | null;
  isSuperAdmin?: boolean;
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}): Request {
  const resolvedRole =
    options.role !== undefined
      ? options.role
      : options.isSuperAdmin
        ? 'super_admin'
        : 'standard_user';
  return {
    params: options.params ?? {},
    query: options.query ?? {},
    body: options.body ?? {},
    auth: {
      decodedToken: { uid: options.uid, email: `${options.uid}@capewise.test` },
      identity: {
        uid: options.uid,
        email: `${options.uid}@capewise.test`,
        role: resolvedRole,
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
    assert.strictEqual(updateRes.getBody().dossier.ownerUid, 'user-a');
    assert.strictEqual(updateRes.getBody().dossier.tenantId, 'tenant-a');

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

  it('denies offboarded or reassigned former owners on list, get, and save (including default workspace)', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-alpha', { ownerUid: 'user-a', tenantId: 'tenant-a' });
    db.seed('statutory_dossiers', 'sd-org-1', {
      id: 'sd-org-1',
      projectId: 'proj-alpha',
      ownerUid: 'user-a',
      tenantId: 'tenant-a',
      dossierType: 'rezoning',
      erfNumber: '1423',
      parcelId: 'cct-1423',
      suburb: 'Bo-Kaap',
      title: 'Org Dossier',
      version: 1,
      provenance: {
        parcelSource: 'live-cadastre',
        heritageSource: null,
        datasetId: null,
        retrievedAt: '2026-12-25T10:00:00.000Z',
      },
      payload: { currentZoning: 'SR1' },
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    });
    // Dossier under an unsaved Default Workspace project (no saved_projects doc)
    db.seed('statutory_dossiers', 'sd-default-org', {
      id: 'sd-default-org',
      projectId: 'default-workspace',
      ownerUid: 'user-a',
      tenantId: 'tenant-a',
      dossierType: 'heritage',
      erfNumber: '9001',
      parcelId: 'cct-9001',
      suburb: 'Gardens',
      title: 'Default Workspace Org Dossier',
      version: 1,
      provenance: {
        parcelSource: 'live-cadastre',
        heritageSource: 'cct-odp-split3-live',
        datasetId: null,
        retrievedAt: '2026-12-25T10:00:00.000Z',
      },
      payload: { verdict: 'OUTSIDE_HPOZ' },
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    });

    const deps = { getDb: () => db, getAdminApp: () => ({} as unknown as App) };
    const listHandler = createListStatutoryDossiersHandler(deps);
    const getHandler = createGetStatutoryDossierHandler(deps);
    const saveHandler = createSaveStatutoryDossierHandler(deps);

    for (const reassignedTenant of [null, 'tenant-b']) {
      // Saved project: list, get, and save all 403
      const listRes = makeMockRes();
      await listHandler(
        makeAuthedReq({
          uid: 'user-a',
          tenantId: reassignedTenant,
          params: { projectId: 'proj-alpha' },
        }),
        listRes.res,
        () => {}
      );
      assert.strictEqual(listRes.getStatus(), 403);

      const getRes = makeMockRes();
      await getHandler(
        makeAuthedReq({
          uid: 'user-a',
          tenantId: reassignedTenant,
          params: { projectId: 'proj-alpha', dossierId: 'sd-org-1' },
        }),
        getRes.res,
        () => {}
      );
      assert.strictEqual(getRes.getStatus(), 403);

      const saveRes = makeMockRes();
      await saveHandler(
        makeAuthedReq({
          uid: 'user-a',
          tenantId: reassignedTenant,
          params: { projectId: 'proj-alpha' },
          body: {
            dossierId: 'sd-org-1',
            dossierType: 'rezoning',
            erfNumber: '1423',
            parcelId: 'cct-1423',
            provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
            payload: { tampered: true },
          },
        }),
        saveRes.res,
        () => {}
      );
      assert.strictEqual(saveRes.getStatus(), 403);

      // Missing saved_projects doc (Default Workspace): get & save 403, list excludes org dossier
      const defaultListRes = makeMockRes();
      await listHandler(
        makeAuthedReq({
          uid: 'user-a',
          tenantId: reassignedTenant,
          params: { projectId: 'default-workspace' },
        }),
        defaultListRes.res,
        () => {}
      );
      assert.strictEqual(defaultListRes.getStatus(), 200);
      assert.strictEqual(defaultListRes.getBody().dossiers.length, 0);

      const defaultGetRes = makeMockRes();
      await getHandler(
        makeAuthedReq({
          uid: 'user-a',
          tenantId: reassignedTenant,
          params: { projectId: 'default-workspace', dossierId: 'sd-default-org' },
        }),
        defaultGetRes.res,
        () => {}
      );
      assert.strictEqual(defaultGetRes.getStatus(), 403);

      const defaultSaveRes = makeMockRes();
      await saveHandler(
        makeAuthedReq({
          uid: 'user-a',
          tenantId: reassignedTenant,
          params: { projectId: 'default-workspace' },
          body: {
            dossierId: 'sd-default-org',
            dossierType: 'heritage',
            erfNumber: '9001',
            parcelId: 'cct-9001',
            provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
            payload: { tampered: true },
          },
        }),
        defaultSaveRes.res,
        () => {}
      );
      assert.strictEqual(defaultSaveRes.getStatus(), 403);
    }
  });

  it('permits solo-record owner access when tenantId is empty or equals uid, and blocks other solo users', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-solo-null', { ownerUid: 'solo-1', tenantId: null });
    db.seed('saved_projects', 'proj-solo-uid', { ownerUid: 'solo-1', tenantId: 'solo-1' });
    db.seed('statutory_dossiers', 'sd-solo-null', {
      id: 'sd-solo-null',
      projectId: 'proj-solo-null',
      ownerUid: 'solo-1',
      tenantId: null,
      dossierType: 'rezoning',
      erfNumber: '500',
      parcelId: 'cct-500',
      suburb: 'Claremont',
      title: 'Solo Null Tenant Dossier',
      version: 1,
      provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
      payload: { zone: 'SR1' },
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    });
    db.seed('statutory_dossiers', 'sd-solo-uid', {
      id: 'sd-solo-uid',
      projectId: 'proj-solo-uid',
      ownerUid: 'solo-1',
      tenantId: 'solo-1',
      dossierType: 'valuation_appeal',
      erfNumber: '501',
      parcelId: 'cct-501',
      suburb: 'Claremont',
      title: 'Solo UID Tenant Dossier',
      version: 1,
      provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
      payload: { marketValue: 2500000 },
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    });

    const deps = { getDb: () => db, getAdminApp: () => ({} as unknown as App) };
    const listHandler = createListStatutoryDossiersHandler(deps);
    const getHandler = createGetStatutoryDossierHandler(deps);
    const saveHandler = createSaveStatutoryDossierHandler(deps);

    // Owner succeeds on both solo projects
    for (const [projectId, dossierId] of [
      ['proj-solo-null', 'sd-solo-null'],
      ['proj-solo-uid', 'sd-solo-uid'],
    ]) {
      const listRes = makeMockRes();
      await listHandler(
        makeAuthedReq({ uid: 'solo-1', tenantId: null, params: { projectId } }),
        listRes.res,
        () => {}
      );
      assert.strictEqual(listRes.getStatus(), 200);
      assert.strictEqual(listRes.getBody().dossiers.length, 1);

      const getRes = makeMockRes();
      await getHandler(
        makeAuthedReq({ uid: 'solo-1', tenantId: null, params: { projectId, dossierId } }),
        getRes.res,
        () => {}
      );
      assert.strictEqual(getRes.getStatus(), 200);

      const saveRes = makeMockRes();
      await saveHandler(
        makeAuthedReq({
          uid: 'solo-1',
          tenantId: null,
          params: { projectId },
          body: {
            dossierId,
            dossierType: 'rezoning',
            erfNumber: '500',
            parcelId: 'cct-500',
            provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
            payload: { updated: true },
          },
        }),
        saveRes.res,
        () => {}
      );
      assert.strictEqual(saveRes.getStatus(), 200);
      assert.strictEqual(saveRes.getBody().dossier.ownerUid, 'solo-1');
    }

    // Another solo user is denied
    const otherGetRes = makeMockRes();
    await getHandler(
      makeAuthedReq({
        uid: 'solo-2',
        tenantId: null,
        params: { projectId: 'proj-solo-null', dossierId: 'sd-solo-null' },
      }),
      otherGetRes.res,
      () => {}
    );
    assert.strictEqual(otherGetRes.getStatus(), 403);
  });

  it('denies viewer and null roles from saving dossiers while preserving viewer read access', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-alpha', { ownerUid: 'user-a', tenantId: 'tenant-a' });
    db.seed('statutory_dossiers', 'sd-view-1', {
      id: 'sd-view-1',
      projectId: 'proj-alpha',
      ownerUid: 'user-a',
      tenantId: 'tenant-a',
      dossierType: 'rezoning',
      erfNumber: '1423',
      parcelId: 'cct-1423',
      suburb: 'Bo-Kaap',
      title: 'Shared Dossier',
      version: 1,
      provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
      payload: { currentZoning: 'SR1' },
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    });

    const deps = { getDb: () => db, getAdminApp: () => ({} as unknown as App) };
    const listHandler = createListStatutoryDossiersHandler(deps);
    const getHandler = createGetStatutoryDossierHandler(deps);
    const saveHandler = createSaveStatutoryDossierHandler(deps);

    // Viewer can list and get
    const listRes = makeMockRes();
    await listHandler(
      makeAuthedReq({
        uid: 'viewer-1',
        tenantId: 'tenant-a',
        role: 'viewer',
        params: { projectId: 'proj-alpha' },
      }),
      listRes.res,
      () => {}
    );
    assert.strictEqual(listRes.getStatus(), 200);
    assert.strictEqual(listRes.getBody().dossiers.length, 1);

    const getRes = makeMockRes();
    await getHandler(
      makeAuthedReq({
        uid: 'viewer-1',
        tenantId: 'tenant-a',
        role: 'viewer',
        params: { projectId: 'proj-alpha', dossierId: 'sd-view-1' },
      }),
      getRes.res,
      () => {}
    );
    assert.strictEqual(getRes.getStatus(), 200);

    // Viewer and null role are rejected with 403 on save (create and update)
    for (const disallowedRole of ['viewer', null]) {
      for (const targetDossierId of [null, 'sd-view-1']) {
        const saveRes = makeMockRes();
        await saveHandler(
          makeAuthedReq({
            uid: 'viewer-1',
            tenantId: 'tenant-a',
            role: disallowedRole,
            params: { projectId: 'proj-alpha' },
            body: {
              dossierId: targetDossierId,
              dossierType: 'rezoning',
              erfNumber: '1423',
              parcelId: 'cct-1423',
              provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
              payload: { currentZoning: 'GR4' },
            },
          }),
          saveRes.res,
          () => {}
        );
        assert.strictEqual(saveRes.getStatus(), 403);
        assert.strictEqual(saveRes.getBody().code, 'FORBIDDEN');
      }
    }
  });

  it('preserves ownerUid and tenantId on colleague and super_admin updates, and backfills blank legacy ownerUid', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-alpha', { ownerUid: 'user-a', tenantId: 'tenant-a' });
    db.seed('statutory_dossiers', 'sd-legacy-1', {
      id: 'sd-legacy-1',
      projectId: 'proj-alpha',
      ownerUid: '',
      tenantId: 'tenant-a',
      dossierType: 'heritage',
      erfNumber: '777',
      parcelId: 'cct-777',
      suburb: 'Sea Point',
      title: 'Legacy Dossier',
      version: 1,
      provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
      payload: { legacy: true },
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    });

    const deps = { getDb: () => db, getAdminApp: () => ({} as unknown as App) };
    const saveHandler = createSaveStatutoryDossierHandler(deps);

    // First update by analyst backfills blank ownerUid and preserves tenantId
    const legacyUpdateRes = makeMockRes();
    await saveHandler(
      makeAuthedReq({
        uid: 'analyst-1',
        tenantId: 'tenant-a',
        role: 'analyst',
        params: { projectId: 'proj-alpha' },
        body: {
          dossierId: 'sd-legacy-1',
          dossierType: 'heritage',
          erfNumber: '777',
          parcelId: 'cct-777',
          provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
          payload: { legacy: false },
        },
      }),
      legacyUpdateRes.res,
      () => {}
    );
    assert.strictEqual(legacyUpdateRes.getStatus(), 200);
    assert.strictEqual(legacyUpdateRes.getBody().dossier.ownerUid, 'analyst-1');
    assert.strictEqual(legacyUpdateRes.getBody().dossier.tenantId, 'tenant-a');
    assert.strictEqual(legacyUpdateRes.getBody().dossier.version, 2);

    // Subsequent super_admin update preserves analyst-1 as ownerUid and tenant-a as tenantId
    const superUpdateRes = makeMockRes();
    await saveHandler(
      makeAuthedReq({
        uid: 'admin-1',
        tenantId: null,
        isSuperAdmin: true,
        params: { projectId: 'proj-alpha' },
        body: {
          dossierId: 'sd-legacy-1',
          dossierType: 'heritage',
          erfNumber: '777',
          parcelId: 'cct-777',
          provenance: { parcelSource: 'live-cadastre', heritageSource: null, datasetId: null, retrievedAt: '2026-12-25T10:00:00.000Z' },
          payload: { reviewedByAdmin: true },
        },
      }),
      superUpdateRes.res,
      () => {}
    );
    assert.strictEqual(superUpdateRes.getStatus(), 200);
    assert.strictEqual(superUpdateRes.getBody().dossier.ownerUid, 'analyst-1');
    assert.strictEqual(superUpdateRes.getBody().dossier.tenantId, 'tenant-a');
    assert.strictEqual(superUpdateRes.getBody().dossier.version, 3);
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
});
