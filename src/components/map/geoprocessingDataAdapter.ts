/**
 * ============================================================
 * FILE: src/components/map/geoprocessingDataAdapter.ts
 * PURPOSE:
 *   Pure spatial data adapter and provenance helpers for
 *   ArcGisSpatialGeoprocessingHUD. Connects geoprocessing parcel
 *   intersections and amenity scoring to live municipal vector layers
 *   via spatialAnalysisBus while preserving CADASTRE_PARCELS_STORE and
 *   METRO_AMENITY_BENCHMARKS strictly as explicit, badged fallbacks.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject [0, 0] origins
 *   - Separate live municipal cadastre & POI features from demo fixtures
 *   - Intersect live cadastre features via spatialAnalysisBus
 *     (queryFeaturesInPolygon & queryIntersectingFeatures)
 *   - Normalize live GeoJSON parcel features into CadastreParcelRecord shape
 *   - Score live municipal POI layers (with static benchmark fallback)
 *   - Build provenance-tagged GeoJSON, CSV, and CRM acquisition deal payloads
 *
 * ARCHITECTURE ROLE:
 *   Pure helper module imported lazily alongside ArcGisSpatialGeoprocessingHUD.
 *   No React state or DOM dependencies so all spatial and export invariants
 *   can be unit-tested directly.
 *
 * KEY ELEMENTS:
 *   - LIVE_MUNICIPAL_PROVENANCE, CADASTRE_PARCELS_STORE_PROVENANCE
 *   - intersectGeoprocessingParcels
 *   - computeAmenityMatrix
 *   - buildGeoprocessingGeoJson, buildGeoprocessingCsv, buildGeoprocessingDealPayload
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/boolean-intersects, @turf/boolean-point-in-polygon,
 *     @turf/centroid, @turf/distance, @turf/helpers
 *   - @/services/spatialAnalysisBus (queryFeaturesInPolygon, queryIntersectingFeatures)
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE_PROVENANCE, CadastreParcelRecord)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input:
 *     Query polygon (GeoJSON), center [lng, lat], live GeoJSON features, fallback fixtures
 *   Output:
 *     Provenance-tagged parcel records, amenity matrix summary, and export payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to wire ArcGisSpatialGeoprocessingHUD to live vector
 *     features with explicit LIVE_MUNICIPAL_LAYERS vs DEMO_FIXTURE_CADASTRE provenance.
 *
 * AI AGENT NOTES:
 *   - Always keep coordinates in EPSG:4326 [lng, lat] and reject [0, 0].
 *   - Never silently emit DEMO_FIXTURE_CADASTRE records without dataProvenance.
 * ============================================================
 */

import turfArea from '@turf/area';
import booleanIntersects from '@turf/boolean-intersects';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import turfCentroid from '@turf/centroid';
import distance from '@turf/distance';
import { point, polygon } from '@turf/helpers';
import {
  queryFeaturesInPolygon,
  queryIntersectingFeatures,
} from '@/services/spatialAnalysisBus';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
  type CadastreParcelRecord,
} from '@/source_connectors/cctOpenDataClient';
import { formatZar } from '@/utils/formatters';

export const LIVE_MUNICIPAL_PROVENANCE = 'LIVE_MUNICIPAL_LAYERS' as const;
export { CADASTRE_PARCELS_STORE_PROVENANCE };

export type GeoprocessingDataProvenance =
  | typeof LIVE_MUNICIPAL_PROVENANCE
  | typeof CADASTRE_PARCELS_STORE_PROVENANCE;

export interface GeoprocessingParcelRecord extends CadastreParcelRecord {
  dataProvenance: GeoprocessingDataProvenance;
  sourceLayer?: string;
}

export interface AmenityBenchmarkPoint {
  name: string;
  category: 'school' | 'hospital' | 'police' | 'transit' | 'park';
  coordinates: [number, number];
}

export interface GeoprocessingAmenityScoreResult {
  category: string;
  name: string;
  iconName: 'school' | 'hospital' | 'police' | 'transit' | 'park';
  count: number;
  nearestDistanceMeters: number;
  walkingMinutes: number;
  score: number; // 0 - 100
  status: 'optimal' | 'adequate' | 'deficient';
}

