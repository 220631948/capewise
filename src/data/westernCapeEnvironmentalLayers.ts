/**
 * ============================================================
 * FILE: src/data/westernCapeEnvironmentalLayers.ts
 * PURPOSE:
 *   Open Western Cape provincial baseline spatial layers (EPSG:4326 [lng, lat])
 *   for deterministic offline/fallback NEMA multi-theme pre-screening across:
 *   - Western Cape Biodiversity Spatial Plan (WCBSP) CBA1, CBA2, ESA1 zones
 *   - NFEPA Freshwater Wetlands & Watercourses (32m NEMA & 500m WULA buffers)
 *   - Provincial Aquifer Vulnerability Zones (Cape Flats, Table Mountain Group, Atlantis)
 *
 * RESPONSIBILITIES:
 *   - Supply valid, closed EPSG:4326 GeoJSON polygons and linestrings for
 *     open Western Cape provincial datasets (never commercial CoCT ODP layers)
 *   - Provide explicit provincial dataset IDs and attributions for provenance
 *
 * ARCHITECTURE ROLE:
 *   Open provincial seed dataset consumed by NemaScreeningService when live
 *   WesternCapeProvider ArcGIS queries are offline or skipped in deterministic runs.
 * ============================================================
 */

import type { Feature, FeatureCollection, LineString, Polygon } from 'geojson';

export interface WcbspZoneProperties {
  zoneId: string;
  name: string;
  cbaCategory: 'CBA1' | 'CBA2' | 'ESA1' | 'ESA2';
  vegetationType: string;
  sensitivityRating: 'Very High' | 'High' | 'Medium';
  datasetId: string;
}

export interface FreshwaterFeatureProperties {
  featureId: string;
  name: string;
  kind: 'watercourse' | 'wetland';
  bufferMeters: 32 | 500;
  catchment: string;
  sensitivityRating: 'Very High' | 'High';
  datasetId: string;
}

export interface AquiferZoneProperties {
  aquiferId: string;
  name: string;
  aquiferSystem: 'Cape Flats Aquifer' | 'Table Mountain Group Aquifer' | 'Atlantis Aquifer';
  vulnerabilityClass: 'Very High' | 'High' | 'Medium' | 'Low';
  datasetId: string;
}

export const WCG_WCBSP_SEED_LAYERS: FeatureCollection<Polygon, WcbspZoneProperties> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'wcbsp-cape-flats-sand-fynbos-cba1',
      properties: {
        zoneId: 'wcbsp-cape-flats-sand-fynbos-cba1',
        name: 'Cape Flats Sand Fynbos Corridor (WCBSP CBA1)',
        cbaCategory: 'CBA1',
        vegetationType: 'Cape Flats Sand Fynbos (Critically Endangered)',
        sensitivityRating: 'Very High',
        datasetId: 'wcg-wcbsp-cba-esa',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.485, -34.055],
            [18.520, -34.055],
            [18.520, -34.085],
            [18.485, -34.085],
            [18.485, -34.055],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'wcbsp-table-mountain-peninsula-cba1',
      properties: {
        zoneId: 'wcbsp-table-mountain-peninsula-cba1',
        name: 'Peninsula Sandstone Fynbos Escarpment (WCBSP CBA1)',
        cbaCategory: 'CBA1',
        vegetationType: 'Peninsula Sandstone Fynbos',
        sensitivityRating: 'Very High',
        datasetId: 'wcg-wcbsp-cba-esa',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.385, -33.945],
            [18.435, -33.945],
            [18.435, -34.005],
            [18.385, -34.005],
            [18.385, -33.945],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'wcbsp-swartland-renosterveld-esa1',
      properties: {
        zoneId: 'wcbsp-swartland-renosterveld-esa1',
        name: 'Swartland Shale Renosterveld Ecological Corridor (WCBSP ESA1)',
        cbaCategory: 'ESA1',
        vegetationType: 'Swartland Shale Renosterveld (Critically Endangered)',
        sensitivityRating: 'High',
        datasetId: 'wcg-wcbsp-cba-esa',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.590, -33.760],
            [18.670, -33.760],
            [18.670, -33.830],
            [18.590, -33.830],
            [18.590, -33.760],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'wcbsp-winelands-boland-cba2',
      properties: {
        zoneId: 'wcbsp-winelands-boland-cba2',
        name: 'Stellenbosch-Jonkershoek Ecological Support Zone (WCBSP CBA2)',
        cbaCategory: 'CBA2',
        vegetationType: 'Boland Granite Fynbos',
        sensitivityRating: 'High',
        datasetId: 'wcg-wcbsp-cba-esa',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.855, -33.915],
            [18.920, -33.915],
            [18.920, -33.975],
            [18.855, -33.975],
            [18.855, -33.915],
          ],
        ],
      },
    },
  ],
};

