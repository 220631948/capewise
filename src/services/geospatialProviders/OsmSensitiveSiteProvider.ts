/**
 * ============================================================
 * FILE: src/services/geospatialProviders/OsmSensitiveSiteProvider.ts
 * PURPOSE:
 *   Bounded multi-mirror Overpass QL geospatial provider for Western Cape
 *   Liquor Act (WCLA) Section 34(1)(e) and Western Cape Liquor Regulations 2011
 *   sensitive-institution proximity screening (places of worship, aged-care
 *   facilities, and drug/alcohol rehabilitation centres).
 *
 * RESPONSIBILITIES:
 *   - Execute bounded Overpass QL radius queries (around:<radius>,<lat>,<lon>)
 *     across resilient public Overpass mirrors with per-request AbortSignal timeout
 *   - Cache responses via DataGovernor (15-min TTL, 2-hr stale-while-revalidate)
 *   - Strictly preserve EPSG:4326 [lng, lat] coordinate ordering and reject
 *     Null Island [0, 0] or out-of-bounds coordinates
 *   - Classify OSM elements into WCLA sensitive-site categories and compute
 *     exact Haversine distances in meters
 *   - Fail loudly when all mirrors fail or time out (never emit synthetic fallbacks)
 *
 * ARCHITECTURE ROLE:
 *   Geospatial provider in src/services/geospatialProviders/ mirroring
 *   OsmTransportProvider.ts and consumed by LiquorSensitiveSiteScreener.ts.
 *
 * KEY ELEMENTS:
 *   - OsmSensitiveSiteCategory, OsmSensitiveSiteRecord, OsmSensitiveSiteQueryResult
 *   - classifySensitiveSiteOsmTags()
 *   - OsmSensitiveSiteProvider
 *
 * DEPENDENCIES:
 *   - ../DataGovernor (dataGovernor)
 *   - ../../utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../../utils/haversine (haversineMeters)
 *
 * DATA FLOW:
 *   Input:  EPSG:4326 [lng, lat] coordinates and radiusMeters (default 500m)
 *   Output: Governed OsmSensitiveSiteQueryResult or thrown mirror error
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation following OsmTransportProvider.ts pattern.
 * ============================================================
 */

