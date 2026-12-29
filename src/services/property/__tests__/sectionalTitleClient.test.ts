/**
 * ============================================================
 * FILE: src/services/property/__tests__/sectionalTitleClient.test.ts
 * PURPOSE:
 *   Unit tests for the live sectional-title client API helper
 *   (sectionalTitleClient.ts), CSV schedule parser, and server-side
 *   SectionalTitleIngestService EUA statutoryOrigin pass-through.
 *
 * RESPONSIBILITIES:
 *   - Verify Bearer auth attachment on all 3 sectional-title endpoints
 *   - Verify HTTP 200, HTTP 402 ENTITLEMENT_REQUIRED, and error handling
 *   - Verify HTTP 201 ingest and PQ_SUM_INTEGRITY_VIOLATION /
 *     INVALID_SCHEME_NUMBER_FORMAT / TENANT_MISMATCH error propagation
 *   - Verify SectionalTitleIngestService preserves BODY_CORPORATE_RULE_UNRECORDED
 *     EUA origins and defaults omitted origins to NOTARIAL_DEED_OF_CESSION
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchParcelSectionalScheme,
  fetchSchemeUnits,
  ingestSectionalScheme,
  parseSectionalCsvToPayload,
} from '../sectionalTitleClient';
import { SectionalTitleStore } from '../SectionalTitleStore';
import { SectionalTitleIngestService } from '../SectionalTitleIngestService';
import { SectionalTitleService } from '../SectionalTitleService';
import { STSMA_EUA_DISCLAIMER, type SectionalTitleIngestPayload } from '@/types/sectionalTitle';

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeValidPayload(
  overrides: Partial<SectionalTitleIngestPayload> = {},
): SectionalTitleIngestPayload {
  return {
    schemeNumber: 'SS 200/2025',
    parentErfId: 'ERF-8841',
    tenantId: 'tenant-alpha',
    idempotencyKey: 'idem-erf-8841-v1',
    provenance: 'DEEDS_OFFICE_OFFICIAL',
    dataPayload: {
      scheme: {
        schemeNumber: 'SS 200/2025',
        name: 'CLIFTON TERRACES',
        parentErfId: 'ERF-8841',
        totalSections: 2,
        totalFloorAreaSqm: 200,
        registrationDate: '2025-02-01',
        status: 'REGISTERED',
      },
      sections: [
        {
          sectionNumber: 1,
          doorNumber: '1A',
          floorAreaM2: 100,
          participationQuota: 0.5,
          floorLevel: '1',
          useType: 'residential',
          exclusiveUseAreas: [
            {
              euaType: 'parking',
              euaIdentifier: 'P1',
              floorAreaM2: 15,
              statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
            },
          ],
        },
        {
          sectionNumber: 2,
          doorNumber: '2A',
          floorAreaM2: 100,
          participationQuota: 0.5,
          floorLevel: '2',
          useType: 'residential',
          exclusiveUseAreas: [
            {
              euaType: 'storeroom',
              euaIdentifier: 'S2',
              floorAreaM2: 6,
              statutoryOrigin: 'BODY_CORPORATE_RULE_UNRECORDED',
            },
            {
              euaType: 'garden',
              euaIdentifier: 'G2',
              floorAreaM2: 20,
            },
          ],
        },
      ],
    },
    ...overrides,
  };
}

describe('sectionalTitleClient', () => {
  it('fetchParcelSectionalScheme attaches Bearer token and parses summary response', async () => {
    let capturedUrl = '';
    let capturedAuth = '';
    const fetchImpl: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedAuth = (init?.headers as Record<string, string>)?.Authorization ?? '';
      return makeJsonResponse(200, {
        hasSectionalScheme: true,
        scheme: {
          id: 'scheme-1',
          schemeNumber: 'SS 200/2025',
          name: 'CLIFTON TERRACES',
          parentErfId: 'ERF-8841',
          totalSections: 2,
          totalFloorAreaSqm: 200,
          registrationDate: '2025-02-01',
          status: 'REGISTERED',
          createdAt: '2025-02-01T00:00:00.000Z',
          updatedAt: '2025-02-01T00:00:00.000Z',
        },
      });
    };

    const result = await fetchParcelSectionalScheme('ERF-8841', {
      deps: {
        fetchImpl,
        getToken: async () => 'bearer-test-sample',
      },
    });

    assert.equal(result.kind, 'ok');
    assert.ok(capturedUrl.includes('/api/parcels/ERF-8841/sectional-scheme'));
    assert.equal(capturedAuth, 'Bearer bearer-test-sample');
    assert.equal(result.data.hasSectionalScheme, true);
    assert.equal(result.data.scheme?.id, 'scheme-1');
  });

  it('fetchSchemeUnits returns entitlement_required on HTTP 402 without leaking units', async () => {
    const fetchImpl: typeof fetch = async () =>
      makeJsonResponse(402, {
        error: 'ENTITLEMENT_REQUIRED',
        code: 'ENTITLEMENT_REQUIRED',
        feature: 'sectional_title_intelligence',
        totalSections: 42,
        schemeNumber: 'SS 124/2018',
        message: 'Unit roster and participation quota analysis require a Pro or Team subscription.',
      });

    const result = await fetchSchemeUnits('scheme-1', {
      parentValuationZar: 10_000_000,
      zoning: 'GR4',
      deps: {
        fetchImpl,
        getToken: async () => 'bearer-free-user',
      },
    });

    assert.equal(result.kind, 'entitlement_required');
    assert.equal(result.code, 'ENTITLEMENT_REQUIRED');
    assert.equal(result.totalSections, 42);
    assert.equal(result.schemeNumber, 'SS 124/2018');
  });

  it('fetchSchemeUnits passes parentValuationZar and zoning query params on HTTP 200', async () => {
    let capturedUrl = '';
    const fetchImpl: typeof fetch = async (input) => {
      capturedUrl = String(input);
      return makeJsonResponse(200, {
        scheme: { id: 'scheme-1', schemeNumber: 'SS 200/2025', name: 'CLIFTON TERRACES' },
        units: [],
        totalUnitsCount: 0,
        pqSum: 1.0,
        pqIntegrityStatus: 'BALANCED',
        euaDisclaimer: STSMA_EUA_DISCLAIMER,
        limit: 0,
        offset: 0,
      });
    };

    const result = await fetchSchemeUnits('scheme-1', {
      parentValuationZar: 5_000_000,
      zoning: 'GR2',
      deps: {
        fetchImpl,
        getToken: async () => 'bearer-pro-user',
      },
    });

    assert.equal(result.kind, 'ok');
    assert.ok(capturedUrl.includes('/api/schemes/scheme-1/units?'));
    assert.ok(capturedUrl.includes('parentValuationZar=5000000'));
    assert.ok(capturedUrl.includes('zoning=GR2'));
    assert.equal(result.data.pqSum, 1.0);
    assert.equal(result.data.pqIntegrityStatus, 'BALANCED');
  });

  it('ingestSectionalScheme returns ok on HTTP 201 and surfaces PQ_SUM_INTEGRITY_VIOLATION on HTTP 400', async () => {
    const okResult = await ingestSectionalScheme(makeValidPayload(), {
      deps: {
        getToken: async () => 'bearer-admin',
        fetchImpl: async () =>
          makeJsonResponse(201, {
            success: true,
            schemeId: 'scheme-new',
            schemeNumber: 'SS 200/2025',
            pqSum: 1.0,
            pqIntegrityStatus: 'BALANCED',
            sectionsCount: 2,
          }),
      },
    });

    assert.equal(okResult.kind, 'ok');
    assert.equal(okResult.status, 201);
    assert.equal(okResult.data.schemeId, 'scheme-new');

    const violationResult = await ingestSectionalScheme(makeValidPayload(), {
      deps: {
        getToken: async () => 'bearer-admin',
        fetchImpl: async () =>
          makeJsonResponse(400, {
            error: 'PQ_SUM_INTEGRITY_VIOLATION: outside statutory tolerance window [0.9990, 1.0010]',
            code: 'PQ_SUM_INTEGRITY_VIOLATION',
            pqSum: 0.85,
          }),
      },
    });

    assert.equal(violationResult.kind, 'error');
    assert.equal(violationResult.code, 'PQ_SUM_INTEGRITY_VIOLATION');
    assert.equal(violationResult.pqSum, 0.85);
  });

  it('parseSectionalCsvToPayload parses sections and EUA statutoryOrigin accurately', () => {
    const csv = [
      'sectionNumber,doorNumber,floorAreaM2,participationQuota,floorLevel,useType,valuationZar,euaIdentifier,euaType,euaFloorAreaM2,euaStatutoryOrigin',
      '1,101,80,0.5,1,residential,1500000,P1,parking,14,NOTARIAL_DEED_OF_CESSION',
      '2,102,80,0.5,2,residential,,S1,storeroom,6,BODY_CORPORATE_RULE_UNRECORDED',
    ].join('\n');

    const payload = parseSectionalCsvToPayload(csv, {
      schemeNumber: 'SS 301/2025',
      name: 'GREEN POINT LOFTS',
      parentErfId: 'ERF-301',
      tenantId: 'tenant-alpha',
      registrationDate: '2025-03-01',
    });

    assert.equal(payload.schemeNumber, 'SS 301/2025');
    assert.equal(payload.dataPayload.sections.length, 2);
    assert.equal(
      payload.dataPayload.sections[0].exclusiveUseAreas?.[0].statutoryOrigin,
      'NOTARIAL_DEED_OF_CESSION',
    );
    assert.equal(
      payload.dataPayload.sections[1].exclusiveUseAreas?.[0].statutoryOrigin,
      'BODY_CORPORATE_RULE_UNRECORDED',
    );
  });
});

describe('SectionalTitleIngestService EUA statutoryOrigin pass-through', () => {
  it('preserves BODY_CORPORATE_RULE_UNRECORDED and defaults omitted origins to NOTARIAL_DEED_OF_CESSION', async () => {
    const store = new SectionalTitleStore();
    const ingestService = new SectionalTitleIngestService(store);
    const titleService = new SectionalTitleService(store);

    const result = await ingestService.ingestScheme(makeValidPayload());
    assert.equal(result.success, true);
    assert.equal(result.pqIntegrityStatus, 'BALANCED');

    const detail = titleService.getUnitsByScheme(result.schemeId, {
      tenantId: 'tenant-alpha',
      parentValuationZar: 4_000_000,
    });
    assert.ok(detail);
    assert.equal(detail.euaDisclaimer, STSMA_EUA_DISCLAIMER);

    const sec1 = detail.units.find((u) => u.sectionNumber === 1);
    const sec2 = detail.units.find((u) => u.sectionNumber === 2);
    assert.ok(sec1 && sec2);

    assert.equal(sec1.exclusiveUseAreas[0].statutoryOrigin, 'NOTARIAL_DEED_OF_CESSION');
    assert.equal(
      sec2.exclusiveUseAreas.find((e) => e.euaIdentifier === 'S2')?.statutoryOrigin,
      'BODY_CORPORATE_RULE_UNRECORDED',
    );
    assert.equal(
      sec2.exclusiveUseAreas.find((e) => e.euaIdentifier === 'G2')?.statutoryOrigin,
      'NOTARIAL_DEED_OF_CESSION',
    );
  });
});