export interface GeoprocessingAmenityMatrixSummary {
  overallScore: number; // 0 - 100
  walkabilityIndex: number;
  transitIndex: number;
  socialIndex: number;
  categories: GeoprocessingAmenityScoreResult[];
  dataProvenance: GeoprocessingDataProvenance;
  isDemoFallback: boolean;
  livePoiCount: number;
}

export interface IntersectGeoprocessingResult {
  parcels: GeoprocessingParcelRecord[];
  dataProvenance: GeoprocessingDataProvenance;
  isDemoFallback: boolean;
  liveFeatureCount: number;
}

const DEMO_STORE_IDS = new Set(CADASTRE_PARCELS_STORE.map((p) => p.id));

const CADASTRE_LAYER_HINTS = [
  'erf_boundaries',
  'wcg-provincial-cadastre',
  'cct-cadastre-pmtiles',
  'cadastre',
  'land_parcels',
  'properties',
  'zoning_dms',
  'imported_geojson',
];

/**
 * Validates an EPSG:4326 [lng, lat] coordinate pair and rejects [0, 0].
 */
export function isValidEpsg4326Coordinate(coord: unknown): coord is [number, number] {
  if (!Array.isArray(coord) || coord.length < 2) return false;
  const lng = Number(coord[0]);
  const lat = Number(coord[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (Math.abs(lng) > 180 || Math.abs(lat) > 90) return false;
  if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) return false;
  return true;
}

function getFeatureLayerId(feature: GeoJSON.Feature & { layer?: { id?: string } }): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const raw = props.layerId ?? props.sourceLayer ?? feature.layer?.id ?? '';
  return typeof raw === 'string' ? raw.toLowerCase() : '';
}

function isDemoFixtureFeature(feature: GeoJSON.Feature): boolean {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  if (props.dataProvenance === CADASTRE_PARCELS_STORE_PROVENANCE) {
    return true;
  }
  const id = feature.id !== undefined && feature.id !== null ? String(feature.id) : String(props.OBJECTID ?? '');
  const layerId = getFeatureLayerId(feature as GeoJSON.Feature & { layer?: { id?: string } });
  if (DEMO_STORE_IDS.has(id) && (layerId === 'wcgp-cadastre-vector' || layerId === '')) {
    return true;
  }
  return false;
}

function extractCenterCoordinate(feature: GeoJSON.Feature): [number, number] | null {
  const geom = feature.geometry;
  if (!geom) return null;
  if (geom.type === 'Point') {
    return isValidEpsg4326Coordinate(geom.coordinates)
      ? [Number(geom.coordinates[0]), Number(geom.coordinates[1])]
      : null;
  }
  try {
    const c = turfCentroid(feature);
    const coords = c.geometry?.coordinates;
    if (isValidEpsg4326Coordinate(coords)) {
      return [Number(coords[0]), Number(coords[1])];
    }
  } catch {
    // Fall through
  }
  return null;
}

function extractPolygonRings(geometry: GeoJSON.Geometry): [number, number][][] | null {
  const rawRings =
    geometry.type === 'Polygon' && Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0
      ? geometry.coordinates
      : geometry.type === 'MultiPolygon' &&
          Array.isArray(geometry.coordinates) &&
          geometry.coordinates.length > 0 &&
          Array.isArray(geometry.coordinates[0])
        ? geometry.coordinates[0]
        : null;

  if (!rawRings) return null;

  return rawRings.map((ring) =>
    ring
      .filter((pt) => Array.isArray(pt) && pt.length >= 2)
      .map((pt) => [Number(pt[0]), Number(pt[1])] as [number, number]),
  );
}

function readStringProp(props: Record<string, unknown>, keys: string[], fallback: string): string {
  for (const key of keys) {
    const val = props[key];
    if (val !== undefined && val !== null) {
      const str = String(val).trim();
      if (str.length > 0) return str;
    }
  }
  return fallback;
}

function readNumberProp(props: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const val = props[key];
    if (val !== undefined && val !== null && val !== '') {
      const num = Number(val);
      if (Number.isFinite(num) && num > 0) return num;
    }
  }
  return null;
}

