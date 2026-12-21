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
      store
    );

    assert.equal(report.isCurrent, false);
    assert.equal(report.supersededBySealId, 'CW-NEW00002');
  });

  it('7. Reassessment handler returns 202 Accepted and enqueues job with supersedesSealId', async () => {
    const store = createMockSealStore([mockHistoricalSeal]);

    const result = await DossierReassessmentService.handleReassessment(
      mockHistoricalSeal.shortCode,
      { uid: 'usr_architect_1', tenantId: 'tenant_test_1' },
      { sealStore: store }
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
      { sealStore: store }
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
          return {
            json: (b) => {
              body = b;
            },
          };
        },
        json: (b) => {
          body = b;
        },
      }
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
          return {
            json: (b) => {
              body = b;
            },
          };
        },
        json: (b) => {
          body = b;
        },
      }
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
          return {
            json: (b) => {
              body = b;
            },
          };
        },
        json: (b) => {
          body = b;
        },
      }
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
        auth: { decodedToken: { uid: 'usr_valid' } },
      },
      {
        status: (code) => {
          statusCode = code;
          return {
            json: (b) => {
              body = b;
            },
          };
        },
        json: (b) => {
          body = b;
        },
      },
      store
    );

    assert.equal(statusCode, 404);
    assert.equal(body?.code, 'SEAL_NOT_FOUND');
  });

  it('13. HTTP endpoint POST /api/permitwise/dossiers/:sealId/reassess returns 202 Accepted for valid seal', async () => {
    let statusCode = 0;
    let body: any = null;
    const store = createMockSealStore([mockHistoricalSeal]);

    await handleDossierReassessmentRequest(
      {
        params: { sealId: mockHistoricalSeal.shortCode },
        auth: { decodedToken: { uid: 'usr_valid', tenantId: 'tenant_test_1' } },
      },
      {
        status: (code) => {
          statusCode = code;
          return {
            json: (b) => {
              body = b;
            },
          };
        },
        json: (b) => {
          body = b;
        },
      },
      store
    );

    assert.equal(statusCode, 202);
    assert.equal(body?.success, true);
    assert.ok(body?.data?.jobId);
    assert.equal(body?.data?.supersedesSealId, 'CW-HIST0001');
  });
});
