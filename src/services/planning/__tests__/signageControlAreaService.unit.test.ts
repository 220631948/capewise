/**
 * ============================================================
 * FILE: src/services/planning/__tests__/signageControlAreaService.unit.test.ts
 * PURPOSE:
 *   Comprehensive unit test suite for CapeWise Outdoor Advertising & DOOH
 *   siting engine: GIS endpoint registry, bounded ODP_SPLIT_6/8 road queries,
 *   Area of Control classification, prohibition gates, Turf.js spacing
 *   buffers, residential LED light-trespass checks, ZoningEnvelopeMassing
 *   sign-area & fail-closed lease yield, corridor ranking, and sealed PDF
 *   pre-screen dossier export.
 *
 * RESPONSIBILITIES:
 *   - Verify COCT_ODP_LAYERS.scenicDrives (ODP_SPLIT_12/34) and
 *     COCT_ODP_LAYERS.scenicRoutes (ODP_SPLIT_6/5) endpoints.
 *   - Verify bounded queries against ODP_SPLIT_6/8 return SANRAL and
 *     road-class attributes and enforce radius/Null-Island/cache guardrails.
 *   - Verify deterministic Maximum, Partial, and Minimum Control mapping,
 *     prohibition gates (HPOZ, coastal, scenic drive, parks), and
 *     UNKNOWN_COVERAGE fail-closed behavior on upstream timeout.
 *   - Verify Null-Island rejection and exact meter-level violation flagging
 *     for intersection clearance, sign spacing, and residential LED light
 *     trespass.
 *   - Verify height-envelope sign-area calculations and fail-closed null
 *     lease yield when operator rate-card inputs are absent.
 *   - Verify sealed PDF dossier export with CW- short code and safe-harbor
 *     notice.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - node:test describe/it suites with deterministic mock fetch deps
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../../../registry/gisEndpoints
 *   - ../signageRoadCorridorAdapter
 *   - ../SignageControlAreaService
 *   - ../../dossierPdfService
 *   - ../../ZoningEnvelopeMassingService
 *
 * DATA FLOW:
 *   Input:  Deterministic WGS84 Cape Town parcel & corridor fixtures
 *   Output: Verified assertions for all acceptance criteria
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial test suite for Outdoor Advertising & DOOH workbench.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { COCT_ODP_LAYERS } from '../../../registry/gisEndpoints';
import {
  clearSignageCorridorCaches,
  queryBoundedRoadCenterlines,
  buildBoundedEnvelopeAroundPoint,
} from '../signageRoadCorridorAdapter';
import {
  calculateSignAreaAndLeaseYield,
  evaluateIntersectionAndSignSpacing,
  evaluateResidentialLedLightTrespass,
  mapBaseZoneToControlArea,
  rankCorridorScreeningCandidates,
  screenParcelForOutdoorAdvertising,
  OUTDOOR_ADVERTISING_SAFE_HARBOR_DISCLAIMER,
} from '../SignageControlAreaService';
import { clearLiveHpozCache } from '../hpozLiveAdapter';
import { findExactDmsZoningParams } from '../../ZoningEnvelopeMassingService';
import { buildSignagePreScreenDossierPdf } from '../../dossierPdfService';

function makeJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/geo+json' },
  });
}

const EMPTY_FC = { type: 'FeatureCollection', features: [] };

const SAMPLE_N1_ROAD_FC = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        OBJECTID: 901,
        STR_NAME: 'N1 National Road',
        MNT_AUTH: 'SANRAL',
        OWNRSHP: 'National Government',
        PROW_CLSF_CODE: '1',
        SPD_LMT: 120,
        RTE_NR: 'N1',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.430, -33.916],
          [18.435, -33.916],
        ],
      },
    },
  ],
};

const SAMPLE_SCENIC_DRIVE_FC = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        OBJECTID: 3401,
        NAME: 'Victoria Road',
        CLASS: 'Scenic Drive',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.377, -33.951],
          [18.381, -33.951],
        ],
      },
    },
  ],
};

describe('Outdoor Advertising & DOOH Siting Workbench', () => {
  beforeEach(() => {
    clearSignageCorridorCaches();
    clearLiveHpozCache();
  });

  describe('1. GIS Endpoints Registry', () => {
    it('exports verified endpoints for Scenic Drives (ODP_SPLIT_12/34) and Scenic Routes (ODP_SPLIT_6/5)', () => {
      assert.equal(COCT_ODP_LAYERS.scenicDrives.layerId, 34);
      assert.match(COCT_ODP_LAYERS.scenicDrives.url, /ODP_SPLIT_12\/FeatureServer\/34$/);

      assert.equal(COCT_ODP_LAYERS.scenicRoutes.layerId, 5);
      assert.match(COCT_ODP_LAYERS.scenicRoutes.url, /ODP_SPLIT_6\/FeatureServer\/5$/);

      assert.equal(COCT_ODP_LAYERS.roadCenterline.layerId, 8);
      assert.match(COCT_ODP_LAYERS.roadCenterline.url, /ODP_SPLIT_6\/FeatureServer\/8$/);
    });
  });

  describe('2. Bounded Road Centerline Queries (ODP_SPLIT_6/8)', () => {
    it('returns SANRAL and road-class attributes with bounded envelope and TTL cache', async () => {
      let fetchCount = 0;
      const requestedUrls: string[] = [];
      const mockFetch = (async (input: RequestInfo | URL) => {
        fetchCount += 1;
        requestedUrls.push(String(input));
        return makeJsonResponse(SAMPLE_N1_ROAD_FC);
      }) as typeof fetch;

      const res1 = await queryBoundedRoadCenterlines([18.4312, -33.9163], 250, {
        fetchImpl: mockFetch,
      });
      assert.equal(res1.status, 'LIVE_VERIFIED');
      assert.equal(res1.fromCache, false);
      assert.equal(res1.items.length, 1);
      assert.equal(res1.items[0].mntAuth, 'SANRAL');
      assert.equal(res1.items[0].ownrshp, 'National Government');
      assert.equal(res1.items[0].prowClsfCode, '1');
      assert.equal(res1.items[0].speedLimitKmh, 120);
      assert.equal(res1.items[0].routeNumber, 'N1');
      assert.equal(res1.items[0].roadClass, 'CLASS_1_FREEWAY');
      assert.equal(res1.items[0].isSanralJurisdiction, true);
      assert.match(requestedUrls[0], /geometryType=esriGeometryEnvelope/);
      assert.match(requestedUrls[0], /resultRecordCount=100/);

      // Second call within TTL hits cache
      const res2 = await queryBoundedRoadCenterlines([18.4312, -33.9163], 250, {
        fetchImpl: mockFetch,
      });
      assert.equal(res2.fromCache, true);
      assert.equal(fetchCount, 1);
    });

    it('rejects Null-Island [0, 0] and oversized radii (>2500m)', () => {
      assert.throws(() => buildBoundedEnvelopeAroundPoint([0, 0], 250), /Null-Island/i);
      assert.throws(() => buildBoundedEnvelopeAroundPoint([18.4241, -33.9249], 10_000), /exceeds maximum/i);
    });
  });

  describe('3. SignageControlAreaService Classification & Prohibition Gates', () => {
    it('deterministically classifies base zones into Maximum, Partial, and Minimum Control', () => {
      assert.equal(mapBaseZoneToControlArea('SR1').controlArea, 'MAXIMUM_CONTROL');
      assert.equal(mapBaseZoneToControlArea('GR4').controlArea, 'MAXIMUM_CONTROL');
      assert.equal(mapBaseZoneToControlArea('OS2').controlArea, 'MAXIMUM_CONTROL');
      assert.equal(mapBaseZoneToControlArea('MU2').controlArea, 'PARTIAL_CONTROL');
      assert.equal(mapBaseZoneToControlArea('GB3').controlArea, 'PARTIAL_CONTROL');
      assert.equal(mapBaseZoneToControlArea('GB7').controlArea, 'MINIMUM_CONTROL');
      assert.equal(mapBaseZoneToControlArea('GI2').controlArea, 'MINIMUM_CONTROL');
      assert.equal(mapBaseZoneToControlArea('').controlArea, 'UNKNOWN_COVERAGE');
      assert.equal(mapBaseZoneToControlArea('UNKNOWN_999').controlArea, 'UNKNOWN_COVERAGE');
    });

    it('triggers prohibition gates for HPOZ, coastal setback, and scenic drive overlaps', async () => {
      // Test Scenic Drive prohibition on GB5 parcel
      const scenicFetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('ODP_SPLIT_12/FeatureServer/34')) {
          return makeJsonResponse(SAMPLE_SCENIC_DRIVE_FC);
        }
        return makeJsonResponse(EMPTY_FC);
      }) as typeof fetch;

      const scenicReport = await screenParcelForOutdoorAdvertising(
        {
          erfNumber: '9001',
          suburb: 'Camps Bay',
          coordinates: [18.379, -33.9512],
          zoningCode: 'GB5',
          extentM2: 1200,
          nearbyResidentialParcels: [],
          intersections: [],
          existingSigns: [],
        },
        {
          corridorDeps: { fetchImpl: scenicFetch, bypassCache: true },
          hpozDeps: { fetchImpl: (async () => makeJsonResponse(EMPTY_FC)) as typeof fetch, bypassCache: true },
        }
      );

      assert.equal(scenicReport.controlArea, 'MAXIMUM_CONTROL');
      assert.equal(scenicReport.overallStatus, 'PROHIBITED_SITE');
      assert.ok(scenicReport.gates.some((g) => g.code === 'SCENIC_DRIVE_PROHIBITION'));

      // Test Coastal Setback prohibition (False Bay coastal reach polygon)
      const clearFetch = (async () => makeJsonResponse(EMPTY_FC)) as typeof fetch;
      const coastalReport = await screenParcelForOutdoorAdvertising(
        {
          erfNumber: '9002',
          suburb: 'Muizenberg',
          coordinates: [18.472, -34.108],
          zoningCode: 'GB5',
          extentM2: 1000,
          nearbyResidentialParcels: [],
          intersections: [],
          existingSigns: [],
        },
        {
          corridorDeps: { fetchImpl: clearFetch, bypassCache: true },
          hpozDeps: { fetchImpl: clearFetch, bypassCache: true },
        }
      );

      assert.equal(coastalReport.coastal.insideCoastalZone || coastalReport.coastal.within100mBuffer, true);
      assert.equal(coastalReport.controlArea, 'MAXIMUM_CONTROL');
      assert.ok(coastalReport.gates.some((g) => g.code === 'COASTAL_SETBACK_PROHIBITION'));
    });

    it('returns UNKNOWN_COVERAGE on upstream timeout and falls back honestly to static HPOZ seed', async () => {
      const timeoutFetch = (async () => {
        throw new Error('Upstream ArcGIS timeout after 9000ms');
      }) as typeof fetch;

      const report = await screenParcelForOutdoorAdvertising(
        {
          erfNumber: '176245',
          suburb: 'Foreshore',
          coordinates: [18.4312, -33.9165],
          zoningCode: 'GB7',
          extentM2: 1850,
          nearbyResidentialParcels: [],
          intersections: [],
          existingSigns: [],
        },
        {
          corridorDeps: { fetchImpl: timeoutFetch, bypassCache: true },
          hpozDeps: { fetchImpl: timeoutFetch, bypassCache: true },
        }
      );

      assert.equal(report.controlArea, 'UNKNOWN_COVERAGE');
      assert.equal(report.overallStatus, 'UNKNOWN_COVERAGE');
      assert.equal(report.provenance.hpozDataSource, 'cct-hpoz-static-seed');
      assert.equal(report.provenance.hasDegradedUpstream, true);
      assert.ok(report.gates.some((g) => g.code === 'UPSTREAM_COVERAGE_UNAVAILABLE'));
    });
  });

  describe('4. Intersection Clearance, Sign Spacing & Residential LED Light-Trespass', () => {
    it('rejects Null-Island [0, 0] and flags exact meter-level spacing violations', () => {
      assert.throws(
        () =>
          evaluateIntersectionAndSignSpacing({
            center: [0, 0],
            roadClass: 'CLASS_1_FREEWAY',
            speedLimitKmh: 120,
            controlArea: 'MINIMUM_CONTROL',
          }),
        /Null-Island/i
      );

      const res = evaluateIntersectionAndSignSpacing({
        center: [18.4312, -33.9165],
        roadClass: 'CLASS_1_FREEWAY',
        speedLimitKmh: 120,
        controlArea: 'MINIMUM_CONTROL',
        intersections: [{ id: 'j1', label: 'N1 Offramp', coordinates: [18.4315, -33.9165] }],
        existingSigns: [{ id: 's1', label: 'Existing Gantry', coordinates: [18.4320, -33.9165] }],
      });

      assert.equal(res.status, 'VIOLATION');
      assert.equal(res.intersectionViolation, true);
      assert.equal(res.signSpacingViolation, true);
      assert.ok(res.nearestIntersectionDistanceMeters !== null && res.nearestIntersectionDistanceMeters < 100);
      assert.ok(res.nearestExistingSignDistanceMeters !== null && res.nearestExistingSignDistanceMeters < 200);
      assert.equal(res.intersectionBufferFeature.type, 'Feature');
    });

    it('rejects Null-Island [0, 0] and flags residential LED light-trespass violations in meters', () => {
      assert.throws(
        () => evaluateResidentialLedLightTrespass([0, 0], []),
        /Null-Island/i
      );

      const unknownRes = evaluateResidentialLedLightTrespass([18.4312, -33.9165], null);
      assert.equal(unknownRes.status, 'UNKNOWN_COVERAGE');

      const violationRes = evaluateResidentialLedLightTrespass([18.4612, -33.9588], [
        {
          id: 'res-1',
          erfNumber: '48219',
          zoningCode: 'SR1',
          coordinates: [18.4616, -33.9588],
          directSightline: true,
        },
      ]);

      assert.equal(violationRes.status, 'VIOLATION');
      assert.equal(violationRes.directSightlineConflict, true);
      assert.equal(violationRes.violatingParcelsCount, 1);
      assert.ok(
        violationRes.nearestResidentialDistanceMeters !== null &&
          violationRes.nearestResidentialDistanceMeters > 0 &&
          violationRes.nearestResidentialDistanceMeters < 100
      );
      assert.match(violationRes.advisoryNote, /\d+m/);
    });
  });

  describe('5. Sign-Area Envelope & Fail-Closed Lease Yield', () => {
    it('aligns with ZoningEnvelopeMassingService heights and returns null yield with warning when rate inputs are missing', () => {
      const gb7 = findExactDmsZoningParams('GB7');
      assert.ok(gb7);

      const noRate = calculateSignAreaAndLeaseYield({
        zoningCode: 'GB7',
        controlArea: 'MINIMUM_CONTROL',
        extentM2: 1850,
        isProhibited: false,
        operatorRateCard: null,
      });

      assert.equal(noRate.signAreaEnvelope.status, 'COMPUTED');
      assert.equal(noRate.signAreaEnvelope.wallPlateHeightMeters, gb7.maxPermissibleHeightMeters);
      assert.equal(noRate.signAreaEnvelope.roofHeightMeters, gb7.maxPermissibleHeightRoofMeters);
      assert.ok((noRate.signAreaEnvelope.rooftopMaxAreaM2 ?? 0) > 0);
      assert.equal(noRate.indicativeLeaseYield.available, false);
      assert.equal(noRate.indicativeLeaseYield.monthlyNetIndicativeZar, null);
      assert.equal(noRate.indicativeLeaseYield.annualNetIndicativeZar, null);
      assert.ok(noRate.indicativeLeaseYield.warningBanner);

      const withRate = calculateSignAreaAndLeaseYield({
        zoningCode: 'GB7',
        controlArea: 'MINIMUM_CONTROL',
        extentM2: 1850,
        isProhibited: false,
        operatorRateCard: {
          monthlyRatePerSqmZar: 2000,
          occupancyRatePct: 80,
          operatingExpensePct: 20,
        },
      });

      assert.equal(withRate.indicativeLeaseYield.available, true);
      assert.ok((withRate.indicativeLeaseYield.monthlyNetIndicativeZar ?? 0) > 0);
      assert.equal(
        withRate.indicativeLeaseYield.annualNetIndicativeZar,
        (withRate.indicativeLeaseYield.monthlyNetIndicativeZar ?? 0) * 12
      );
    });
  });

  describe('6. Corridor Ranking & Sealed PDF Dossier Export', () => {
    it('ranks corridor sites and exports a cryptographically sealed PDF pre-screen dossier', async () => {
      const mockFetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('ODP_SPLIT_6/FeatureServer/8')) {
          return makeJsonResponse(SAMPLE_N1_ROAD_FC);
        }
        return makeJsonResponse(EMPTY_FC);
      }) as typeof fetch;

      const reportA = await screenParcelForOutdoorAdvertising(
        {
          erfNumber: '176245',
          suburb: 'Foreshore',
          coordinates: [18.4312, -33.9165],
          zoningCode: 'GB7',
          extentM2: 1850,
          intersections: [{ id: 'j-far', coordinates: [18.4250, -33.9165] }],
          existingSigns: [],
          nearbyResidentialParcels: [],
          operatorRateCard: { monthlyRatePerSqmZar: 1800, occupancyRatePct: 85, operatingExpensePct: 20 },
        },
        {
          corridorDeps: { fetchImpl: mockFetch, bypassCache: true },
          hpozDeps: { fetchImpl: (async () => makeJsonResponse(EMPTY_FC)) as typeof fetch, bypassCache: true },
        }
      );

      const reportB = await screenParcelForOutdoorAdvertising(
        {
          erfNumber: '176246',
          suburb: 'Foreshore',
          coordinates: [18.4312, -33.9165],
          zoningCode: 'MU1',
          extentM2: 600,
          intersections: [{ id: 'j-far', coordinates: [18.4250, -33.9165] }],
          existingSigns: [],
          nearbyResidentialParcels: [],
          operatorRateCard: { monthlyRatePerSqmZar: 1800, occupancyRatePct: 85, operatingExpensePct: 20 },
        },
        {
          corridorDeps: { fetchImpl: mockFetch, bypassCache: true },
          hpozDeps: { fetchImpl: (async () => makeJsonResponse(EMPTY_FC)) as typeof fetch, bypassCache: true },
        }
      );

      const ranked = rankCorridorScreeningCandidates([reportB, reportA], {
        minIntersectionClearanceMeters: 100,
      });
      assert.equal(ranked.length, 2);
      assert.equal(ranked[0].report.erfNumber, '176245');
      assert.equal(ranked[0].rank, 1);

      const drawnText: string[] = [];
      const pdfResult = await buildSignagePreScreenDossierPdf({
        report: reportA,
        extentM2: 1850,
        municipalValuationZar: 12_500_000,
        onLayoutAudit: (records) => {
          for (const rec of records) {
            drawnText.push(rec.text);
          }
        },
      });

      assert.ok(pdfResult.pdfBytes.byteLength > 1000);
      assert.equal(new TextDecoder().decode(pdfResult.pdfBytes.slice(0, 5)), '%PDF-');
      assert.match(pdfResult.shortCode, /^CW-[A-Z0-9]{8}$/);
      assert.equal(pdfResult.cryptographicSealSha256.length, 64);

      const allText = drawnText.join(' ');
      assert.match(allText, /OUTDOOR ADVERTISING & DOOH PERMIT PRE-SCREEN/);
      assert.match(allText, /MINIMUM CONTROL/);
      assert.match(allText, /SANRAL NATIONAL ROAD JURISDICTION NOTICE/);
      assert.match(allText, new RegExp(pdfResult.shortCode));
      assert.ok(OUTDOOR_ADVERTISING_SAFE_HARBOR_DISCLAIMER.includes('SANRAL'));
    });
  });
});
