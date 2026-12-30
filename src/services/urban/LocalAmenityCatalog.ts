/**
 * ============================================================
 * FILE: src/services/urban/LocalAmenityCatalog.ts
 * PURPOSE:
 *   Spatially indexed local amenity catalog for Cape Town 15-minute
 *   accessibility scoring. Combines OpenStreetMap transit classifications
 *   (via OsmTransportProvider) with City of Cape Town municipal social
 *   facilities so scorecards resolve amenities locally in sub-millisecond
 *   time without live Overpass throttling.
 *
 * RESPONSIBILITIES:
 *   - Maintain a grid-indexed in-memory catalog of AccessibilityAmenity points
 *   - Map OsmTransportProvider transit tags and municipal social facilities
 *     into canonical AmenityCategory buckets
 *   - Query amenities by EPSG:4326 bounding box or GeoJSON Polygon contour
 *   - Support scheduled refresh from municipal datasets and OSM snapshots
 *   - Enforce EPSG:4326 and Null Island validation on all indexed points
 *
 * ARCHITECTURE ROLE:
 *   Local indexed amenity store consumed by AccessibilityScorecardService
 *   whenever a caller omits explicit amenity points.
 *
 * KEY ELEMENTS:
 *   - LocalAmenityCatalog
 *   - LocalAmenityCatalogSnapshot
 *   - mapMunicipalFacilityCategory
 *   - mapOsmElementToAmenity
 *
 * DEPENDENCIES:
 *   - @/services/geospatialProviders/OsmTransportProvider (classifyTransitOsmTags)
 *   - @/services/planning/DatasetAdapterService (DatasetAdapterService)
 *   - @/types/accessibilityScorecard (AccessibilityAmenity, AmenityCategory)
 *   - @/types/spatial (isValidWgs84Coord, nullIslandGuard)
 *
 * DATA FLOW:
 *   Input: municipal social/transit datasets + OSM transit records or JSON snapshot.
 *   Output: bounded list of AccessibilityAmenity points intersecting a contour bbox.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-29 for self-hosted Cape Town pedestrian routing engine.
 *
 * AI AGENT NOTES:
 *   - Keep this module isomorphic (no node:fs imports) so browser bundles can
 *     safely import AccessibilityScorecardService without Node polyfills.
 *   - Reject Null Island [0,0] and non-EPSG:4326 coordinates before indexing.
 * ============================================================
 */

import { classifyTransitOsmTags, type OsmTransportProvider } from '../geospatialProviders/OsmTransportProvider';
import { DatasetAdapterService, type NormalizedPlanningFeature } from '../planning/DatasetAdapterService';
import { isValidWgs84Coord, nullIslandGuard, type Wgs84Coord } from '../../types/spatial';
import type { AccessibilityAmenity, AmenityCategory } from '../../types/accessibilityScorecard';

const GRID_CELL_DEG = 0.02; // ~2.2 km grid buckets around Cape Town
const DEFAULT_CATALOG_VERSION = 'COCT_AMENITIES_2026_Q4';

export interface OsmAmenityElement {
  id: number | string;
  lon: number;
  lat: number;
  tags?: Record<string, string | undefined>;
}

export interface LocalAmenityCatalogSnapshot {
  version: string;
  refreshedAt: string;
  sourceAttribution: string;
  amenities: AccessibilityAmenity[];
}

export interface LocalAmenityCatalogOptions {
  snapshot?: LocalAmenityCatalogSnapshot;
  transportProvider?: OsmTransportProvider;
}

export interface AmenityBbox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface UniversityCampusAnchor {
  id: string;
  institution: 'UCT' | 'CPUT' | 'UWC' | 'Stellenbosch University';
  campusName: string;
  municipality: 'City of Cape Town' | 'Stellenbosch';
  coordinates: Wgs84Coord;
}

/**
 * Verified EPSG:4326 [longitude, latitude] campus anchor points for major
 * Western Cape tertiary institutions (UCT, CPUT, UWC, Stellenbosch University).
 */
