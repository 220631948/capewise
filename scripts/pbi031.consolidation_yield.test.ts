/**
 * ============================================================
 * FILE: scripts/pbi031.consolidation_yield.test.ts
 * PURPOSE:
 *   Authoritative TDD test suite for PBI-031 (Consolidation Yield
 *   & Unutilized Bulk Delta Engine).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ConsolidationYieldService,
  resolveSr1Envelope,
  handleConsolidationYieldRequest,
} from '../src/services/permitwise/ConsolidationYieldService';
import type { CadastralParcelInput } from '../src/types/siteAssembly';

describe('PBI-031: Consolidation Yield & Unutilized Bulk Delta Engine', () => {
  // Sample test GeoJSON polygons for contiguous parcels
  const parcel1Poly = {
    type: 'Feature' as const,
    properties: { erfNumber: '1001' },
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [18.4230, -33.9240],
          [18.4240, -33.9240],
          [18.4240, -33.9250],
          [18.4230, -33.9250],
          [18.4230, -33.9240],
        ],
      ],
    },
  };

  const parcel2Poly = {
    type: 'Feature' as const,
    properties: { erfNumber: '1002' },
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [18.4240, -33.9240],
          [18.4250, -33.9240],
          [18.4250, -33.9250],
          [18.4240, -33.9250],
          [18.4240, -33.9240],
        ],
      ],
    },
  };

  it('1. SR1 DMS Item 22 floor space bands calculate promulgated statutory caps', () => {
    // <= 200m² -> 1.0 floor factor, unbounded coverage, 8m/10m height, 1.0m/0.0m setbacks
    const env150 = resolveSr1Envelope(150);
    assert.equal(env150.permissibleGfaSqm, 150);
    assert.equal(env150.maxCoverageSqm, null);
    assert.equal(env150.streetSetbackM, 1.0);
    // >200-<=350 -> 1.0 floor factor
    assert.equal(resolveSr1Envelope(300).permissibleGfaSqm, 300);
    // >350-<=650 -> 1.0 floor factor
    assert.equal(resolveSr1Envelope(450).permissibleGfaSqm, 450);
    assert.equal(resolveSr1Envelope(600).permissibleGfaSqm, 600);
    // >650 -> 1,500m² max floor space, 9.0m/11.0m height
    const env700 = resolveSr1Envelope(700);
    assert.equal(env700.permissibleGfaSqm, 1500);
    assert.equal(env700.wallplateHeightM, 9.0);
    assert.equal(env700.maxHeightMeters, 11.0);
    assert.equal(resolveSr1Envelope(1200).permissibleGfaSqm, 1500);
    // >2000 -> 1,500m² max floor space, 6.0m street/common setbacks
    const env2500 = resolveSr1Envelope(2500);
    assert.equal(env2500.permissibleGfaSqm, 1500);
    assert.equal(env2500.streetSetbackM, 6.0);
    assert.equal(env2500.commonSetbackM, 6.0);
  });

  it('2. Mathematical bulk uplift: two 600m² SR1 erven gain +300m² (+25%) GFA upon consolidation', () => {
    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000100100000',
        erfNumber: '1001',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel1Poly,
      },
      {
        sg26: 'C01600010000100200000',
        erfNumber: '1002',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel2Poly,
      },
    ];

    const result = ConsolidationYieldService.evaluateYield({ parcels });

    assert.equal(result.ok, true);
    assert.equal(result.totalParcels, 2);
    // Individual baseline: 600 + 600 = 1,200 m²
    assert.equal(result.baseline.totalPermissibleGfaSqm, 1200);
    // Consolidated: 1,200 m² (>650 m²) unlocks 1,500 m² max floor space
    assert.equal(result.consolidated.consolidatedAreaSqm, 1200);
    assert.equal(result.consolidated.permissibleGfaSqm, 1500);
    // Net lift: 1500 - 1200 = +300 m² (+25%)
    assert.equal(result.lift.gfaLiftSqm, 300);
    assert.equal(result.lift.gfaLiftPercent, 25);
  });

  it('3. Dissolves internal setbacks and computes buildable footprint expansion', () => {
    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000100100000',
        erfNumber: '1001',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel1Poly,
      },
      {
        sg26: 'C01600010000100200000',
        erfNumber: '1002',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel2Poly,
      },
    ];

    const result = ConsolidationYieldService.evaluateYield({ parcels });
    assert.equal(result.isContiguous, true);
    assert.ok(result.consolidated.internalSetbackDissolvedMeters > 0);
    assert.ok(result.lift.footprintExpansionSqm > 0);
  });

  it('4. Activates 1,000m² rezoning opportunity ladder (GR2, GR4, MU1, GB1)', () => {
    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000100100000',
        erfNumber: '1001',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel1Poly,
      },
      {
        sg26: 'C01600010000100200000',
        erfNumber: '1002',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel2Poly,
      },
    ];

    const result = ConsolidationYieldService.evaluateYield({ parcels });
    assert.equal(result.rezoningLadder.length, 4);

    const gr2 = result.rezoningLadder.find((r) => r.zoneCode === 'GR2');
    assert.ok(gr2);
    assert.equal(gr2.thresholdMet, true);
    assert.equal(gr2.potentialGfaSqm, 1200); // 1,200 * 1.0

    const gr4 = result.rezoningLadder.find((r) => r.zoneCode === 'GR4');
    assert.ok(gr4);
    assert.equal(gr4.potentialGfaSqm, 1800); // 1,200 * 1.5
    assert.equal(gr4.incrementalGfaSqm, 300); // 1800 - 1500 consolidated SR1 GFA
  });

  it('5. Handles split-zoning assemblages with area-weighted envelope and advisory notice', () => {
    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000100100000',
        erfNumber: '1001',
        areaSqm: 500,
        zoningCode: 'SR1',
        geometry: parcel1Poly,
      },
      {
        sg26: 'C01600010000100200000',
        erfNumber: '1002',
        areaSqm: 500,
        zoningCode: 'GB1',
        geometry: parcel2Poly,
      },
    ];

    const result = ConsolidationYieldService.evaluateYield({ parcels });
    assert.equal(result.consolidated.isSplitZoned, true);
    assert.ok(result.lift.advisories.some((a) => a.includes('SPLIT_ZONING_APPLICATION_REQUIRED')));
    assert.ok(result.lift.advisories.some((a) => a.includes('Section 42(a)') && a.includes('Section 42(i)')));
  });

  it('6. Missing building footprints default to vacant with BUILT_BULK_UNVERIFIED advisory', () => {
    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000100100000',
        erfNumber: '1001',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel1Poly,
      },
      {
        sg26: 'C01600010000100200000',
        erfNumber: '1002',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel2Poly,
      },
    ];

    const result = ConsolidationYieldService.evaluateYield({ parcels });
    assert.equal(result.lift.provenance, 'PROVENANCE_ASSUMED_VACANT');
    assert.ok(result.lift.advisories.some((a) => a.includes('BUILT_BULK_UNVERIFIED')));
  });

  it('7. Handles existing over-bulk non-conforming properties with NON_CONFORMING_EXISTING_OVERBULK flag', () => {
    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000100100000',
        erfNumber: '1001',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel1Poly,
      },
      {
        sg26: 'C01600010000100200000',
        erfNumber: '1002',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel2Poly,
      },
    ];

    // User override of 1,800m² built bulk exceeds consolidated permissible 1,500m²
    const result = ConsolidationYieldService.evaluateYield({
      parcels,
      options: { customBuiltFloorSpaceSqm: 1800 },
    });

    assert.equal(result.lift.unutilizedHeadroomSqm, 0);
    assert.ok(result.lift.advisories.some((a) => a.includes('NON_CONFORMING_EXISTING_OVERBULK')));
    assert.ok(result.lift.advisories.some((a) => a.includes('Section 37')));
  });

  it('8. Emits qualitative Development Charges advisory citing SPLUMA Section 49 & CoCT MPBL Section 66', () => {
    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000100100000',
        erfNumber: '1001',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel1Poly,
      },
      {
        sg26: 'C01600010000100200000',
        erfNumber: '1002',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel2Poly,
      },
    ];

    const result = ConsolidationYieldService.evaluateYield({ parcels });
    assert.equal(result.developmentCharges.applicable, true);
    assert.equal(result.developmentCharges.noticeCode, 'DEVELOPMENT_CHARGES_APPLICABLE');
    assert.equal(result.developmentCharges.assessmentBasis.netAdditionalGfaSqm, 300);
    assert.ok(result.developmentCharges.assessmentBasis.engineeringSectors.includes('BULK_POTABLE_WATER'));
    assert.ok(result.developmentCharges.statutoryReference.includes('SPLUMA Section 49'));
    assert.ok(result.developmentCharges.statutoryReference.includes('MPBL Section 66'));
    assert.ok(result.developmentCharges.disclaimer.includes('SPLUMA Section 49'));
    assert.ok(result.developmentCharges.disclaimer.includes('MPBL Section 66'));
  });

  it('9. Rejects requests with fewer than 2 parcels with fail-closed code', () => {
    const result = ConsolidationYieldService.evaluateYield({ parcels: [] });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'INSUFFICIENT_PARCELS_FOR_ASSEMBLY');
  });

  it('10. HTTP route rejects unauthenticated requests with 401 UNAUTHENTICATED', async () => {
    let statusCode = 0;
    let responseBody: any = null;

    await handleConsolidationYieldRequest(
      { body: { parcels: [] } },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { responseBody = b; } };
        },
        json: (b) => { responseBody = b; },
      },
    );

    assert.equal(statusCode, 401);
    assert.equal(responseBody?.code, 'UNAUTHENTICATED');
  });

  it('11. HTTP route rejects invalid parcel count with 400 INVALID_ASSEMBLY_PAYLOAD', async () => {
    let statusCode = 0;
    let responseBody: any = null;

    await handleConsolidationYieldRequest(
      {
        auth: { decodedToken: { uid: 'usr_valid_tenant_1' } },
        body: { parcels: [] },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { responseBody = b; } };
        },
        json: (b) => { responseBody = b; },
      },
    );

    assert.equal(statusCode, 400);
    assert.equal(responseBody?.code, 'INVALID_ASSEMBLY_PAYLOAD');
  });

  it('12. HTTP route returns 200 OK with full consolidation lift payload for authenticated valid caller', async () => {
    let statusCode = 0;
    let responseBody: any = null;

    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000100100000',
        erfNumber: '1001',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel1Poly,
      },
      {
        sg26: 'C01600010000100200000',
        erfNumber: '1002',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel2Poly,
      },
    ];

    await handleConsolidationYieldRequest(
      {
        auth: { decodedToken: { uid: 'usr_valid_tenant_1' } },
        body: { parcels },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { responseBody = b; } };
        },
        json: (b) => { responseBody = b; },
      },
    );

    assert.equal(statusCode, 200);
    assert.equal(responseBody?.success, true);
    assert.equal(responseBody?.data?.lift?.gfaLiftSqm, 300);
  });
});

