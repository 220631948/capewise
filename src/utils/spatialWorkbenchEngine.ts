/**
 * ============================================================
 * FILE: src/utils/spatialWorkbenchEngine.ts
 * PURPOSE:
 *   Pure browser-side spatial computation engine for the /app/analytics
 *   Spatial Query Workbench. Uses modular @turf/* subpackages to run
 *   real geometric buffer proximity checks, polygon area & aspect
 *   calculations, and valuation threshold filtering over live CoCT
 *   suburb polygons or user-uploaded GeoJSON.
 *
 * RESPONSIBILITIES:
 *   - Validate GeoJSON FeatureCollection inputs and EPSG:4326 [lng, lat] bounds
 *   - Execute real @turf/buffer + @turf/boolean-intersects + @turf/distance + @turf/area operations
 *   - Compute bounding-box dimensions and aspect ratios via @turf/bbox + @turf/distance
 *   - Filter features by valuation bounds while preserving CoCT provenance metadata
 *   - Serialize verified CSV and GeoJSON download artifacts
 *   - Generate synchronized offline .py and .ipynb companion scripts
 *
 * ARCHITECTURE ROLE:
 *   Pure spatial module imported ONLY by the lazy-loaded SpatialQueryWorkbench
 *   component so @turf/* stays isolated inside the deferred vendor-turf chunk.
 *
 * KEY ELEMENTS:
 *   - CAPE_TOWN_ANCHOR_PRESETS
 *   - parseGeoJsonFeatureCollection()
 *   - executeSpatialWorkbenchQuery()
 *   - formatWorkbenchCsv() / formatWorkbenchGeoJson()
 *   - generateOfflinePythonScript() / generateOfflineJupyterNotebook()
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/bbox, @turf/boolean-intersects, @turf/buffer,
 *     @turf/centroid, @turf/distance, @turf/helpers (modular subpackages only)
 *   - ./suburbAnalyticsExport (CoCT attribution constants)
 *
 * DATA FLOW:
 *   Input:  GeoJSON FeatureCollection + SpatialWorkbenchParams
 *   Output: SpatialWorkbenchResult (rows, metrics, resultFeatureCollection, bufferFeature)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation replacing fake Python terminal simulation in AnalyticsPage.tsx.
 *
 * AI AGENT NOTES:
 *   - NEVER import from '@turf/turf' barrel; turfImportDiscipline.test.ts enforces modular imports.
 *   - All coordinates are EPSG:4326 [longitude, latitude]; reject [0, 0] and out-of-range coords.
 * ============================================================
 */

import turfArea from '@turf/area';
import turfBbox from '@turf/bbox';
import turfBooleanIntersects from '@turf/boolean-intersects';
import turfBuffer from '@turf/buffer';
import turfCentroid from '@turf/centroid';
import turfDistance from '@turf/distance';
import { point as turfPoint } from '@turf/helpers';
import {
  COCT_DEFAULT_ATTRIBUTION,
  COCT_DEFAULT_PROVENANCE_BADGE,
  COCT_DEFAULT_TERMS_URL,
} from './suburbAnalyticsExport';

export type SpatialWorkbenchOperation =
  | 'buffer_proximity'
  | 'polygon_metrics'
  | 'valuation_filter';

export interface SpatialAnchorPreset {
  id: string;
  label: string;
  coordinates: [number, number]; // [lng, lat] EPSG:4326
}

export const CAPE_TOWN_ANCHOR_PRESETS: readonly SpatialAnchorPreset[] = [
  {
    id: 'cbd_station',
    label: 'Cape Town CBD Station',
    coordinates: [18.4241, -33.9249],
  },
  {
    id: 'claremont_interchange',
    label: 'Claremont Public Transport Interchange',
    coordinates: [18.4653, -33.9806],
  },
  {
    id: 'century_city',
    label: 'Century City Transit Hub',
    coordinates: [18.5117, -33.8926],
  },
  {
    id: 'bellville_station',
    label: 'Bellville Rail Interchange',
    coordinates: [18.6291, -33.9044],
  },
  {
    id: 'sea_point_main',
    label: 'Sea Point Main Road Corridor',
    coordinates: [18.3886, -33.9168],
  },
];

