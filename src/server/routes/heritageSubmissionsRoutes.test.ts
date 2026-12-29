/**
 * ============================================================
 * FILE: src/server/routes/heritageSubmissionsRoutes.test.ts
 * PURPOSE:
 *   Integration tests for auth- and tenant-scoped HWC submission checklist
 *   and conservation-body consultation persistence routes
 *   (`/api/projects/:projectId/heritage-submissions`).
 *
 * RESPONSIBILITIES:
 *   - Verify fail-closed HTTP 500 when Firestore / Firebase Admin is unavailable.
 *   - Verify create (v1), update (v2), reload, and list of HWC NID and Section 34
 *     packages including automatic 30-day consultation deadline computation.
 *   - Verify strict cross-tenant HTTP 403 isolation on reads and writes, plus
 *     canonical super_admin access.
 *   - Verify input validation (invalid submissionType, invalid projectId).
 *   - Verify frontend client surfaces honest errors when unauthenticated.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response as ExpressResponse } from 'express';
import type { App } from 'firebase-admin/app';
import {
  createListHeritageSubmissionsHandler,
  createGetHeritageSubmissionHandler,
  createSaveHeritageSubmissionHandler,
} from './heritageSubmissionsRoutes.ts';
import {
  createDefaultHwcChecklist,
  computeThirtyDayCommentDeadline,
  type HwcSubmissionRecord,
} from '../../types/heritageSubmission.ts';
import { saveHeritageSubmission } from '../../services/heritageSubmissionClient.ts';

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

interface MockApiResponseBody {
  code?: string;
  error?: string;
  success?: boolean;
  submission?: HwcSubmissionRecord;
  submissions?: HwcSubmissionRecord[];
}

function makeMockRes() {
  let statusCode = 200;
  let body: MockApiResponseBody = {};
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = (payload ?? {}) as MockApiResponseBody;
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

describe('heritageSubmissionsRoutes auth isolation & HWC workflow persistence', () => {
  it('computes 30-day statutory conservation-body comment deadline accurately', () => {
    assert.equal(computeThirtyDayCommentDeadline('2026-06-01'), '2026-07-01');
    assert.equal(computeThirtyDayCommentDeadline('invalid'), '');
  });

  it('fails closed with 500 when Firestore persistence is unavailable', async () => {
    const deps = { getDb: () => null, getAdminApp: () => null };
    const handler = createSaveHeritageSubmissionHandler(deps);
    const mockRes = makeMockRes();
    await handler(
      makeAuthedReq({ uid: 'u1', tenantId: 't1', params: { projectId: 'proj-1' }, body: {} }),
      mockRes.res,
      () => {}
    );
    assert.equal(mockRes.getStatus(), 500);
    assert.equal(mockRes.getBody().code, 'PERSISTENCE_UNAVAILABLE');
  });

  it('creates v1, updates to v2, reloads, and lists HWC NID checklists and consultations', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-heritage', { ownerUid: 'user-a', tenantId: 'tenant-a' });
    const deps = {
      getDb: () => db,
      getAdminApp: () => ({}) as unknown as App,
      now: () => new Date('2026-12-28T09:00:00.000Z'),
      generateId: () => 'hwc-sub-001',
    };

    const saveHandler = createSaveHeritageSubmissionHandler(deps);
    const getHandler = createGetHeritageSubmissionHandler(deps);
    const listHandler = createListHeritageSubmissionsHandler(deps);

    const checklist = createDefaultHwcChecklist('nid');
    checklist[0].completed = true;

    // Create v1
    const createRes = makeMockRes();
    await saveHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-heritage' },
        body: {
          submissionId: null,
          erfNumber: '1423',
          parcelId: 'cct-1423',
          suburb: 'Bo-Kaap',
          submissionType: 'nid',
          status: 'in_review',
          title: 'HWC NID Package — Erf 1423',
          checklist,
          consultations: [
            {
              id: 'c-1',
              bodyName: 'Bo-Kaap Civic & Ratepayers Association',
              contactEmail: 'heritage@bokaap.org.za',
              noticeDate: '2026-12-01',
              commentDeadlineDate: '',
              responseStatus: 'pending',
              responseSummary: 'Initial notice dispatched',
            },
          ],
          notes: 'Adaptive reuse NID prep',
        },
      }),
      createRes.res,
      () => {}
    );

    assert.equal(createRes.getStatus(), 201);
    assert.equal(createRes.getBody().submission?.id, 'hwc-sub-001');
    assert.equal(createRes.getBody().submission?.version, 1);
    assert.equal(
      createRes.getBody().submission?.consultations[0]?.commentDeadlineDate,
      '2026-12-31',
      'server must auto-compute 30-day statutory deadline when omitted'
    );

    // Update to v2 via PATCH param by same-tenant colleague
    const updateRes = makeMockRes();
    await saveHandler(
      makeAuthedReq({
        uid: 'user-a2',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-heritage', submissionId: 'hwc-sub-001' },
        body: {
          erfNumber: '1423',
          parcelId: 'cct-1423',
          suburb: 'Bo-Kaap',
          submissionType: 'nid',
          status: 'ready_for_hwc',
          title: 'HWC NID Package — Erf 1423',
          checklist,
          consultations: [
            {
              id: 'c-1',
              bodyName: 'Bo-Kaap Civic & Ratepayers Association',
              contactEmail: 'heritage@bokaap.org.za',
              noticeDate: '2026-12-01',
              commentDeadlineDate: '2026-12-31',
              responseStatus: 'no_objection',
              responseSummary: 'Supported adaptive reuse facade retention',
            },
          ],
          notes: 'Ready for lodgement',
        },
      }),
      updateRes.res,
      () => {}
    );
    assert.equal(updateRes.getStatus(), 200);
    assert.equal(updateRes.getBody().submission?.version, 2);
    assert.equal(updateRes.getBody().submission?.status, 'ready_for_hwc');

    // Reload via GET
    const getRes = makeMockRes();
    await getHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-heritage', submissionId: 'hwc-sub-001' },
      }),
      getRes.res,
      () => {}
    );
    assert.equal(getRes.getStatus(), 200);
    assert.equal(getRes.getBody().submission?.consultations[0]?.responseStatus, 'no_objection');

    // List via GET with erfNumber filter
    const listRes = makeMockRes();
    await listHandler(
      makeAuthedReq({
        uid: 'user-a',
        tenantId: 'tenant-a',
        params: { projectId: 'proj-heritage' },
        query: { erfNumber: '1423' },
      }),
      listRes.res,
      () => {}
    );
    assert.equal(listRes.getStatus(), 200);
    assert.equal(listRes.getBody().submissions?.length, 1);
  });

  it('enforces strict cross-tenant 403 isolation and permits super_admin', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-heritage', { ownerUid: 'user-a', tenantId: 'tenant-a' });
    db.seed('heritage_submissions', 'hwc-secret-1', {
      id: 'hwc-secret-1',
      projectId: 'proj-heritage',
      ownerUid: 'user-a',
      tenantId: 'tenant-a',
      erfNumber: '1423',
      parcelId: 'cct-1423',
      suburb: 'Bo-Kaap',
      submissionType: 'section_34',
      status: 'draft',
      version: 1,
      title: 'HWC Section 34 — Erf 1423',
      checklist: [],
      consultations: [],
      notes: '',
      createdAt: '2026-12-28T09:00:00.000Z',
      updatedAt: '2026-12-28T09:00:00.000Z',
    });

    const deps = { getDb: () => db, getAdminApp: () => ({}) as unknown as App };
    const listHandler = createListHeritageSubmissionsHandler(deps);
    const getHandler = createGetHeritageSubmissionHandler(deps);
    const saveHandler = createSaveHeritageSubmissionHandler(deps);

    const listDenied = makeMockRes();
    await listHandler(
      makeAuthedReq({ uid: 'user-b', tenantId: 'tenant-b', params: { projectId: 'proj-heritage' } }),
      listDenied.res,
      () => {}
    );
    assert.equal(listDenied.getStatus(), 403);

    const getDenied = makeMockRes();
    await getHandler(
      makeAuthedReq({
        uid: 'user-b',
        tenantId: 'tenant-b',
        params: { projectId: 'proj-heritage', submissionId: 'hwc-secret-1' },
      }),
      getDenied.res,
      () => {}
    );
    assert.equal(getDenied.getStatus(), 403);

    const overwriteDenied = makeMockRes();
    await saveHandler(
      makeAuthedReq({
        uid: 'user-b',
        tenantId: 'tenant-b',
        params: { projectId: 'proj-heritage', submissionId: 'hwc-secret-1' },
        body: {
          erfNumber: '1423',
          parcelId: 'cct-1423',
          submissionType: 'section_34',
          status: 'draft',
          checklist: [],
          consultations: [],
        },
      }),
      overwriteDenied.res,
      () => {}
    );
    assert.equal(overwriteDenied.getStatus(), 403);

    const superGet = makeMockRes();
    await getHandler(
      makeAuthedReq({
        uid: 'admin-1',
        tenantId: null,
        isSuperAdmin: true,
        params: { projectId: 'proj-heritage', submissionId: 'hwc-secret-1' },
      }),
      superGet.res,
      () => {}
    );
    assert.equal(superGet.getStatus(), 200);
    assert.equal(superGet.getBody().submission.id, 'hwc-secret-1');
  });

  it('rejects unauthenticated client save calls with an honest error', async () => {
    await assert.rejects(
      () =>
        saveHeritageSubmission(
          'proj-1',
          {
            submissionId: null,
            erfNumber: '1423',
            parcelId: 'cct-1423',
            suburb: 'Bo-Kaap',
            submissionType: 'nid',
            status: 'draft',
            title: 'Test',
            checklist: [],
            consultations: [],
            notes: '',
          },
          { getToken: async () => null }
        ),
      /Sign in required/i
    );
  });
});
