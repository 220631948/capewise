/**
 * ============================================================
 * FILE: src/services/planning/__tests__/SignageControlAreaService.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying the Outdoor Advertising & DOOH Siting Workbench
 *   domain services, GIS endpoint registrations, bounded ODP_SPLIT_6/8 road
 *   centerline queries, Turf.js spacing buffers, residential LED light-trespass
 *   setbacks, height-envelope sizing + fail-closed lease yield, and sealed
 *   PDF pre-screen dossier generation.
 *
 * RESPONSIBILITIES:
 *   - Verify COCT_ODP_LAYERS.scenicDrives (ODP_SPLIT_12/34) and scenicRoutes
 *     (ODP_SPLIT_6/5) endpoints.
 *   - Verify bounded envelope queries against ODP_SPLIT_6/8 return SANRAL and
 *     arterial road-class attributes with TTL caching and fail-closed timeouts.
 *   - Verify SignageControlAreaService deterministic Maximum/Partial/Minimum
 *     Control classification, HPOZ/coastal/parks/scenic-drive prohibition gates,
 *     static HPOZ fallback provenance, and UNKNOWN_COVERAGE on upstream timeout.
 *   - Verify Null-Island [0,0] rejection across all spatial checks and exact
 *     meter distances for spacing and LED light-trespass violations.
 *   - Verify rooftop/facade sizing aligns with ZoningEnvelopeMassingService and
 *     returns null lease yield + warning when operator rate inputs are absent.
 *   - Verify buildSignagePrescreenDossierPdf emits valid PDF bytes with a
 *     CW-XXXXXXXX cryptographic seal and statutory safe-harbor disclaimer.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../../../registry/gisEndpoints
 *   - ../signageSpatialAdapter
 *   - ../SignageControlAreaService
 *   - ../../dossierPdfService
 *   - ../../ZoningEnvelopeMassingService
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { COCT_ODP_LAYERS } from '../../../registry/gisEndpoints';
import {
  clearSignageSpatialCache,
  queryBoundedRoadCenterlines,
  type BoundedQueryResult,
  type ParkOverlayFeature,
  type ResidentialParcelZoneFeature,
  type RoadCenterlineSegment,
  type ScenicOverlayFeature,
} from '../signageSpatialAdapter';
import {
  SignageControlAreaService,
  SCENIC_DRIVE_PROHIBITION_BUFFER_METERS,
  PUBLIC_PARK_PROHIBITION_BUFFER_METERS,
  classifyBaseZoneControlArea,
  estimateSignSizingAndYield,
  evaluateLedLightTrespass,
  evaluateSignageSpacing,
  OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER,
} from '../SignageControlAreaService';
import { findExactDmsZoningParams } from '../../ZoningEnvelopeMassingService';
import { buildSignagePrescreenDossierPdf } from '../../dossierPdfService';
import type { HeritageStatusResult } from '../hpozLiveAdapter';

const CAPE_TOWN_INDUSTRIAL_COORD: [number, number] = [18.4915, -33.9212]; // Maitland / GI2
const FALSE_BAY_COASTAL_COORD: [number, number] = [18.475, -34.105]; // Inside False Bay 25yr coastal setback

function makeClearHeritage(): HeritageStatusResult {
  return {
    verdict: 'OUTSIDE_MAPPED_EXTENT',
    status: 'clear',
    zoneId: null,
    zoneName: null,
    grade: null,
    protectionTier: null,
    permitRequired: false,
    advisoryReview: false,
    distanceMeters: 420,
    provenanceNote: 'Outside mapped HPOZ.',
    proclamationGazette: null,
    section34: {
      yearBuilt: null,
      ageYears: null,
      isStructureAge60Plus: null,
      source: 'unverified',
      section34Triggered: false,
      advisoryNotice: 'Unverified.',
    },
    isStructureAge60Plus: null,
    structureAgeYears: null,
    datasetId: 'DATA-022',
    datasetVersionDate: '2026-12-31',
    retrievedAt: '2026-12-31T10:00:00.000Z',
    dataSource: 'cct-odp-split3-live',
  };
}

function makeEmptyLiveResult<T>(endpointUrl: string): BoundedQueryResult<T> {
  return {
    status: 'LIVE',
    records: [],
    endpointUrl,
    envelope: [18.48, -33.93, 18.50, -33.91],
    retrievedAt: '2026-12-31T10:00:00.000Z',
    fromCache: false,
    failureReason: null,
  };
}

describe('Outdoor Advertising & DOOH Siting Workbench', () => {
  beforeEach(() => {
    clearSignageSpatialCache();
  });

  it('registers verified Scenic Drives (ODP_SPLIT_12/34) and Scenic Routes (ODP_SPLIT_6/5) in gisEndpoints', () => {
    assert.equal(
      COCT_ODP_LAYERS.scenicDrives.url,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/FeatureServer/34',
    );
    assert.equal(
      COCT_ODP_LAYERS.scenicRoutes.url,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/5',
    );
    assert.equal(
      COCT_ODP_LAYERS.roadCenterline.url,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/8',
    );
  });

  it('runs strictly bounded ODP_SPLIT_6/8 queries, extracts SANRAL & road-class attributes, and caches by TTL', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {
                OBJECTID: 901,
                STR_NAME: 'N1 National Highway',
                RTE_NR: 'N1',
                MNT_AUTH: 'SANRAL',
                OWNRSHP: 'SANRAL',
                PROW_CLSF_CODE: 'Class 1 Freeway',
                SPD_LMT: 120,
              },
              geometry: {
                type: 'LineString',
                coordinates: [
                  [18.4905, -33.9212],
                  [18.4925, -33.9212],
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
      );
    };

    const first = await queryBoundedRoadCenterlines(CAPE_TOWN_INDUSTRIAL_COORD, 200, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T10:00:00.000Z'),
    });

    assert.equal(first.status, 'LIVE');
    assert.equal(first.fromCache, false);
    assert.equal(first.records.length, 1);
    assert.equal(first.records[0].isSanral, true);
    assert.equal(first.records[0].isArterialOrFreeway, true);
    assert.equal(first.records[0].maintenanceAuthority, 'SANRAL');
    assert.equal(first.records[0].prowClassCode, 'Class 1 Freeway');
    assert.equal(first.records[0].speedLimitKmh, 120);
    assert.equal(first.records[0].routeNumber, 'N1');

    // Verify query parameters enforce bounded envelope + EPSG:4326 + record cap
    const parsedUrl = new URL(requestedUrls[0]);
    assert.equal(parsedUrl.searchParams.get('geometryType'), 'esriGeometryEnvelope');
    assert.equal(parsedUrl.searchParams.get('inSR'), '4326');
    assert.equal(parsedUrl.searchParams.get('outSR'), '4326');
    assert.ok(parsedUrl.searchParams.get('geometry'), 'geometry envelope must be present');
    assert.equal(parsedUrl.searchParams.get('resultRecordCount'), '150');

    // Second call within TTL hits cache without issuing another network fetch
    const second = await queryBoundedRoadCenterlines(CAPE_TOWN_INDUSTRIAL_COORD, 200, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T10:05:00.000Z'),
    });
    assert.equal(second.fromCache, true);
    assert.equal(requestedUrls.length, 1);
  });

  it('deterministically classifies Maximum, Partial, and Minimum Control zones and fails closed on missing zoning', () => {
    assert.equal(classifyBaseZoneControlArea('SR1').controlArea, 'MAXIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('GR4').controlArea, 'MAXIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('GR5').controlArea, 'MAXIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('GR6').controlArea, 'MAXIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('OS2').controlArea, 'MAXIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('Agricultural').controlArea, 'MAXIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('GB2').controlArea, 'PARTIAL_CONTROL');
    assert.equal(classifyBaseZoneControlArea('MU2').controlArea, 'PARTIAL_CONTROL');
    assert.equal(classifyBaseZoneControlArea('MU3').controlArea, 'PARTIAL_CONTROL');
    assert.equal(classifyBaseZoneControlArea('TR1').controlArea, 'PARTIAL_CONTROL');
    assert.equal(classifyBaseZoneControlArea('TR2').controlArea, 'PARTIAL_CONTROL');
    assert.equal(classifyBaseZoneControlArea('UT').controlArea, 'PARTIAL_CONTROL');
    assert.equal(classifyBaseZoneControlArea('GI1').controlArea, 'MINIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('GB5').controlArea, 'MINIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('RI').controlArea, 'MINIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('').controlArea, 'UNKNOWN_COVERAGE');
    assert.equal(classifyBaseZoneControlArea('UNMAPPED_ZONE_XYZ').controlArea, 'UNKNOWN_COVERAGE');
  });

  it('triggers prohibition gates for HPOZ, coastal setback, and scenic-drive overlaps', async () => {
    // 1. Coastal setback overlap (False Bay 25yr coastal reach)
    const coastalResult = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '7712',
        suburb: 'Muizenberg',
        coordinates: FALSE_BAY_COASTAL_COORD,
        zoningCode: 'GB5',
      },
      {
        prefetched: {
          heritage: makeClearHeritage(),
          roads: makeEmptyLiveResult<RoadCenterlineSegment>(COCT_ODP_LAYERS.roadCenterline.url),
          scenic: makeEmptyLiveResult<ScenicOverlayFeature>(COCT_ODP_LAYERS.scenicDrives.url),
          parks: makeEmptyLiveResult<ParkOverlayFeature>(COCT_ODP_LAYERS.parks.url),
          residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
        },
      },
    );

    assert.equal(coastalResult.controlArea, 'MAXIMUM_CONTROL');
    assert.equal(coastalResult.complianceStatus, 'PROHIBITED');
    assert.equal(coastalResult.hasHardProhibition, true);
    assert.ok(
      coastalResult.prohibitionGates.some(
        (g) => g.gateId === 'COASTAL_SETBACK' && g.triggered && g.severity === 'HARD_PROHIBITION',
      ),
    );

    // 2. Scenic drive + HPOZ overlap on an otherwise Minimum Control GI1 site
    const hpozAndScenic = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '8821',
        suburb: 'Camps Bay',
        coordinates: CAPE_TOWN_INDUSTRIAL_COORD,
        zoningCode: 'GI1',
      },
      {
        prefetched: {
          heritage: {
            ...makeClearHeritage(),
            verdict: 'INSIDE_MAPPED_HPOZ',
            status: 'inside',
            zoneName: 'Bo-Kaap HPOZ',
            distanceMeters: 0,
            permitRequired: true,
          },
          roads: makeEmptyLiveResult<RoadCenterlineSegment>(COCT_ODP_LAYERS.roadCenterline.url),
          scenic: {
            ...makeEmptyLiveResult<ScenicOverlayFeature>(COCT_ODP_LAYERS.scenicDrives.url),
            records: [
              {
                objectId: 'sd-1',
                name: 'Victoria Road',
                category: 'SCENIC_DRIVE',
                routeClass: 'Scenic Drive',
                sourceUrl: COCT_ODP_LAYERS.scenicDrives.url,
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.491, -33.9212],
                    [18.492, -33.9212],
                  ],
                },
              },
            ],
          },
          parks: makeEmptyLiveResult<ParkOverlayFeature>(COCT_ODP_LAYERS.parks.url),
          residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
        },
      },
    );

    assert.equal(hpozAndScenic.controlArea, 'MAXIMUM_CONTROL');
    assert.equal(hpozAndScenic.complianceStatus, 'PROHIBITED');
    assert.ok(hpozAndScenic.prohibitionGates.some((g) => g.gateId === 'HPOZ' && g.triggered));
    assert.ok(
      hpozAndScenic.prohibitionGates.some((g) => g.gateId === 'SCENIC_DRIVE' && g.triggered),
    );
  });

  it('returns UNKNOWN_COVERAGE on upstream GIS timeout and records static HPOZ fallback provenance', async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error('Upstream ArcGIS timeout after 10000ms');
    };

    const result = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '1234',
        suburb: 'Maitland',
        coordinates: CAPE_TOWN_INDUSTRIAL_COORD,
        zoningCode: 'GI1',
      },
      {
        spatialDeps: { fetchImpl: failingFetch, bypassCache: true },
        hpozDeps: { fetchImpl: failingFetch, bypassCache: true },
      },
    );

    assert.equal(result.controlArea, 'UNKNOWN_COVERAGE');
    assert.equal(result.complianceStatus, 'UNKNOWN_COVERAGE');
    assert.equal(result.roadFrontage.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.ledLightTrespass.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.heritageProvenance.dataSource, 'cct-hpoz-static-seed');
    assert.ok(result.warnings.length > 0);
  });

  it('rejects Null-Island [0, 0] across spatial checks and reports exact meter distances for spacing & LED light-trespass', async () => {
    assert.throws(
      () => evaluateSignageSpacing({ coordinates: [0, 0] }),
      /Null-Island guardrail/i,
    );
    assert.throws(
      () =>
        evaluateLedLightTrespass({
          coordinates: [0, 0],
          residentialZones: [],
          residentialCoverageStatus: 'LIVE',
        }),
      /Null-Island guardrail/i,
    );
    await assert.rejects(
      () => SignageControlAreaService.screenParcel({ coordinates: [0, 0], zoningCode: 'GI1' }),
      /Null-Island guardrail/i,
    );

    // Intersection violation (< 100m on 80km/h road) and sign spacing violation (< 250m)
    const spacing = evaluateSignageSpacing({
      coordinates: [18.4915, -33.9212],
      speedLimitKmh: 80,
      controlArea: 'PARTIAL_CONTROL',
      nearbyIntersections: [[18.4918, -33.9212]], // ~28m east
      existingSigns: [[18.4926, -33.9212]], // ~102m east
    });
    assert.equal(spacing.status, 'VIOLATION');
    assert.equal(spacing.intersectionViolation, true);
    assert.equal(spacing.signSpacingViolation, true);
    assert.ok(
      spacing.nearestIntersectionDistanceMeters !== null &&
        spacing.nearestIntersectionDistanceMeters > 20 &&
        spacing.nearestIntersectionDistanceMeters < 40,
    );
    assert.equal(spacing.intersectionBufferPolygon?.geometry.type, 'Polygon');

    // Missing speedLimitKmh must NOT assume 60 km/h — fails closed to UNKNOWN_COVERAGE
    const missingSpeedSpacing = evaluateSignageSpacing({
      coordinates: [18.4915, -33.9212],
      speedLimitKmh: null,
      controlArea: 'MINIMUM_CONTROL',
      nearbyIntersections: [[18.4935, -33.9212]], // ~185m away
    });
    assert.equal(missingSpeedSpacing.status, 'UNKNOWN_COVERAGE');
    assert.equal(missingSpeedSpacing.intersectionRequiredClearanceMeters, null);
    assert.equal(missingSpeedSpacing.signSpacingRequiredMeters, null);
    assert.equal(missingSpeedSpacing.intersectionBufferPolygon, null);
    assert.equal(missingSpeedSpacing.signSpacingBufferPolygon, null);
    assert.equal(missingSpeedSpacing.intersectionViolation, null);
    assert.match(missingSpeedSpacing.summary, /speed limit unavailable/i);

    // Residential LED light-trespass violation (< 50m to SR1 parcel)
    const ledViolation = evaluateLedLightTrespass({
      coordinates: [18.4915, -33.9212],
      signAzimuthDegrees: 90,
      isIlluminatedLed: true,
      residentialCoverageStatus: 'LIVE',
      residentialZones: [
        {
          objectId: 'sr1-1',
          zoningCode: 'SR1',
          zoneCategory: 'SINGLE_RESIDENTIAL',
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.4918, -33.9214],
                [18.4922, -33.9214],
                [18.4922, -33.9210],
                [18.4918, -33.9210],
                [18.4918, -33.9214],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(ledViolation.status, 'VIOLATION');
    assert.equal(ledViolation.nearestResidentialZoneCode, 'SR1');
    assert.ok(
      ledViolation.nearestResidentialDistanceMeters !== null &&
        ledViolation.nearestResidentialDistanceMeters < 50,
    );
  });

  it('aligns rooftop/facade sizing with ZoningEnvelopeMassingService and returns null lease yield when rate inputs are missing', () => {
    const gb5Params = findExactDmsZoningParams('GB5');
    assert.ok(gb5Params);

    const noRate = estimateSignSizingAndYield({
      zoningCode: 'GB5',
      parcelAreaM2: 2500,
      controlArea: 'MINIMUM_CONTROL',
      signFormat: 'rooftop_dooh',
      rateCard: null,
    });
    assert.equal(noRate.envelopeStatus, 'RESOLVED');
    assert.equal(noRate.wallPlateHeightMeters, gb5Params.maxPermissibleHeightMeters);
    assert.equal(noRate.roofHeightMeters, gb5Params.maxPermissibleHeightRoofMeters);
    assert.ok(noRate.maxRooftopSignAreaM2 !== null && noRate.maxRooftopSignAreaM2 > 0);
    assert.ok(noRate.maxFacadeSignAreaM2 !== null && noRate.maxFacadeSignAreaM2 > 0);
    assert.equal(noRate.leaseYieldStatus, 'DATA_NOT_RELEASED');
    assert.equal(noRate.estimatedMonthlyLeaseYieldZar, null);
    assert.equal(noRate.estimatedAnnualLeaseYieldZar, null);
    assert.ok(noRate.missingRateCardWarning);

    const withRate = estimateSignSizingAndYield({
      zoningCode: 'GB5',
      parcelAreaM2: 2500,
      controlArea: 'MINIMUM_CONTROL',
      signFormat: 'rooftop_dooh',
      rateCard: {
        ratePerSqmMonthlyZar: 1200,
        occupancyRatePct: 80,
        landlordRevenueSharePct: 50,
      },
    });
    assert.equal(withRate.leaseYieldStatus, 'CALCULATED');
    assert.equal(
      withRate.estimatedMonthlyLeaseYieldZar,
      Math.round((withRate.recommendedFormatAreaM2 ?? 0) * 1200 * 0.8 * 0.5),
    );
    assert.equal(
      withRate.estimatedAnnualLeaseYieldZar,
      (withRate.estimatedMonthlyLeaseYieldZar ?? 0) * 12,
    );
    assert.equal(withRate.missingRateCardWarning, null);

    // Unknown zoning fails closed
    const unknownZone = estimateSignSizingAndYield({
      zoningCode: 'UNKNOWN_ZONE',
      controlArea: 'MINIMUM_CONTROL',
    });
    assert.equal(unknownZone.envelopeStatus, 'DATA_NOT_RELEASED');
    assert.equal(unknownZone.maxRooftopSignAreaM2, null);
    assert.equal(unknownZone.estimatedMonthlyLeaseYieldZar, null);

    // Absent frontageWidthMeters AND absent parcelAreaM2 must NOT assume 18m
    const missingFrontage = estimateSignSizingAndYield({
      zoningCode: 'GB5',
      controlArea: 'MINIMUM_CONTROL',
      frontageWidthMeters: null,
      parcelAreaM2: null,
      rateCard: {
        ratePerSqmMonthlyZar: 1200,
        occupancyRatePct: 80,
      },
    });
    assert.equal(missingFrontage.envelopeStatus, 'DATA_NOT_RELEASED');
    assert.equal(missingFrontage.leaseYieldStatus, 'DATA_NOT_RELEASED');
    assert.equal(missingFrontage.maxRooftopSignAreaM2, null);
    assert.equal(missingFrontage.maxFacadeSignAreaM2, null);
    assert.equal(missingFrontage.maxFreestandingSignAreaM2, null);
    assert.equal(missingFrontage.recommendedFormatAreaM2, null);
    assert.equal(missingFrontage.estimatedMonthlyLeaseYieldZar, null);
    assert.equal(missingFrontage.estimatedAnnualLeaseYieldZar, null);
    assert.match(missingFrontage.heightEnvelopeBasis, /DATA_NOT_RELEASED/);
  });

  it('enforces unified 100m scenic-drive and 15m public-park buffers and fails closed on unverified spacing or static HPOZ fallback', async () => {
    assert.equal(SCENIC_DRIVE_PROHIBITION_BUFFER_METERS, 100);
    assert.equal(PUBLIC_PARK_PROHIBITION_BUFFER_METERS, 15);

    // 1. Scenic drive at ~75m (between old 50m and unified 100m) must trigger hard prohibition
    const scenic75m = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '9001',
        coordinates: CAPE_TOWN_INDUSTRIAL_COORD,
        zoningCode: 'GI1',
        parcelAreaM2: 2000,
      },
      {
        prefetched: {
          heritage: makeClearHeritage(),
          roads: makeEmptyLiveResult<RoadCenterlineSegment>(COCT_ODP_LAYERS.roadCenterline.url),
          scenic: {
            ...makeEmptyLiveResult<ScenicOverlayFeature>(COCT_ODP_LAYERS.scenicDrives.url),
            records: [
              {
                objectId: 'sd-75m',
                name: 'M3 Scenic Corridor',
                category: 'SCENIC_DRIVE',
                routeClass: 'Scenic Drive',
                sourceUrl: COCT_ODP_LAYERS.scenicDrives.url,
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.4910, -33.92052], // ~75m north of -33.9212
                    [18.4920, -33.92052],
                  ],
                },
              },
            ],
          },
          parks: makeEmptyLiveResult<ParkOverlayFeature>(COCT_ODP_LAYERS.parks.url),
          residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
        },
      },
    );
    assert.equal(scenic75m.controlArea, 'MAXIMUM_CONTROL');
    assert.equal(scenic75m.complianceStatus, 'PROHIBITED');
    assert.ok(scenic75m.prohibitionGates.some((g) => g.gateId === 'SCENIC_DRIVE' && g.triggered));

    // 2. Public park within 15m triggers hard prohibition
    const parkOverlap = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '9002',
        coordinates: CAPE_TOWN_INDUSTRIAL_COORD,
        zoningCode: 'GI1',
        parcelAreaM2: 2000,
      },
      {
        prefetched: {
          heritage: makeClearHeritage(),
          roads: makeEmptyLiveResult<RoadCenterlineSegment>(COCT_ODP_LAYERS.roadCenterline.url),
          scenic: makeEmptyLiveResult<ScenicOverlayFeature>(COCT_ODP_LAYERS.scenicDrives.url),
          parks: {
            ...makeEmptyLiveResult<ParkOverlayFeature>(COCT_ODP_LAYERS.parks.url),
            records: [
              {
                objectId: 'park-1',
                name: 'Maitland Community Park',
                parkType: 'Public Open Space',
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [18.4914, -33.9213],
                      [18.4917, -33.9213],
                      [18.4917, -33.9211],
                      [18.4914, -33.9211],
                      [18.4914, -33.9213],
                    ],
                  ],
                },
              },
            ],
          },
          residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
        },
      },
    );
    assert.equal(parkOverlap.controlArea, 'MAXIMUM_CONTROL');
    assert.equal(parkOverlap.complianceStatus, 'PROHIBITED');
    assert.ok(parkOverlap.prohibitionGates.some((g) => g.gateId === 'PARK_OPEN_SPACE' && g.triggered));

    // 3. Unverified spacing (no intersections / no speed limit) MUST fail closed to UNKNOWN_COVERAGE, never ELIGIBLE_WITH_PERMIT
    const unverifiedSpacing = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '9003',
        coordinates: CAPE_TOWN_INDUSTRIAL_COORD,
        zoningCode: 'GI1',
        parcelAreaM2: 2000,
      },
      {
        prefetched: {
          heritage: makeClearHeritage(),
          roads: {
            ...makeEmptyLiveResult<RoadCenterlineSegment>(COCT_ODP_LAYERS.roadCenterline.url),
            records: [
              {
                objectId: 'r-no-speed',
                streetName: 'Voortrekker Road',
                routeNumber: 'R102',
                maintenanceAuthority: 'City of Cape Town',
                ownership: 'Municipal',
                prowClassCode: 'Class 2 Arterial',
                speedLimitKmh: null,
                isSanral: false,
                isArterialOrFreeway: true,
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.4905, -33.9212],
                    [18.4925, -33.9212],
                  ],
                },
              },
            ],
          },
          scenic: makeEmptyLiveResult<ScenicOverlayFeature>(COCT_ODP_LAYERS.scenicDrives.url),
          parks: makeEmptyLiveResult<ParkOverlayFeature>(COCT_ODP_LAYERS.parks.url),
          residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
        },
      },
    );
    assert.equal(unverifiedSpacing.spacing.status, 'UNKNOWN_COVERAGE');
    assert.equal(unverifiedSpacing.complianceStatus, 'UNKNOWN_COVERAGE');
    assert.notEqual(unverifiedSpacing.complianceStatus, 'ELIGIBLE_WITH_PERMIT');

    // 4. Static-seed HPOZ fallback with no hard blocker MUST fail closed to UNKNOWN_COVERAGE, never ELIGIBLE_WITH_PERMIT
    const staticHpozClear = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '9004',
        coordinates: CAPE_TOWN_INDUSTRIAL_COORD,
        zoningCode: 'GI1',
        parcelAreaM2: 2000,
        nearbyIntersections: [[18.495, -33.9212]], // ~320m away -> CLEAR
        existingSigns: [[18.496, -33.9212]], // ~415m away -> CLEAR
      },
      {
        prefetched: {
          heritage: {
            ...makeClearHeritage(),
            dataSource: 'cct-hpoz-static-seed',
            liveFallbackReason: 'HTTP 503',
          },
          roads: {
            ...makeEmptyLiveResult<RoadCenterlineSegment>(COCT_ODP_LAYERS.roadCenterline.url),
            records: [
              {
                objectId: 'r-60',
                streetName: 'Berkley Road',
                routeNumber: null,
                maintenanceAuthority: 'City of Cape Town',
                ownership: 'Municipal',
                prowClassCode: 'Class 3 Distributor',
                speedLimitKmh: 60,
                isSanral: false,
                isArterialOrFreeway: true,
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.4905, -33.9212],
                    [18.4925, -33.9212],
                  ],
                },
              },
            ],
          },
          scenic: makeEmptyLiveResult<ScenicOverlayFeature>(COCT_ODP_LAYERS.scenicDrives.url),
          parks: makeEmptyLiveResult<ParkOverlayFeature>(COCT_ODP_LAYERS.parks.url),
          residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
        },
      },
    );
    assert.equal(staticHpozClear.spacing.status, 'CLEAR');
    assert.equal(staticHpozClear.heritageProvenance.dataSource, 'cct-hpoz-static-seed');
    assert.equal(staticHpozClear.complianceStatus, 'UNKNOWN_COVERAGE');
    assert.notEqual(staticHpozClear.complianceStatus, 'ELIGIBLE_WITH_PERMIT');
  });

  it('exports a sealed PDF pre-screen dossier with CW-XXXXXXXX verification seal and SANRAL notice', async () => {
    const screening = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '16420',
        parcelId: 'cct-16420',
        suburb: 'Paarden Eiland',
        address: 'Marine Drive, Paarden Eiland',
        coordinates: CAPE_TOWN_INDUSTRIAL_COORD,
        zoningCode: 'GI1',
        parcelAreaM2: 2400,
        signFormat: 'rooftop_dooh',
        rateCard: null,
      },
      {
        prefetched: {
          heritage: makeClearHeritage(),
          roads: {
            ...makeEmptyLiveResult<RoadCenterlineSegment>(COCT_ODP_LAYERS.roadCenterline.url),
            records: [
              {
                objectId: 'r-1',
                streetName: 'N1 National Highway',
                routeNumber: 'N1',
                maintenanceAuthority: 'SANRAL',
                ownership: 'SANRAL',
                prowClassCode: 'Class 1 Freeway',
                speedLimitKmh: 120,
                isSanral: true,
                isArterialOrFreeway: true,
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.4905, -33.9212],
                    [18.4925, -33.9212],
                  ],
                },
              },
            ],
          },
          scenic: makeEmptyLiveResult<ScenicOverlayFeature>(COCT_ODP_LAYERS.scenicDrives.url),
          parks: makeEmptyLiveResult<ParkOverlayFeature>(COCT_ODP_LAYERS.parks.url),
          residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
        },
      },
    );

    const drawTexts: string[] = [];
    const { pdfBytes, shortCode, cryptographicSealSha256 } =
      await buildSignagePrescreenDossierPdf(screening, {
        extentM2: 2400,
        onLayoutAudit: (records) => {
          for (const rec of records) {
            drawTexts.push(rec.text);
          }
        },
      });

    assert.ok(pdfBytes.length > 1000, 'PDF bytes should be non-empty');
    assert.equal(new TextDecoder().decode(pdfBytes.slice(0, 5)), '%PDF-');
    assert.match(shortCode, /^CW-[A-Z0-9]{8}$/);
    assert.match(cryptographicSealSha256, /^[a-f0-9]{64}$/);

    const joinedText = drawTexts.join('\n');
    assert.ok(joinedText.includes('OUTDOOR ADVERTISING & DOOH PERMIT PRE-SCREEN APPENDIX'));
    assert.ok(joinedText.includes('SANRAL NATIONAL ROAD STATUTORY NOTICE'));
    assert.ok(joinedText.includes('MINIMUM CONTROL'));
    assert.ok(joinedText.includes(shortCode));
    assert.ok(joinedText.includes('City of Cape Town Outdoor Advertising and Signage By-law'));
    assert.equal(screening.statutoryDisclaimer, OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER);
  });
});
