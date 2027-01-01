/**
 * ============================================================
 * FILE: src/services/permitwise/LiquorSensitiveSiteScreener.ts
 * PURPOSE:
 *   500m sensitive-site spatial proximity screener and municipal ward-boundary
 *   resolver for Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10
 *   of 2010) Section 34(1)(e) and Western Cape Liquor Regulations, 2011
 *   Designated Liquor Officer (DLO) reporting.
 *
 * RESPONSIBILITIES:
 *   - Query canonical CoCT ODP ArcGIS endpoints from src/registry/gisEndpoints.ts:
 *       * COCT_ODP_LAYERS.schools (Community_Services/MapServer/6)
 *       * COCT_ODP_LAYERS.health (ODP_SPLIT_2/FeatureServer/13)
 *       * COCT_ODP_LAYERS.suburbWards (ODP_SPLIT_5/FeatureServer/6)
 *   - Query bounded multi-mirror Overpass QL via OsmSensitiveSiteProvider for
 *     places of worship, aged-care facilities, and rehabilitation centres
 *   - Strictly preserve EPSG:4326 [lng, lat] ordering and reject Null Island
 *   - Compute Haversine distances in meters and resolve Ward / Subcouncil notice metadata
 *   - Emit explicit per-layer LayerAttestation records (ATTESTED, UNVERIFIED,
 *     TIMED_OUT, UNKNOWN_COVERAGE, ERROR) and block false-clear approvals whenever
 *     any required layer is unverified or timed out
 *
 * ARCHITECTURE ROLE:
 *   Spatial sub-screener in src/services/permitwise/ consumed by
 *   PermitWiseScreeningOrchestrator and LiquorSitingWorkbench.
 *
 * KEY ELEMENTS:
 *   - LiquorSensitiveSiteRecord, WardNoticeBoundary, LiquorSensitiveScreeningResult
 *   - screenLiquorSensitiveSites()
 *   - computeLayerCompleteness()
 *
 * DEPENDENCIES:
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS)
 *   - ../geospatialProviders/OsmSensitiveSiteProvider (OsmSensitiveSiteProvider)
 *   - ./PermitWiseScreeningOrchestrator (LayerAttestation, LayerAttestationStatus, LiquorLayerAttestations)
 *   - ../../utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../../utils/haversine (haversineMeters)
 *
 * DATA FLOW:
 *   Input:  EPSG:4326 [lng, lat] coordinates, optional radiusMeters (default 500)
 *   Output: Immutable LiquorSensitiveScreeningResult with sorted sensitive sites,
 *           ward-boundary resolution, per-layer attestations, and completeness status
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for Western Cape liquor licensing siting workbench.
 * ============================================================
 */