export interface SpatialWorkbenchParams {
  operation: SpatialWorkbenchOperation;
  anchorCoordinates: [number, number]; // [lng, lat]
  anchorLabel?: string;
  bufferRadiusMeters: number;
  minValuationZar: number | null;
  maxValuationZar: number | null;
  minZarPerSqm?: number | null;
  datasetLabel?: string;
}

export interface SpatialWorkbenchRow {
  featureId: string;
  name: string;
  geometryType: string;
  areaSqm: number;
  distanceMeters: number | null;
  widthMeters: number | null;
  heightMeters: number | null;
  aspectRatio: number | null;
  centroidLng: number;
  centroidLat: number;
  medianValueZar: number | null;
  zarPerSqm: number | null;
  propertyCount: number | null;
  provenanceBadge: string;
}

export interface SpatialWorkbenchResult {
  operation: SpatialWorkbenchOperation;
  datasetLabel: string;
  executedAt: string;
  durationMs: number;
  inputFeatureCount: number;
  matchedFeatureCount: number;
  totalMatchedAreaSqm: number;
  averageDistanceMeters: number | null;
  bufferFeature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
  rows: SpatialWorkbenchRow[];
  resultFeatureCollection: GeoJSON.FeatureCollection;
}

export function isValidCoordinatePair(coords: [number, number]): boolean {
  const [lng, lat] = coords;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  if (Math.abs(lng) < 1e-9 && Math.abs(lat) < 1e-9) return false;
  return true;
}

function readNumericProperty(
  props: Record<string, unknown>,
  candidateKeys: readonly string[],
): number | null {
  for (const key of candidateKeys) {
    const raw = props[key];
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw === 'string' && raw.trim() !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function readFeatureName(props: Record<string, unknown>, fallbackIndex: number): string {
  const candidates = [
    props.suburb,
    props.OFFICIAL_SUBURB,
    props.name,
    props.NAME,
    props.parcel_id,
    props.ERF_NO,
    props.id,
  ];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }
  return `Feature ${fallbackIndex + 1}`;
}

export function parseGeoJsonFeatureCollection(rawText: string): GeoJSON.FeatureCollection {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Uploaded file is not valid JSON.');
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('GeoJSON payload must be a JSON object.');
  }

  const candidate = parsed as { type?: unknown; features?: unknown; geometry?: unknown; properties?: unknown };

  if (candidate.type === 'FeatureCollection' && Array.isArray(candidate.features)) {
    const validFeatures = candidate.features.filter(
      (f): f is GeoJSON.Feature =>
        typeof f === 'object' &&
        f !== null &&
        (f as { type?: unknown }).type === 'Feature' &&
        typeof (f as { geometry?: unknown }).geometry === 'object' &&
        (f as { geometry?: unknown }).geometry !== null,
    );
    if (validFeatures.length === 0) {
      throw new Error('GeoJSON FeatureCollection contains no valid geometries.');
    }
    return {
      type: 'FeatureCollection',
      features: validFeatures,
    };
  }

  if (candidate.type === 'Feature' && candidate.geometry && typeof candidate.geometry === 'object') {
    return {
      type: 'FeatureCollection',
      features: [candidate as unknown as GeoJSON.Feature],
    };
  }

  throw new Error('Expected a GeoJSON FeatureCollection or Feature with valid geometry.');
}