export const WESTERN_CAPE_UNIVERSITY_CAMPUSES: readonly UniversityCampusAnchor[] = Object.freeze([
  {
    id: 'campus_uct_upper',
    institution: 'UCT',
    campusName: 'UCT Upper Campus (Rondebosch)',
    municipality: 'City of Cape Town',
    coordinates: [18.4612, -33.9577] as Wgs84Coord,
  },
  {
    id: 'campus_uct_middle',
    institution: 'UCT',
    campusName: 'UCT Middle Campus (Rondebosch)',
    municipality: 'City of Cape Town',
    coordinates: [18.4675, -33.9585] as Wgs84Coord,
  },
  {
    id: 'campus_uct_health_sciences',
    institution: 'UCT',
    campusName: 'UCT Health Sciences Campus (Observatory)',
    municipality: 'City of Cape Town',
    coordinates: [18.4651, -33.9416] as Wgs84Coord,
  },
  {
    id: 'campus_cput_district_six',
    institution: 'CPUT',
    campusName: 'CPUT District Six Campus (Cape Town)',
    municipality: 'City of Cape Town',
    coordinates: [18.4310, -33.9321] as Wgs84Coord,
  },
  {
    id: 'campus_cput_bellville',
    institution: 'CPUT',
    campusName: 'CPUT Bellville Campus',
    municipality: 'City of Cape Town',
    coordinates: [18.6406, -33.9324] as Wgs84Coord,
  },
  {
    id: 'campus_cput_mowbray',
    institution: 'CPUT',
    campusName: 'CPUT Mowbray Campus',
    municipality: 'City of Cape Town',
    coordinates: [18.4728, -33.9453] as Wgs84Coord,
  },
  {
    id: 'campus_uwc_main',
    institution: 'UWC',
    campusName: 'UWC Main Campus (Bellville)',
    municipality: 'City of Cape Town',
    coordinates: [18.6280, -33.9333] as Wgs84Coord,
  },
  {
    id: 'campus_su_main',
    institution: 'Stellenbosch University',
    campusName: 'Stellenbosch University Main Campus',
    municipality: 'Stellenbosch',
    coordinates: [18.8644, -33.9328] as Wgs84Coord,
  },
  {
    id: 'campus_su_tygerberg',
    institution: 'Stellenbosch University',
    campusName: 'Stellenbosch University Tygerberg Campus',
    municipality: 'City of Cape Town',
    coordinates: [18.6105, -33.9114] as Wgs84Coord,
  },
]);

export function getWesternCapeCampusAmenities(): AccessibilityAmenity[] {
  const amenities: AccessibilityAmenity[] = [];
  for (const campus of WESTERN_CAPE_UNIVERSITY_CAMPUSES) {
    if (!isSafeWgs84(campus.coordinates)) continue;
    amenities.push({
      id: campus.id,
      category: 'universityCampuses',
      geometry: {
        type: 'Feature',
        properties: {
          name: campus.campusName,
          institution: campus.institution,
          municipality: campus.municipality,
          source: 'verified-campus-anchors',
        },
        geometry: {
          type: 'Point',
          coordinates: [campus.coordinates[0], campus.coordinates[1]],
        },
      },
      properties: {
        name: campus.campusName,
        institution: campus.institution,
        municipality: campus.municipality,
        source: 'verified-campus-anchors',
      },
    });
  }
  return amenities;
}

export function mapMunicipalFacilityCategory(
  rawCategory: unknown,
  datasetId: string,
  properties?: Record<string, unknown>
): AmenityCategory | null {
  const normalized = typeof rawCategory === 'string' ? rawCategory.toLowerCase().trim() : '';

  if (datasetId === 'coct_public_transit') {
    const mode = typeof properties?.mode === 'string' ? properties.mode.toLowerCase().trim() : '';
    if (mode === 'rail' || mode === 'train') return 'railStations';
    if (mode === 'bus' || mode === 'myciti') return 'mycitiBusStops';
    return 'mycitiBusStops';
  }

  switch (normalized) {
    case 'school':
    case 'early_childhood':
      return 'schools';
    case 'university':
    case 'university_campus':
    case 'tertiary':
    case 'college':
      return 'universityCampuses';
    case 'clinic':
    case 'hospital':
      return 'healthcare';
    case 'food_grocery':
    case 'grocery':
    case 'retail':
      return 'groceryRetail';
    case 'park_open_space':
    case 'sports_facility':
    case 'park':
      return 'publicParks';
    case 'public_transport_stop':
      return 'mycitiBusStops';
    default:
      return null;
  }
}