/**
 * Determines whether a GeoJSON feature represents a live municipal cadastre parcel.
 */
export function isLiveCadastreFeature(feature: GeoJSON.Feature): boolean {
  if (!feature || !feature.geometry) return false;
  if (isDemoFixtureFeature(feature)) return false;

  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const layerId = getFeatureLayerId(feature as GeoJSON.Feature & { layer?: { id?: string } });
  const category = typeof props.category === 'string' ? props.category.toLowerCase() : '';

  if (layerId === 'user_drawings' || category === 'drawing') return false;

  // Exclude explicit POI layers so schools/parks/etc. are not treated as cadastre parcels
  if (classifyPoiCategory(feature) !== null) return false;

  const hasParcelIdentity =
    props.ERF_NO !== undefined ||
    props.erfNumber !== undefined ||
    props.PRTY_NMBR !== undefined ||
    props.SG26_CODE !== undefined ||
    props.SL_LAND_PRCL_KEY !== undefined ||
    props.LIS_KEY !== undefined;

  if (hasParcelIdentity) return true;

  if (category === 'cadastre' || category === 'parcel' || category === 'zoning') {
    return true;
  }

  return CADASTRE_LAYER_HINTS.some((hint) => layerId.includes(hint));
}

/**
 * Classifies a live municipal vector feature into one of the 5 amenity categories,
 * or returns null if it is not a recognized POI feature.
 */
export function classifyPoiCategory(
  feature: GeoJSON.Feature,
): AmenityBenchmarkPoint['category'] | null {
  if (!feature || !feature.geometry) return null;
  if (isDemoFixtureFeature(feature)) return null;

  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const layerId = getFeatureLayerId(feature as GeoJSON.Feature & { layer?: { id?: string } });
  const category = typeof props.category === 'string' ? props.category.toLowerCase() : '';
  const typeText = String(props.TYPE ?? props.CTGY ?? props.LU_PARK_TYPE ?? props.FACILITY_TYPE ?? '').toLowerCase();
  const combined = `${layerId} ${category} ${typeText}`;

  if (layerId === 'user_drawings' || category === 'drawing') return null;

  if (/\b(school|schools|education|college|primary|secondary)\b/.test(combined) || layerId.includes('school')) {
    return 'school';
  }
  if (/\b(health|health_care|odp_health|hospital|clinic|medical)\b/.test(combined) || layerId.includes('health')) {
    return 'hospital';
  }
  if (/\b(police|saps|safety|law_enforcement)\b/.test(combined) || layerId.includes('police')) {
    return 'police';
  }
  if (
    /\b(train_stations|rail|myciti|odp_myciti_stops|transit|station|bus_stop|taxi)\b/.test(combined) ||
    layerId.includes('train') ||
    layerId.includes('myciti') ||
    layerId.includes('transit')
  ) {
    return 'transit';
  }
  if (
    /\b(parks|odp_parks|park|public_open_space|open_space|sports_grounds|reserve|garden)\b/.test(combined) ||
    layerId.includes('park')
  ) {
    return 'park';
  }

  return null;
}

/**
 * Converts a live GeoJSON cadastre feature into a normalized GeoprocessingParcelRecord.
 * Returns null if the feature has invalid or [0, 0] coordinates.
 */