export function executeSpatialWorkbenchQuery(
  collection: GeoJSON.FeatureCollection,
  params: SpatialWorkbenchParams,
): SpatialWorkbenchResult {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  if (params.operation === 'buffer_proximity') {
    if (!isValidCoordinatePair(params.anchorCoordinates)) {
      throw new Error(
        'Anchor coordinates must be a valid longitude/latitude pair and cannot be at [0, 0].',
      );
    }
    if (!Number.isFinite(params.bufferRadiusMeters) || params.bufferRadiusMeters <= 0) {
      throw new Error('Buffer radius must be a positive distance in meters.');
    }
  }

  const anchorPoint =
    params.operation === 'buffer_proximity'
      ? turfPoint(params.anchorCoordinates, {
          role: 'anchor',
          label: params.anchorLabel ?? 'Analysis Anchor',
        })
      : null;

  const bufferFeature =
    anchorPoint !== null
      ? (turfBuffer(anchorPoint, params.bufferRadiusMeters, {
          units: 'meters',
          steps: 32,
        }) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | undefined) ?? null
      : null;

  const rows: SpatialWorkbenchRow[] = [];
  const matchedFeatures: GeoJSON.Feature[] = [];
  let totalMatchedAreaSqm = 0;

  for (let i = 0; i < collection.features.length; i += 1) {
    const feature = collection.features[i];
    if (!feature || !feature.geometry) continue;

    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const name = readFeatureName(props, i);
    const featureId = String(feature.id ?? props.id ?? props.suburb ?? `feat-${i + 1}`);

    const medianValueZar = readNumericProperty(props, [
      'medianValueZar',
      'GV2025_VAL',
      'valuation',
      'valuationZar',
      'price',
      'value',
    ]);
    const zarPerSqm = readNumericProperty(props, ['zarPerSqm', 'pricePerSqm']);
    const propertyCount = readNumericProperty(props, ['propertyCount', 'NUM_RES_PROP']);
    const provenanceBadge =
      typeof props.provenanceBadge === 'string' && props.provenanceBadge.trim().length > 0
        ? props.provenanceBadge.trim()
        : params.datasetLabel === 'Uploaded GeoJSON'
          ? 'User-supplied GeoJSON (computed client-side)'
          : COCT_DEFAULT_PROVENANCE_BADGE;

    const centroidFeature = turfCentroid(feature);
    const [centroidLng, centroidLat] = centroidFeature.geometry.coordinates as [number, number];
    if (!isValidCoordinatePair([centroidLng, centroidLat])) {
      continue;
    }

    const isPolygonal =
      feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon';
    const areaSqm = isPolygonal ? Math.round(turfArea(feature) * 100) / 100 : 0;

    let distanceMeters: number | null = null;
    if (anchorPoint) {
      distanceMeters =
        Math.round(
          turfDistance(anchorPoint, centroidFeature, { units: 'meters' }) * 10,
        ) / 10;
    }

    let widthMeters: number | null = null;
    let heightMeters: number | null = null;
    let aspectRatio: number | null = null;

    if (isPolygonal) {
      const [minLng, minLat, maxLng, maxLat] = turfBbox(feature);
      const midLat = (minLat + maxLat) / 2;
      const midLng = (minLng + maxLng) / 2;
      widthMeters =
        Math.round(
          turfDistance([minLng, midLat], [maxLng, midLat], { units: 'meters' }) * 10,
        ) / 10;
      heightMeters =
        Math.round(
          turfDistance([midLng, minLat], [midLng, maxLat], { units: 'meters' }) * 10,
        ) / 10;
      aspectRatio =
        heightMeters > 0 ? Math.round((widthMeters / heightMeters) * 100) / 100 : null;
    }

    // Apply operation-specific filters
    if (params.operation === 'buffer_proximity') {
      if (!bufferFeature || !turfBooleanIntersects(feature, bufferFeature)) {
        continue;
      }
      if (params.minValuationZar !== null) {
        if (medianValueZar === null || medianValueZar < params.minValuationZar) continue;
      }
      if (params.maxValuationZar !== null) {
        if (medianValueZar === null || medianValueZar > params.maxValuationZar) continue;
      }
    } else if (params.operation === 'valuation_filter') {
      if (medianValueZar === null) continue;
      if (params.minValuationZar !== null && medianValueZar < params.minValuationZar) {
        continue;
      }
      if (params.maxValuationZar !== null && medianValueZar > params.maxValuationZar) {
        continue;
      }
      if (
        params.minZarPerSqm !== undefined &&
        params.minZarPerSqm !== null &&
        (zarPerSqm === null || zarPerSqm < params.minZarPerSqm)
      ) {
        continue;
      }
    } else if (params.operation === 'polygon_metrics') {
      if (!isPolygonal) continue;
    }

    totalMatchedAreaSqm += areaSqm;

    const computedRow: SpatialWorkbenchRow = {
      featureId,
      name,
      geometryType: feature.geometry.type,
      areaSqm,
      distanceMeters,
      widthMeters,
      heightMeters,
      aspectRatio,
      centroidLng: Math.round(centroidLng * 100000) / 100000,
      centroidLat: Math.round(centroidLat * 100000) / 100000,
      medianValueZar,
      zarPerSqm,
      propertyCount,
      provenanceBadge,
    };

    rows.push(computedRow);
    matchedFeatures.push({
      type: 'Feature',
      id: featureId,
      properties: {
        ...props,
        workbenchOperation: params.operation,
        computedAreaSqm: computedRow.areaSqm,
        computedDistanceMeters: computedRow.distanceMeters,
        computedWidthMeters: computedRow.widthMeters,
        computedHeightMeters: computedRow.heightMeters,
        computedAspectRatio: computedRow.aspectRatio,
        provenanceBadge,
      },
      geometry: feature.geometry,
    });
  }

  // Sort deterministically: closest first for buffer, largest area first for polygon_metrics, highest value for valuation_filter
  if (params.operation === 'buffer_proximity') {
    rows.sort((a, b) => (a.distanceMeters ?? Number.POSITIVE_INFINITY) - (b.distanceMeters ?? Number.POSITIVE_INFINITY));
  } else if (params.operation === 'polygon_metrics') {
    rows.sort((a, b) => b.areaSqm - a.areaSqm);
  } else {
    rows.sort((a, b) => (b.medianValueZar ?? 0) - (a.medianValueZar ?? 0));
  }

  const validDistances = rows
    .map((r) => r.distanceMeters)
    .filter((d): d is number => d !== null);
  const averageDistanceMeters =
    validDistances.length > 0
      ? Math.round((validDistances.reduce((s, d) => s + d, 0) / validDistances.length) * 10) / 10
      : null;

  const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const outputFeatures: GeoJSON.Feature[] = [...matchedFeatures];
  if (bufferFeature) {
    outputFeatures.unshift({
      ...bufferFeature,
      id: 'workbench-buffer-zone',
      properties: {
        role: 'buffer_zone',
        anchorLabel: params.anchorLabel ?? 'Analysis Anchor',
        bufferRadiusMeters: params.bufferRadiusMeters,
        provenanceBadge: 'Client-side Turf buffer geometry',
      },
    });
  }

  return {
    operation: params.operation,
    datasetLabel: params.datasetLabel ?? 'Live CoCT Suburb Polygons',
    executedAt: new Date().toISOString(),
    durationMs: Math.max(0, Math.round((endMs - startMs) * 10) / 10),
    inputFeatureCount: collection.features.length,
    matchedFeatureCount: rows.length,
    totalMatchedAreaSqm: Math.round(totalMatchedAreaSqm * 100) / 100,
    averageDistanceMeters,
    bufferFeature,
    rows,
    resultFeatureCollection: {
      type: 'FeatureCollection',
      features: outputFeatures,
    },
  };
}

