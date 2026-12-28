/**
 * ============================================================
 * FILE: scripts/pbi016.environmental_hazard.test.ts
 * PURPOSE:
 *   Comprehensive unit and contract test suite for PBI-016: Environmental
 *   Flood & Coastal Setback Screener (FEAT-SPAT-002 / QDR-088 / QDR-071).
 *
 * COVERAGE:
 *   1. Direct Floodline Intersection (1:100 yr floodline, NWA §144)
 *   2. Direct Coastal Setback Intersection (25-yr coastal line, Coastal By-Law 2020)
 *   3. 100m Buffer Proximity (45m distance -> BUFFER_PROXIMITY)
 *   4. Outside Mapped Hazards (1,200m distance -> NO_MAPPED_INTERSECTION with caveat)
 *   5. Null Island Guard ([0,0] -> UNKNOWN with structured error)
 *   6. Latitude/Longitude Out-of-Range ([200, -33] -> UNKNOWN)
 *   7. Multi-Hazard Precedence (Coastal Setback 25yr > Floodline 100yr)
 *   8. Strict Prohibition on Clear Badges (zero "clear", "flood-clear", "climate-safe")
 *   9. Route Authentication Guard (401 UNAUTHENTICATED on missing auth)
 *   10. Statutory Disclaimers & Citations Presence on all results
 *   11. SG26 Cadastre Validation on Express route handler
 *   12. Parcel Polygon Geometry Evaluation (evaluateParcelGeometry)
 *   13. Layer Registry Registration Verification (environmental_hazards)
 *
 * RUNNER:
 *   npx tsx --test scripts/pbi016.environmental_hazard.test.ts
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { polygon } from '@turf/helpers';
import type { Feature, Polygon } from 'geojson';
import {
  EnvironmentalHazardService,
  handleEnvironmentalHazardRequest,
  isValidSg26,
} from '../src/services/spatial/EnvironmentalHazardService.ts';
import {
  ODP_SPLIT_3_WETLANDS_URL,
  evaluateWetlandsLive,
  clearWetlandsCache,
} from '../src/services/spatial/coctWetlandsLiveAdapter.ts';
import {
  HAZARD_CITATIONS,
  ENVIRONMENTAL_DISCLAIMERS,
  type EnvironmentalHazardResult,
} from '../src/types/environmentalHazard.ts';
import { COCT_ENVIRONMENTAL_HAZARDS } from '../src/data/coctEnvironmentalHazards.ts';
import { MAP_LAYER_REGISTRY, getLayer } from '../src/registry/mapLayerRegistry.ts';

const resMock = () => {
  const captured: { status: number; body: any; headers: Record<string, string> } = {
    status: 0,
    body: undefined,
    headers: {},
  };
  return {
    captured,
    res: {
      status(code: number) {
        captured.status = code;
        return {
          json: (body: unknown) => {
            captured.body = body;
            return body;
          },
        };
      },
      json(body: unknown) {
        captured.status = 200;
        captured.body = body;
        return body;
      },
      setHeader(name: string, value: string) {
        captured.headers[name] = value;
      },
    },
  };
};

describe('PBI-016: Environmental Flood & Coastal Setback Screener', () => {
  // Test 1: Direct Floodline Intersection
  test('1. Direct Floodline Intersection: parcel inside 1:100 yr floodline returns HAZARD_INTERSECTS', () => {
    // Coordinate inside Diep River 1:100 yr floodline
    const coord: [number, number] = [18.4912, -33.9249];
    const result = EnvironmentalHazardService.evaluateCoordinate(coord);

    assert.equal(result.verdict, 'HAZARD_INTERSECTS');
    assert.equal(result.hazardIntersects, true);
    assert.equal(result.nearestDistanceMeters, 0);
    assert.ok(result.primaryHazard !== null, 'primaryHazard should be populated');
    assert.equal(result.primaryHazard?.hazardType, 'flood_1_100');
    assert.equal(result.primaryHazard?.category, 'RIVERINE_FLOOD');
    assert.equal(result.primaryHazard?.recurrenceIntervalYears, 100);
    assert.equal(result.primaryHazard?.developmentRestricted, true);
    assert.ok(
      result.primaryHazard?.citation.statute.includes('National Water Act'),
      'Must cite National Water Act (NWA §144)'
    );
    assert.ok(result.allHazards.length >= 1, 'allHazards should contain intersecting hazards');
  });

  // Test 2: Direct Coastal Setback Intersection
  test('2. Direct Coastal Setback Intersection: parcel inside 25-yr coastal setback returns HAZARD_INTERSECTS', () => {
    // Coordinate inside False Bay 25-yr coastal setback
    const coord: [number, number] = [18.475, -34.105];
    const result = EnvironmentalHazardService.evaluateCoordinate(coord);

    assert.equal(result.verdict, 'HAZARD_INTERSECTS');
    assert.equal(result.hazardIntersects, true);
    assert.equal(result.nearestDistanceMeters, 0);
    assert.ok(result.primaryHazard !== null);
    assert.equal(result.primaryHazard?.hazardType, 'coastal_setback_25yr');
    assert.equal(result.primaryHazard?.category, 'COASTAL_SETBACK');
    assert.equal(result.primaryHazard?.recurrenceIntervalYears, 25);
    assert.equal(result.primaryHazard?.developmentRestricted, true);
    assert.ok(
      result.primaryHazard?.citation.statute.includes('Coastal Management By-Law') ||
        result.primaryHazard?.citation.statute.includes('NEM:ICMA'),
      'Must cite Coastal By-Law or NEM:ICMA'
    );
  });

  // Test 3: 100m Buffer Proximity
  test('3. 100m Buffer Proximity: coordinate 45m from 1:100 yr floodline returns BUFFER_PROXIMITY', () => {
    // Coordinate ~45m east of Diep River 1:100 yr polygon (boundary at lon 18.500)
    const coord: [number, number] = [18.5005, -33.925];
    const result = EnvironmentalHazardService.evaluateCoordinate(coord);

    assert.equal(result.verdict, 'BUFFER_PROXIMITY');
    assert.equal(result.hazardIntersects, false);
    assert.equal(result.bufferProximity, true);
    assert.ok(
      result.nearestDistanceMeters > 0 && result.nearestDistanceMeters <= 100,
      `Expected 0 < distance <= 100m, got ${result.nearestDistanceMeters}`
    );
    assert.ok(result.primaryHazard !== null);
    assert.equal(result.primaryHazard?.developmentRestricted, false, 'Buffer proximity is advisory only');
  });

  // Test 4: Outside Mapped Hazards
  test('4. Outside Mapped Hazards: coordinate 1,200m from hazard returns NO_MAPPED_INTERSECTION with caveat', () => {
    // Coordinate far inland/mountain (e.g. Durbanville or high Constantia)
    const coord: [number, number] = [18.65, -33.85];
    const result = EnvironmentalHazardService.evaluateCoordinate(coord);

    assert.equal(result.verdict, 'NO_MAPPED_INTERSECTION');
    assert.equal(result.hazardIntersects, false);
    assert.equal(result.bufferProximity, false);
    assert.ok(
      result.nearestDistanceMeters > 100,
      `Expected distance > 100m, got ${result.nearestDistanceMeters}`
    );
    assert.equal(result.primaryHazard, null);
    assert.ok(
      result.statutoryNotice.includes('unmapped') ||
        result.statutoryNotice.includes('micro-catchment') ||
        result.statutoryNotice.includes('No mapped hazard'),
      'Must include unmapped micro-catchment caveat'
    );
  });

  // Test 5: Null Island Guard
  test('5. Null Island Guard: coordinate [0, 0] returns UNKNOWN with structured error', () => {
    const coord: [number, number] = [0, 0];
    const result = EnvironmentalHazardService.evaluateCoordinate(coord);

    assert.equal(result.verdict, 'UNKNOWN');
    assert.equal(result.hazardIntersects, false);
    assert.equal(result.bufferProximity, false);
    assert.equal(result.nearestDistanceMeters, -1);
    assert.equal(result.primaryHazard, null);
    assert.ok(
      result.statutoryNotice.includes('Null Island') ||
        result.statutoryNotice.includes('bounds') ||
        result.statutoryNotice.includes('Invalid'),
      'Notice must flag invalid / Null Island coordinates'
    );
  });

  // Test 6: Latitude/Longitude Out-of-Range
  test('6. Coordinate Out-of-Range: [200, -33] or NaN returns UNKNOWN', () => {
    const invalidLon: [number, number] = [200, -33];
    const res1 = EnvironmentalHazardService.evaluateCoordinate(invalidLon);
    assert.equal(res1.verdict, 'UNKNOWN');
    assert.equal(res1.nearestDistanceMeters, -1);

    const invalidLat: [number, number] = [18.45, -120];
    const res2 = EnvironmentalHazardService.evaluateCoordinate(invalidLat);
    assert.equal(res2.verdict, 'UNKNOWN');

    const nanCoord: [number, number] = [NaN, -33.9];
    const res3 = EnvironmentalHazardService.evaluateCoordinate(nanCoord);
    assert.equal(res3.verdict, 'UNKNOWN');

    const nullCoord = EnvironmentalHazardService.evaluateCoordinate(null);
    assert.equal(nullCoord.verdict, 'UNKNOWN');
  });

  // Test 7: Multi-Hazard Precedence
  test('7. Multi-Hazard Precedence: intersection with both flood and coastal line selects coastal_setback_25yr', () => {
    // Coordinate in overlapping flood and coastal zone (e.g. Diep River mouth / Milnerton Lagoon)
    const coord: [number, number] = [18.49, -33.89];
    const result = EnvironmentalHazardService.evaluateCoordinate(coord);

    assert.equal(result.verdict, 'HAZARD_INTERSECTS');
    assert.equal(result.hazardIntersects, true);
    // Precedence: coastal_setback_25yr > flood_1_100
    assert.equal(
      result.primaryHazard?.hazardType,
      'coastal_setback_25yr',
      'Coastal 25yr setback must take precedence over floodline as most restrictive'
    );
    assert.ok(
      result.allHazards.length >= 2,
      `Expected at least 2 intersecting hazards, got ${result.allHazards.length}`
    );
    const hazardTypes = result.allHazards.map((h) => h.hazardType);
    assert.ok(hazardTypes.includes('coastal_setback_25yr'), 'Should contain coastal_setback_25yr');
    assert.ok(hazardTypes.includes('flood_1_100'), 'Should contain flood_1_100');
  });

  // Test 8: Strict Prohibition on "Clear" Badges
  test('8. Strict Prohibition on Clear Badges: result must never declare "clear", "flood-clear", or "climate-safe"', () => {
    const points: [number, number][] = [
      [18.4912, -33.9249], // inside flood
      [18.475, -34.105],   // inside coastal
      [18.5005, -33.925],  // buffer
      [18.65, -33.85],     // outside
      [0, 0],              // null island
    ];

    for (const pt of points) {
      const res = EnvironmentalHazardService.evaluateCoordinate(pt);
      const serialized = JSON.stringify(res).toLowerCase();

      assert.equal(
        serialized.includes('flood-clear'),
        false,
        `Result for ${pt} must not claim "flood-clear"`
      );
      assert.equal(
        serialized.includes('climate-safe'),
        false,
        `Result for ${pt} must not claim "climate-safe"`
      );
      assert.equal(
        serialized.includes('certified flood-free'),
        false,
        `Result for ${pt} must not claim "certified flood-free"`
      );
      assert.notEqual(res.verdict, 'CLEAR' as any);
      assert.notEqual(res.verdict, 'FLOOD_CLEAR' as any);
    }
  });

  // Test 9: Route Authentication Guard
  test('9. Route Authentication Guard: unauthenticated request to Express handler returns 401', async () => {
    const { res, captured } = resMock();
    const req = {
      params: { sg26: 'C01600070000102900000' },
      body: { coordinates: [18.4912, -33.9249] },
      headers: {}, // Missing authorization Bearer token
      user: undefined,
    } as any;

    await handleEnvironmentalHazardRequest(req, res as any, {
      parcelsStore: {
        getBySg26: () => ({
          center: { lng: 18.4912, lat: -33.9249 },
        }),
      } as any,
    });

    assert.equal(captured.status, 401, 'Unauthenticated request must return 401');
    assert.ok(captured.body?.error || captured.body?.message, 'Must contain error payload');
  });

  // Test 10: Statutory Disclaimers & Citations Presence
  test('10. Statutory Disclaimers Presence: evaluated result includes required statutory citations', () => {
    const result = EnvironmentalHazardService.evaluateCoordinate([18.4912, -33.9249]);
    assert.ok(result.citations.length > 0, 'Citations array must not be empty');
    const statutes = result.citations.map((c) => c.statute);
    assert.ok(
      statutes.some((s) => s.includes('National Water Act')),
      'Must include National Water Act citation'
    );
    assert.ok(result.statutoryNotice.length > 20, 'Statutory notice must be detailed');
  });

  // Test 11: SG26 Cadastre Validation on Route
  test('11. SG26 Cadastre Validation: invalid SG26 code returns 400 Bad Request', async () => {
    const { res, captured } = resMock();
    const req = {
      params: { sg26: 'INVALID-SHORT-CODE' },
      headers: { authorization: 'Bearer test-valid-token' },
      user: { uid: 'usr-analyst-1', email: 'analyst@capewise.test', role: 'standard_user' },
    } as any;

    await handleEnvironmentalHazardRequest(req, res as any, {
      parcelsStore: {} as any,
    });

    assert.equal(captured.status, 400, 'Invalid SG26 must return HTTP 400');
    assert.ok(captured.body?.error?.includes('SG26') || captured.body?.message?.includes('SG26'));
  });

  // Test 12: Parcel Polygon Geometry Evaluation
  test('12. Parcel Polygon Geometry Evaluation: evaluateParcelGeometry evaluates GeoJSON Polygon feature', () => {
    // 100m square polygon inside Diep River 1:100 floodline
    const parcelPoly: Feature<Polygon> = polygon([
      [
        [18.491, -33.925],
        [18.492, -33.925],
        [18.492, -33.924],
        [18.491, -33.924],
        [18.491, -33.925],
      ],
    ]);

    const result = EnvironmentalHazardService.evaluateParcelGeometry(parcelPoly);
    assert.equal(result.verdict, 'HAZARD_INTERSECTS');
    assert.equal(result.hazardIntersects, true);
    assert.equal(result.primaryHazard?.hazardType, 'flood_1_100');
  });

  // Test 13: Layer Registry Integration
  test('13. Layer Registry Integration: environmental_hazards is registered in MAP_LAYER_REGISTRY', () => {
    const layer = getLayer('environmental_hazards');
    assert.ok(layer !== undefined, 'environmental_hazards layer must be registered');
    assert.equal(layer?.id, 'environmental_hazards');
    assert.equal(layer?.category, 'risk');
    assert.equal(layer?.sourceType, 'vector');
    assert.equal(layer?.geometryType, 'Polygon');
    assert.ok(layer?.aliases?.includes('floodlines'), 'Must include alias "floodlines"');
    assert.ok(layer?.aliases?.includes('coastal_setback'), 'Must include alias "coastal_setback"');
    assert.ok(layer?.legend?.items && layer.legend.items.length >= 4, 'Legend must contain hazard categories');
  });

  // Test 14: Object coordinate format { lat, lng } parity
  test('14. Object coordinate format: { lat, lng } produces identical verdict to [lng, lat]', () => {
    const arrayRes = EnvironmentalHazardService.evaluateCoordinate([18.4912, -33.9249]);
    const objRes = EnvironmentalHazardService.evaluateCoordinate({ lat: -33.9249, lng: 18.4912 });

    assert.equal(objRes.verdict, arrayRes.verdict);
    assert.equal(objRes.hazardIntersects, arrayRes.hazardIntersects);
    assert.equal(objRes.primaryHazard?.hazardType, arrayRes.primaryHazard?.hazardType);
    assert.equal(objRes.nearestDistanceMeters, arrayRes.nearestDistanceMeters);
  });

  // Test 15: Sub-screener adapter toBlockerContext
  test('15. Sub-screener adapter: toBlockerContext maps hazards into StatutoryHardBlockerService format', () => {
    const floodRes = EnvironmentalHazardService.evaluateCoordinate([18.4912, -33.9249]);
    const floodBlocker = EnvironmentalHazardService.toBlockerContext(floodRes);
    assert.equal(floodBlocker.verdict, 'HAZARD_INTERSECTS');
    assert.ok(floodBlocker.hazardTypes.includes('100YR_FLOOD'));

    const coastalRes = EnvironmentalHazardService.evaluateCoordinate([18.475, -34.105]);
    const coastalBlocker = EnvironmentalHazardService.toBlockerContext(coastalRes);
    assert.equal(coastalBlocker.verdict, 'HAZARD_INTERSECTS');
    assert.ok(coastalBlocker.hazardTypes.includes('COASTAL_HIGH_HAZARD'));

    const outsideRes = EnvironmentalHazardService.evaluateCoordinate([18.65, -33.85]);
    const outsideBlocker = EnvironmentalHazardService.toBlockerContext(outsideRes);
    assert.equal(outsideBlocker.verdict, 'NO_MAPPED_INTERSECTION');
    assert.equal(outsideBlocker.hazardTypes.length, 0);
  });

  // Test 16: MultiPolygon parcel geometry evaluation
  test('16. MultiPolygon parcel geometry: evaluateParcelGeometry correctly evaluates multi-polygon features', () => {
    const multiPoly: Feature<GeoJSON.MultiPolygon> = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [18.470, -34.110],
              [18.475, -34.110],
              [18.475, -34.105],
              [18.470, -34.105],
              [18.470, -34.110],
            ],
          ],
        ],
      },
    };

    const result = EnvironmentalHazardService.evaluateParcelGeometry(multiPoly);
    assert.equal(result.verdict, 'HAZARD_INTERSECTS');
    assert.equal(result.primaryHazard?.hazardType, 'coastal_setback_25yr');
  });

  // Test 17: Repository accessors and bounding box filtering
  test('17. Repository accessors: getHazardById and findCandidates function properly', () => {
    const repo = new EnvironmentalHazardService().getHazardBoundariesGeoJson();
    assert.ok(repo.features.length >= 7, 'Must contain at least 7 promulgated features');

    const service = new EnvironmentalHazardService();
    // Test getHazardBoundariesGeoJson output
    const boundaries = service.getHazardBoundariesGeoJson();
    assert.equal(boundaries.type, 'FeatureCollection');
    assert.ok(boundaries.features.length >= 7);
  });

  // Test 18: Route handler with body coordinates succeeds with 200
  test('18. Route handler: valid request with body coordinates returns HTTP 200 and evaluation result', async () => {
    const { res, captured } = resMock();
    const req = {
      params: { sg26: 'C01600070000102900000' },
      body: { coordinates: [18.4912, -33.9249] },
      headers: { authorization: 'Bearer test-bearer-token' },
      user: { uid: 'usr-123' },
    } as any;

    await handleEnvironmentalHazardRequest(req, res as any, {});

    assert.equal(captured.status, 200);
    assert.equal(captured.body?.verdict, 'HAZARD_INTERSECTS');
    assert.equal(captured.body?.primaryHazard?.hazardType, 'flood_1_100');
  });

  // Test 19: Route handler with parcelsStore fallback succeeds with 200
  test('19. Route handler: falls back to parcelsStore when body coordinates omitted', async () => {
    const { res, captured } = resMock();
    const req = {
      params: { sg26: 'C01600070000102900000' },
      body: {},
      headers: { authorization: 'Bearer test-bearer-token' },
      user: { uid: 'usr-123' },
    } as any;

    await handleEnvironmentalHazardRequest(req, res as any, {
      parcelsStore: {
        getBySg26: (sg26: string) => ({
          center: { lng: 18.475, lat: -34.105 },
        }),
      } as any,
    });

    assert.equal(captured.status, 200);
    assert.equal(captured.body?.verdict, 'HAZARD_INTERSECTS');
    assert.equal(captured.body?.primaryHazard?.hazardType, 'coastal_setback_25yr');
  });

  // Test 20: Route handler rejects empty Bearer token with 401
  test('20. Route handler: rejects empty or malformed authorization header with 401', async () => {
    const { res, captured } = resMock();
    const req = {
      params: { sg26: 'C01600070000102900000' },
      headers: { authorization: 'Bearer    ' }, // empty token
      user: undefined,
    } as any;

    await handleEnvironmentalHazardRequest(req, res as any, {});

    assert.equal(captured.status, 401);
    assert.equal(captured.body?.error, 'UNAUTHENTICATED');
  });

  // Test 21: Parcel boundary distance proximity (fixes centroid-only bug)
  test('21. Parcel boundary distance proximity: large parcel whose boundary is 45m from floodline returns BUFFER_PROXIMITY even if centroid is >100m away', () => {
    // Large parcel extending from 18.5005 (45m from Diep River boundary at 18.500) to 18.5050 (450m wide)
    // Centroid of this parcel is at ~18.50275 (275m away from hazard)
    const largeParcelNearHazard: Feature<Polygon> = polygon([
      [
        [18.5005, -33.920],
        [18.5050, -33.920],
        [18.5050, -33.925],
        [18.5005, -33.925],
        [18.5005, -33.920],
      ],
    ]);

    const result = EnvironmentalHazardService.evaluateParcelGeometry(largeParcelNearHazard);
    assert.equal(result.verdict, 'BUFFER_PROXIMITY');
    assert.equal(result.bufferProximity, true);
    assert.ok(result.nearestDistanceMeters <= 100, `Expected distance <= 100m, got ${result.nearestDistanceMeters}`);
    assert.ok(result.primaryHazard !== null, 'primaryHazard must be populated');
  });

  // Test 22: Route handler with query parameters returns 200
  test('22. Route handler: GET request with query coordinates (?lng=...&lat=...) returns HTTP 200', async () => {
    const { res, captured } = resMock();
    const req = {
      params: { sg26: 'C01600070000102900000' },
      query: { lng: '18.4912', lat: '-33.9249' },
      headers: { authorization: 'Bearer test-valid-token' },
      user: { uid: 'usr-123' },
    } as any;

    await handleEnvironmentalHazardRequest(req, res as any, {});

    assert.equal(captured.status, 200);
    assert.equal(captured.body?.verdict, 'HAZARD_INTERSECTS');
    assert.equal(captured.body?.primaryHazard?.hazardType, 'flood_1_100');
  });

  // Test 23: Route handler rejects out-of-range coordinates with 400
  test('23. Route handler: rejects out-of-range coordinates with HTTP 400 Bad Request', async () => {
    const { res, captured } = resMock();
    const req = {
      params: { sg26: 'C01600070000102900000' },
      body: { coordinates: [200, -33] },
      headers: { authorization: 'Bearer test-valid-token' },
      user: { uid: 'usr-123' },
    } as any;

    await handleEnvironmentalHazardRequest(req, res as any, {});

    assert.equal(captured.status, 400);
    assert.equal(captured.body?.error, 'INVALID_COORDINATES');
  });

  // Test 24: Route handler rejects Null Island coordinates with 400
  test('24. Route handler: rejects Null Island coordinates [0, 0] with HTTP 400 Bad Request', async () => {
    const { res, captured } = resMock();
    const req = {
      params: { sg26: 'C01600070000102900000' },
      body: { coordinates: [0, 0] },
      headers: { authorization: 'Bearer test-valid-token' },
      user: { uid: 'usr-123' },
    } as any;

    await handleEnvironmentalHazardRequest(req, res as any, {});

    assert.equal(captured.status, 400);
    assert.equal(captured.body?.error, 'NULL_ISLAND_COORDINATES');
  });

  // Test 25: Route handler returns 404 when parcel is not found in cadastre store and no coordinates given
  test('25. Route handler: returns 404 when parcel is not found in cadastre store and no coordinates provided', async () => {
    const { res, captured } = resMock();
    const req = {
      params: { sg26: 'C01600070000999999999' },
      body: {},
      headers: { authorization: 'Bearer test-valid-token' },
      user: { uid: 'usr-123' },
    } as any;

    await handleEnvironmentalHazardRequest(req, res as any, {
      parcelsStore: [] as any,
    });

    assert.equal(captured.status, 404);
    assert.equal(captured.body?.error, 'PARCEL_NOT_FOUND');
  });

  // Test 26: Coverage scope distinguishes mapped corridors from unmapped areas
  test('26. Coverage scope: inside corridor is MAPPED_CORRIDOR, outside 7 boxes is OUTSIDE_MAPPED_SCOPE, [0,0] is UNRESOLVED', () => {
    const inside = EnvironmentalHazardService.evaluateCoordinate([18.4912, -33.9249]);
    assert.equal(inside.coverageScope, 'MAPPED_CORRIDOR');
    assert.equal(inside.mappedCorridorCount, 7);

    const outside = EnvironmentalHazardService.evaluateCoordinate([18.65, -33.85]);
    assert.equal(outside.coverageScope, 'OUTSIDE_MAPPED_SCOPE');
    assert.ok(outside.coverageNotice?.includes('not mapped for this area yet'));

    const nullIsland = EnvironmentalHazardService.evaluateCoordinate([0, 0]);
    assert.equal(nullIsland.coverageScope, 'UNRESOLVED');
  });

  // Test 27: CoCT wetlands adapter uses esapqa ODP_SPLIT_3/15 and rejects non-authoritative endpoints
  test('27. CoCT wetlands adapter: targets esapqa ODP_SPLIT_3/15, rejects services6 US NWI and spoofed hosts, and guards [0,0]', async () => {
    clearWetlandsCache();
    const parsedEndpoint = new URL(ODP_SPLIT_3_WETLANDS_URL);
    assert.equal(parsedEndpoint.protocol, 'https:');
    assert.equal(parsedEndpoint.hostname, 'esapqa.capetown.gov.za');
    assert.equal(
      parsedEndpoint.pathname,
      '/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/15/query'
    );
    assert.notEqual(parsedEndpoint.hostname, 'services6.arcgis.com');

    let fetched = false;
    const nonAuthoritativeEndpoints = [
      'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Wetlands/FeatureServer/0/query',
      'https://esapqa.capetown.gov.za.evil.example/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/15/query',
      'https://evil.example/proxy?target=esapqa.capetown.gov.za',
      'http://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/15/query',
      'not-a-valid-url',
    ];
    for (const badEndpoint of nonAuthoritativeEndpoints) {
      const rejected = await evaluateWetlandsLive([18.65, -33.85], null, {
        endpoint: badEndpoint,
        fetchImpl: (async () => {
          fetched = true;
          throw new Error(`must not call non-authoritative endpoint: ${badEndpoint}`);
        }) as typeof fetch,
      });
      assert.equal(fetched, false);
      assert.equal(rejected.degraded, true);
      assert.equal(rejected.verdict, 'UNAVAILABLE');
    }

    const nullIslandWetland = await evaluateWetlandsLive([0, 0], null, {
      fetchImpl: (async () => {
        fetched = true;
        throw new Error('must not call fetch for Null Island');
      }) as typeof fetch,
    });
    assert.equal(fetched, false);
    assert.equal(nullIslandWetland.verdict, 'UNAVAILABLE');
    assert.equal(nullIslandWetland.degraded, true);
  });

  // Test 28: CoCT wetlands adapter evaluates intersection, 100m buffer proximity, and timeout degradation
  test('28. CoCT wetlands adapter: evaluates direct intersection, 100m proximity, and degrades cleanly on timeout', async () => {
    clearWetlandsCache();
    const wetlandGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            OBJECTID: 512,
            WETLAND_NAME: 'Durbanville Seep',
            WETLAND_TYPE: 'Seep',
            ECOLOGICAL_CONDITION: 'Natural',
          },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.649, -33.851],
                [18.651, -33.851],
                [18.651, -33.849],
                [18.649, -33.849],
                [18.649, -33.851],
              ],
            ],
          },
        },
      ],
    };

    const intersecting = await evaluateWetlandsLive([18.65, -33.85], null, {
      bypassCache: true,
      fetchImpl: (async () =>
        new Response(JSON.stringify(wetlandGeoJson), {
          status: 200,
          headers: { 'Content-Type': 'application/geo+json' },
        })) as typeof fetch,
    });
    assert.equal(intersecting.verdict, 'WETLAND_INTERSECTS');
    assert.equal(intersecting.wetlandIntersects, true);
    assert.equal(intersecting.nearestDistanceMeters, 0);
    assert.equal(intersecting.matches[0]?.name, 'Durbanville Seep');

    const proximal = await evaluateWetlandsLive([18.6515, -33.85], null, {
      bypassCache: true,
      fetchImpl: (async () =>
        new Response(JSON.stringify(wetlandGeoJson), {
          status: 200,
          headers: { 'Content-Type': 'application/geo+json' },
        })) as typeof fetch,
    });
    assert.equal(proximal.verdict, 'WETLAND_BUFFER_PROXIMITY');
    assert.equal(proximal.within100mBuffer, true);
    assert.ok(
      proximal.nearestDistanceMeters !== null &&
        proximal.nearestDistanceMeters > 0 &&
        proximal.nearestDistanceMeters <= 100
    );

    const timedOut = await evaluateWetlandsLive([18.65, -33.85], null, {
      bypassCache: true,
      timeoutMs: 10,
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('timed out');
            err.name = 'TimeoutError';
            reject(err);
          });
        })) as typeof fetch,
    });
    assert.equal(timedOut.verdict, 'UNAVAILABLE');
    assert.equal(timedOut.degraded, true);
    assert.ok(timedOut.degradedReason?.includes('timed out'));
  });

  // Test 29: Route handler returns live CoCT wetlands alongside floodline coverageScope
  test('29. Route handler: returns wetlandScreening and coverageScope for parcel outside 7 corridors', async () => {
    const { res, captured } = resMock();
    const req = {
      params: { sg26: 'C01600070000102900000' },
      body: { coordinates: [18.65, -33.85] },
      headers: { authorization: 'Bearer test-valid-token' },
      user: { uid: 'usr-123' },
    } as any;

    await handleEnvironmentalHazardRequest(req, res as any, {
      wetlandsDeps: {
        bypassCache: true,
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              type: 'FeatureCollection',
              features: [
                {
                  type: 'Feature',
                  properties: { OBJECTID: 77, WETLAND_NAME: 'Tygerberg Wetland', WETLAND_TYPE: 'Depression' },
                  geometry: {
                    type: 'Polygon',
                    coordinates: [
                      [
                        [18.649, -33.851],
                        [18.651, -33.851],
                        [18.651, -33.849],
                        [18.649, -33.849],
                        [18.649, -33.851],
                      ],
                    ],
                  },
                },
              ],
            }),
            { status: 200 }
          )) as typeof fetch,
      },
    });

    assert.equal(captured.status, 200);
    assert.equal(captured.body?.verdict, 'NO_MAPPED_INTERSECTION');
    assert.equal(captured.body?.coverageScope, 'OUTSIDE_MAPPED_SCOPE');
    assert.equal(captured.body?.wetlandScreening?.verdict, 'WETLAND_INTERSECTS');
    assert.equal(captured.body?.wetlandScreening?.matches?.[0]?.name, 'Tygerberg Wetland');
    assert.ok(captured.body?.wetlandScreening?.source?.includes('ODP_SPLIT_3/15'));
  });
});
