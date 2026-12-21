/**
 * ============================================================
 * FILE: src/fixtures/mockParcelFixtures.ts
 * PURPOSE:
 *   Isolated mock parcel fixtures for local GIS selection/buffer/
 *   intersection development and tests. Keeps synthetic GeoJSON
 *   clearly separate from live CCT/WCGP vectors and API ingestion
 *   so the vector seam (live GeoJSON, imported files, API sources)
 *   remains testable without polluting production data sources.
 *
 * RESPONSIBILITIES:
 *   - Provide a small EPSG:4326 FeatureCollection of synthetic parcels
 *     around Cape Town with polygon/point/line exemplars
 *   - Export typed helpers for selection/intersection bus consumers
 *   - Re-use CADASTRE_PARCELS_STORE shape but as standalone GeoJSON
 *
 * ARCHITECTURE ROLE:
 *   Domain seam fixture layer. Consumed by spatialSelectionBus,
 *   useSpatialSelection dev overlay, and integration tests. Never
 *   imported by production data loaders except behind an explicit
 *   `import { MOCK_FIXTURES }` so dead-code elimination is trivial.
 *
 * KEY ELEMENTS:
 *   - MockParcelFixture type
 *   - MOCK_PARCEL_FIXTURES FeatureCollection (EPSG:4326 [lng,lat])
 *   - MOCK_PARCEL_FEATURES array helper
 *   - toMockParcelRecords() mapper for table ingestion
 *
 * DEPENDENCIES:
 *   - @turf/centroid (centroid helper for derived centers)
 *   - @/types/domain LngLatTuple guards referenced by consumers
 *
 * DATA FLOW:
 *   Input:
 *     None — static fixtures defined inline.
 *   Output:
 *     GeoJSON FeatureCollection + record array consumed by map
 *     selection/bus tests and dev overlays.
 *
 * CHANGE NOTES:
 *   - 2026-11-01 (PERF-005): `centroid` imported from the `@turf/centroid`
 *     subpackage instead of the `@turf/turf` barrel (tree-shaking).
 *   - All coordinates are EPSG:4326 [lng, lat] per AGENTS.md §2
 *   - Null-Island [0,0] explicitly excluded — guard rejects it elsewhere
 *   - Fixtures are deliberately small (8 features) for deterministic tests
 *   - 2026-09-08 (Decision D-04): Added explicit provenance ('ESTIMATED') and provenanceNote metadata to all fixture records so mock data never disguises itself as real statutory data.
 *
 * AI AGENT NOTES:
 *   - Do NOT import this file in live vector loaders — only in fixture-
 *     aware seams or tests. Guard with `if (import.meta.env.DEV)`.
 *   - Keep geometry valid: polygons closed, no self-intersections.
 * ============================================================
 */

import centroid from '@turf/centroid';

export interface MockParcelFixtureProperties {
  OBJECTID: number;
  ERF_NO: string;
  SUBURB: string;
  ZONING: string;
  ZONING_CODE: string;
  MUNICIPALITY: string;
  VALUATION: number;
  AREA_SQM: number;
  category: string;
  layerId: string;
  isMockFixture: true;
  provenance: 'ESTIMATED' | 'UNAVAILABLE';
  provenanceNote: string;
}

export type MockParcelFeature = GeoJSON.Feature<GeoJSON.Geometry, MockParcelFixtureProperties>;

export const MOCK_PARCEL_FIXTURES: GeoJSON.FeatureCollection<
  GeoJSON.Geometry,
  MockParcelFixtureProperties
> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'mock-1029',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.47175, -34.05785],
            [18.47225, -34.05785],
            [18.47225, -34.05815],
            [18.47175, -34.05815],
            [18.47175, -34.05785],
          ],
        ],
      },
      properties: {
        OBJECTID: 1029,
        ERF_NO: '1029',
        SUBURB: 'Cafda Village',
        ZONING: 'Single Residential 1 (SR1)',
        ZONING_CODE: 'SR1',
        MUNICIPALITY: 'City of Cape Town',
        VALUATION: 1450000,
        AREA_SQM: 540,
        category: 'cadastre',
        layerId: 'wcgp-cadastre-vector',
        isMockFixture: true,
        provenance: 'ESTIMATED',
        provenanceNote:
          'Dev test fixture — synthetic data for offline/test validation. Not statutory municipal record.',
      },
    },
    {
      type: 'Feature',
      id: 'mock-2045',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4107, -33.9078],
            [18.4113, -33.9078],
            [18.4113, -33.9082],
            [18.4107, -33.9082],
            [18.4107, -33.9078],
          ],
        ],
      },
      properties: {
        OBJECTID: 2045,
        ERF_NO: '2045',
        SUBURB: 'Green Point',
        ZONING: 'General Residential 4 (GR4)',
        ZONING_CODE: 'GR4',
        MUNICIPALITY: 'City of Cape Town',
        VALUATION: 4850000,
        AREA_SQM: 620,
        category: 'cadastre',
        layerId: 'wcgp-cadastre-vector',
        isMockFixture: true,
        provenance: 'ESTIMATED',
        provenanceNote:
          'Dev test fixture — synthetic data for offline/test validation. Not statutory municipal record.',
      },
    },
    {
      type: 'Feature',
      id: 'mock-3112',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4477, -33.9268],
            [18.4483, -33.9268],
            [18.4483, -33.9272],
            [18.4477, -33.9272],
            [18.4477, -33.9268],
          ],
        ],
      },
      properties: {
        OBJECTID: 3112,
        ERF_NO: '3112',
        SUBURB: 'Woodstock',
        ZONING: 'Mixed Use 2 (MU2)',
        ZONING_CODE: 'MU2',
        MUNICIPALITY: 'City of Cape Town',
        VALUATION: 3200000,
        AREA_SQM: 710,
        category: 'zoning',
        layerId: 'wcgp-zoning',
        isMockFixture: true,
        provenance: 'ESTIMATED',
        provenanceNote:
          'Dev test fixture — synthetic data for offline/test validation. Not statutory municipal record.',
      },
    },
    {
      type: 'Feature',
      id: 'mock-point-school',
      geometry: {
        type: 'Point',
        coordinates: [18.465, -33.98],
      },
      properties: {
        OBJECTID: 9001,
        ERF_NO: 'SCH-001',
        SUBURB: 'Claremont',
        ZONING: 'Institutional (IN)',
        ZONING_CODE: 'IN1',
        MUNICIPALITY: 'City of Cape Town',
        VALUATION: 8900000,
        AREA_SQM: 1200,
        category: 'infrastructure',
        layerId: 'schools',
        isMockFixture: true,
        provenance: 'ESTIMATED',
        provenanceNote:
          'Dev test fixture — synthetic data for offline/test validation. Not statutory municipal record.',
      },
    },
    {
      type: 'Feature',
      id: 'mock-point-clinic',
      geometry: {
        type: 'Point',
        coordinates: [18.423, -33.925],
      },
      properties: {
        OBJECTID: 9002,
        ERF_NO: 'CLINIC-042',
        SUBURB: 'CBD',
        ZONING: 'General Business 5 (GB5)',
        ZONING_CODE: 'GB5',
        MUNICIPALITY: 'City of Cape Town',
        VALUATION: 6100000,
        AREA_SQM: 300,
        category: 'infrastructure',
        layerId: 'health_care',
        isMockFixture: true,
        provenance: 'ESTIMATED',
        provenanceNote:
          'Dev test fixture — synthetic data for offline/test validation. Not statutory municipal record.',
      },
    },
    {
      type: 'Feature',
      id: 'mock-line-transmission',
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.4231, -33.9184],
          [18.441, -33.935],
          [18.4682, -33.9812],
        ],
      },
      properties: {
        OBJECTID: 9101,
        ERF_NO: 'LINE-9101',
        SUBURB: 'Cape Town Corridor',
        ZONING: 'Utility (UT)',
        ZONING_CODE: 'UT1',
        MUNICIPALITY: 'City of Cape Town',
        VALUATION: 0,
        AREA_SQM: 0,
        category: 'infrastructure',
        layerId: 'electricity_substations',
        isMockFixture: true,
        provenance: 'ESTIMATED',
        provenanceNote:
          'Dev test fixture — synthetic data for offline/test validation. Not statutory municipal record.',
      },
    },
    {
      type: 'Feature',
      id: 'mock-poly-heritage',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.41, -33.95],
            [18.44, -33.95],
            [18.44, -33.925],
            [18.41, -33.925],
            [18.41, -33.95],
          ],
        ],
      },
      properties: {
        OBJECTID: 9201,
        ERF_NO: 'HPO-01',
        SUBURB: 'Table Mountain Fringe',
        ZONING: 'Heritage Protection Overlay (HPO)',
        ZONING_CODE: 'HPO',
        MUNICIPALITY: 'City of Cape Town',
        VALUATION: 0,
        AREA_SQM: 850000,
        category: 'heritage',
        layerId: 'heritage_protection_overlay',
        isMockFixture: true,
        provenance: 'ESTIMATED',
        provenanceNote:
          'Dev test fixture — synthetic data for offline/test validation. Not statutory municipal record.',
      },
    },
    {
      type: 'Feature',
      id: 'mock-poly-small',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.472, -34.0579],
            [18.4724, -34.0579],
            [18.4724, -34.0583],
            [18.472, -34.0583],
            [18.472, -34.0579],
          ],
        ],
      },
      properties: {
        OBJECTID: 102930,
        ERF_NO: '1030',
        SUBURB: 'Cafda Village',
        ZONING: 'Single Residential 1 (SR1)',
        ZONING_CODE: 'SR1',
        MUNICIPALITY: 'City of Cape Town',
        VALUATION: 1520000,
        AREA_SQM: 560,
        category: 'cadastre',
        layerId: 'wcgp-cadastre-vector',
        isMockFixture: true,
        provenance: 'ESTIMATED',
        provenanceNote:
          'Dev test fixture — synthetic data for offline/test validation. Not statutory municipal record.',
      },
    },
  ],
};