export function mapOsmElementToAmenity(element: OsmAmenityElement): AccessibilityAmenity | null {
  if (!element || !Number.isFinite(element.lon) || !Number.isFinite(element.lat)) {
    return null;
  }
  const coords: Wgs84Coord = [element.lon, element.lat];
  if (!isSafeWgs84(coords)) return null;

  const transitKind = classifyTransitOsmTags(element.tags);
  let category: AmenityCategory | null = null;
  if (transitKind === 'train_station') {
    category = 'railStations';
  } else if (transitKind === 'bus_stop') {
    category = 'mycitiBusStops';
  } else if (element.tags) {
    const amenityTag = element.tags.amenity?.toLowerCase();
    const shopTag = element.tags.shop?.toLowerCase();
    const leisureTag = element.tags.leisure?.toLowerCase();
    if (amenityTag === 'school' || amenityTag === 'kindergarten') {
      category = 'schools';
    } else if (amenityTag === 'university' || amenityTag === 'college') {
      category = 'universityCampuses';
    } else if (amenityTag === 'clinic' || amenityTag === 'hospital' || amenityTag === 'doctors') {
      category = 'healthcare';
    } else if (shopTag === 'supermarket' || shopTag === 'convenience' || shopTag === 'greengrocer') {
      category = 'groceryRetail';
    } else if (leisureTag === 'park' || leisureTag === 'garden' || leisureTag === 'playground') {
      category = 'publicParks';
    }
  }

  if (!category) return null;

  return {
    id: `osm_${String(element.id)}`,
    category,
    geometry: {
      type: 'Feature',
      properties: {
        name: element.tags?.name ?? 'OpenStreetMap Amenity',
        source: 'osm',
        transitKind: transitKind ?? null
      },
      geometry: {
        type: 'Point',
        coordinates: coords
      }
    },
    properties: {
      name: element.tags?.name ?? 'OpenStreetMap Amenity',
      source: 'osm',
      transitKind: transitKind ?? null
    }
  };
}

function isSafeWgs84(coord: Wgs84Coord): boolean {
  if (!isValidWgs84Coord(coord)) return false;
  try {
    nullIslandGuard(coord);
    return true;
  } catch {
    return false;
  }
}

function cellKey(lng: number, lat: number): string {
  const gx = Math.floor(lng / GRID_CELL_DEG);
  const gy = Math.floor(lat / GRID_CELL_DEG);
  return `${gx}:${gy}`;
}

function extractPointCoords(feature: NormalizedPlanningFeature): Wgs84Coord | null {
  if (feature.geometryType !== 'Point' || !Array.isArray(feature.coordinates)) {
    return null;
  }
  const lng = Number(feature.coordinates[0]);
  const lat = Number(feature.coordinates[1]);
  const coords: Wgs84Coord = [lng, lat];
  return isSafeWgs84(coords) ? coords : null;
}

