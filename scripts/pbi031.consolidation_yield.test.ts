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
  filterConsolidationYieldForGuestView,
  MAX_GUEST_CONSOLIDATION_PARCELS,
  MAX_GUEST_GEOMETRY_VERTICES,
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

  it('1. SR1 DMS Item 21 floor space bands calculate correct statutory caps', () => {
    // <= 200m² -> 1.0 floor factor
    assert.equal(resolveSr1Envelope(150).permissibleGfaSqm, 150);
    // >200-<=350 -> 1.0 floor factor
    assert.equal(resolveSr1Envelope(300).permissibleGfaSqm, 300);
    // >350-<=500 -> 350m² cap
    assert.equal(resolveSr1Envelope(450).permissibleGfaSqm, 350);
    // >500-<=650 -> 450m² cap
    assert.equal(resolveSr1Envelope(600).permissibleGfaSqm, 450);
    // >650-<=1000 -> 500m² cap
    assert.equal(resolveSr1Envelope(800).permissibleGfaSqm, 500);
    // >1000-<=2000 -> 1.0 floor factor (max 1500)
    assert.equal(resolveSr1Envelope(1200).permissibleGfaSqm, 1200);
    // >2000 -> capped at 1500m²
    assert.equal(resolveSr1Envelope(2500).permissibleGfaSqm, 1500);
  });

  it('2. Mathematical bulk uplift: two 600m² SR1 erven gain +300m² (+33.3%) GFA upon consolidation', () => {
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
    // Individual baseline: 450 + 450 = 900 m²
    assert.equal(result.baseline.totalPermissibleGfaSqm, 900);
    // Consolidated: 1,200 m² extent lifts cap to 1,200 m²
    assert.equal(result.consolidated.consolidatedAreaSqm, 1200);
    assert.equal(result.consolidated.permissibleGfaSqm, 1200);
    // Net lift: 1200 - 900 = +300 m² (+33.33%)
    assert.equal(result.lift.gfaLiftSqm, 300);
    assert.equal(result.lift.gfaLiftPercent, 33.33);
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
    assert.equal(gr4.incrementalGfaSqm, 600); // 1800 - 1200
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

    // User override of 1,500m² built bulk exceeds consolidated permissible 1,200m²
    const result = ConsolidationYieldService.evaluateYield({
      parcels,
      options: { customBuiltFloorSpaceSqm: 1500 },
    });

    assert.equal(result.lift.unutilizedHeadroomSqm, 0);
    assert.ok(result.lift.advisories.some((a) => a.includes('NON_CONFORMING_EXISTING_OVERBULK')));
  });

  it('8. Emits qualitative Development Charges advisory citing MPBL Item 139 with delta units and GFA', () => {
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
    assert.ok(result.developmentCharges.disclaimer.includes('MPBL Item 139'));
  });

  it('9. Rejects requests with fewer than 2 parcels with fail-closed code', () => {
    const result = ConsolidationYieldService.evaluateYield({ parcels: [] });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'INSUFFICIENT_PARCELS_FOR_ASSEMBLY');
  });

  it('10. HTTP route returns 200 GUEST_PREVIEW with redacted headline GFA delta for unauthenticated 2-parcel request', async () => {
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
      { body: { parcels } },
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
    assert.equal(responseBody?.data?.accessTier, 'GUEST_PREVIEW');
    assert.equal(responseBody?.data?.baseline?.totalAreaSqm, 1200);
    assert.equal(responseBody?.data?.baseline?.totalPermissibleGfaSqm, 900);
    assert.equal(responseBody?.data?.consolidated?.permissibleGfaSqm, 1200);
    assert.equal(responseBody?.data?.lift?.gfaLiftSqm, 300);
    assert.equal(responseBody?.data?.lift?.gfaLiftPercent, 33.33);

    // Verify redacted fields
    assert.deepEqual(responseBody?.data?.baseline?.parcels, []);
    assert.deepEqual(responseBody?.data?.rezoningLadder, []);
    assert.equal(responseBody?.data?.developmentCharges, undefined);
    assert.equal(responseBody?.data?.consolidated?.internalSetbackDissolvedMeters, undefined);
    assert.equal(responseBody?.data?.consolidated?.buildableFootprintExpansionSqm, undefined);
    assert.equal(responseBody?.data?.lift?.advisories, undefined);
    assert.equal(responseBody?.data?.lockedFeatures?.rezoningLadderCount, 4);
    assert.equal(responseBody?.data?.lockedFeatures?.perParcelBreakdownCount, 2);
    assert.ok(
      typeof responseBody?.data?.indicativeDisclaimer === 'string' &&
        responseBody.data.indicativeDisclaimer.includes('Indicative statutory'),
      'Guest preview must include an indicative statutory disclaimer'
    );
  });

  it('10b. HTTP route rejects unauthenticated 3+ parcel requests with 403 GUEST_PARCEL_LIMIT_EXCEEDED', async () => {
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
      {
        sg26: 'C01600010000100300000',
        erfNumber: '1003',
        areaSqm: 600,
        zoningCode: 'SR1',
        geometry: parcel2Poly,
      },
    ];

    await handleConsolidationYieldRequest(
      { body: { parcels } },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { responseBody = b; } };
        },
        json: (b) => { responseBody = b; },
      },
    );

    assert.equal(statusCode, 403);
    assert.equal(responseBody?.success, false);
    assert.equal(responseBody?.code, 'GUEST_PARCEL_LIMIT_EXCEEDED');
    assert.equal(responseBody?.maxGuestParcels, MAX_GUEST_CONSOLIDATION_PARCELS);
  });

  it('10c. HTTP route rejects unauthenticated requests with out-of-bounds or oversized geometries', async () => {
    let statusCode = 0;
    let responseBody: any = null;

    const invalidPoly: Feature<Polygon> = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [18.4, -33.9],
            [18.41, -33.91],
            [0, 0],
          ],
        ],
      },
    };

    await handleConsolidationYieldRequest(
      {
        body: {
          parcels: [
            { sg26: 'C01600010000100100000', erfNumber: '1001', areaSqm: 600, zoningCode: 'SR1', geometry: invalidPoly },
            { sg26: 'C01600010000100200000', erfNumber: '1002', areaSqm: 600, zoningCode: 'SR1', geometry: parcel2Poly },
          ],
        },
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
    assert.equal(responseBody?.code, 'INVALID_GUEST_GEOMETRY');

    // Oversized vertex count
    const hugeRing: number[][] = [];
    for (let i = 0; i <= MAX_GUEST_GEOMETRY_VERTICES; i++) {
      hugeRing.push([18.42 + (i % 10) * 0.0001, -33.92 - Math.floor(i / 10) * 0.0001]);
    }
    hugeRing.push(hugeRing[0]);
    const oversizedPoly: Feature<Polygon> = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [hugeRing],
      },
    };

    statusCode = 0;
    responseBody = null;
    await handleConsolidationYieldRequest(
      {
        body: {
          parcels: [
            { sg26: 'C01600010000100100000', erfNumber: '1001', areaSqm: 600, zoningCode: 'SR1', geometry: oversizedPoly },
            { sg26: 'C01600010000100200000', erfNumber: '1002', areaSqm: 600, zoningCode: 'SR1', geometry: parcel2Poly },
          ],
        },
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
    assert.equal(responseBody?.code, 'INVALID_GUEST_GEOMETRY');
  });

  it('10d. HTTP route rejects invalid Bearer tokens with 401 while keeping guest fallback only for unauthenticated callers', async () => {
    let statusCode = 0;
    let responseBody: any = null;

    await handleConsolidationYieldRequest(
      {
        headers: { authorization: 'Bearer invalid-session-credential' },
        body: { parcels: [] },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { responseBody = b; } };
        },
        json: (b) => { responseBody = b; },
      },
      {
        verifyToken: async () => null,
      },
    );

    assert.equal(statusCode, 401);
    assert.equal(responseBody?.success, false);
  });

  it('10e. filterConsolidationYieldForGuestView redacts sensitive breakdown fields while retaining headline GFA delta', () => {
    const full = ConsolidationYieldService.evaluateYield({
      parcels: [
        { sg26: 'C01600010000100100000', erfNumber: '1001', areaSqm: 600, zoningCode: 'SR1', geometry: parcel1Poly },
        { sg26: 'C01600010000100200000', erfNumber: '1002', areaSqm: 600, zoningCode: 'SR1', geometry: parcel2Poly },
      ],
    });
    const guest = filterConsolidationYieldForGuestView(full);
    assert.equal(guest.accessTier, 'GUEST_PREVIEW');
    assert.equal(guest.baseline.totalAreaSqm, full.baseline.totalAreaSqm);
    assert.equal(guest.baseline.totalPermissibleGfaSqm, full.baseline.totalPermissibleGfaSqm);
    assert.equal(guest.consolidated.permissibleGfaSqm, full.consolidated.permissibleGfaSqm);
    assert.equal(guest.lift.gfaLiftSqm, full.lift.gfaLiftSqm);
    assert.equal(guest.lift.gfaLiftPercent, full.lift.gfaLiftPercent);
    assert.deepEqual(guest.baseline.parcels, []);
    assert.deepEqual(guest.rezoningLadder, []);
    assert.equal('developmentCharges' in guest, false);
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

