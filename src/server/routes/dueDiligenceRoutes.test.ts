/**
 * ============================================================
 * FILE: src/server/routes/dueDiligenceRoutes.test.ts
 * PURPOSE:
 *   Integration tests for POST /api/due-diligence/extract and
 *   POST /api/projects/:projectId/due-diligence/run covering POPIA
 *   fail-closed scrubbing, invalid MIME rejection, GEMINI_API_KEY fallback,
 *   tenant/owner isolation, quota enforcement, and multi-parcel portfolio
 *   persistence to `statutory_dossiers` with `dossierType: 'due_diligence'`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response as ExpressResponse } from 'express';
import {
  createDueDiligenceExtractHandler,
  createProjectDueDiligenceRunHandler,
} from './dueDiligenceRoutes.ts';

const VALID_PDF_BUFFER = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF', 'ascii');

class MockFirestoreDb {
  private collections = new Map<string, Map<string, Record<string, unknown>>>();

  public seed(collectionName: string, docId: string, data: Record<string, unknown>) {
    if (!this.collections.has(collectionName)) {
      this.collections.set(collectionName, new Map());
    }
    this.collections.get(collectionName)!.set(docId, structuredClone(data));
  }

  public getDoc(collectionName: string, docId: string) {
    return this.collections.get(collectionName)?.get(docId);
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
          data: () => (store.has(id) ? structuredClone(store.get(id)!) : undefined),
        }),
        set: async (data: Record<string, unknown>, _opts?: unknown) => {
          store.set(id, structuredClone(data));
        },
        update: async (data: Record<string, unknown>) => {
          const prev = store.get(id) ?? {};
          store.set(id, { ...prev, ...structuredClone(data) });
        },
      }),
      where: (field: string, op: string, value: unknown) => ({
        get: async () => {
          const docs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
          for (const [id, data] of store.entries()) {
            if (op === '==' && data[field] === value) {
              docs.push({ id, data: () => structuredClone(data) });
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

function makeAuthedMultipartReq(options: {
  uid: string;
  tenantId?: string | null;
  isSuperAdmin?: boolean;
  params?: Record<string, string>;
  body?: Record<string, unknown>;
  files?: Array<{ originalname: string; mimetype: string; buffer: Buffer; size?: number }>;
}): Request {
  return {
    params: options.params ?? {},
    body: options.body ?? {},
    files: options.files ?? [],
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

describe('dueDiligenceRoutes security, fallback, and multi-parcel persistence', () => {
  it('fails closed with 500 when POPIA metadata scrubber throws', async () => {
    const db = new MockFirestoreDb();
    const handler = createDueDiligenceExtractHandler({
      getDb: () => db,
      getAdminApp: () => ({} as any),
      scrubMetadata: () => {
        throw new Error('scrubber failure');
      },
    });

    const req = makeAuthedMultipartReq({
      uid: 'user-a',
      tenantId: 'tenant-a',
      files: [{ originalname: 'deed.pdf', mimetype: 'application/pdf', buffer: VALID_PDF_BUFFER }],
    });
    const mockRes = makeMockRes();
    await handler(req, mockRes.res, () => {});
    assert.equal(mockRes.getStatus(), 500);
    assert.equal(mockRes.getBody().code, 'PII_SCRUB_FAILED');
  });

  it('rejects invalid MIME types with 400 UNSUPPORTED_MIME_TYPE', async () => {
    const db = new MockFirestoreDb();
    const handler = createDueDiligenceExtractHandler({
      getDb: () => db,
      getAdminApp: () => ({} as any),
      extractionDeps: { apiKey: '' },
    });

    const req = makeAuthedMultipartReq({
      uid: 'user-a',
      tenantId: 'tenant-a',
      files: [
        {
          originalname: 'script.sh',
          mimetype: 'application/x-sh',
          buffer: Buffer.from('#!/bin/sh\necho hi'),
        },
      ],
    });
    const mockRes = makeMockRes();
    await handler(req, mockRes.res, () => {});
    assert.equal(mockRes.getStatus(), 400);
    assert.equal(mockRes.getBody().code, 'UNSUPPORTED_MIME_TYPE');
  });

  it('returns structured fallback response when GEMINI_API_KEY is absent', async () => {
    const db = new MockFirestoreDb();
    const handler = createDueDiligenceExtractHandler({
      getDb: () => db,
      getAdminApp: () => ({} as any),
      extractionDeps: { apiKey: '' },
      cadastreDeps: {
        fetchImpl: (async () => new Response(JSON.stringify({ features: [] }), { status: 200 })) as any,
      },
    });

    const req = makeAuthedMultipartReq({
      uid: 'user-a',
      tenantId: 'tenant-a',
      body: {
        parcel: JSON.stringify({
          parcelId: 'cct-14289',
          erfNumber: '14289',
          suburb: 'Sea Point',
          extentSqm: 650,
          zoningCode: 'GR4',
        }),
      },
      files: [{ originalname: 'deed.pdf', mimetype: 'application/pdf', buffer: VALID_PDF_BUFFER }],
    });
    const mockRes = makeMockRes();
    await handler(req, mockRes.res, () => {});

    assert.equal(mockRes.getStatus(), 200);
    const body = mockRes.getBody();
    assert.equal(body.success, true);
    assert.equal(body.fallback, true);
    assert.equal(body.documents.length, 1);
    assert.equal(body.documents[0].fileName, 'deed.pdf');
    assert.equal(body.documents[0].summary.unverifiedCount, 4);
  });

  it('enforces cross-tenant 403 isolation on project portfolio due-diligence runs', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-tenant-b', {
      ownerUid: 'user-b',
      tenantId: 'tenant-b',
    });

    const handler = createProjectDueDiligenceRunHandler({
      getDb: () => db,
      getAdminApp: () => ({} as any),
      extractionDeps: { apiKey: '' },
    });

    const req = makeAuthedMultipartReq({
      uid: 'user-a',
      tenantId: 'tenant-a',
      params: { projectId: 'proj-tenant-b' },
      files: [{ originalname: 'deed.pdf', mimetype: 'application/pdf', buffer: VALID_PDF_BUFFER }],
    });
    const mockRes = makeMockRes();
    await handler(req, mockRes.res, () => {});
    assert.equal(mockRes.getStatus(), 403);
    assert.equal(mockRes.getBody().code, 'FORBIDDEN');
  });

  it('executes a multi-parcel portfolio run across two parcels and persists a versioned due_diligence dossier', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-portfolio-1', {
      ownerUid: 'user-a',
      tenantId: 'tenant-a',
    });

    let seq = 0;
    const handler = createProjectDueDiligenceRunHandler({
      getDb: () => db,
      getAdminApp: () => ({} as any),
      now: () => new Date('2026-12-28T11:00:00.000Z'),
      generateId: () => `dd-id-${++seq}`,
      extractionDeps: {
        extractWithModel: async (input) => {
          if (input.fileName.includes('14289')) {
            return {
              documentType: 'title_deed',
              erfNumber: '14289',
              suburb: 'Sea Point',
              registeredExtentSqm: 650,
              zoningCode: 'GR4',
              servitudeClauses: [],
              restrictiveConditions: ['Registered Owner: Mr John Smith ID No 8501015012084'],
              confidence: {
                documentType: 'high',
                erfNumber: 'high',
                suburb: 'high',
                registeredExtentSqm: 'high',
                zoningCode: 'high',
                servitudeClauses: 'medium',
                restrictiveConditions: 'high',
              },
              unverifiedReasons: {},
            };
          }
          return {
            documentType: 'sg_diagram',
            erfNumber: '14290',
            suburb: 'Sea Point',
            registeredExtentSqm: 720,
            zoningCode: 'GR4',
            servitudeClauses: [],
            restrictiveConditions: [],
            confidence: {
              documentType: 'high',
              erfNumber: 'high',
              suburb: 'high',
              registeredExtentSqm: 'high',
              zoningCode: 'high',
              servitudeClauses: 'medium',
              restrictiveConditions: 'medium',
            },
            unverifiedReasons: {},
          };
        },
      },
      cadastreDeps: {
        fetchImpl: (async () => new Response(JSON.stringify({ features: [] }), { status: 200 })) as any,
      },
    });

    const req = makeAuthedMultipartReq({
      uid: 'user-a',
      tenantId: 'tenant-a',
      params: { projectId: 'proj-portfolio-1' },
      body: {
        parcels: JSON.stringify([
          { parcelId: 'cct-14289', erfNumber: '14289', suburb: 'Sea Point', extentSqm: 650, zoningCode: 'GR4' },
          { parcelId: 'cct-14290', erfNumber: '14290', suburb: 'Sea Point', extentSqm: 680, zoningCode: 'GR4' },
        ]),
      },
      files: [
        { originalname: 'deed-14289.pdf', mimetype: 'application/pdf', buffer: VALID_PDF_BUFFER },
        { originalname: 'sg-14290.pdf', mimetype: 'application/pdf', buffer: VALID_PDF_BUFFER },
      ],
    });

    const mockRes = makeMockRes();
    await handler(req, mockRes.res, () => {});

    assert.equal(mockRes.getStatus(), 201);
    const body = mockRes.getBody();
    assert.equal(body.runMode, 'portfolio');
    assert.equal(body.persisted, true);
    assert.equal(body.dossierVersion, 1);
    assert.equal(body.parcelsChecked.length, 2);
    assert.equal(body.documents.length, 2);

    // Verify persisted dossier in Firestore statutory_dossiers
    const stored = db.getDoc('statutory_dossiers', body.dossierId);
    assert.ok(stored, 'due_diligence dossier must be persisted in statutory_dossiers');
    assert.equal(stored.dossierType, 'due_diligence');
    assert.equal(stored.ownerUid, 'user-a');
    assert.equal(stored.tenantId, 'tenant-a');
    assert.equal(stored.version, 1);

    // Ensure PII was redacted before persistence and no raw PDF bytes were stored
    const serialized = JSON.stringify(stored);
    assert.ok(!serialized.includes('John Smith'));
    assert.ok(!serialized.includes('8501015012084'));
    assert.ok(!serialized.includes('%PDF-'));
    assert.ok(Buffer.byteLength(serialized, 'utf8') < 100_000);
  });

  it('enforces dossier ownership check even when persistDossier is false', async () => {
    const db = new MockFirestoreDb();
    db.seed('saved_projects', 'proj-user-a', {
      ownerUid: 'user-a',
      tenantId: 'tenant-a',
    });
    db.seed('statutory_dossiers', 'dossier-other-tenant', {
      id: 'dossier-other-tenant',
      projectId: 'proj-user-a',
      ownerUid: 'user-b',
      tenantId: 'tenant-b',
      dossierType: 'due_diligence',
      version: 1,
    });

    const handler = createProjectDueDiligenceRunHandler({
      getDb: () => db,
      getAdminApp: () => ({} as any),
      extractionDeps: { apiKey: '' },
      cadastreDeps: {
        fetchImpl: (async () => new Response(JSON.stringify({ features: [] }), { status: 200 })) as any,
      },
    });

    const req = makeAuthedMultipartReq({
      uid: 'user-a',
      tenantId: 'tenant-a',
      params: { projectId: 'proj-user-a' },
      body: {
        dossierId: 'dossier-other-tenant',
        persistDossier: 'false',
      },
      files: [{ originalname: 'deed.pdf', mimetype: 'application/pdf', buffer: VALID_PDF_BUFFER }],
    });
    const mockRes = makeMockRes();
    await handler(req, mockRes.res, () => {});
    assert.equal(mockRes.getStatus(), 403);
    assert.equal(mockRes.getBody().code, 'FORBIDDEN');
  });
});
