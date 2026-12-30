/**
 * ============================================================
 * FILE: src/server/routes/schemeReconcileRoutes.test.ts
 * PURPOSE:
 *   HTTP-level authorization and input validation regression tests for
 *   POST /api/schemes/reconcile (src/server/routes/schemeReconcileRoutes.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify unassigned tenant_admin (null, empty, or whitespace tenantId)
 *     is rejected fail-closed with HTTP 403 TENANT_MISMATCH
 *   - Verify assigned tenant_admin targeting a foreign tenant receives HTTP 403
 *   - Verify assigned tenant_admin targeting own tenant or omitting tenantId
 *     succeeds with HTTP 201 and forwards trimmed verified tenantId
 *   - Verify super_admin can target explicit body.tenantId or claim fallback,
 *     and receives HTTP 400 TENANT_REQUIRED only when both are empty
 *   - Verify non-string body.tenantId values are rejected with HTTP 400
 *
 * ARCHITECTURE ROLE:
 *   Ephemeral Express HTTP test suite with an injected syncReconciledScheme
 *   stub, running with zero external network or database dependencies.
 *
 * KEY ELEMENTS:
 *   - withServer, makeValidBody, postReconcile
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./schemeReconcileRoutes.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import type { RequesterIdentity } from '../authGuard.ts';
import type {
  ReconcileSectionalTitleInput,
  SyncReconciledSchemeResult,
} from '../../source_connectors/coctSectionalTitleConnector.ts';
import { createSchemeReconcileHandler } from './schemeReconcileRoutes.ts';

function makeValidBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    deedsPlan: {
      schemeNumber: 'SS 9902/2026',
      name: 'CANARY RECONCILE SCHEME',
      parentErfId: 'ERF-CANARY-9902',
      totalSections: 1,
      totalFloorAreaSqm: 100,
      registrationDate: '2025-01-15',
      status: 'REGISTERED',
      sections: [
        {
          sectionNumber: 1,
          floorAreaM2: 100,
          participationQuota: 1.0,
          useType: 'residential',
        },
      ],
    },
    coctRollRecords: [],
    ...overrides,
  };
}

function makeStubResult(input: ReconcileSectionalTitleInput): SyncReconciledSchemeResult {
  return {
    ingestion: {
      schemeId: 'scheme-1',
      schemeNumber: input.deedsPlan.schemeNumber,
      sectionsIngested: input.deedsPlan.sections.length,
      idempotentReplay: false,
    },
    reconciliation: {
      schemeNumber: input.deedsPlan.schemeNumber,
      totalSections: input.deedsPlan.sections.length,
      matchedUnitCount: 0,
      pendingUnitCount: input.deedsPlan.sections.length,
      unmatchedSectionNumbers: [1],
      rollYears: [],
    },
  } as unknown as SyncReconciledSchemeResult;
}

async function withServer(
  identity: RequesterIdentity | null,
  fn: (baseUrl: string, calls: ReconcileSectionalTitleInput[]) => Promise<void>,
) {
  const calls: ReconcileSectionalTitleInput[] = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (identity !== null) {
      (req as express.Request & {
        auth?: { decodedToken: { uid: string; tenantId: string | null }; identity: RequesterIdentity };
      }).auth = {
        decodedToken: { uid: identity.uid, tenantId: identity.tenantId },
        identity,
      };
    }
    next();
  });

  app.post(
    '/api/schemes/reconcile',
    createSchemeReconcileHandler({
      syncReconciledScheme: async (input) => {
        calls.push(input);
        return makeStubResult(input);
      },
    }),
  );

  const srv = http.createServer(app);
  srv.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const { port } = srv.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl, calls);
  } finally {
    srv.close();
  }
}

async function postReconcile(baseUrl: string, body: unknown) {
  const resp = await globalThis.fetch(`${baseUrl}/api/schemes/reconcile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await resp.json()) as Record<string, unknown>;
  return { status: resp.status, json };
}

const tenantAdminIdentity = (tenantId: string | null): RequesterIdentity => ({
  uid: 'u-tenant-admin',
  email: 'admin@example.test',
  role: 'tenant_admin',
  isSuperAdmin: false,
  tenantId,
});

const superAdminIdentity = (tenantId: string | null = null): RequesterIdentity => ({
  uid: 'u-super-admin',
  email: 'super@example.test',
  role: 'super_admin',
  isSuperAdmin: true,
  tenantId,
});

describe('POST /api/schemes/reconcile tenant authorization', () => {
  it('rejects unassigned tenant_admin (tenantId: null) targeting a foreign tenant with 403', async () => {
    await withServer(tenantAdminIdentity(null), async (baseUrl, calls) => {
      const { status, json } = await postReconcile(
        baseUrl,
        makeValidBody({ tenantId: 'victim-tenant' }),
      );
      assert.equal(status, 403);
      assert.equal(json.code, 'TENANT_MISMATCH');
      assert.equal(calls.length, 0);
    });
  });

  it('rejects unassigned tenant_admin with empty or whitespace tenantId claim with 403', async () => {
    for (const claimTenant of ['', '   ']) {
      await withServer(tenantAdminIdentity(claimTenant), async (baseUrl, calls) => {
        const { status, json } = await postReconcile(
          baseUrl,
          makeValidBody({ tenantId: 'victim-tenant' }),
        );
        assert.equal(status, 403);
        assert.equal(json.code, 'TENANT_MISMATCH');
        assert.equal(calls.length, 0);
      });
    }
  });

  it('rejects unassigned tenant_admin omitting body.tenantId with 403', async () => {
    await withServer(tenantAdminIdentity(null), async (baseUrl, calls) => {
      const { status, json } = await postReconcile(baseUrl, makeValidBody());
      assert.equal(status, 403);
      assert.equal(json.code, 'TENANT_MISMATCH');
      assert.equal(calls.length, 0);
    });
  });

  it('rejects assigned tenant_admin targeting a foreign tenant with 403 TENANT_MISMATCH', async () => {
    await withServer(tenantAdminIdentity('tenant-a'), async (baseUrl, calls) => {
      const { status, json } = await postReconcile(
        baseUrl,
        makeValidBody({ tenantId: 'victim-tenant' }),
      );
      assert.equal(status, 403);
      assert.equal(json.code, 'TENANT_MISMATCH');
      assert.equal(calls.length, 0);
    });
  });

  it('allows assigned tenant_admin targeting own tenant or omitting tenantId with trimmed tenantId', async () => {
    await withServer(tenantAdminIdentity('  tenant-a  '), async (baseUrl, calls) => {
      const r1 = await postReconcile(baseUrl, makeValidBody({ tenantId: ' tenant-a ' }));
      assert.equal(r1.status, 201);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].tenantId, 'tenant-a');

      const r2 = await postReconcile(baseUrl, makeValidBody());
      assert.equal(r2.status, 201);
      assert.equal(calls.length, 2);
      assert.equal(calls[1].tenantId, 'tenant-a');
    });
  });

  it('allows super_admin to target explicit body.tenantId or fall back to own tenantId claim', async () => {
    await withServer(superAdminIdentity(null), async (baseUrl, calls) => {
      const { status } = await postReconcile(
        baseUrl,
        makeValidBody({ tenantId: '  target-tenant  ' }),
      );
      assert.equal(status, 201);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].tenantId, 'target-tenant');
    });

    await withServer(superAdminIdentity('super-tenant'), async (baseUrl, calls) => {
      const { status } = await postReconcile(baseUrl, makeValidBody());
      assert.equal(status, 201);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].tenantId, 'super-tenant');
    });
  });

  it('rejects super_admin with HTTP 400 TENANT_REQUIRED when both body.tenantId and claim tenantId are empty', async () => {
    await withServer(superAdminIdentity(null), async (baseUrl, calls) => {
      const r1 = await postReconcile(baseUrl, makeValidBody());
      assert.equal(r1.status, 400);
      assert.equal(r1.json.code, 'TENANT_REQUIRED');

      const r2 = await postReconcile(baseUrl, makeValidBody({ tenantId: '   ' }));
      assert.equal(r2.status, 400);
      assert.equal(r2.json.code, 'TENANT_REQUIRED');

      assert.equal(calls.length, 0);
    });
  });

  it('rejects non-string body.tenantId (array, object, number) with HTTP 400 INVALID_PAYLOAD', async () => {
    await withServer(tenantAdminIdentity('tenant-a'), async (baseUrl, calls) => {
      for (const badTenant of [['victim-tenant'], { id: 'victim-tenant' }, 123, true]) {
        const { status, json } = await postReconcile(
          baseUrl,
          makeValidBody({ tenantId: badTenant }),
        );
        assert.equal(status, 400);
        assert.equal(json.code, 'INVALID_PAYLOAD');
      }
      assert.equal(calls.length, 0);
    });
  });

  it('fails closed with HTTP 403 when auth identity is missing', async () => {
    await withServer(null, async (baseUrl, calls) => {
      const { status, json } = await postReconcile(
        baseUrl,
        makeValidBody({ tenantId: 'victim-tenant' }),
      );
      assert.equal(status, 403);
      assert.equal(json.code, 'TENANT_MISMATCH');
      assert.equal(calls.length, 0);
    });
  });
});
