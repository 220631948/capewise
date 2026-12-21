/**
 * ============================================================
 * FILE: src/services/osmQueryService.ts
 * PURPOSE:
 *   Resilient OpenStreetMap Overpass API client with multi-mirror
 *   failover, respectful rate-limit / 429 cooldown tracking, request
 *   deduplication, timeout handling, and ODbL attribution.
 *
 * RESPONSIBILITIES:
 *   - Query Overpass QL with automatic mirror rotation on genuine network outage.
 *   - Respect 429 / 504 responses by locking mirror into cooldown without bypassing rate limits.
 *   - Coalesce identical in-flight spatial requests to avoid duplicate network load.
 *   - Enforce AbortSignal cancellation and client timeouts (default 8000ms).
 *   - Adhere strictly to EPSG:4326 coordinate invariants and ODbL 1.0 licensing.
 *
 * ARCHITECTURE ROLE:
 *   Underlying client for OpenStreetMap transit, amenity, and road queries across CapeWise.
 * ============================================================
 */

export const OSM_ODBL_ATTRIBUTION = '© OpenStreetMap contributors (ODbL 1.0)';

export interface OsmMirror {
  url: string;
  cooldownUntil: number; // Unix timestamp ms
  failureCount: number;
}

export interface OsmQueryOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  bypassCache?: boolean;
}

export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
}

export interface OsmQueryResponse {
  version: number;
  generator: string;
  elements: OsmElement[];
  attribution: string;
}

export interface OsmAmenity {
  id: string;
  name: string;
  amenityType: string;
  coordinates: [number, number]; // [lon, lat]
  distanceMeters?: number;
  tags: Record<string, string>;
}

export class OsmQueryService {
  private static mirrors: OsmMirror[] = [
    { url: 'https://overpass-api.de/api/interpreter', cooldownUntil: 0, failureCount: 0 },
    { url: 'https://overpass.kumi.systems/api/interpreter', cooldownUntil: 0, failureCount: 0 },
    {
      url: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
      cooldownUntil: 0,
      failureCount: 0,
    },
  ];

  private static inFlightRequests = new Map<string, Promise<OsmQueryResponse>>();

  /**
   * Selects the next available healthy mirror not in cooldown.
   */
  private static getActiveMirror(): OsmMirror | null {
    const now = Date.now();
    for (const mirror of this.mirrors) {
      if (mirror.cooldownUntil <= now) {
        return mirror;
      }
    }
    return null;
  }

  /**
   * Executes an Overpass QL query with resilient mirror rotation and deduplication.
   */
  public static async queryOverpass(
    qlQuery: string,
    options: OsmQueryOptions = {}
  ): Promise<OsmQueryResponse> {
    const { timeoutMs = 8000, signal } = options;

    const cacheKey = qlQuery.trim();
    if (this.inFlightRequests.has(cacheKey)) {
      return this.inFlightRequests.get(cacheKey)!;
    }

    const promise = (async () => {
      let lastError: Error | null = null;

      for (let attempt = 0; attempt < this.mirrors.length; attempt++) {
        const mirror = this.getActiveMirror();
        if (!mirror) {
          throw new Error(
            'All Overpass API mirrors are currently in rate-limit cooldown. Please retry later.'
          );
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        // Chain caller's abort signal
        if (signal) {
          signal.addEventListener('abort', () => controller.abort(), { once: true });
        }

        try {
          const res = await fetch(mirror.url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': 'CapeWise-GIS-Engine/2.5 (OpenData Compliance)',
            },
            body: `data=${encodeURIComponent(qlQuery)}`,
            signal: controller.signal,
          });

          clearTimeout(timeoutId);

          if (res.status === 429) {
            // Respect Retry-After header or default 30s cooldown
            const retryAfterHeader = res.headers.get('Retry-After');
            const retrySeconds = retryAfterHeader ? parseInt(retryAfterHeader, 10) || 30 : 30;
            mirror.cooldownUntil = Date.now() + retrySeconds * 1000;
            mirror.failureCount++;
            continue;
          }

          if (!res.ok) {
            mirror.failureCount++;
            if (res.status >= 500) {
              mirror.cooldownUntil = Date.now() + 15000; // 15s server error backoff
            }
            continue;
          }

          const data = (await res.json()) as OsmQueryResponse;
          data.attribution = OSM_ODBL_ATTRIBUTION;
          mirror.failureCount = 0;
          return data;
        } catch (err: unknown) {
          clearTimeout(timeoutId);
          if (signal?.aborted) {
            throw new Error('Overpass query aborted by client signal.', { cause: err });
          }
          lastError = err instanceof Error ? err : new Error(String(err));
          mirror.failureCount++;
          mirror.cooldownUntil = Date.now() + 10000; // 10s network error cooldown
        }
      }

      throw lastError || new Error('Failed to query Overpass API across all available mirrors.');
    })();

    this.inFlightRequests.set(cacheKey, promise);

    try {
      return await promise;
    } finally {
      this.inFlightRequests.delete(cacheKey);
    }
  }

  /**
   * Queries nearby amenities within radius of coordinates.
   */
  public static async queryNearbyAmenities(
    center: [number, number], // [lon, lat]
    radiusMeters: number = 500,
    amenityTypes: string[] = [
      'bus_station',
      'railway_station',
      'taxi_rank',
      'school',
      'hospital',
      'clinic',
    ]
  ): Promise<OsmAmenity[]> {
    const [lon, lat] = center;
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('Null-Island coordinates rejected');
    }

    const typeFilter = amenityTypes
      .map((t) => `node["amenity"="${t}"](around:${radiusMeters},${lat},${lon});`)
      .join('\n');
    const ql = `[out:json][timeout:10];\n(\n${typeFilter}\n);\nout body 30;`;

    const response = await this.queryOverpass(ql);
    const results: OsmAmenity[] = [];

    for (const el of response.elements) {
      if (el.type === 'node' && el.lat && el.lon) {
        results.push({
          id: `osm-${el.id}`,
          name: el.tags?.name || el.tags?.amenity || 'Unnamed Amenity',
          amenityType: el.tags?.amenity || 'other',
          coordinates: [el.lon, el.lat],
          tags: el.tags || {},
        });
      }
    }

    return results;
  }
}