function computePolygonBbox(contour: GeoJSON.Feature<GeoJSON.Polygon>): AmenityBbox | null {
  const rings = contour.geometry?.coordinates;
  if (!Array.isArray(rings) || rings.length === 0) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  for (const ring of rings) {
    if (!Array.isArray(ring)) continue;
    for (const pos of ring) {
      if (!Array.isArray(pos) || pos.length < 2) continue;
      const lng = pos[0];
      const lat = pos[1];
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }

  if (!Number.isFinite(minLng) || !Number.isFinite(maxLng)) return null;
  return { minLng, minLat, maxLng, maxLat };
}

export class LocalAmenityCatalog {
  private readonly grid = new Map<string, AccessibilityAmenity[]>();
  private readonly byId = new Map<string, AccessibilityAmenity>();
  private readonly transportProvider?: OsmTransportProvider;
  private version: string = DEFAULT_CATALOG_VERSION;
  private refreshedAt: string = new Date(0).toISOString();
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  public constructor(options: LocalAmenityCatalogOptions = {}) {
    this.transportProvider = options.transportProvider;
    if (options.snapshot) {
      this.loadSnapshot(options.snapshot);
    }
  }

  public getVersion(): string {
    return this.version;
  }

  public getRefreshedAt(): string {
    return this.refreshedAt;
  }

  public getSize(): number {
    return this.byId.size;
  }

  public loadSnapshot(snapshot: LocalAmenityCatalogSnapshot): void {
    this.grid.clear();
    this.byId.clear();
    this.version = snapshot.version || DEFAULT_CATALOG_VERSION;
    this.refreshedAt = snapshot.refreshedAt || new Date().toISOString();
    for (const amenity of snapshot.amenities) {
      this.indexAmenity(amenity);
    }
    this.initialized = true;
  }

  public async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = this.refresh()
        .then(() => undefined)
        .catch((err) => {
          this.initPromise = null;
          throw err;
        });
    }
    return this.initPromise;
  }

  /**
   * Rebuilds the local spatial index from registered municipal social
   * facilities, municipal public transit nodes, and optional OSM elements
   * classified via OsmTransportProvider's rules.
   */
  public async refresh(options?: {
    osmElements?: readonly OsmAmenityElement[];
    version?: string;
  }): Promise<LocalAmenityCatalogSnapshot> {
    const [socialFeatures, transitFeatures] = await Promise.all([
      DatasetAdapterService.queryFeatures('coct_social_facilities', undefined, 200),
      DatasetAdapterService.queryFeatures('coct_public_transit', undefined, 200)
    ]);

    const nextAmenities: AccessibilityAmenity[] = [];
    for (const feature of [...socialFeatures, ...transitFeatures]) {
      const coords = extractPointCoords(feature);
      if (!coords) continue;
      const category = mapMunicipalFacilityCategory(
        feature.properties?.category,
        feature.datasetId,
        feature.properties
      );
      if (!category) continue;
      nextAmenities.push({
        id: feature.id,
        category,
        geometry: {
          type: 'Feature',
          properties: {
            ...feature.properties,
            datasetId: feature.datasetId,
            datasetVersion: feature.datasetVersion
          },
          geometry: {
            type: 'Point',
            coordinates: coords
          }
        },
        properties: {
          ...feature.properties,
          datasetId: feature.datasetId,
          datasetVersion: feature.datasetVersion
        }
      });
    }

    if (options?.osmElements) {
      for (const el of options.osmElements) {
        const mapped = mapOsmElementToAmenity(el);
        if (mapped) nextAmenities.push(mapped);
      }
    }

    // Seed verified Western Cape university campus anchors (UCT, CPUT, UWC, Stellenbosch).
    nextAmenities.push(...getWesternCapeCampusAmenities());

    const snapshot: LocalAmenityCatalogSnapshot = {
      version: options?.version ?? this.version ?? DEFAULT_CATALOG_VERSION,
      refreshedAt: new Date().toISOString(),
      sourceAttribution: this.transportProvider?.defaultAttribution
        ? `${this.transportProvider.defaultAttribution}; City of Cape Town Open Data`
        : '© OpenStreetMap contributors (ODbL 1.0); City of Cape Town Open Data',
      amenities: nextAmenities
    };

    this.loadSnapshot(snapshot);
    return snapshot;
  }

  public async queryByBbox(bbox: AmenityBbox): Promise<AccessibilityAmenity[]> {
    await this.ensureInitialized();
    const minGx = Math.floor(bbox.minLng / GRID_CELL_DEG);
    const maxGx = Math.floor(bbox.maxLng / GRID_CELL_DEG);
    const minGy = Math.floor(bbox.minLat / GRID_CELL_DEG);
    const maxGy = Math.floor(bbox.maxLat / GRID_CELL_DEG);

    const results: AccessibilityAmenity[] = [];
    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gy = minGy; gy <= maxGy; gy++) {
        const bucket = this.grid.get(`${gx}:${gy}`);
        if (!bucket) continue;
        for (const amenity of bucket) {
          const [lng, lat] = amenity.geometry.geometry.coordinates;
          if (
            lng >= bbox.minLng &&
            lng <= bbox.maxLng &&
            lat >= bbox.minLat &&
            lat <= bbox.maxLat
          ) {
            results.push(amenity);
          }
        }
      }
    }
    return results;
  }

  public async queryByContour(
    contour: GeoJSON.Feature<GeoJSON.Polygon>
  ): Promise<AccessibilityAmenity[]> {
    const bbox = computePolygonBbox(contour);
    if (!bbox) return [];
    return this.queryByBbox(bbox);
  }

  public getAllAmenities(): AccessibilityAmenity[] {
    return Array.from(this.byId.values());
  }

  private indexAmenity(amenity: AccessibilityAmenity): void {
    if (
      !amenity ||
      typeof amenity.id !== 'string' ||
      amenity.geometry?.type !== 'Feature' ||
      amenity.geometry.geometry?.type !== 'Point'
    ) {
      return;
    }
    const coords = amenity.geometry.geometry.coordinates as Wgs84Coord;
    if (!isSafeWgs84(coords)) return;
    if (this.byId.has(amenity.id)) return;

    this.byId.set(amenity.id, amenity);
    const key = cellKey(coords[0], coords[1]);
    const bucket = this.grid.get(key);
    if (bucket) {
      bucket.push(amenity);
    } else {
      this.grid.set(key, [amenity]);
    }
  }
}