function escapeCsv(value: unknown): string {
  if (value === null || value === undefined) return '""';
  return `"${String(value).replace(/"/g, '""')}"`;
}

export function formatWorkbenchCsv(result: SpatialWorkbenchResult): string {
  const headers = [
    'featureId',
    'name',
    'geometryType',
    'areaSqm',
    'distanceMeters',
    'widthMeters',
    'heightMeters',
    'aspectRatio',
    'centroidLng',
    'centroidLat',
    'medianValueZar',
    'zarPerSqm',
    'propertyCount',
    'provenanceBadge',
    'sourceAttribution',
  ];

  const lines = [headers.map(escapeCsv).join(',')];
  for (const row of result.rows) {
    lines.push(
      [
        row.featureId,
        row.name,
        row.geometryType,
        row.areaSqm,
        row.distanceMeters ?? '',
        row.widthMeters ?? '',
        row.heightMeters ?? '',
        row.aspectRatio ?? '',
        row.centroidLng,
        row.centroidLat,
        row.medianValueZar ?? '',
        row.zarPerSqm ?? '',
        row.propertyCount ?? '',
        row.provenanceBadge,
        COCT_DEFAULT_ATTRIBUTION,
      ]
        .map(escapeCsv)
        .join(','),
    );
  }
  return lines.join('\n');
}

