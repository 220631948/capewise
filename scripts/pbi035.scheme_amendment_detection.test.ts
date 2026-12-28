/**
 * ============================================================
 * FILE: scripts/pbi035.scheme_amendment_detection.test.ts
 * PURPOSE:
 *   Authoritative TDD test suite for PBI-035 (Regulatory Scheme
 *   Amendment Detection & Reassessment Trigger / ADR-0022).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  StatutoryCurrencyService,
  handleSchemeCurrencyRequest,
  handleListSchemeVersionsRequest,
} from '../src/services/permitwise/StatutoryCurrencyService';
import {
  handleDossierReassessmentRequest,
  DossierReassessmentService,
} from '../src/services/permitwise/DossierReassessmentService';
import {
  PermitwiseJobService,
  MemoryPermitwiseJobStore,
} from '../src/services/permitwise/PermitwiseJobService';
import {
  computeNormativeRuleHash,
  getCurrentSchemeVersion,
  listSchemeVersions,
} from '../src/services/permitwise/statutoryVersions';
import { ReportSealStore } from '../src/services/reports/ReportSealStore';
import type { ReportSealRecord } from '../src/services/reports/types';

// In-memory mock store for seal testing
function createMockSealStore(initialSeals: ReportSealRecord[] = []) {
  const storeMap = new Map<string, ReportSealRecord>();
  for (const s of initialSeals) {
    storeMap.set(s.id, s);
  }

  const mockDb = {
    collection: (_name: string) => ({
      doc: (id: string) => ({
        get: async () => ({
          exists: storeMap.has(id.toLowerCase().trim()),
          data: () => storeMap.get(id.toLowerCase().trim()),
        }),
        set: async (data: ReportSealRecord) => {
          storeMap.set(data.id.toLowerCase().trim(), data);
        },
      }),
      where: (field: string, _op: string, val: any) => ({
        limit: (_n: number) => ({
          get: async () => {
            const matches = [...storeMap.values()].filter((r: any) => r[field] === val);
            return {
              empty: matches.length === 0,
              docs: matches.map((m) => ({ data: () => m })),
            };
          },
        }),
      }),
    }),
  };

  return new ReportSealStore({ db: mockDb as any });
}

describe('PBI-035: Regulatory Scheme Amendment Detection & Reassessment Trigger', () => {
  const testSg26 = 'C01600010000100100000';

  const mockHistoricalSeal: ReportSealRecord = {
    id: 'a1b2c3d4e5f60000000000000000000000000000000000000000000000000001',
    shortCode: 'CW-HIST0001',
    parcelId: testSg26,
    erfNumber: '1001',
    allotmentArea: 'Cape Town',
    valuationZar: 2500000,
    monthlyRatesZar: 1850,
    zoningCode: 'SR1',
    coordinates: [18.424, -33.924],
    tenantId: 'tenant_test_1',
    generatedAt: '2018-05-15T10:00:00.000Z',
    expiresAt: null,
    reportType: 'feasibility_dossier',
    canonicalJson: '{}',
    statutorySchemeVersion: 'DMS-2015-v1.0',
  };

  it('1. Scheme versions registry lists promulgated versions with current active version', () => {
    const versions = listSchemeVersions();
    assert.ok(versions.length >= 3);
    const current = getCurrentSchemeVersion();
    assert.equal(current.versionId, 'DMS-2015-v2.4');
    assert.equal(current.effectiveTo, null);
  });

  it('2. Normative rule hashing is deterministic and immutable', () => {
    const hash1 = computeNormativeRuleHash('SR1', 'DMS-2015-v2.4');
    const hash2 = computeNormativeRuleHash('SR1', 'DMS-2015-v2.4');
    assert.equal(hash1, hash2);
    assert.equal(hash1.length, 64);
  });

  it('3. Currency evaluation returns isCurrent: true when assessed under active scheme version', async () => {
    const report = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'SR1',
      assessedSchemeVersion: 'DMS-2015-v2.4',
    });

    assert.equal(report.isCurrent, true);
    assert.equal(report.amendmentDetected, false);
    assert.equal(report.currentSchemeVersion, 'DMS-2015-v2.4');
  });

  it('4. Currency evaluation detects amendment when assessed under historical scheme version', async () => {
    const report = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'SR1',
      assessedSchemeVersion: 'DMS-2015-v1.0',
    });

    assert.equal(report.isCurrent, false);
    assert.equal(report.amendmentDetected, true);
    assert.equal(report.discountedReassessmentAvailable, true);
    assert.equal(report.discountedPriceZar, 99);
    assert.ok(report.affectedFields.includes('secondDwellingParking'));
  });

  it('5. Evaluates currency from sealedAt date timestamp', async () => {
    // 2018 date should resolve to DMS-2015-v1.0 which is amended in 2024
    const report = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'SR1',
      sealedAt: '2018-05-15T00:00:00.000Z',
    });

    assert.equal(report.isCurrent, false);
    assert.equal(report.amendmentDetected, true);
    assert.equal(report.assessedSchemeVersion, 'DMS-2015-v1.0');
  });

  it('6. Detects superseding seal via reverse lookup on ReportSealStore', async () => {
    const mockSupersedingSeal: ReportSealRecord = {
      id: 'b2c3d4e5f6a10000000000000000000000000000000000000000000000000002',
      shortCode: 'CW-NEW00002',
      parcelId: testSg26,
      erfNumber: '1001',
      allotmentArea: 'Cape Town',
      valuationZar: 2500000,
      monthlyRatesZar: 1850,
      zoningCode: 'SR1',
      coordinates: [18.424, -33.924],
      tenantId: 'tenant_test_1',
      generatedAt: '2026-10-31T10:00:00.000Z',
      expiresAt: null,
      reportType: 'feasibility_dossier',
      canonicalJson: '{}',
      supersedesSealId: mockHistoricalSeal.id,
      statutorySchemeVersion: 'DMS-2015-v2.4',
    };

    const store = createMockSealStore([mockHistoricalSeal, mockSupersedingSeal]);

    const report = await StatutoryCurrencyService.evaluateCurrency(
      {
        sg26: testSg26,
        sealId: mockHistoricalSeal.shortCode,
      },
      store,
    );

    assert.equal(report.isCurrent, false);
    assert.equal(report.supersededBySealId, 'CW-NEW00002');
  });

  it('7. Reassessment handler returns 202 Accepted and enqueues job with supersedesSealId', async () => {
    const store = createMockSealStore([mockHistoricalSeal]);
    const jobStore = new MemoryPermitwiseJobStore();

    const result = await DossierReassessmentService.handleReassessment(
      mockHistoricalSeal.shortCode,
      { uid: 'usr_architect_1', tenantId: 'tenant_test_1' },
      { sealStore: store, jobStore, autoProcessAsync: false },
    );

    assert.equal(result.status, 'ACCEPTED');
    assert.ok(result.jobId?.startsWith('job-pw-'));
    assert.equal(result.supersedesSealId, 'CW-HIST0001');
    assert.equal(result.discountedPriceZar, 99);
  });

  it('8. Reassessment handler returns ALREADY_SUPERSEDED if seal was previously reassessed', async () => {
    const mockSupersedingSeal: ReportSealRecord = {
      id: 'b2c3d4e5f6a10000000000000000000000000000000000000000000000000002',
      shortCode: 'CW-NEW00002',
      parcelId: testSg26,
      erfNumber: '1001',
      allotmentArea: 'Cape Town',
      valuationZar: 2500000,
      monthlyRatesZar: 1850,
      zoningCode: 'SR1',
      coordinates: [18.424, -33.924],
      tenantId: 'tenant_test_1',
      generatedAt: '2026-10-31T10:00:00.000Z',
      expiresAt: null,
      reportType: 'feasibility_dossier',
      canonicalJson: '{}',
      supersedesSealId: mockHistoricalSeal.id,
      statutorySchemeVersion: 'DMS-2015-v2.4',
    };

    const store = createMockSealStore([mockHistoricalSeal, mockSupersedingSeal]);

    const result = await DossierReassessmentService.handleReassessment(
      mockHistoricalSeal.shortCode,
      { uid: 'usr_architect_1', tenantId: 'tenant_test_1' },
      { sealStore: store },
    );

    assert.equal(result.status, 'ALREADY_SUPERSEDED');
    assert.equal(result.supersededBySealId, 'CW-NEW00002');
  });

  it('9. HTTP endpoint GET /api/permitwise/schemes/versions returns versions list', () => {
    let statusCode = 0;
    let body: any = null;

    handleListSchemeVersionsRequest(
      {},
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
    );

    assert.equal(statusCode, 200);
    assert.equal(body?.success, true);
    assert.ok(body?.data?.length >= 3);
  });

  it('10. HTTP endpoint GET /api/permitwise/parcels/:sg26/scheme-currency returns currency report', async () => {
    let statusCode = 0;
    let body: any = null;

    await handleSchemeCurrencyRequest(
      {
        params: { sg26: testSg26 },
        query: { zoning: 'SR1', version: 'DMS-2015-v2.4' },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
    );

    assert.equal(statusCode, 200);
    assert.equal(body?.success, true);
    assert.equal(body?.data?.isCurrent, true);
  });

  it('11. HTTP endpoint POST /api/permitwise/dossiers/:sealId/reassess rejects unauthenticated callers with 401', async () => {
    let statusCode = 0;
    let body: any = null;

    await handleDossierReassessmentRequest(
      { params: { sealId: 'CW-HIST0001' } },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
    );

    assert.equal(statusCode, 401);
    assert.equal(body?.code, 'UNAUTHENTICATED');
  });

  it('12. HTTP endpoint POST /api/permitwise/dossiers/:sealId/reassess returns 404 for nonexistent seal', async () => {
    let statusCode = 0;
    let body: any = null;
    const store = createMockSealStore([]);

    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-NONEXIST' },
        auth: {
          decodedToken: { uid: 'usr_valid' },
          identity: { uid: 'usr_valid', tenantId: 'tenant_test_1', isSuperAdmin: false },
        },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
      store,
    );

    assert.equal(statusCode, 404);
    assert.equal(body?.code, 'SEAL_NOT_FOUND');
  });

  it('13. HTTP endpoint POST /api/permitwise/dossiers/:sealId/reassess returns 202 Accepted for valid same-tenant seal', async () => {
    let statusCode = 0;
    let body: any = null;
    const store = createMockSealStore([mockHistoricalSeal]);
    const jobStore = new MemoryPermitwiseJobStore();

    await handleDossierReassessmentRequest(
      {
        params: { sealId: mockHistoricalSeal.shortCode },
        auth: {
          decodedToken: { uid: 'usr_valid' },
          identity: { uid: 'usr_valid', tenantId: 'tenant_test_1', isSuperAdmin: false },
        },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
      { sealStore: store, jobStore, autoProcessAsync: false },
    );

    assert.equal(statusCode, 202);
    assert.equal(body?.success, true);
    assert.ok(body?.data?.jobId);
    assert.equal(body?.data?.supersedesSealId, 'CW-HIST0001');
    assert.equal(body?.data?.discountedPriceZar, 99);
  });

  it('14. HTTP endpoint POST /api/permitwise/dossiers/:sealId/reassess rejects cross-tenant caller (tenant_b) on tenant_a seal with 403', async () => {
    const tenantASeal: ReportSealRecord = {
      ...mockHistoricalSeal,
      id: 'c3d4e5f6a1b20000000000000000000000000000000000000000000000000003',
      shortCode: 'CW-TENANTA1',
      parcelId: 'C01600000000100100000',
      tenantId: 'tenant_a',
    };
    const store = createMockSealStore([tenantASeal]);

    let statusCode = 0;
    let body: any = null;

    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-TENANTA1' },
        auth: {
          decodedToken: { uid: 'user_tenant_b', tenantId: 'tenant_b' },
          identity: { uid: 'user_tenant_b', tenantId: 'tenant_b', isSuperAdmin: false },
        },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
      store,
    );

    assert.equal(statusCode, 403);
    assert.equal(body?.success, false);
    assert.equal(body?.code, 'FORBIDDEN');
    assert.equal(body?.data, undefined);
  });

  it('15. HTTP endpoint POST /api/permitwise/dossiers/:sealId/reassess rejects cross-tenant caller on superseded seal without disclosing supersededBySealId', async () => {
    const tenantASeal: ReportSealRecord = {
      ...mockHistoricalSeal,
      id: 'c3d4e5f6a1b20000000000000000000000000000000000000000000000000004',
      shortCode: 'CW-TENANTA2',
      tenantId: 'tenant_a',
    };
    const tenantASuperseding: ReportSealRecord = {
      ...mockHistoricalSeal,
      id: 'd4e5f6a1b2c30000000000000000000000000000000000000000000000000005',
      shortCode: 'CW-SECRETNEW',
      tenantId: 'tenant_a',
      supersedesSealId: tenantASeal.id,
      statutorySchemeVersion: 'DMS-2015-v2.4',
    };
    const store = createMockSealStore([tenantASeal, tenantASuperseding]);

    let statusCode = 0;
    let body: any = null;

    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-TENANTA2' },
        auth: {
          decodedToken: { uid: 'user_tenant_b' },
          identity: { uid: 'user_tenant_b', tenantId: 'tenant_b', isSuperAdmin: false },
        },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
      store,
    );

    assert.equal(statusCode, 403);
    assert.equal(body?.success, false);
    assert.equal(body?.code, 'FORBIDDEN');
    assert.equal(JSON.stringify(body).includes('CW-SECRETNEW'), false);
  });

  it('16. HTTP endpoint POST /api/permitwise/dossiers/:sealId/reassess rejects solo caller without identity tenantId with 403 TENANT_REQUIRED', async () => {
    const tenantASeal: ReportSealRecord = {
      ...mockHistoricalSeal,
      id: 'c3d4e5f6a1b20000000000000000000000000000000000000000000000000006',
      shortCode: 'CW-TENANTA1',
      tenantId: 'tenant_a',
    };
    const store = createMockSealStore([tenantASeal]);

    // Case A: solo caller with no tenantId at all
    let statusCode = 0;
    let body: any = null;
    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-TENANTA1' },
        auth: {
          decodedToken: { uid: 'user_solo' },
          identity: { uid: 'user_solo', tenantId: null, isSuperAdmin: false },
        },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
      store,
    );

    assert.equal(statusCode, 403);
    assert.equal(body?.success, false);
    assert.equal(body?.code, 'TENANT_REQUIRED');

    // Case B: decodedToken has tenantId but verified identity does not (must ignore decodedToken.tenantId)
    statusCode = 0;
    body = null;
    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-TENANTA1' },
        auth: {
          decodedToken: { uid: 'user_solo', tenantId: 'tenant_a' },
          identity: { uid: 'user_solo', tenantId: null, isSuperAdmin: false },
        },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
      store,
    );

    assert.equal(statusCode, 403);
    assert.equal(body?.success, false);
    assert.equal(body?.code, 'TENANT_REQUIRED');
  });

  it('17. HTTP endpoint POST /api/permitwise/dossiers/:sealId/reassess denies non-super-admin callers fail-closed for legacy seal without tenantId', async () => {
    const legacySeal: ReportSealRecord = {
      ...mockHistoricalSeal,
      id: 'e5f6a1b2c3d40000000000000000000000000000000000000000000000000007',
      shortCode: 'CW-LEGACY01',
      tenantId: '',
    };
    const store = createMockSealStore([legacySeal]);

    let statusCode = 0;
    let body: any = null;
    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-LEGACY01' },
        auth: {
          decodedToken: { uid: 'user_tenant_a' },
          identity: { uid: 'user_tenant_a', tenantId: 'tenant_a', isSuperAdmin: false },
        },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
      store,
    );

    assert.equal(statusCode, 403);
    assert.equal(body?.success, false);
    assert.equal(body?.code, 'FORBIDDEN');
  });

  it('18. HTTP endpoint POST /api/permitwise/dossiers/:sealId/reassess allows tenant_a owner and verified super admin with 202 Accepted', async () => {
    const tenantASeal: ReportSealRecord = {
      ...mockHistoricalSeal,
      id: 'f6a1b2c3d4e50000000000000000000000000000000000000000000000000008',
      shortCode: 'CW-TENANTA1',
      tenantId: 'tenant_a',
    };
    const store = createMockSealStore([tenantASeal]);
    const jobStore = new MemoryPermitwiseJobStore();

    // Case A: tenant_a caller succeeds
    let statusCode = 0;
    let body: any = null;
    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-TENANTA1' },
        auth: {
          decodedToken: { uid: 'user_tenant_a' },
          identity: { uid: 'user_tenant_a', tenantId: 'tenant_a', isSuperAdmin: false },
        },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
      { sealStore: store, jobStore, autoProcessAsync: false },
    );

    assert.equal(statusCode, 202);
    assert.equal(body?.success, true);
    assert.equal(body?.data?.supersedesSealId, 'CW-TENANTA1');
    assert.equal(body?.data?.discountedPriceZar, 99);

    // Case B: verified super admin without a personal tenantId succeeds
    statusCode = 0;
    body = null;
    await handleDossierReassessmentRequest(
      {
        params: { sealId: 'CW-TENANTA1' },
        auth: {
          decodedToken: { uid: 'user_super_admin' },
          identity: { uid: 'user_super_admin', tenantId: null, isSuperAdmin: true },
        },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
      { sealStore: store, jobStore, autoProcessAsync: false },
    );

    assert.equal(statusCode, 202);
    assert.equal(body?.success, true);
    assert.ok(body?.data?.jobId);
    assert.equal(body?.data?.supersedesSealId, 'CW-TENANTA1');
    assert.equal(body?.data?.discountedPriceZar, 99);
  });

  it('19. Executing a reassessment job mints a superseding seal in ReportSealStore and blocks duplicate reassessment with ALREADY_SUPERSEDED', async () => {
    const sealStore = createMockSealStore([mockHistoricalSeal]);
    const jobStore = new MemoryPermitwiseJobStore();

    // 1. Trigger reassessment
    const first = await DossierReassessmentService.handleReassessment(
      mockHistoricalSeal.shortCode,
      { uid: 'usr_architect_1', tenantId: 'tenant_test_1' },
      { sealStore, jobStore, autoProcessAsync: false },
    );
    assert.equal(first.status, 'ACCEPTED');
    assert.ok(first.jobId);

    // 2. Run the live job pipeline
    const completedJob = await PermitwiseJobService.executeJobRunner(first.jobId!, {
      store: jobStore,
      sealStore,
      autoProcessAsync: false,
    });
    assert.equal(completedJob.status, 'COMPLETED');
    const supersedingInfo = (completedJob.result as any)?.supersedingSeal;
    assert.ok(supersedingInfo, 'Completed reassessment job must include supersedingSeal reference');
    assert.equal(supersedingInfo.supersedesSealId, mockHistoricalSeal.id);
    assert.equal(supersedingInfo.statutorySchemeVersion, 'DMS-2015-v2.4');
    assert.ok(supersedingInfo.shortCode?.startsWith('CW-'));

    // 3. Verify seal is persisted in ReportSealStore with supersedesSealId linkage
    const storedSuperseding = await sealStore.getSupersedingSeal(mockHistoricalSeal.id);
    assert.ok(storedSuperseding, 'Superseding seal must be saved in ReportSealStore');
    assert.equal(storedSuperseding!.id, supersedingInfo.sealId);
    assert.equal(storedSuperseding!.supersedesSealId, mockHistoricalSeal.id);

    // 4. Second reassessment on the historical seal returns ALREADY_SUPERSEDED
    const second = await DossierReassessmentService.handleReassessment(
      mockHistoricalSeal.shortCode,
      { uid: 'usr_architect_1', tenantId: 'tenant_test_1' },
      { sealStore, jobStore, autoProcessAsync: false },
    );
    assert.equal(second.status, 'ALREADY_SUPERSEDED');
    assert.equal(second.supersededBySealId, storedSuperseding!.shortCode);
  });
});