export const MOCK_PARCEL_FEATURES: MockParcelFeature[] =
  MOCK_PARCEL_FIXTURES.features as MockParcelFeature[];

export function toMockParcelRecords(): Array<{
  id: string;
  erfNumber: string;
  suburb: string;
  zoning: string;
  zoningCode: string;
  valuationZar: number;
  extentM2: number;
  center: { lng: number; lat: number };
  provenance: 'ESTIMATED' | 'UNAVAILABLE';
  provenanceNote: string;
  feature: MockParcelFeature;
}> {
  return MOCK_PARCEL_FEATURES.map((f) => {
    let lng = 18.4241;
    let lat = -33.9249;
    try {
      const c = centroid(f as unknown as GeoJSON.Feature);
      lng = (c.geometry.coordinates as [number, number])[0];
      lat = (c.geometry.coordinates as [number, number])[1];
    } catch {
      if (f.geometry.type === 'Point') {
        [lng, lat] = (f.geometry as GeoJSON.Point).coordinates as [number, number];
      }
    }
    return {
      id: String(f.id ?? f.properties.OBJECTID),
      erfNumber: f.properties.ERF_NO,
      suburb: f.properties.SUBURB,
      zoning: f.properties.ZONING,
      zoningCode: f.properties.ZONING_CODE,
      valuationZar: f.properties.VALUATION,
      extentM2: f.properties.AREA_SQM,
      center: { lng, lat },
      provenance: f.properties.provenance,
      provenanceNote: f.properties.provenanceNote,
      feature: f,
    };
  });
}
