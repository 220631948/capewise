/**
 * ============================================================
 * FILE: scripts/test-neighborhood-slice2.test.ts
 * PURPOSE:
 *   CI-discovered node:test suite verifying Slice 2: Spatial and Accessibility
 *   Computation for CapeWise Neighborhood Profile & Accessibility Intelligence.
 *
 * RESPONSIBILITIES:
 *   - Test representative point extraction from GeoJSON Polygon / MultiPolygon
 *   - Test Turf search buffer circle generation with WGS84 properties
 *   - Test Turf straight-line distance calculation against known distances
 *   - Test category summaries generation and nearest category indicators
 *   - Test route distance semantics (null with 'routes_api_unconfigured')
 *   - Test MapLibre Point FeatureCollection generation and evidence emission
 *
 * ARCHITECTURE ROLE:
 *   Promoted from legacy `scripts/test-neighborhood-slice2.ts` into CI test discovery.
 *
 * KEY ELEMENTS:
 *   - Representative point extraction, buffer circles, geodesic distances
 *   - Category summaries, nearest indicators, route semantics, GeoJSON & evidence
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, geojson
 *   - ../src/services/neighborhoodProfile
 *   - ../src/types/neighborhood
 *   - ../src/services/neighborhood/fixtures
 *
 * DATA FLOW:
 *   Input: Cape Town parcel geometries, CBD coordinates, fixture POIs
 *   Output: TAP test results via node:test
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Slice 2 verification gate.
 *   - 2026-12-28: Promoted to `scripts/test-neighborhood-slice2.test.ts` using
 *     node:test + node:assert/strict for CI auto-discovery.
 *
 * AI AGENT NOTES:
 *   - Verifies that no weighted composite score is computed in v1.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import {
  extractRepresentativePoint,
  generateSearchBufferCircle,
  calculateStraightLineDistanceMeters,
  buildCategorySummaries,
  buildNearestCategoryIndicators,
  buildAmenityGeoJson,
  calculateNeighborhoodProfile,
} from '../src/services/neighborhoodProfile';
import type { PlaceRecord } from '../src/types/neighborhood';
import { CAPE_TOWN_RECORDED_PLACES } from '../src/services/neighborhood/fixtures';

describe('Neighborhood Intelligence — Slice 2 Spatial & Accessibility Computation', () => {
  it('1. extracts representative points from [lon, lat], Polygon, and MultiPolygon', () => {
    const ptCoord = extractRepresentativePoint([18.4241, -33.9249]);
    assert.deepEqual(ptCoord, [18.4241, -33.9249]);

    const polygonFeature: Feature<Polygon> = {
      type: 'Feature',
      properties: { erf: '1234' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4240, -33.9250],
            [18.4260, -33.9250],
            [18.4260, -33.9260],
            [18.4240, -33.9260],
            [18.4240, -33.9250],
          ],
        ],
      },
    };
    const polyPoint = extractRepresentativePoint(polygonFeature);
    assert.ok(polyPoint[0] >= 18.4240 && polyPoint[0] <= 18.4260);
    assert.ok(polyPoint[1] >= -33.9260 && polyPoint[1] <= -33.9250);

    const multiPolyFeature: Feature<MultiPolygon> = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [18.4240, -33.9250],
              [18.4260, -33.9250],
              [18.4260, -33.9260],
              [18.4240, -33.9260],
              [18.4240, -33.9250],
            ],
          ],
        ],
      },
    };
    const multiPoint = extractRepresentativePoint(multiPolyFeature);
    assert.ok(Number.isFinite(multiPoint[0]) && Number.isFinite(multiPoint[1]));
  });

  it('2. generates allowlisted Turf search buffer circles and rejects non-allowlisted radii', () => {
    const center: [number, number] = [18.4241, -33.9249];
    const circle800 = generateSearchBufferCircle(center, 800);
    assert.equal(circle800.type, 'Feature');
    assert.equal(circle800.geometry.type, 'Polygon');
    assert.ok(circle800.geometry.coordinates[0].length > 20);
    assert.equal(circle800.properties?.radiusMeters, 800);

    assert.equal(generateSearchBufferCircle(center, 1500).properties?.radiusMeters, 1500);
    assert.equal(generateSearchBufferCircle(center, 3000).properties?.radiusMeters, 3000);

    assert.throws(
      () => generateSearchBufferCircle(center, 500 as unknown as 800),
      /Invalid radius/,
    );
  });

  it('3. calculates accurate straight-line geodesic distances', () => {
    const cityHall: [number, number] = [18.4247, -33.9255];
    const station: [number, number] = [18.4262, -33.9224];

    const distMeters = calculateStraightLineDistanceMeters(cityHall, station);
    assert.ok(distMeters >= 300 && distMeters <= 450, `expected ~370m, got ${distMeters}m`);
    assert.equal(calculateStraightLineDistanceMeters(cityHall, cityHall), 0);
  });

  it('4. builds category summaries and non-composite nearest category indicators', () => {
    const center: [number, number] = [18.4241, -33.9249];
    const samplePlaces: PlaceRecord[] = CAPE_TOWN_RECORDED_PLACES.map((p) => {
      const dist = calculateStraightLineDistanceMeters(center, [p.location.longitude, p.location.latitude]);
      const cat = p.primaryType === 'secondary_school' || p.primaryType === 'school' ? 'education'
        : p.primaryType === 'hospital' || p.primaryType === 'pharmacy' ? 'healthcare'
        : p.primaryType === 'train_station' || p.primaryType === 'bus_station' ? 'public_transport'
        : p.primaryType === 'park' ? 'parks'
        : p.primaryType === 'supermarket' || p.primaryType === 'shopping_mall' ? 'shopping'
        : p.primaryType === 'cafe' ? 'food'
        : p.primaryType === 'city_hall' ? 'government'
        : p.primaryType === 'gym' ? 'recreation'
        : 'emergency_services';

      return {
        id: p.id,
        name: p.displayName.text,
        category: cat,
        primaryType: p.primaryType,
        types: p.types,
        formattedAddress: p.formattedAddress,
        location: [p.location.longitude, p.location.latitude],
        straightLineDistanceMeters: dist,
        routeDistanceMeters: null,
        routeDurationMinutes: null,
        routeUnavailableReason: 'routes_api_unconfigured',
        source: 'fixture',
        tier: 'provider',
        fetchedAt: '2026-09-13T12:00:00.000Z',
      };
    });

    const summaries = buildCategorySummaries(center, samplePlaces);
    assert.equal(summaries.length, 9);

    const eduSummary = summaries.find((s) => s.category === 'education');
    assert.ok(eduSummary && eduSummary.count > 0);
    assert.ok(eduSummary.nearestPlace);
    assert.notEqual(eduSummary.nearestStraightLineDistanceMeters, null);

    const indicators = buildNearestCategoryIndicators(summaries);
    assert.equal(indicators.length, 9);
    assert.equal((indicators[0] as unknown as Record<string, unknown>).compositeScore, undefined);
    assert.equal((indicators[0] as unknown as Record<string, unknown>).walkabilityScore, undefined);
    assert.ok(indicators.every((i) => i.routeDistanceMeters === null));
    assert.ok(indicators.every((i) => i.routeUnavailableReason === 'routes_api_unconfigured'));
  });

  it('5. enforces null route distance semantics when routes API is unconfigured', () => {
    const center: [number, number] = [18.4241, -33.9249];
    const profile = calculateNeighborhoodProfile('ERF_9999', center, 1500, [], 'fixture');

    assert.equal(profile.parcelId, 'ERF_9999');
    assert.equal(profile.radiusMeters, 1500);
    assert.ok(profile.nearestIndicators.every((ind) => ind.routeDistanceMeters === null));
    assert.ok(profile.categories.every((cat) => cat.routeDistanceMeters === null));
  });

  it('6. builds MapLibre Point FeatureCollection in [lon, lat] order', () => {
    const samplePlace: PlaceRecord = {
      id: 'places/1234',
      name: 'Sample Clinic',
      category: 'healthcare',
      primaryType: 'hospital',
      location: [18.4284, -33.9182],
      straightLineDistanceMeters: 550,
      routeDistanceMeters: null,
      routeDurationMinutes: null,
      routeUnavailableReason: 'routes_api_unconfigured',
      source: 'google-places',
      tier: 'provider',
      fetchedAt: '2026-09-13T12:00:00.000Z',
    };

    const geoJson = buildAmenityGeoJson([samplePlace]);
    assert.equal(geoJson.type, 'FeatureCollection');
    assert.equal(geoJson.features.length, 1);
    assert.equal(geoJson.features[0].geometry.type, 'Point');
    assert.equal(geoJson.features[0].geometry.coordinates[0], 18.4284);
    assert.equal(geoJson.features[0].properties.category, 'healthcare');
    assert.equal(geoJson.features[0].properties.routeDistanceMeters, null);
  });

  it('7. emits structured Tier-0 distance and provider amenity evidence records', () => {
    const center: [number, number] = [18.4241, -33.9249];
    const samplePlace: PlaceRecord = {
      id: 'places/test-school',
      name: 'Test Academy',
      category: 'education',
      primaryType: 'school',
      location: [18.4245, -33.9250],
      straightLineDistanceMeters: 80,
      routeDistanceMeters: null,
      routeDurationMinutes: null,
      source: 'google-places',
      tier: 'provider',
      fetchedAt: '2026-09-13T12:00:00.000Z',
    };

    const profile = calculateNeighborhoodProfile('ERF_TEST', center, 1500, [samplePlace], 'google-places');
    assert.ok(profile.evidence.length >= 2);

    const straightLineEvidence = profile.evidence.find((e) => e.id.includes('ev-straightline'));
    assert.equal(straightLineEvidence?.tier, 0);
    assert.equal(straightLineEvidence?.source, 'computed-turf');

    const amenityEvidence = profile.evidence.find((e) => e.id.includes('ev-amenity-education'));
    assert.equal(amenityEvidence?.tier, 'provider');
    assert.equal(amenityEvidence?.source, 'google-places');
    assert.ok(amenityEvidence?.claim.includes('Test Academy'));
  });
});