import { dataGovernor, type GovernedResponse } from '../DataGovernor';
import {
  extractValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards';
import { haversineMeters } from '../../utils/haversine';

export type OsmSensitiveSiteCategory =
  | 'place_of_worship'
  | 'aged_care'
  | 'rehabilitation_centre';

export interface OsmSensitiveSiteRecord {
  readonly id: string;
  readonly name: string;
  readonly category: OsmSensitiveSiteCategory;
  readonly coordinates: readonly [number, number]; // EPSG:4326 [lng, lat]
  readonly distanceMeters: number;
  readonly osmTags?: Readonly<Record<string, string>>;
}

export interface OsmSensitiveSiteQueryResult {
  readonly radiusMeters: number;
  readonly sites: readonly OsmSensitiveSiteRecord[];
  readonly counts: {
    readonly placeOfWorship: number;
    readonly agedCare: number;
    readonly rehabilitationCentre: number;
  };
  readonly mirrorUsed: string;
  readonly retrievedAt: string;
  readonly attribution: string;
}

export interface OsmSensitiveSiteProviderOptions {
  mirrors?: readonly string[];
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export const DEFAULT_OVERPASS_MIRRORS: readonly string[] = Object.freeze([
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.openstreetmap.ru/api/interpreter',
]);

export const DEFAULT_OVERPASS_TIMEOUT_MS = 6_000;
export const OSM_SENSITIVE_SITE_ATTRIBUTION = '© OpenStreetMap contributors (Overpass API)';

/**
 * Classifies OSM element tags into WCLA Section 34(1)(e) sensitive-institution categories.
 * Returns null if the element does not match a place of worship, aged-care facility,
 * or drug/alcohol rehabilitation centre.
 */
export function classifySensitiveSiteOsmTags(
  tags?: Record<string, string> | null,
): OsmSensitiveSiteCategory | null {
  if (!tags || typeof tags !== 'object') return null;

  const amenity = (tags.amenity ?? '').toLowerCase();
  const socialFacility = (tags.social_facility ?? '').toLowerCase();
  const socialFacilityFor = (tags['social_facility:for'] ?? '').toLowerCase();
  const healthcare = (tags.healthcare ?? '').toLowerCase();
  const healthcareSpeciality = (tags['healthcare:speciality'] ?? '').toLowerCase();
  const building = (tags.building ?? '').toLowerCase();

  if (
    amenity === 'place_of_worship' ||
    building === 'church' ||
    building === 'mosque' ||
    building === 'synagogue' ||
    building === 'temple'
  ) {
    return 'place_of_worship';
  }

  if (
    healthcare === 'rehabilitation' ||
    healthcareSpeciality.includes('addiction') ||
    healthcareSpeciality.includes('rehabilitation') ||
    socialFacilityFor.includes('drug') ||
    socialFacilityFor.includes('alcohol') ||
    socialFacilityFor.includes('substance') ||
    socialFacilityFor.includes('addict')
  ) {
    return 'rehabilitation_centre';
  }

  if (
    amenity === 'nursing_home' ||
    socialFacility === 'nursing_home' ||
    socialFacility === 'assisted_living' ||
    socialFacilityFor.includes('senior') ||
    socialFacilityFor.includes('elderly') ||
    socialFacilityFor.includes('aged')
  ) {
    return 'aged_care';
  }

  return null;
}

export class OsmSensitiveSiteProvider {
  public readonly id = 'osm-sensitive-site-provider';
  public readonly name = 'OpenStreetMap WCLA Sensitive Sites (Overpass QL)';
  public readonly defaultAttribution = OSM_SENSITIVE_SITE_ATTRIBUTION;

  private readonly mirrors: readonly string[];
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options?: OsmSensitiveSiteProviderOptions) {
    this.mirrors =
      options?.mirrors && options.mirrors.length > 0
        ? [...options.mirrors]
        : DEFAULT_OVERPASS_MIRRORS;
    this.timeoutMs =
      options?.timeoutMs && options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_OVERPASS_TIMEOUT_MS;
    this.fetchFn = options?.fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  /**
   * Queries places of worship, aged-care facilities, and rehabilitation centres
   * within `radiusMeters` (default 500m) of an EPSG:4326 [lng, lat] point,
   * backed by DataGovernor caching.
   */
  public async getSensitiveSitesNearParcel(
    coords: readonly [number, number],
    radiusMeters: number = 500,
    options?: { bypassCache?: boolean },
  ): Promise<GovernedResponse<OsmSensitiveSiteQueryResult>> {
    const valid = extractValidLngLat(
      [coords[0], coords[1]],
      NULL_ISLAND_EPSILON_1E4,
    );
    if (!valid) {
      throw new Error(
        `Invalid EPSG:4326 coordinates [${String(coords[0])}, ${String(coords[1])}] — Null Island and out-of-bounds points are rejected.`,
      );
    }

    const [lon, lat] = valid;
    const boundedRadius = Math.min(Math.max(Math.round(radiusMeters), 50), 2000);
    const cacheKey = `wcla_sensitive_${dataGovernor.roundCoordinateGrid(lon, lat, 0.005)}_${boundedRadius}`;

    if (options?.bypassCache) {
      const started = Date.now();
      const data = await this.queryNearbySensitiveSites(lon, lat, boundedRadius);
      const now = Date.now();
      return {
        data,
        state: 'LIVE',
        retrievedAt: now,
        expiresAt: now + 15 * 60 * 1000,
        latencyMs: Math.max(0, now - started),
        fromCache: false,
        sourceAttribution: this.defaultAttribution,
      };
    }

    return dataGovernor.executeGovernedQuery<OsmSensitiveSiteQueryResult>(
      cacheKey,
      () => this.queryNearbySensitiveSites(lon, lat, boundedRadius),
      {
        ttlMs: 15 * 60 * 1000, // 15 minutes TTL
        staleWhileRevalidateMs: 2 * 60 * 60 * 1000, // 2 hours SWR
        maxRetries: 0, // Multi-mirror failover already runs inside queryNearbySensitiveSites within timeoutMs
        sourceAttribution: this.defaultAttribution,
      },
    );
  }

  private async queryNearbySensitiveSites(
    lon: number,
    lat: number,
    radiusMeters: number,
  ): Promise<OsmSensitiveSiteQueryResult> {
    const qlQuery = `
      [out:json][timeout:15];
      (
        nwr["amenity"="place_of_worship"](around:${radiusMeters},${lat},${lon});
        nwr["amenity"="nursing_home"](around:${radiusMeters},${lat},${lon});
        nwr["social_facility"="nursing_home"](around:${radiusMeters},${lat},${lon});
        nwr["social_facility"="assisted_living"](around:${radiusMeters},${lat},${lon});
        nwr["social_facility:for"~"senior|elderly|aged|drug|alcohol|substance",i](around:${radiusMeters},${lat},${lon});
        nwr["healthcare"="rehabilitation"](around:${radiusMeters},${lat},${lon});
      );
      out center 60;
    `.trim();

    const errors: string[] = [];
    const deadline = Date.now() + this.timeoutMs;

    for (let i = 0; i < this.mirrors.length; i += 1) {
      const mirror = this.mirrors[i];
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        errors.push(`${mirror}: skipped (overall ${this.timeoutMs}ms timeout budget exhausted)`);
        break;
      }

      const remainingMirrors = this.mirrors.length - i;
      const attemptTimeoutMs = Math.max(1, Math.ceil(remainingMs / remainingMirrors));
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort(
          new DOMException(
            `Overpass mirror timed out after ${attemptTimeoutMs}ms`,
            'TimeoutError',
          ),
        );
      }, attemptTimeoutMs);

      try {
        const res = await this.fetchFn(mirror, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'CapeWise-GIS/2.0',
          },
          body: `data=${encodeURIComponent(qlQuery)}`,
          signal: controller.signal,
        });

        if (!res.ok) {
          errors.push(`${mirror}: HTTP ${res.status}`);
          continue;
        }

        const data = (await res.json()) as { elements?: unknown };
        if (!Array.isArray(data?.elements)) {
          errors.push(`${mirror}: malformed Overpass response`);
          continue;
        }

        const seenIds = new Set<string>();
        const sites: OsmSensitiveSiteRecord[] = [];
        let placeOfWorship = 0;
        let agedCare = 0;
        let rehabilitationCentre = 0;

        for (const rawEl of data.elements) {
          const el = rawEl as {
            type?: string;
            id?: number | string;
            lat?: number;
            lon?: number;
            center?: { lat?: number; lon?: number };
            tags?: Record<string, string>;
          };
          const category = classifySensitiveSiteOsmTags(el?.tags);
          if (!category) continue;

          const elLon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
          const elLat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
          if (!Number.isFinite(elLon) || !Number.isFinite(elLat)) continue;

          const validEl = extractValidLngLat([elLon as number, elLat as number], NULL_ISLAND_EPSILON_1E4);
          if (!validEl) continue;

          const dist = Math.round(haversineMeters(lat, lon, validEl[1], validEl[0]));
          if (dist > radiusMeters + 25) continue;

          const recordId = `osm_${el.type ?? 'node'}_${String(el.id ?? sites.length)}`;
          if (seenIds.has(recordId)) continue;
          seenIds.add(recordId);

          const defaultName =
            category === 'place_of_worship'
              ? 'Place of Worship'
              : category === 'aged_care'
                ? 'Aged / Frail Care Facility'
                : 'Rehabilitation / Dependency Centre';

          const name = (el.tags?.name ?? '').trim() || defaultName;

          if (category === 'place_of_worship') placeOfWorship += 1;
          else if (category === 'aged_care') agedCare += 1;
          else rehabilitationCentre += 1;

          sites.push({
            id: recordId,
            name,
            category,
            coordinates: [validEl[0], validEl[1]],
            distanceMeters: dist,
            osmTags: el.tags,
          });
        }

        sites.sort((a, b) => a.distanceMeters - b.distanceMeters);

        return {
          radiusMeters,
          sites,
          counts: {
            placeOfWorship,
            agedCare,
            rehabilitationCentre,
          },
          mirrorUsed: mirror,
          retrievedAt: new Date().toISOString(),
          attribution: this.defaultAttribution,
        };
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        errors.push(`${mirror}: ${detail}`);
      } finally {
        clearTimeout(timeoutId);
      }
    }

    throw new Error(
      `Overpass sensitive-site query failed across all mirrors (${errors.join('; ')})`,
    );
  }
}
