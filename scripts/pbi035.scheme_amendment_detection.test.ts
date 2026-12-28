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
  computeNormativeRuleHash,
  diffNormativeRuleFields,
  getCanonicalNormativeState,
  getCurrentSchemeVersion,
  getStatutorySchemeVersion,
  listSchemeVersions,
  serializeCanonicalNormativeState,
} from '../src/services/permitwise/statutoryVersions';
import { DMS_SCHEDULE_VERSION } from '../src/services/permitwise/dms2015RulesMatrix';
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

  it('1. Scheme versions registry lists promulgated versions with current active 2025 amendment version', () => {
    const versions = listSchemeVersions();
    assert.ok(versions.length >= 4);
    const current = getCurrentSchemeVersion();
    assert.equal(current.versionId, 'DMS-2015-v2.5');
    assert.equal(current.effectiveFrom, '2025-10-01T00:00:00.000Z');
    assert.equal(current.effectiveTo, null);
    assert.equal(current.scheduleVersion, DMS_SCHEDULE_VERSION);
  });

  it('2. Normative rule hashing is deterministic and immutable', () => {
    const hash1 = computeNormativeRuleHash('SR1', 'DMS-2015-v2.5');
    const hash2 = computeNormativeRuleHash('SR1', 'DMS-2015-v2.5');
    assert.equal(hash1, hash2);
    assert.equal(hash1.length, 64);
  });

  it('3. Currency evaluation returns isCurrent: true when assessed under active scheme version', async () => {
    const report = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'SR1',
      assessedSchemeVersion: 'DMS-2015-v2.5',
    });

    assert.equal(report.status, 'CURRENT');
    assert.equal(report.isCurrent, true);
    assert.equal(report.amendmentDetected, false);
    assert.equal(report.currentSchemeVersion, 'DMS-2015-v2.5');
    assert.deepEqual(report.affectedFields, []);
  });

  it('4. Currency evaluation detects amendment when assessed under historical scheme version', async () => {
    const report = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'SR1',
      assessedSchemeVersion: 'DMS-2015-v1.0',
    });

    assert.equal(report.status, 'AMENDMENT_DETECTED');
    assert.equal(report.isCurrent, false);
    assert.equal(report.amendmentDetected, true);
    assert.equal(report.discountedReassessmentAvailable, true);
    assert.equal(report.discountedPriceZar, 99);
    assert.ok(report.affectedFields.includes('parkingRules.pt2Ratio'));
    assert.ok(report.affectedFields.includes('streetSetbackM'));
    assert.ok(report.affectedFields.includes('maxHeightM'));
  });

  it('5. Evaluates currency from sealedAt date timestamp', async () => {
    // 2018 date should resolve to DMS-2015-v1.0 which is amended by 2025
    const report = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'SR1',
      sealedAt: '2018-05-15T00:00:00.000Z',
    });

    assert.equal(report.status, 'AMENDMENT_DETECTED');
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
      statutorySchemeVersion: 'DMS-2015-v2.5',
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
    assert.equal(report.status, 'SUPERSEDED');
    assert.equal(report.supersededBySealId, 'CW-NEW00002');
  });

  it('7. Reassessment handler returns 202 Accepted and enqueues job with supersedesSealId', async () => {
    const store = createMockSealStore([mockHistoricalSeal]);

    const result = await DossierReassessmentService.handleReassessment(
      mockHistoricalSeal.shortCode,
      { uid: 'usr_architect_1', tenantId: 'tenant_test_1' },
      { sealStore: store },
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
        query: { zoning: 'SR1', version: 'DMS-2015-v2.5' },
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
      store,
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
      store,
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
      store,
    );

    assert.equal(statusCode, 202);
    assert.equal(body?.success, true);
    assert.ok(body?.data?.jobId);
    assert.equal(body?.data?.supersedesSealId, 'CW-TENANTA1');
    assert.equal(body?.data?.discountedPriceZar, 99);
  });

  it('19. Statutory registry records official gazette notices and commencement dates', () => {
    const v1 = getStatutorySchemeVersion('DMS-2015-v1.0');
    const v2 = getStatutorySchemeVersion('DMS-2015-v2.0');
    const v24 = getStatutorySchemeVersion('DMS-2015-v2.4');
    const v25 = getStatutorySchemeVersion('DMS-2015-v2.5');

    assert.ok(v1);
    assert.equal(v1.effectiveFrom, '2015-07-01T00:00:00.000Z');
    assert.equal(v1.effectiveTo, '2020-02-02T23:59:59.999Z');

    assert.ok(v2);
    assert.equal(v2.gazetteNotice, 'Provincial Gazette Extraordinary 8185');
    assert.equal(v2.effectiveFrom, '2020-02-03T00:00:00.000Z');
    assert.equal(v2.effectiveTo, '2024-05-31T23:59:59.999Z');

    assert.ok(v24);
    assert.equal(v24.effectiveFrom, '2024-06-01T00:00:00.000Z');
    assert.equal(v24.effectiveTo, '2025-09-30T23:59:59.999Z');

    assert.ok(v25);
    assert.equal(v25.effectiveFrom, '2025-10-01T00:00:00.000Z');
    assert.equal(v25.effectiveTo, null);
    assert.equal(v25.scheduleVersion, DMS_SCHEDULE_VERSION);
  });

  it('20. Resolves DMS_SCHEDULE_VERSION alias to active 2025 scheme version in registry, hashing, and currency checks', async () => {
    const resolved = getStatutorySchemeVersion(DMS_SCHEDULE_VERSION);
    assert.ok(resolved);
    assert.equal(resolved.versionId, 'DMS-2015-v2.5');

    assert.equal(
      computeNormativeRuleHash('SR1', DMS_SCHEDULE_VERSION),
      computeNormativeRuleHash('SR1', 'DMS-2015-v2.5'),
    );

    const report = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'SR1',
      assessedSchemeVersion: DMS_SCHEDULE_VERSION,
    });
    assert.equal(report.status, 'CURRENT');
    assert.equal(report.isCurrent, true);
    assert.equal(report.amendmentDetected, false);
    assert.equal(report.assessedSchemeVersion, 'DMS-2015-v2.5');
  });

  it('21. Enforces GI1 zone isolation across versions while marking October 2025 amended zones stale on DMS-2015-v2.4', async () => {
    const gi1V1 = computeNormativeRuleHash('GI1', 'DMS-2015-v1.0');
    const gi1V2 = computeNormativeRuleHash('GI1', 'DMS-2015-v2.0');
    const gi1V24 = computeNormativeRuleHash('GI1', 'DMS-2015-v2.4');
    const gi1V25 = computeNormativeRuleHash('GI1', 'DMS-2015-v2.5');

    assert.equal(gi1V1, gi1V2);
    assert.equal(gi1V2, gi1V24);
    assert.equal(gi1V24, gi1V25);

    const gi1Report = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'GI1',
      assessedSchemeVersion: 'DMS-2015-v2.4',
    });
    assert.equal(gi1Report.status, 'CURRENT');
    assert.equal(gi1Report.isCurrent, true);
    assert.equal(gi1Report.amendmentDetected, false);
    assert.deepEqual(gi1Report.affectedFields, []);

    const sr1Report = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'SR1',
      assessedSchemeVersion: 'DMS-2015-v2.4',
    });
    assert.equal(sr1Report.status, 'AMENDMENT_DETECTED');
    assert.equal(sr1Report.isCurrent, false);
    assert.equal(sr1Report.amendmentDetected, true);
    assert.deepEqual(sr1Report.affectedFields, ['parkingRules.pt2Ratio']);

    const gr2Report = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'GR2',
      assessedSchemeVersion: 'DMS-2015-v2.4',
    });
    assert.equal(gr2Report.status, 'AMENDMENT_DETECTED');
    assert.equal(gr2Report.isCurrent, false);
    assert.deepEqual(gr2Report.affectedFields, ['maxFloorFactor']);
  });

  it('22. Recursive canonical serialization includes nested parkingRules keys in normative rule hashes', () => {
    const sr1V24State = getCanonicalNormativeState('SR1', 'DMS-2015-v2.4');
    const sr1V25State = getCanonicalNormativeState('SR1', 'DMS-2015-v2.5');

    assert.deepEqual(diffNormativeRuleFields('SR1', 'DMS-2015-v2.4', 'DMS-2015-v2.5'), [
      'parkingRules.pt2Ratio',
    ]);

    const serializedV24 = serializeCanonicalNormativeState(sr1V24State);
    const serializedV25 = serializeCanonicalNormativeState(sr1V25State);
    assert.ok(serializedV24.includes('"pt2Ratio":0.25'));
    assert.ok(serializedV25.includes('"pt2Ratio":0'));
    assert.ok(serializedV25.includes('"standardRatio":1'));
    assert.ok(serializedV25.includes('"pt1Ratio":0.5'));
    assert.equal(serializedV25.includes('schemeVersionId'), false);

    assert.notEqual(
      computeNormativeRuleHash('SR1', 'DMS-2015-v2.4'),
      computeNormativeRuleHash('SR1', 'DMS-2015-v2.5'),
    );
  });

  it('23. computeNormativeRuleHash throws on unrecognized explicit versionId or empty zoningCode', () => {
    assert.throws(
      () => computeNormativeRuleHash('SR1', 'DMS-9999-UNKNOWN'),
      /UNKNOWN_SCHEME_VERSION/,
    );
    assert.throws(
      () => computeNormativeRuleHash('', 'DMS-2015-v2.5'),
      /INVALID_ZONING_CODE/,
    );
    assert.throws(
      () => computeNormativeRuleHash('   ', 'DMS-2015-v2.5'),
      /INVALID_ZONING_CODE/,
    );
  });

  it('24. StatutoryCurrencyService fails closed with UNKNOWN_VERSION on missing, unrecognized, or malformed baselines', async () => {
    // Missing baseline (no version, no sealedAt)
    const missingReport = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'SR1',
    });
    assert.equal(missingReport.status, 'UNKNOWN_VERSION');
    assert.equal(missingReport.isCurrent, false);
    assert.equal(missingReport.assessedSchemeVersion, 'UNKNOWN_VERSION');
    assert.equal(missingReport.amendmentDetected, false);
    assert.deepEqual(missingReport.affectedFields, []);

    // Unrecognized explicit version
    const unknownVersionReport = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: 'SR1',
      assessedSchemeVersion: 'DMS-2015-v9.9',
    });
    assert.equal(unknownVersionReport.status, 'UNKNOWN_VERSION');
    assert.equal(unknownVersionReport.isCurrent, false);
    assert.equal(unknownVersionReport.assessedSchemeVersion, 'DMS-2015-v9.9');
    assert.deepEqual(unknownVersionReport.affectedFields, []);

    // Malformed sealedAt must not throw 500 via HTTP handler
    let statusCode = 0;
    let body: any = null;
    await handleSchemeCurrencyRequest(
      {
        params: { sg26: testSg26 },
        query: { zoning: 'SR1', reportDate: 'not-a-valid-timestamp' },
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
    assert.equal(body?.data?.status, 'UNKNOWN_VERSION');
    assert.equal(body?.data?.isCurrent, false);
    assert.equal(body?.data?.assessedSchemeVersion, 'UNKNOWN_VERSION');

    // Empty zoningCode with valid version must fail closed rather than silently hashing as SR1
    const emptyZoneReport = await StatutoryCurrencyService.evaluateCurrency({
      sg26: testSg26,
      zoningCode: '   ',
      assessedSchemeVersion: 'DMS-2015-v2.5',
    });
    assert.equal(emptyZoneReport.status, 'UNKNOWN_ZONING');
    assert.equal(emptyZoneReport.isCurrent, false);
    assert.equal(emptyZoneReport.zoningCode, 'UNKNOWN');
    assert.deepEqual(emptyZoneReport.affectedFields, []);
  });
});