export function normalizeFeatureToParcelRecord(
  feature: GeoJSON.Feature,
  provenance: GeoprocessingDataProvenance,
  fallbackIndex: number,
): GeoprocessingParcelRecord | null {
  const centerCoord = extractCenterCoordinate(feature);
  if (!centerCoord) return null;

  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const layerId = getFeatureLayerId(feature as GeoJSON.Feature & { layer?: { id?: string } });

  const erfNumber = readStringProp(
    props,
    ['ERF_NO', 'erfNumber', 'PRTY_NMBR', 'ERF', 'PARCEL_NO', 'OBJECTID'],
    `${fallbackIndex + 1}`,
  );

  const rawId = feature.id !== undefined && feature.id !== null
    ? String(feature.id)
    : readStringProp(props, ['OBJECTID', 'SL_LAND_PRCL_KEY', 'SG26_CODE', 'id'], `live-erf-${erfNumber}-${fallbackIndex}`);

  const streetNo = readStringProp(props, ['ADR_NO', 'STREET_NO'], '');
  const streetName = readStringProp(props, ['STR_NAME', 'STREET_NAME'], '');
  const streetType = readStringProp(props, ['LU_STR_NAME_TYPE'], '');
  const composedStreet = [streetNo, streetName, streetType].filter(Boolean).join(' ').trim();

  const suburb = readStringProp(
    props,
    ['OFC_SBRB_NAME', 'SUBURB', 'suburb', 'ALLOTMENT_AREA', 'Town_name', 'WARD_NAME'],
    'Cape Town',
  );

  const address = readStringProp(
    props,
    ['ADDRESS', 'address', 'STR_ADR', 'FULL_ADDRESS'],
    composedStreet ? `${composedStreet}, ${suburb}` : `Erf ${erfNumber}, ${suburb}`,
  );

  const zoningCode = readStringProp(
    props,
    ['ZONING_CODE', 'zoningCode', 'INT_ZONE_CODE', 'ZONE_CODE', 'ZONING'],
    'SR1',
  );

  const zoningDescription = readStringProp(
    props,
    ['ZONING', 'zoningDescription', 'ZONE_DESC', 'LU_ZONING'],
    zoningCode,
  );

  const valuationZar = readNumberProp(props, ['VALUATION', 'MARKET_VALUATION', 'valuationZar', 'VAL_AMT', 'GV_VALUE']) ?? 0;

  let extentM2 = readNumberProp(props, ['EXTENT_M2', 'extentM2', 'AREA_SQM', 'Shape__Area', 'SHAPE_Area', 'AREA']) ?? 0;
  if (extentM2 <= 0 && (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')) {
    try {
      extentM2 = Math.round(turfArea(feature));
    } catch {
      extentM2 = 0;
    }
  }

  const rings = extractPolygonRings(feature.geometry);
  const objectIdNum = readNumberProp(props, ['OBJECTID', 'objectId']) ?? (fallbackIndex + 1);

  return {
    id: rawId,
    objectId: Math.round(objectIdNum),
    erfNumber,
    suburb,
    allotmentArea: readStringProp(props, ['ALLOTMENT_AREA', 'allotmentArea', 'OFC_SBRB_NAME'], suburb),
    municipality: readStringProp(props, ['MUNICIPALITY', 'municipality', 'MUNICNAME'], 'City of Cape Town'),
    address,
    zoningCode,
    zoningDescription,
    zoningScheme: readStringProp(props, ['ZONING_SCHEME', 'zoningScheme'], 'DMS 2015'),
    valuationZar,
    extentM2: extentM2 > 0 ? Math.round(extentM2) : 0,
    center: { lng: centerCoord[0], lat: centerCoord[1] },
    coordinates: rings ?? [[[centerCoord[0], centerCoord[1]]]],
    dataProvenance: provenance,
    sourceLayer: layerId || undefined,
  };
}

/**
 * Intersects a query polygon against live municipal cadastre features via
 * spatialAnalysisBus (queryIntersectingFeatures + queryFeaturesInPolygon).
 * Falls back to CADASTRE_PARCELS_STORE only when zero live cadastre features exist.
 */
export function intersectGeoprocessingParcels(params: {
  queryPolygon: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
  liveFeatures: GeoJSON.Feature[];
  fallbackStore?: CadastreParcelRecord[];
}): IntersectGeoprocessingResult {
  const { queryPolygon, liveFeatures, fallbackStore = CADASTRE_PARCELS_STORE } = params;

  if (!queryPolygon || !queryPolygon.geometry) {
    return {
      parcels: [],
      dataProvenance: LIVE_MUNICIPAL_PROVENANCE,
      isDemoFallback: false,
      liveFeatureCount: 0,
    };
  }

  const liveCadastreFeatures = liveFeatures.filter(isLiveCadastreFeature);

  if (liveCadastreFeatures.length > 0) {
    // Primary true-geometry intersection via spatialAnalysisBus
    const { flat } = queryIntersectingFeatures(queryPolygon, liveCadastreFeatures);
    let matchedFeatures = flat as GeoJSON.Feature[];

    // Secondary centroid containment check via queryFeaturesInPolygon for point/fallback coverage
    if (matchedFeatures.length === 0) {
      const grouped = queryFeaturesInPolygon(queryPolygon, liveCadastreFeatures);
      matchedFeatures = grouped.flatMap((group) => group.features as GeoJSON.Feature[]);
    }

    const seenIds = new Set<string>();
    const parcels: GeoprocessingParcelRecord[] = [];
    matchedFeatures.forEach((feat, idx) => {
      const record = normalizeFeatureToParcelRecord(feat, LIVE_MUNICIPAL_PROVENANCE, idx);
      if (record && !seenIds.has(record.id)) {
        seenIds.add(record.id);
        parcels.push(record);
      }
    });

    return {
      parcels,
      dataProvenance: LIVE_MUNICIPAL_PROVENANCE,
      isDemoFallback: false,
      liveFeatureCount: liveCadastreFeatures.length,
    };
  }

  // Explicit fallback to CADASTRE_PARCELS_STORE when no live cadastre features are loaded
  const fallbackParcels: GeoprocessingParcelRecord[] = fallbackStore
    .filter((parcel) => {
      try {
        if (!isValidEpsg4326Coordinate([parcel.center.lng, parcel.center.lat])) {
          return false;
        }
        const parcelPt = point([parcel.center.lng, parcel.center.lat]);
        if (booleanPointInPolygon(parcelPt, queryPolygon)) {
          return true;
        }
        if (parcel.coordinates && parcel.coordinates.length > 0) {
          const parcelPoly = polygon(parcel.coordinates);
          return booleanIntersects(parcelPoly, queryPolygon);
        }
        return false;
      } catch {
        return false;
      }
    })
    .map((parcel) => ({
      ...parcel,
      dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
      sourceLayer: 'demo-fixture-cadastre',
    }));

  return {
    parcels: fallbackParcels,
    dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
    isDemoFallback: true,
    liveFeatureCount: 0,
  };
}

/**
 * Extracts live municipal POI points from loaded vector features.
 */
export function extractLiveAmenityPois(features: GeoJSON.Feature[]): AmenityBenchmarkPoint[] {
  const pois: AmenityBenchmarkPoint[] = [];

  for (const feat of features) {
    const category = classifyPoiCategory(feat);
    if (!category) continue;

    const coords = extractCenterCoordinate(feat);
    if (!coords) continue;

    const props = (feat.properties ?? {}) as Record<string, unknown>;
    const name = readStringProp(
      props,
      ['NAME', 'PARK_NAME', 'STOP_NAME', 'SCHOOL_NAME', 'FACILITY_NAME', 'TITLE', 'name'],
      `${category} POI`,
    );

    pois.push({
      name,
      category,
      coordinates: coords,
    });
  }

  return pois;
}

/**
 * Computes the 5-category urban amenity scoring matrix from live municipal POI layers,
 * falling back to METRO_AMENITY_BENCHMARKS only when no live POI features are loaded.
 */
export function computeAmenityMatrix(params: {
  center: [number, number] | null | undefined;
  bufferRadiusMeters: number;
  liveFeatures: GeoJSON.Feature[];
  fallbackBenchmarks: AmenityBenchmarkPoint[];
}): GeoprocessingAmenityMatrixSummary {
  const { center, bufferRadiusMeters, liveFeatures, fallbackBenchmarks } = params;

  if (!isValidEpsg4326Coordinate(center)) {
    return {
      overallScore: 0,
      walkabilityIndex: 0,
      transitIndex: 0,
      socialIndex: 0,
      categories: [],
      dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
      isDemoFallback: true,
      livePoiCount: 0,
    };
  }

  const livePois = extractLiveAmenityPois(liveFeatures);
  const usingLivePois = livePois.length > 0;
  const activePois = usingLivePois ? livePois : fallbackBenchmarks;
  const dataProvenance: GeoprocessingDataProvenance = usingLivePois
    ? LIVE_MUNICIPAL_PROVENANCE
    : CADASTRE_PARCELS_STORE_PROVENANCE;

  const originPoint = point(center);

  const categoriesConfig: {
    category: AmenityBenchmarkPoint['category'];
    name: string;
    iconName: GeoprocessingAmenityScoreResult['iconName'];
    maxOptimalDist: number;
  }[] = [
    { category: 'school', name: 'Schools & Education', iconName: 'school', maxOptimalDist: 800 },
    { category: 'hospital', name: 'Hospitals & Healthcare', iconName: 'hospital', maxOptimalDist: 1500 },
    { category: 'police', name: 'Police & Public Safety', iconName: 'police', maxOptimalDist: 2000 },
    { category: 'transit', name: 'Train Stations & Transit', iconName: 'transit', maxOptimalDist: 1000 },
    { category: 'park', name: 'Parks & Open Spaces', iconName: 'park', maxOptimalDist: 600 },
  ];

  const results: GeoprocessingAmenityScoreResult[] = categoriesConfig.map((cfg) => {
    const matchingPois = activePois.filter((p) => p.category === cfg.category);

    let nearestDistM = 999999;
    let countWithinBuffer = 0;

    matchingPois.forEach((poi) => {
      if (!isValidEpsg4326Coordinate(poi.coordinates)) return;
      const poiPt = point(poi.coordinates);
      const distKm = distance(originPoint, poiPt, { units: 'kilometers' });
      const distM = Math.round(distKm * 1000);

      if (distM < nearestDistM) {
        nearestDistM = distM;
      }

      if (distM <= bufferRadiusMeters) {
        countWithinBuffer++;
      }
    });

    const hasMatch = matchingPois.length > 0 && nearestDistM < 999999;
    const walkingMins = hasMatch ? Math.max(1, Math.round(nearestDistM / 80)) : 0;

    let score = hasMatch ? 100 : 10;
    if (hasMatch && nearestDistM > cfg.maxOptimalDist) {
      const excess = nearestDistM - cfg.maxOptimalDist;
      score = Math.max(10, Math.round(100 - excess / 30));
    }

    let status: GeoprocessingAmenityScoreResult['status'] = 'optimal';
    if (score < 50) status = 'deficient';
    else if (score < 80) status = 'adequate';

    return {
      category: cfg.category,
      name: cfg.name,
      iconName: cfg.iconName,
      count: countWithinBuffer,
      nearestDistanceMeters: hasMatch ? nearestDistM : 0,
      walkingMinutes: walkingMins,
      score,
      status,
    };
  });

  const walkabilityIndex = Math.round(
    ((results.find((r) => r.category === 'park')?.score ?? 70) * 0.5) +
      ((results.find((r) => r.category === 'school')?.score ?? 70) * 0.5),
  );
  const transitIndex = results.find((r) => r.category === 'transit')?.score ?? 65;
  const socialIndex = Math.round(
    ((results.find((r) => r.category === 'hospital')?.score ?? 65) * 0.5) +
      ((results.find((r) => r.category === 'police')?.score ?? 65) * 0.5),
  );
  const overallScore = Math.round(
    walkabilityIndex * 0.35 + transitIndex * 0.35 + socialIndex * 0.3,
  );

  return {
    overallScore,
    walkabilityIndex,
    transitIndex,
    socialIndex,
    categories: results,
    dataProvenance,
    isDemoFallback: !usingLivePois,
    livePoiCount: livePois.length,
  };
}

/**
 * Builds a provenance-tagged GeoJSON FeatureCollection for geoprocessing exports.
 */
export function buildGeoprocessingGeoJson(params: {
  effectiveQueryPolygon: GeoJSON.Feature | null;
  bufferRadiusMeters: number;
  amenityScore: number;
  parcels: GeoprocessingParcelRecord[];
  dataProvenance: GeoprocessingDataProvenance;
}) {
  const { effectiveQueryPolygon, bufferRadiusMeters, amenityScore, parcels, dataProvenance } = params;

  return {
    type: 'FeatureCollection' as const,
    properties: {
      dataProvenance,
      datum: 'EPSG:4326 WGS84',
    },
    features: [
      ...(effectiveQueryPolygon?.geometry
        ? [
            {
              type: 'Feature' as const,
              geometry: effectiveQueryPolygon.geometry,
              properties: {
                layerType: 'analysis_buffer',
                radiusMeters: bufferRadiusMeters,
                amenityScore,
                dataProvenance,
                datum: 'EPSG:4326 WGS84',
              },
            },
          ]
        : []),
      ...parcels.map((p) => {
        const hasValidPolygon =
          Array.isArray(p.coordinates) &&
          p.coordinates.length > 0 &&
          Array.isArray(p.coordinates[0]) &&
          p.coordinates[0].length >= 4;

        return {
          type: 'Feature' as const,
          geometry: hasValidPolygon
            ? {
                type: 'Polygon' as const,
                coordinates: p.coordinates,
              }
            : {
                type: 'Point' as const,
                coordinates: [p.center.lng, p.center.lat],
              },
          properties: {
            erfNumber: p.erfNumber,
            address: p.address,
            suburb: p.suburb,
            zoningCode: p.zoningCode,
            valuationZar: p.valuationZar,
            extentM2: p.extentM2 || Math.round(p.valuationZar / 2800) || 500,
            dataProvenance: p.dataProvenance || dataProvenance,
            datum: 'EPSG:4326 WGS84',
          },
        };
      }),
    ],
  };
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Builds an RFC 4180 CSV string with a `dataProvenance` column on every row.
 */
export function buildGeoprocessingCsv(params: {
  parcels: GeoprocessingParcelRecord[];
  dataProvenance: GeoprocessingDataProvenance;
}): string {
  const { parcels, dataProvenance } = params;
  const headers = [
    'Erf Number',
    'Address',
    'Suburb',
    'Zoning Code',
    'Extent (m²)',
    'Valuation (ZAR)',
    'Longitude',
    'Latitude',
    'dataProvenance',
  ];

  const rows = parcels.map((p) => [
    escapeCsvCell(p.erfNumber),
    escapeCsvCell(p.address),
    escapeCsvCell(p.suburb),
    escapeCsvCell(p.zoningCode),
    p.extentM2 || Math.round(p.valuationZar / 2800) || 500,
    p.valuationZar,
    p.center.lng,
    p.center.lat,
    escapeCsvCell(p.dataProvenance || dataProvenance),
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
}

/**
 * Builds a provenance-tagged CRM acquisition deal payload from selected parcels.
 */
export function buildGeoprocessingDealPayload(params: {
  parcels: GeoprocessingParcelRecord[];
  totalValuation: number;
  totalExtentM2: number;
  totalMonthlyRates: number;
  zoningCounts: Record<string, number>;
  amenityScore: number;
  dataProvenance: GeoprocessingDataProvenance;
}) {
  const {
    parcels,
    totalValuation,
    totalExtentM2,
    totalMonthlyRates,
    zoningCounts,
    amenityScore,
    dataProvenance,
  } = params;

  const first = parcels[0];
  const isDemo = dataProvenance === CADASTRE_PARCELS_STORE_PROVENANCE;
  const demoPrefix = isDemo ? '[DEMO FIXTURE — NOT AUTHORITATIVE CADASTRE] ' : '';

  return {
    parcelId: first.id,
    projectName:
      parcels.length === 1
        ? `${first.address || `Erf ${first.erfNumber}`} Acquisition`
        : `${first.suburb} Multi-Parcel Assembly (${parcels.length} Erven)`,
    address:
      parcels.length === 1
        ? first.address
        : `${first.suburb} Cadastre Assembly (${parcels.map((p) => `Erf ${p.erfNumber}`).join(', ')})`,
    value: totalValuation,
    dataProvenance,
    notes: `${demoPrefix}dataProvenance: ${dataProvenance} • Zoning: ${Object.keys(zoningCounts).join(', ')} • Total Area: ${totalExtentM2.toLocaleString()} m² • Est. Rates: ${formatZar(totalMonthlyRates)}/mo • Amenity Score: ${amenityScore}/100.`,
  };
}