export const WCG_FRESHWATER_SEED_LAYERS: FeatureCollection<Polygon | LineString, FreshwaterFeatureProperties> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'nfepa-keysers-river-channel',
      properties: {
        featureId: 'nfepa-keysers-river-channel',
        name: 'Keysers River Perennial Watercourse',
        kind: 'watercourse',
        bufferMeters: 32,
        catchment: 'Sand River / Zandvlei Catchment',
        sensitivityRating: 'High',
        datasetId: 'wcg-nfeps-wetlands',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.445, -34.030],
          [18.460, -34.048],
          [18.472, -34.062],
          [18.478, -34.078],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'nfepa-liesbeek-river-channel',
      properties: {
        featureId: 'nfepa-liesbeek-river-channel',
        name: 'Liesbeek River Urban Watercourse',
        kind: 'watercourse',
        bufferMeters: 32,
        catchment: 'Salt River Catchment',
        sensitivityRating: 'High',
        datasetId: 'wcg-nfeps-wetlands',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.458, -33.980],
          [18.468, -33.958],
          [18.474, -33.938],
          [18.478, -33.920],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'nfepa-zeekoevlei-wetland-complex',
      properties: {
        featureId: 'nfepa-zeekoevlei-wetland-complex',
        name: 'Zeekoevlei & Rondevlei NFEPA Wetland Complex',
        kind: 'wetland',
        bufferMeters: 500,
        catchment: 'False Bay Coastal Catchment',
        sensitivityRating: 'Very High',
        datasetId: 'wcg-nfeps-wetlands',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.490, -34.058],
            [18.522, -34.058],
            [18.522, -34.084],
            [18.490, -34.084],
            [18.490, -34.058],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'nfepa-rietvlei-estuarine-wetland',
      properties: {
        featureId: 'nfepa-rietvlei-estuarine-wetland',
        name: 'Rietvlei / Diep River NFEPA Estuarine Wetland',
        kind: 'wetland',
        bufferMeters: 500,
        catchment: 'Diep River Catchment',
        sensitivityRating: 'Very High',
        datasetId: 'wcg-nfeps-wetlands',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.485, -33.820],
            [18.515, -33.820],
            [18.515, -33.855],
            [18.485, -33.855],
            [18.485, -33.820],
          ],
        ],
      },
    },
  ] as Feature<Polygon | LineString, FreshwaterFeatureProperties>[],
};

export const WCG_AQUIFER_VULNERABILITY_ZONES: FeatureCollection<Polygon, AquiferZoneProperties> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'wcg-aquifer-cape-flats-primary',
      properties: {
        aquiferId: 'wcg-aquifer-cape-flats-primary',
        name: 'Cape Flats Primary Intergranular Aquifer (Philippi & Strandfontein)',
        aquiferSystem: 'Cape Flats Aquifer',
        vulnerabilityClass: 'Very High',
        datasetId: 'wcg-aquifer-vulnerability',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.480, -33.990],
            [18.670, -33.990],
            [18.670, -34.100],
            [18.480, -34.100],
            [18.480, -33.990],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'wcg-aquifer-tmg-peninsula-boland',
      properties: {
        aquiferId: 'wcg-aquifer-tmg-peninsula-boland',
        name: 'Table Mountain Group Fractured Aquifer Recharge Zone',
        aquiferSystem: 'Table Mountain Group Aquifer',
        vulnerabilityClass: 'High',
        datasetId: 'wcg-aquifer-vulnerability',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.350, -33.930],
            [18.470, -33.930],
            [18.470, -34.180],
            [18.350, -34.180],
            [18.350, -33.930],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'wcg-aquifer-atlantis-coastal',
      properties: {
        aquiferId: 'wcg-aquifer-atlantis-coastal',
        name: 'Atlantis Primary Coastal Sand Aquifer',
        aquiferSystem: 'Atlantis Aquifer',
        vulnerabilityClass: 'High',
        datasetId: 'wcg-aquifer-vulnerability',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.410, -33.520],
            [18.540, -33.520],
            [18.540, -33.660],
            [18.410, -33.660],
            [18.410, -33.520],
          ],
        ],
      },
    },
  ],
};