import { COCT_ODP_LAYERS, fetchWithCoctFailover } from '../../registry/gisEndpoints';
import {
  OsmSensitiveSiteProvider,
  OVERPASS_MAX_ELEMENTS,
  type OsmSensitiveSiteCategory,
} from '../geospatialProviders/OsmSensitiveSiteProvider';
import type {
  LayerAttestation,
  LayerAttestationStatus,
  LiquorLayerAttestations,
} from './PermitWiseScreeningOrchestrator';
import {
  extractValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards';
import { haversineMeters } from '../../utils/haversine';
import { getWclaSensitiveSiteClauses } from './liquorStatutoryRegistry';

export type SensitiveSiteCategory =
  | 'school'
  | 'health_facility'
  | OsmSensitiveSiteCategory;

export type SensitiveScreeningCompleteness =
  | 'COMPLETE'
  | 'PARTIAL_UNVERIFIED'
  | 'UNVERIFIED';

export interface LiquorSensitiveSiteRecord {
  readonly id: string;
  readonly name: string;
  readonly category: SensitiveSiteCategory;
  readonly categoryLabel: string;
  readonly distanceMeters: number;
  readonly coordinates: readonly [number, number]; // EPSG:4326 [lng, lat]
  readonly sourceLayer: 'schools' | 'health' | 'overpassSensitiveSites';
  readonly sourceAttribution: string;
  readonly wclaClause: string;
}

export interface WardNoticeBoundary {
  readonly wardNumber: string | null;
  readonly wardName: string | null;
  readonly subcouncil: string | null;
  readonly suburbName: string | null;
  readonly sourceAttribution: string;
}

export interface LiquorSensitiveScreeningResult {
  readonly coordinates: readonly [number, number] | null;
  readonly radiusMeters: number;
  readonly completenessStatus: SensitiveScreeningCompleteness;
  readonly clearApprovalBlocked: boolean;
  readonly blockedReason: string | null;
  readonly sites: readonly LiquorSensitiveSiteRecord[];
  readonly wardBoundary: WardNoticeBoundary | null;
  readonly layers: LiquorLayerAttestations;
  readonly summaryCounts: {
    readonly total: number;
    readonly schools: number;
    readonly healthFacilities: number;
    readonly placesOfWorship: number;
    readonly agedCare: number;
    readonly rehabilitationCentres: number;
  };
  readonly screenedAt: string;
}

export interface LiquorSensitiveScreenerOptions {
  radiusMeters?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  osmProvider?: OsmSensitiveSiteProvider;
  bypassCache?: boolean;
}

export const DEFAULT_LIQUOR_BUFFER_RADIUS_M = 500;
export const DEFAULT_ODP_TIMEOUT_MS = 6_000;

const CATEGORY_LABELS: Readonly<Record<SensitiveSiteCategory, string>> = Object.freeze({
  school: 'Educational Institution (School)',
  health_facility: 'Health / Clinic Facility',
  place_of_worship: 'Religious Institution (Place of Worship)',
  aged_care: 'Aged / Frail Care Facility',
  rehabilitation_centre: 'Drug / Alcohol Dependency Rehabilitation Centre',
});

const WCLA_CLAUSES = getWclaSensitiveSiteClauses();

/**
 * WCLA Section 34(1)(e)(i) protects residents of a residential area (documented
 * for DLO public-interest reporting alongside the four mapped institution groups
 * in Section 34(1)(e)(ii)-(v)).
 */
export const WCLA_SECTION_34_1_E_I_RESIDENTS_CLAUSE = WCLA_CLAUSES.residents;

const CATEGORY_WCLA_CLAUSES: Readonly<Record<SensitiveSiteCategory, string>> = Object.freeze({
  aged_care: WCLA_CLAUSES.aged_care,
  school: WCLA_CLAUSES.school,
  rehabilitation_centre: WCLA_CLAUSES.rehabilitation_centre,
  place_of_worship: WCLA_CLAUSES.place_of_worship,
  health_facility: WCLA_CLAUSES.health_facility,
});

interface ArcGisFeature {
  attributes?: Record<string, unknown>;
  geometry?: {
    x?: number;
    y?: number;
    rings?: number[][][];
  };
}

interface ArcGisQueryResponse {
  features?: ArcGisFeature[];
  exceededTransferLimit?: boolean;
  error?: { message?: string; code?: number };
}

function isTimeoutError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error) {
    const name = err.name.toLowerCase();
    const msg = err.message.toLowerCase();
    return (
      name === 'timeouterror' ||
      name === 'aborterror' ||
      msg.includes('timeout') ||
      msg.includes('timed out') ||
      msg.includes('aborted')
    );
  }
  return false;
}

function buildArcGisPointBufferUrl(
  layerUrl: string,
  lon: number,
  lat: number,
  radiusMeters: number,
): string {
  const params = new URLSearchParams({
    f: 'json',
    where: '1=1',
    geometry: `${lon},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    distance: String(radiusMeters),
    units: 'esriSRUnit_Meter',
    outFields: '*',
    outSR: '4326',
    returnGeometry: 'true',
    resultRecordCount: '200',
  });
  return `${layerUrl}/query?${params.toString()}`;
}

function buildArcGisPointInPolygonUrl(
  layerUrl: string,
  lon: number,
  lat: number,
): string {
  const params = new URLSearchParams({
    f: 'json',
    where: '1=1',
    geometry: `${lon},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: '*',
    outSR: '4326',
    returnGeometry: 'false',
    resultRecordCount: '5',
  });
  return `${layerUrl}/query?${params.toString()}`;
}

