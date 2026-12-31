/**
 * ============================================================
 * FILE: src/data/coctContoursSeed.ts
 * PURPOSE:
 *   Indicative topographic contour LineString seed dataset for the
 *   Cape Town metropolitan bowl (Table Mountain, Lion's Head, Signal Hill,
 *   Devil's Peak, and Constantia Nek) in WGS84 (EPSG:4326). Used as the
 *   default vector-tile fallback for `/api/tiles/contours/:z/:x/:y.pbf`
 *   when no tenant or admin `imported_geojson/contours` dataset is stored
 *   in Firestore.
 *
 * RESPONSIBILITIES:
 *   - Provide valid EPSG:4326 [longitude, latitude] LineString contour
 *     features with elevation metadata (`elevation_m`, `interval_m`, `label`)
 *   - Clearly label features as indicative seed contours so authoritative
 *     survey contours can override them via Firestore `imported_geojson/contours`
 *
 * ARCHITECTURE ROLE:
 *   Static GIS fallback dataset consumed by `server.ts` and
 *   `src/server/routes/layerTileRoute.ts` for the `contours` vector tile layer.
 *
 * KEY ELEMENTS:
 *   - COCT_CONTOURS_SEED_GEOJSON (GeoJSON.FeatureCollection)
 *
 * DEPENDENCIES:
 *   - GeoJSON ambient types
 *
 * DATA FLOW:
 *   Input:  None (static indicative seed dataset)
 *   Output: GeoJSON FeatureCollection of contour LineStrings for geojson-vt
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation to back `/api/tiles/contours/:z/:x/:y.pbf`
 *     with lowercase `contours` MVT source-layer alignment.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly [longitude, latitude] in WGS84 (EPSG:4326).
 *   - Never include [0, 0] (Null Island) coordinates.
 *   - These contours are indicative approximations for map visualization;
 *     authoritative survey contours override via Firestore `imported_geojson/contours`.
 * ============================================================
 */

export const COCT_CONTOURS_SEED_GEOJSON: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'contour-signal-hill-200m',
      properties: {
        elevation_m: 200,
        interval_m: 100,
        label: '200m',
        area: 'Signal Hill',
        boundaryQuality: 'indicative-approximate',
        provenance: 'Chief Directorate: Surveys and Mapping (indicative seed)',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.392, -33.914],
          [18.399, -33.911],
          [18.406, -33.913],
          [18.408, -33.920],
          [18.401, -33.924],
          [18.393, -33.922],
          [18.392, -33.914],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'contour-signal-hill-300m',
      properties: {
        elevation_m: 300,
        interval_m: 100,
        label: '300m',
        area: 'Signal Hill',
        boundaryQuality: 'indicative-approximate',
        provenance: 'Chief Directorate: Surveys and Mapping (indicative seed)',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.396, -33.916],
          [18.401, -33.914],
          [18.404, -33.918],
          [18.401, -33.921],
          [18.396, -33.919],
          [18.396, -33.916],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'contour-lions-head-400m',
      properties: {
        elevation_m: 400,
        interval_m: 100,
        label: '400m',
        area: "Lion's Head",
        boundaryQuality: 'indicative-approximate',
        provenance: 'Chief Directorate: Surveys and Mapping (indicative seed)',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.384, -33.932],
          [18.390, -33.929],
          [18.395, -33.934],
          [18.392, -33.940],
          [18.385, -33.939],
          [18.384, -33.932],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'contour-lions-head-600m',
      properties: {
        elevation_m: 600,
        interval_m: 100,
        label: '600m',
        area: "Lion's Head",
        boundaryQuality: 'indicative-approximate',
        provenance: 'Chief Directorate: Surveys and Mapping (indicative seed)',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.387, -33.934],
          [18.390, -33.932],
          [18.392, -33.935],
          [18.389, -33.937],
          [18.387, -33.934],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'contour-table-mountain-200m',
      properties: {
        elevation_m: 200,
        interval_m: 100,
        label: '200m',
        area: 'Table Mountain Northern Foothills',
        boundaryQuality: 'indicative-approximate',
        provenance: 'Chief Directorate: Surveys and Mapping (indicative seed)',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.378, -33.946],
          [18.398, -33.944],
          [18.420, -33.943],
          [18.442, -33.945],
          [18.458, -33.954],
          [18.454, -33.972],
          [18.436, -33.986],
          [18.404, -33.988],
          [18.376, -33.974],
          [18.378, -33.946],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'contour-table-mountain-500m',
      properties: {
        elevation_m: 500,
        interval_m: 100,
        label: '500m',
        area: 'Table Mountain Escarpment',
        boundaryQuality: 'indicative-approximate',
        provenance: 'Chief Directorate: Surveys and Mapping (indicative seed)',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.386, -33.952],
          [18.404, -33.950],
          [18.424, -33.950],
          [18.442, -33.953],
          [18.448, -33.964],
          [18.436, -33.978],
          [18.408, -33.980],
          [18.386, -33.968],
          [18.386, -33.952],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'contour-table-mountain-800m',
      properties: {
        elevation_m: 800,
        interval_m: 100,
        label: '800m',
        area: 'Table Mountain Upper Plateau',
        boundaryQuality: 'indicative-approximate',
        provenance: 'Chief Directorate: Surveys and Mapping (indicative seed)',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.395, -33.957],
          [18.412, -33.956],
          [18.430, -33.957],
          [18.436, -33.966],
          [18.424, -33.974],
          [18.402, -33.973],
          [18.395, -33.964],
          [18.395, -33.957],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'contour-table-mountain-1000m',
      properties: {
        elevation_m: 1000,
        interval_m: 100,
        label: '1000m',
        area: "Table Mountain Summit (Maclear's Beacon)",
        boundaryQuality: 'indicative-approximate',
        provenance: 'Chief Directorate: Surveys and Mapping (indicative seed)',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.403, -33.960],
          [18.416, -33.959],
          [18.427, -33.962],
          [18.425, -33.968],
          [18.410, -33.969],
          [18.403, -33.965],
          [18.403, -33.960],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'contour-devils-peak-700m',
      properties: {
        elevation_m: 700,
        interval_m: 100,
        label: '700m',
        area: "Devil's Peak",
        boundaryQuality: 'indicative-approximate',
        provenance: 'Chief Directorate: Surveys and Mapping (indicative seed)',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.436, -33.951],
          [18.443, -33.950],
          [18.447, -33.955],
          [18.443, -33.960],
          [18.436, -33.957],
          [18.436, -33.951],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'contour-constantia-nek-300m',
      properties: {
        elevation_m: 300,
        interval_m: 100,
        label: '300m',
        area: 'Constantia Nek',
        boundaryQuality: 'indicative-approximate',
        provenance: 'Chief Directorate: Surveys and Mapping (indicative seed)',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.396, -34.006],
          [18.408, -34.003],
          [18.420, -34.007],
          [18.418, -34.016],
          [18.404, -34.018],
          [18.396, -34.012],
          [18.396, -34.006],
        ],
      },
    },
  ],
};