export function formatWorkbenchGeoJson(result: SpatialWorkbenchResult): string {
  const payload = {
    type: 'FeatureCollection' as const,
    metadata: {
      operation: result.operation,
      datasetLabel: result.datasetLabel,
      executedAt: result.executedAt,
      inputFeatureCount: result.inputFeatureCount,
      matchedFeatureCount: result.matchedFeatureCount,
      totalMatchedAreaSqm: result.totalMatchedAreaSqm,
      sourceAttribution: COCT_DEFAULT_ATTRIBUTION,
      termsUrl: COCT_DEFAULT_TERMS_URL,
      commercialClearanceApproved: false,
    },
    features: result.resultFeatureCollection.features,
  };
  return JSON.stringify(payload, null, 2);
}

export function generateOfflinePythonScript(params: SpatialWorkbenchParams): string {
  const [lng, lat] = params.anchorCoordinates;
  const minValExpr = params.minValuationZar !== null ? String(params.minValuationZar) : 'None';
  const maxValExpr = params.maxValuationZar !== null ? String(params.maxValuationZar) : 'None';

  if (params.operation === 'buffer_proximity') {
    return `import geopandas as gpd
from shapely.geometry import Point

# CapeWise Offline Spatial Companion — Buffer Proximity Analysis
# Input file: export the GeoJSON from CapeWise Spatial Workbench as "capewise_input.geojson"
INPUT_GEOJSON = "capewise_input.geojson"
ANCHOR_LNG = ${lng}
ANCHOR_LAT = ${lat}
BUFFER_RADIUS_METERS = ${params.bufferRadiusMeters}
MIN_VALUATION_ZAR = ${minValExpr}
MAX_VALUATION_ZAR = ${maxValExpr}

gdf = gpd.read_file(INPUT_GEOJSON)
if gdf.crs is None:
    gdf = gdf.set_crs(epsg=4326)

# Project to WGS 84 / UTM Zone 34S (Western Cape metric CRS)
gdf_metric = gdf.to_crs(epsg=32734)
anchor_metric = gpd.GeoSeries([Point(ANCHOR_LNG, ANCHOR_LAT)], crs="EPSG:4326").to_crs(epsg=32734).iloc[0]
buffer_geom = anchor_metric.buffer(BUFFER_RADIUS_METERS)

matched = gdf_metric[gdf_metric.geometry.intersects(buffer_geom)].copy()
matched["computed_area_sqm"] = matched.geometry.area.round(2)
matched["distance_meters"] = matched.geometry.centroid.distance(anchor_metric).round(1)

if MIN_VALUATION_ZAR is not None and "medianValueZar" in matched.columns:
    matched = matched[matched["medianValueZar"].fillna(-1) >= MIN_VALUATION_ZAR]
if MAX_VALUATION_ZAR is not None and "medianValueZar" in matched.columns:
    matched = matched[matched["medianValueZar"].fillna(1e18) <= MAX_VALUATION_ZAR]

matched.to_crs(epsg=4326).to_file("capewise_buffer_results.geojson", driver="GeoJSON")
matched.drop(columns=["geometry"]).to_csv("capewise_buffer_results.csv", index=False)
print(f"Matched {len(matched)} features within {BUFFER_RADIUS_METERS}m of ({ANCHOR_LNG}, {ANCHOR_LAT}).")`;
  }

  if (params.operation === 'polygon_metrics') {
    return `import geopandas as gpd

# CapeWise Offline Spatial Companion — Polygon Area & Aspect Metrics
INPUT_GEOJSON = "capewise_input.geojson"

gdf = gpd.read_file(INPUT_GEOJSON)
if gdf.crs is None:
    gdf = gdf.set_crs(epsg=4326)

gdf_metric = gdf[gdf.geometry.geom_type.isin(["Polygon", "MultiPolygon"])].to_crs(epsg=32734).copy()
bounds = gdf_metric.geometry.bounds
gdf_metric["computed_area_sqm"] = gdf_metric.geometry.area.round(2)
gdf_metric["width_meters"] = (bounds["maxx"] - bounds["minx"]).round(1)
gdf_metric["height_meters"] = (bounds["maxy"] - bounds["miny"]).round(1)
gdf_metric["aspect_ratio"] = (gdf_metric["width_meters"] / gdf_metric["height_meters"].replace(0, float("nan"))).round(2)

gdf_metric.to_crs(epsg=4326).to_file("capewise_polygon_metrics.geojson", driver="GeoJSON")
gdf_metric.drop(columns=["geometry"]).to_csv("capewise_polygon_metrics.csv", index=False)
print(f"Computed polygon metrics for {len(gdf_metric)} polygons.")`;
  }

  return `import geopandas as gpd

# CapeWise Offline Spatial Companion — Valuation Threshold Filter
INPUT_GEOJSON = "capewise_input.geojson"
MIN_VALUATION_ZAR = ${minValExpr}
MAX_VALUATION_ZAR = ${maxValExpr}

gdf = gpd.read_file(INPUT_GEOJSON)
if gdf.crs is None:
    gdf = gdf.set_crs(epsg=4326)

filtered = gdf[gdf["medianValueZar"].notna()].copy()
if MIN_VALUATION_ZAR is not None:
    filtered = filtered[filtered["medianValueZar"] >= MIN_VALUATION_ZAR]
if MAX_VALUATION_ZAR is not None:
    filtered = filtered[filtered["medianValueZar"] <= MAX_VALUATION_ZAR]

filtered_metric = filtered.to_crs(epsg=32734)
filtered["computed_area_sqm"] = filtered_metric.geometry.area.round(2)

filtered.to_file("capewise_valuation_filtered.geojson", driver="GeoJSON")
filtered.drop(columns=["geometry"]).to_csv("capewise_valuation_filtered.csv", index=False)
print(f"Filtered {len(filtered)} features matching valuation constraints.")`;
}

export function generateOfflineJupyterNotebook(params: SpatialWorkbenchParams): string {
  const pythonCode = generateOfflinePythonScript(params);
  const notebook = {
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '# CapeWise Offline Spatial Companion Notebook\n',
          '\n',
          `Operation: \`${params.operation}\`  \n`,
          `Attribution: ${COCT_DEFAULT_ATTRIBUTION}\n`,
          '\n',
          'Install dependencies locally:\n',
          '```bash\n',
          'pip install geopandas shapely pandas\n',
          '```\n',
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: pythonCode.split('\n').map((line) => `${line}\n`),
      },
    ],
    metadata: {
      kernelspec: {
        display_name: 'Python 3 (ipykernel)',
        language: 'python',
        name: 'python3',
      },
      language_info: {
        name: 'python',
      },
    },
    nbformat: 4,
    nbformat_minor: 2,
  };

  return JSON.stringify(notebook, null, 2);
}