function pickAttrString(attrs: Record<string, unknown> | undefined, keys: readonly string[]): string | null {
  if (!attrs) return null;
  for (const key of keys) {
    const val = attrs[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

function extractFeaturePoint(feat: ArcGisFeature): [number, number] | null {
  const geom = feat.geometry;
  if (!geom) return null;
  if (typeof geom.x === 'number' && typeof geom.y === 'number') {
    return extractValidLngLat([geom.x, geom.y], NULL_ISLAND_EPSILON_1E4);
  }
  if (Array.isArray(geom.rings) && geom.rings.length > 0 && geom.rings[0].length > 0) {
    const ring = geom.rings[0];
    let sumLng = 0;
    let sumLat = 0;
    let count = 0;
    for (const pt of ring) {
      if (Array.isArray(pt) && pt.length >= 2) {
        const valid = extractValidLngLat([pt[0], pt[1]], NULL_ISLAND_EPSILON_1E4);
        if (valid) {
          sumLng += valid[0];
          sumLat += valid[1];
          count += 1;
        }
      }
    }
    if (count > 0) {
      return extractValidLngLat([sumLng / count, sumLat / count], NULL_ISLAND_EPSILON_1E4);
    }
  }
  return null;
}

async function queryOdpPointLayer(
  layerKey: 'schools' | 'health',
  layerUrl: string,
  sourceAttribution: string,
  lon: number,
  lat: number,
  radiusMeters: number,
  timeoutMs: number,
  fetchFn: typeof fetch,
): Promise<{ sites: LiquorSensitiveSiteRecord[]; attestation: LayerAttestation }> {
  const url = buildArcGisPointBufferUrl(layerUrl, lon, lat, radiusMeters);
  try {
    const res = await fetchWithCoctFailover(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      attemptTimeoutMs: timeoutMs,
      fetchImpl: fetchFn,
    });

    if (!res.ok) {
      return {
        sites: [],
        attestation: Object.freeze({
          layer: layerKey,
          attested: false,
          status: 'ERROR',
          provenance: 'SERVER_VERIFIED_SPATIAL',
          source: sourceAttribution,
          reason: `CoCT ODP ${layerKey} layer returned HTTP ${res.status}`,
        }),
      };
    }

    const payload = (await res.json()) as ArcGisQueryResponse;
    if (payload.error) {
      return {
        sites: [],
        attestation: Object.freeze({
          layer: layerKey,
          attested: false,
          status: 'ERROR',
          provenance: 'SERVER_VERIFIED_SPATIAL',
          source: sourceAttribution,
          reason: payload.error.message || `ArcGIS error querying ${layerKey}`,
        }),
      };
    }

    if (!Array.isArray(payload.features)) {
      return {
        sites: [],
        attestation: Object.freeze({
          layer: layerKey,
          attested: false,
          status: 'UNKNOWN_COVERAGE',
          provenance: 'SERVER_VERIFIED_SPATIAL',
          source: sourceAttribution,
          reason: `Malformed feature response from CoCT ODP ${layerKey} layer`,
        }),
      };
    }

    const category: SensitiveSiteCategory = layerKey === 'schools' ? 'school' : 'health_facility';
    const nameKeys =
      layerKey === 'schools'
        ? ['INST_NAME', 'NAME', 'SCHOOL_NAME', 'INSTITUTION', 'FACILITY_NAME', 'LABEL', 'name']
        : ['NAME', 'FACILITY_NAME', 'CLINIC_NAME', 'HEALTH_FAC', 'LABEL', 'name'];

    const sites: LiquorSensitiveSiteRecord[] = [];
    for (let i = 0; i < payload.features.length; i += 1) {
      const feat = payload.features[i];
      const pt = extractFeaturePoint(feat);
      if (!pt) continue;

      const dist = Math.round(haversineMeters(lat, lon, pt[1], pt[0]));
      if (dist > radiusMeters + 25) continue;

      const objId = pickAttrString(feat.attributes, ['OBJECTID', 'FID', 'ID', 'id']) ?? String(i + 1);
      const name =
        pickAttrString(feat.attributes, nameKeys) ??
        (layerKey === 'schools' ? 'Educational Facility' : 'Municipal Health Facility');

      sites.push({
        id: `coct_${layerKey}_${objId}`,
        name,
        category,
        categoryLabel: CATEGORY_LABELS[category],
        distanceMeters: dist,
        coordinates: [pt[0], pt[1]],
        sourceLayer: layerKey,
        sourceAttribution,
        wclaClause: CATEGORY_WCLA_CLAUSES[category],
      });
    }

    if (payload.exceededTransferLimit === true) {
      return {
        sites,
        attestation: Object.freeze({
          layer: layerKey,
          attested: false,
          status: 'UNKNOWN_COVERAGE',
          provenance: 'SERVER_VERIFIED_SPATIAL',
          source: sourceAttribution,
          reason: `CoCT ODP ${layerKey} layer truncated results (exceededTransferLimit=true); complete ${radiusMeters}m coverage cannot be attested`,
        }),
      };
    }

    return {
      sites,
      attestation: Object.freeze({
        layer: layerKey,
        attested: true,
        status: 'ATTESTED',
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: sourceAttribution,
      }),
    };
  } catch (err) {
    const status: LayerAttestationStatus = isTimeoutError(err) ? 'TIMED_OUT' : 'ERROR';
    const detail = err instanceof Error ? err.message : String(err);
    return {
      sites: [],
      attestation: Object.freeze({
        layer: layerKey,
        attested: false,
        status,
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: sourceAttribution,
        reason:
          status === 'TIMED_OUT'
            ? `CoCT ODP ${layerKey} layer exceeded ${timeoutMs}ms timeout`
            : detail,
      }),
    };
  }
}

async function queryWardBoundary(
  lon: number,
  lat: number,
  timeoutMs: number,
  fetchFn: typeof fetch,
): Promise<{ wardBoundary: WardNoticeBoundary | null; attestation: LayerAttestation }> {
  const sourceAttribution = 'City of Cape Town ODP — Suburb & Ward Boundaries (ODP_SPLIT_5/FeatureServer/6)';
  const url = buildArcGisPointInPolygonUrl(COCT_ODP_LAYERS.suburbWards.url, lon, lat);

  try {
    const res = await fetchWithCoctFailover(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      attemptTimeoutMs: timeoutMs,
      fetchImpl: fetchFn,
    });

    if (!res.ok) {
      return {
        wardBoundary: null,
        attestation: Object.freeze({
          layer: 'suburbWards',
          attested: false,
          status: 'ERROR',
          provenance: 'SERVER_VERIFIED_SPATIAL',
          source: sourceAttribution,
          reason: `CoCT ODP suburbWards layer returned HTTP ${res.status}`,
        }),
      };
    }

    const payload = (await res.json()) as ArcGisQueryResponse;
    if (payload.error) {
      return {
        wardBoundary: null,
        attestation: Object.freeze({
          layer: 'suburbWards',
          attested: false,
          status: 'ERROR',
          provenance: 'SERVER_VERIFIED_SPATIAL',
          source: sourceAttribution,
          reason: payload.error.message || 'ArcGIS error querying suburbWards',
        }),
      };
    }

    if (!Array.isArray(payload.features) || payload.features.length === 0) {
      return {
        wardBoundary: null,
        attestation: Object.freeze({
          layer: 'suburbWards',
          attested: false,
          status: 'UNKNOWN_COVERAGE',
          provenance: 'SERVER_VERIFIED_SPATIAL',
          source: sourceAttribution,
          reason: 'No City of Cape Town ward polygon intersected parcel coordinates',
        }),
      };
    }

    const attrs = payload.features[0]?.attributes;
    const wardNumber = pickAttrString(attrs, ['WARD_NAME', 'WARD_NO', 'WARD', 'WARD_ID', 'ward']);
    const wardName = pickAttrString(attrs, ['WARD_DESC', 'WARD_LABEL', 'WARD_NAME', 'WARD']);
    const subcouncil = pickAttrString(attrs, ['SUB_CNCL_N', 'SUBCOUNCIL', 'SUB_CNCL', 'SUBCOUNCIL_NAME']);
    const suburbName = pickAttrString(attrs, ['OFC_SBRB_N', 'SUBURB', 'SBRB_NAME', 'SUBURB_NAME']);

    return {
      wardBoundary: Object.freeze({
        wardNumber,
        wardName,
        subcouncil,
        suburbName,
        sourceAttribution,
      }),
      attestation: Object.freeze({
        layer: 'suburbWards',
        attested: true,
        status: 'ATTESTED',
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: sourceAttribution,
      }),
    };
  } catch (err) {
    const status: LayerAttestationStatus = isTimeoutError(err) ? 'TIMED_OUT' : 'ERROR';
    const detail = err instanceof Error ? err.message : String(err);
    return {
      wardBoundary: null,
      attestation: Object.freeze({
        layer: 'suburbWards',
        attested: false,
        status,
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: sourceAttribution,
        reason:
          status === 'TIMED_OUT'
            ? `CoCT ODP suburbWards layer exceeded ${timeoutMs}ms timeout`
            : detail,
      }),
    };
  }
}

export function computeLayerCompleteness(layers: LiquorLayerAttestations): {
  completenessStatus: SensitiveScreeningCompleteness;
  clearApprovalBlocked: boolean;
  blockedReason: string | null;
} {
  const entries = [
    layers.schools,
    layers.health,
    layers.suburbWards,
    layers.overpassSensitiveSites,
  ];
  const attestedCount = entries.filter((l) => l.attested && l.status === 'ATTESTED').length;

  if (attestedCount === entries.length) {
    return {
      completenessStatus: 'COMPLETE',
      clearApprovalBlocked: false,
      blockedReason: null,
    };
  }

  const unverifiedLabels = entries
    .filter((l) => !l.attested || l.status !== 'ATTESTED')
    .map((l) => `${l.layer} (${l.status})`);

  return {
    completenessStatus: attestedCount === 0 ? 'UNVERIFIED' : 'PARTIAL_UNVERIFIED',
    clearApprovalBlocked: true,
    blockedReason: `Sensitive-site screening incomplete; manual confirmation required for: ${unverifiedLabels.join(', ')}.`,
  };
}

/**
 * Executes 500m WCLA Section 34(1)(e) sensitive-site spatial screening across CoCT ODP
 * schools, health, suburbWards, and bounded Overpass QL religious/care/rehab layers.
 * Strictly preserves EPSG:4326 [lng, lat] and fails closed on Null Island or upstream outages.
 */
export async function screenLiquorSensitiveSites(
  coordinates: readonly [number, number] | null | undefined,
  options?: LiquorSensitiveScreenerOptions,
): Promise<LiquorSensitiveScreeningResult> {
  const screenedAt = new Date().toISOString();
  const radiusMeters = options?.radiusMeters ?? DEFAULT_LIQUOR_BUFFER_RADIUS_M;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_ODP_TIMEOUT_MS;

  const validCoords = coordinates
    ? extractValidLngLat([coordinates[0], coordinates[1]], NULL_ISLAND_EPSILON_1E4)
    : null;

  if (!validCoords) {
    const reason = 'Valid Cape Town EPSG:4326 [lng, lat] parcel coordinates are required (Null Island rejected).';
    const layers: LiquorLayerAttestations = Object.freeze({
      schools: Object.freeze({
        layer: 'schools',
        attested: false,
        status: 'UNVERIFIED',
        provenance: 'USER_SUPPLIED_UNVERIFIED',
        reason,
      }),
      health: Object.freeze({
        layer: 'health',
        attested: false,
        status: 'UNVERIFIED',
        provenance: 'USER_SUPPLIED_UNVERIFIED',
        reason,
      }),
      suburbWards: Object.freeze({
        layer: 'suburbWards',
        attested: false,
        status: 'UNVERIFIED',
        provenance: 'USER_SUPPLIED_UNVERIFIED',
        reason,
      }),
      overpassSensitiveSites: Object.freeze({
        layer: 'overpassSensitiveSites',
        attested: false,
        status: 'UNVERIFIED',
        provenance: 'USER_SUPPLIED_UNVERIFIED',
        reason,
      }),
    });

    return Object.freeze({
      coordinates: null,
      radiusMeters,
      completenessStatus: 'UNVERIFIED',
      clearApprovalBlocked: true,
      blockedReason: reason,
      sites: Object.freeze([]),
      wardBoundary: null,
      layers,
      summaryCounts: Object.freeze({
        total: 0,
        schools: 0,
        healthFacilities: 0,
        placesOfWorship: 0,
        agedCare: 0,
        rehabilitationCentres: 0,
      }),
      screenedAt,
    });
  }

  const [lon, lat] = validCoords;
  const fetchFn = options?.fetchFn ?? globalThis.fetch.bind(globalThis);
  const osmProvider =
    options?.osmProvider ??
    new OsmSensitiveSiteProvider({
      timeoutMs,
      fetchFn,
    });

  const [schoolsResult, healthResult, wardResult, osmResult] = await Promise.all([
    queryOdpPointLayer(
      'schools',
      COCT_ODP_LAYERS.schools.url,
      'City of Cape Town ODP — Community Services Schools (MapServer/6)',
      lon,
      lat,
      radiusMeters,
      timeoutMs,
      fetchFn,
    ),
    queryOdpPointLayer(
      'health',
      COCT_ODP_LAYERS.health.url,
      'City of Cape Town ODP — Health Facilities (ODP_SPLIT_2/FeatureServer/13)',
      lon,
      lat,
      radiusMeters,
      timeoutMs,
      fetchFn,
    ),
    queryWardBoundary(lon, lat, timeoutMs, fetchFn),
    (async (): Promise<{ sites: LiquorSensitiveSiteRecord[]; attestation: LayerAttestation }> => {
      try {
        const governed = await osmProvider.getSensitiveSitesNearParcel(
          [lon, lat],
          radiusMeters,
          { bypassCache: options?.bypassCache },
        );
        if (!governed.data) {
          const reason = governed.error || 'Overpass sensitive-site query returned no data';
          const status: LayerAttestationStatus = /timeout|timed out|aborted/i.test(reason)
            ? 'TIMED_OUT'
            : 'ERROR';
          return {
            sites: [],
            attestation: Object.freeze({
              layer: 'overpassSensitiveSites',
              attested: false,
              status,
              provenance: 'SERVER_VERIFIED_SPATIAL',
              source: osmProvider.defaultAttribution,
              reason,
            }),
          };
        }
        const sites: LiquorSensitiveSiteRecord[] = governed.data.sites.map((s) => ({
          id: s.id,
          name: s.name,
          category: s.category,
          categoryLabel: CATEGORY_LABELS[s.category],
          distanceMeters: s.distanceMeters,
          coordinates: s.coordinates,
          sourceLayer: 'overpassSensitiveSites',
          sourceAttribution: governed.data.attribution,
          wclaClause: CATEGORY_WCLA_CLAUSES[s.category],
        }));
        if (governed.data.truncated) {
          return {
            sites,
            attestation: Object.freeze({
              layer: 'overpassSensitiveSites',
              attested: false,
              status: 'UNKNOWN_COVERAGE',
              provenance: 'SERVER_VERIFIED_SPATIAL',
              source: `${governed.data.attribution} (${governed.data.mirrorUsed})`,
              reason: `Overpass sensitive-site query exceeded the ${OVERPASS_MAX_ELEMENTS}-element cap; complete ${radiusMeters}m coverage cannot be attested`,
            }),
          };
        }
        return {
          sites,
          attestation: Object.freeze({
            layer: 'overpassSensitiveSites',
            attested: true,
            status: 'ATTESTED',
            provenance: 'SERVER_VERIFIED_SPATIAL',
            source: `${governed.data.attribution} (${governed.data.mirrorUsed})`,
          }),
        };
      } catch (err) {
        const status: LayerAttestationStatus = isTimeoutError(err) ? 'TIMED_OUT' : 'ERROR';
        const detail = err instanceof Error ? err.message : String(err);
        return {
          sites: [],
          attestation: Object.freeze({
            layer: 'overpassSensitiveSites',
            attested: false,
            status,
            provenance: 'SERVER_VERIFIED_SPATIAL',
            source: osmProvider.defaultAttribution,
            reason:
              status === 'TIMED_OUT'
                ? `Overpass sensitive-site mirrors exceeded ${timeoutMs}ms timeout`
                : detail,
          }),
        };
      }
    })(),
  ]);

  const layers: LiquorLayerAttestations = Object.freeze({
    schools: schoolsResult.attestation,
    health: healthResult.attestation,
    suburbWards: wardResult.attestation,
    overpassSensitiveSites: osmResult.attestation,
  });

  const combinedSites = [
    ...schoolsResult.sites,
    ...healthResult.sites,
    ...osmResult.sites,
  ].sort((a, b) => a.distanceMeters - b.distanceMeters);

  const summaryCounts = Object.freeze({
    total: combinedSites.length,
    schools: combinedSites.filter((s) => s.category === 'school').length,
    healthFacilities: combinedSites.filter((s) => s.category === 'health_facility').length,
    placesOfWorship: combinedSites.filter((s) => s.category === 'place_of_worship').length,
    agedCare: combinedSites.filter((s) => s.category === 'aged_care').length,
    rehabilitationCentres: combinedSites.filter((s) => s.category === 'rehabilitation_centre').length,
  });

  const { completenessStatus, clearApprovalBlocked, blockedReason } =
    computeLayerCompleteness(layers);

  return Object.freeze({
    coordinates: Object.freeze([lon, lat] as [number, number]),
    radiusMeters,
    completenessStatus,
    clearApprovalBlocked,
    blockedReason,
    sites: Object.freeze(combinedSites),
    wardBoundary: wardResult.wardBoundary,
    layers,
    summaryCounts,
    screenedAt,
  });
}
