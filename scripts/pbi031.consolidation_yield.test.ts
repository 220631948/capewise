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

  it('1. SR1 DMS Item 22 bands calculate promulgated floor space, no coverage cap, height, and setbacks', () => {
    // <= 200m² -> 1.0 floor factor, no statutory coverage limit, 8.0m wallplate / 10.0m roof
    const env150 = resolveSr1Envelope(150);
    assert.equal(env150.permissibleGfaSqm, 150);
    assert.equal(env150.coverageRatio, null);
    assert.equal(env150.maxCoverageSqm, null);
    assert.equal(env150.wallplateHeightMeters, 8.0);
    assert.equal(env150.maxHeightMeters, 10.0);

    // >200-<=350 -> 1.0 floor factor
    assert.equal(resolveSr1Envelope(300).permissibleGfaSqm, 300);

    // >350-<=650 -> 1.0 floor factor (no fabricated 350m² or 450m² caps)
    assert.equal(resolveSr1Envelope(450).permissibleGfaSqm, 450);
    assert.equal(resolveSr1Envelope(600).permissibleGfaSqm, 600);

    // >650-<=1000 -> 1,500m² max floor space, 9.0m wallplate / 11.0m roof
    const env700 = resolveSr1Envelope(700);
    assert.equal(env700.permissibleGfaSqm, 1500);
    assert.equal(env700.coverageRatio, null);
    assert.equal(env700.maxCoverageSqm, null);
    assert.equal(env700.wallplateHeightMeters, 9.0);
    assert.equal(env700.maxHeightMeters, 11.0);
    assert.equal(resolveSr1Envelope(800).permissibleGfaSqm, 1500);

    // >1000-<=2000 -> 1,500m² max floor space, 9.0m wallplate / 11.0m roof
    const env1200 = resolveSr1Envelope(1200);
    assert.equal(env1200.permissibleGfaSqm, 1500);
    assert.equal(env1200.wallplateHeightMeters, 9.0);
    assert.equal(env1200.maxHeightMeters, 11.0);

    // >2000 -> 1,500m² max floor space, 6.0m street & common setbacks, 9.0m wallplate / 11.0m roof
    const env2500 = resolveSr1Envelope(2500);
    assert.equal(env2500.permissibleGfaSqm, 1500);
    assert.equal(env2500.coverageRatio, null);
    assert.equal(env2500.maxCoverageSqm, null);
    assert.equal(env2500.wallplateHeightMeters, 9.0);
    assert.equal(env2500.maxHeightMeters, 11.0);
    assert.equal(env2500.streetSetbackM, 6.0);
    assert.equal(env2500.commonSetbackM, 6.0);
  });

  it('2. Mathematical bulk uplift: two 600m² SR1 erven gain +300m² (+25%) GFA upon crossing 650m² threshold', () => {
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
    // Consolidated: 1,200 m² extent (>650m² tier) lifts cap to 1,500 m²
    assert.equal(result.consolidated.consolidatedAreaSqm, 1200);
    assert.equal(result.consolidated.permissibleGfaSqm, 1500);
    assert.equal(result.consolidated.maxCoverageSqm, null);
    assert.equal(result.consolidated.maxHeightMeters, 11.0);
    // Net lift: 1500 - 1200 = +300 m² (+25%)
    assert.equal(result.lift.gfaLiftSqm, 300);
    assert.equal(result.lift.gfaLiftPercent, 25);
    // Dwelling units under CoCT DMS Item 21(b): 3 + 3 = 6 baseline -> 3 consolidated (-3 net change)
    assert.equal(result.baseline.totalDwellingUnits, 6);
    assert.equal(result.consolidated.maxDwellingUnits, 3);
    assert.equal(result.lift.dwellingUnitLift, -3);
  });

  it('2b. Two contiguous 700m² SR1 erven report 3,000m² baseline, 1,500m² consolidated, no positive lift, and no DC trigger', () => {
    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000100100000',
        erfNumber: '1001',
        areaSqm: 700,
        zoningCode: 'SR1',
        geometry: parcel1Poly,
      },
      {
        sg26: 'C01600010000100200000',
        erfNumber: '1002',
        areaSqm: 700,
        zoningCode: 'SR1',
        geometry: parcel2Poly,
      },
    ];

    const result = ConsolidationYieldService.evaluateYield({ parcels });

    assert.equal(result.ok, true);
    assert.equal(result.baseline.totalPermissibleGfaSqm, 3000);
    assert.equal(result.consolidated.permissibleGfaSqm, 1500);
    assert.equal(result.lift.gfaLiftSqm, -1500);
    assert.ok(result.lift.gfaLiftSqm <= 0);
    assert.equal(result.baseline.totalDwellingUnits, 6);
    assert.equal(result.consolidated.maxDwellingUnits, 3);
    assert.equal(result.lift.dwellingUnitLift, -3);
    assert.equal(result.developmentCharges.applicable, false);
    assert.equal(result.developmentCharges.noticeCode, 'NO_ADDITIONAL_DC_TRIGGERED');
    assert.ok(result.developmentCharges.statutoryReference.includes('SPLUMA Section 49'));
    assert.ok(result.developmentCharges.statutoryReference.includes('CoCT MPBL Section 66'));
    assert.ok(result.lift.advisories.some((a) => a.includes('CoCT DMS Item 21(b)')));
    assert.ok(Number.isFinite(result.lift.footprintExpansionPercent));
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
    assert.equal(gr4.incrementalGfaSqm, 300); // 1800 - 1500
  });

  it('5. Handles split-zoning assemblages with area-weighted envelope and accurate MPBL Section 42 citations', () => {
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
    const splitAdvisory = result.lift.advisories.find((a) => a.includes('SPLIT_ZONING_APPLICATION_REQUIRED'));
    assert.ok(splitAdvisory);
    assert.ok(splitAdvisory.includes('MPBL Section 42(a)'));
    assert.ok(splitAdvisory.includes('MPBL Section 42(f)'));
    assert.ok(splitAdvisory.includes('MPBL Section 42(i)'));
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
    const overbulkAdvisory = result.lift.advisories.find((a) => a.includes('NON_CONFORMING_EXISTING_OVERBULK'));
    assert.ok(overbulkAdvisory);
    assert.ok(overbulkAdvisory.includes('MPBL Section 37'));
    assert.equal(overbulkAdvisory.includes('MPBL Section 38'), false);
  });

  it('8. Emits qualitative Development Charges advisory citing SPLUMA Section 49 and CoCT MPBL Section 66', () => {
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
    assert.ok(result.developmentCharges.statutoryReference.includes('CoCT MPBL Section 66'));
    assert.ok(result.developmentCharges.statutoryReference.includes('CoCT Development Charges Policy'));
    assert.ok(result.developmentCharges.disclaimer.includes('SPLUMA Section 49'));
    assert.ok(result.developmentCharges.disclaimer.includes('CoCT MPBL Section 66'));
    assert.equal(result.developmentCharges.statutoryReference.includes('MPBL Item 139'), false);
    assert.equal(result.developmentCharges.disclaimer.includes('MPBL Item 139'), false);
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

