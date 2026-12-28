/**
 * ============================================================
 * FILE: src/data/coctHeritageBoundaries.ts
 * PURPOSE:
 *   Approximate indicative seed polygons and reference metadata for five
 *   City of Cape Town Heritage Protection Overlay Zones (HPOZ). This static
 *   collection is NOT an authoritative cadastral HPOZ boundary register and
 *   must never be used to assert heritage clearance or statutory buffers.
 *
 * RESPONSIBILITIES:
 *   - Provide approximate GeoJSON Polygon seed definitions (EPSG:4326) for five reference nodes:
 *       1. Bo-Kaap Historic Precinct (Grade 1 / National Heritage Site)
 *       2. Cape Town Central & St George's Historic Precinct (Grade 2)
 *       3. Wynberg Historic Village & Chelsea Core (Grade 3A)
 *       4. Simon's Town Historic Naval Precinct (Grade 2)
 *       5. Retreat Historical Station Precinct (Grade 3A)
 *   - Supply reference heritage grading, Gazette proclamation notices, and advisory notices
 *   - Export indicative COCT_HERITAGE_BOUNDARIES seed FeatureCollection for non-authoritative fallback only
 *
 * ARCHITECTURE ROLE:
 *   Indicative seed dataset consumed by hpozLiveAdapter, HeritageService, MapLayerRegistry,
 *   RightDetailDrawer, and PropertyOverviewCard.
 *
 * KEY ELEMENTS:
 *   - COCT_HERITAGE_BOUNDARIES_IS_INDICATIVE_SEED
 *   - COCT_HERITAGE_BOUNDARIES (FeatureCollection<Polygon, HeritageZoneProperties>)
 *   - HeritageZoneProperties (interface)
 *   - HeritageZoneFeature (type alias)
 *
 * DEPENDENCIES:
 *   - geojson (FeatureCollection, Feature, Polygon)
 *
 * DATA FLOW:
 *   Input:
 *     None (static indicative seed dataset)
 *   Output:
 *     Approximate HPOZ GeoJSON FeatureCollection with grading and gazette metadata
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Initial creation for Planning Scheme & Heritage Spatial Register Package (Task 1).
 *   - 2026-12-28: Corrected Bo-Kaap proclamationGazette to Government Gazette No. 42479
 *     (Notice 685, 24 May 2019) and marked static collection as indicative seed data only.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly [longitude, latitude] in WGS84 (EPSG:4326).
 *   - Winding order adheres to RFC 7946 (exterior ring is counterclockwise).
 * ============================================================
 */

import type { FeatureCollection, Feature, Polygon } from 'geojson';

export interface HeritageZoneProperties {
  zoneId: string;
  zoneName: string;
  grading: 'Grade 1' | 'Grade 2' | 'Grade 3A' | 'Grade 3B';
  proclamationGazette: string;
  protectionTier: 'National' | 'Provincial' | 'Local';
  regulatoryNotice: string;
}

export type HeritageZoneFeature = Feature<Polygon, HeritageZoneProperties>;

export const COCT_HERITAGE_BOUNDARIES_IS_INDICATIVE_SEED = true as const;

export const COCT_HERITAGE_BOUNDARIES: FeatureCollection<Polygon, HeritageZoneProperties> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'hpoz-cct-bokaap',
      properties: {
        zoneId: 'hpoz-cct-bokaap',
        zoneName: 'Bo-Kaap Historic Precinct',
        grading: 'Grade 1',
        proclamationGazette: 'Government Gazette No. 42479 (Notice 685, 24 May 2019)',
        protectionTier: 'National',
        regulatoryNotice:
          'Declared National Heritage Site under NHRA Section 27. Any alteration, demolition, or subdivision requires SAHRA and HWC permit under Section 34.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4100, -33.9240],
            [18.4170, -33.9240],
            [18.4170, -33.9180],
            [18.4100, -33.9180],
            [18.4100, -33.9240],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'hpoz-cct-central-stgeorges',
      properties: {
        zoneId: 'hpoz-cct-central-stgeorges',
        zoneName: "Cape Town Central & St George's Historic Precinct",
        grading: 'Grade 2',
        proclamationGazette: 'Provincial Gazette 7522 (Notice 2015/112)',
        protectionTier: 'Provincial',
        regulatoryNotice:
          'Provincial Heritage Site precinct. Exterior alterations and facade modifications require Heritage Western Cape (HWC) permit under NHRA Section 34.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4180, -33.9260],
            [18.4260, -33.9260],
            [18.4260, -33.9200],
            [18.4180, -33.9200],
            [18.4180, -33.9260],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'hpoz-cct-wynberg-village',
      properties: {
        zoneId: 'hpoz-cct-wynberg-village',
        zoneName: 'Wynberg Historic Village & Chelsea Core',
        grading: 'Grade 3A',
        proclamationGazette: 'Provincial Gazette 7188 (Notice 2013/88)',
        protectionTier: 'Local',
        regulatoryNotice:
          'City of Cape Town Grade 3A Heritage Protection Overlay Zone. Strict streetscape, fenestration, and height controls apply under MPBL §162.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4600, -34.0040],
            [18.4680, -34.0040],
            [18.4680, -33.9980],
            [18.4600, -33.9980],
            [18.4600, -34.0040],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'hpoz-cct-simonstown-naval',
      properties: {
        zoneId: 'hpoz-cct-simonstown-naval',
        zoneName: "Simon's Town Historic Naval Precinct",
        grading: 'Grade 2',
        proclamationGazette: 'Provincial Gazette 7340 (Notice 2014/56)',
        protectionTier: 'Provincial',
        regulatoryNotice:
          'Historic coastal naval station precinct. Alterations require HWC permit and heritage advisory committee review under NHRA Section 34.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4300, -34.1950],
            [18.4380, -34.1950],
            [18.4380, -34.1880],
            [18.4300, -34.1880],
            [18.4300, -34.1950],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'hpoz-cct-retreat-station',
      properties: {
        zoneId: 'hpoz-cct-retreat-station',
        zoneName: 'Retreat Historical Station Precinct',
        grading: 'Grade 3A',
        proclamationGazette: 'Provincial Gazette 7712 (Notice 2016/204)',
        protectionTier: 'Local',
        regulatoryNotice:
          "Historical Simon's Town railway line junction and station precinct. Grade 3A local heritage protections apply under CoCT MPBL.",
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4700, -34.0560],
            [18.4740, -34.0560],
            [18.4740, -34.0520],
            [18.4700, -34.0520],
            [18.4700, -34.0560],
          ],
        ],
      },
    },
  ],
};
