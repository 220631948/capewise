/**
 * ============================================================
 * FILE: src/services/urban/CachedAccessibilityScorecardService.ts
 * PURPOSE:
 *   Bounded LRU + TTL caching and in-flight coalescing facade around
 *   AccessibilityScorecardService so all backend accessibility consumers
 *   share one upstream Valhalla contour query per parcel/coordinate.
 *
 * RESPONSIBILITIES:
 *   - Cache only `status === 'available'` scorecards keyed by normalized
 *     `parcelSg26`, rounded `[lng, lat]`, and `networkVersion`
 *   - Separate contour caching (`rounded [lng, lat]` + `networkVersion`) from
 *     caller-supplied `amenities` overrides (e.g. property enrichment) so
 *     custom amenity counts are preserved while still sharing Valhalla queries
 *   - Coalesce concurrent in-flight requests for the same scorecard or contour key
 *   - Never cache `unavailable` or `timeout` results so transient outages
 *     recover immediately on retry
 *   - Enforce bounded LRU capacity and TTL expiration to prevent heap growth
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side accessibility facade constructed once in server.ts and
 *   injected into property enrichment, accessibility scorecard, planning
 *   workspace, parcel potential, and planning accessibility endpoints.
 *
 * KEY ELEMENTS:
 *   - CachedAccessibilityScorecardService
 *   - CachedAccessibilityScorecardOptions
 *   - buildAccessibilityScorecardCacheKey
 *   - buildAccessibilityContourCacheKey
 *
 * DEPENDENCIES:
 *   - ./AccessibilityScorecardService
 *   - ./ValhallaNetworkProvider (DEFAULT_WESTERN_CAPE_NETWORK_VERSION)
 *   - ../spatial-validation.service (ValidationError)
 *   - ../../types/accessibilityScorecard
 *   - ../../types/spatial
 *
 * DATA FLOW:
 *   Input: parcelSg26, EPSG:4326 [lng, lat] origin, optional custom amenities.
 *   Output: Cached, coalesced, or freshly computed AccessibilityScorecard.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-30 to unify all backend accessibility consumers behind
 *     one bounded LRU/TTL cache with in-flight request deduplication.
 *
 * AI AGENT NOTES:
 *   - Never cache `status === 'unavailable'` or `status === 'timeout'` results.
 *   - Always validate origin and parcelSg26 before touching cache or in-flight maps.
 * ============================================================
 */

import {
  AccessibilityScorecardService,
  type AccessibilityScorecardRunner,
  validateOrigin
} from './AccessibilityScorecardService';
import { DEFAULT_WESTERN_CAPE_NETWORK_VERSION } from './ValhallaNetworkProvider';
import { ValidationError } from '../spatial-validation.service';
import type {
  AccessibilityAmenity,
  AccessibilityScorecard,
  NetworkContourSet
} from '../../types/accessibilityScorecard';
import type { Wgs84Coord } from '../../types/spatial';

export const DEFAULT_ACCESSIBILITY_CACHE_MAX_ENTRIES = 500;
export const DEFAULT_ACCESSIBILITY_CACHE_TTL_MS = 5 * 60 * 1000;
const COORD_PRECISION_DECIMALS = 5;

export interface CachedAccessibilityScorecardOptions {
  maxEntries?: number;
  ttlMs?: number;
  networkVersion?: string;
  now?: () => number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export function normalizeParcelSg26(parcelSg26: string): string {
  return parcelSg26.trim().toUpperCase();
}

export function roundOriginCoordinate(origin: Wgs84Coord): string {
  return `${origin[0].toFixed(COORD_PRECISION_DECIMALS)},${origin[1].toFixed(COORD_PRECISION_DECIMALS)}`;
}

export function buildAccessibilityContourCacheKey(
  origin: Wgs84Coord,
  networkVersion: string
): string {
  return `${roundOriginCoordinate(origin)}|${networkVersion.trim()}`;
}

export function buildAccessibilityScorecardCacheKey(
  parcelSg26: string,
  origin: Wgs84Coord,
  networkVersion: string
): string {
  return `${normalizeParcelSg26(parcelSg26)}|${roundOriginCoordinate(origin)}|${networkVersion.trim()}`;
}

class BoundedLruTtlCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  public constructor(maxEntries: number, ttlMs: number, now: () => number) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.ttlMs = Math.max(1, Math.floor(ttlMs));
    this.now = now;
  }

  public get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    // Promote to most-recently-used
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  public set(key: string, value: T): void {
    const expiresAt = this.now() + this.ttlMs;
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, { value, expiresAt });
  }

  public clear(): void {
    this.entries.clear();
  }

  public get size(): number {
    return this.entries.size;
  }
}

export class CachedAccessibilityScorecardService implements AccessibilityScorecardRunner {
  private readonly scorecardCache: BoundedLruTtlCache<AccessibilityScorecard>;
  private readonly contourCache: BoundedLruTtlCache<NetworkContourSet>;
  private readonly inFlightScorecards = new Map<string, Promise<AccessibilityScorecard>>();
  private readonly inFlightContours = new Map<string, Promise<AccessibilityScorecard>>();
  private readonly networkVersion: string;

  public constructor(
    private readonly service: AccessibilityScorecardService,
    options: CachedAccessibilityScorecardOptions = {}
  ) {
    const maxEntries =
      typeof options.maxEntries === 'number' && Number.isFinite(options.maxEntries) && options.maxEntries > 0
        ? options.maxEntries
        : DEFAULT_ACCESSIBILITY_CACHE_MAX_ENTRIES;
    const ttlMs =
      typeof options.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
        ? options.ttlMs
        : DEFAULT_ACCESSIBILITY_CACHE_TTL_MS;
    const now = options.now ?? (() => Date.now());
    this.networkVersion =
      options.networkVersion?.trim() ||
      service.getNetworkVersion() ||
      DEFAULT_WESTERN_CAPE_NETWORK_VERSION;

    this.scorecardCache = new BoundedLruTtlCache<AccessibilityScorecard>(maxEntries, ttlMs, now);
    this.contourCache = new BoundedLruTtlCache<NetworkContourSet>(maxEntries, ttlMs, now);
  }

  public getNetworkVersion(): string {
    return this.networkVersion;
  }

  public clear(): void {
    this.scorecardCache.clear();
    this.contourCache.clear();
  }

  public getCacheStats(): { scorecardEntries: number; contourEntries: number } {
    return {
      scorecardEntries: this.scorecardCache.size,
      contourEntries: this.contourCache.size
    };
  }

  public async computeScorecard(
    parcelSg26: string,
    origin: Wgs84Coord,
    amenities?: readonly AccessibilityAmenity[]
  ): Promise<AccessibilityScorecard> {
    validateOrigin(origin);
    if (!parcelSg26 || typeof parcelSg26 !== 'string' || parcelSg26.trim().length === 0) {
      throw new ValidationError('parcelSg26 is required.', 'invalid-parcel');
    }

    const contourKey = buildAccessibilityContourCacheKey(origin, this.networkVersion);

    // Caller-supplied amenities (e.g. property enrichment mappedAmenities) must
    // preserve their own amenity counts while still reusing cached/in-flight contours.
    if (amenities !== undefined) {
      return this.computeWithCustomAmenities(parcelSg26, origin, contourKey, amenities);
    }

    const scorecardKey = buildAccessibilityScorecardCacheKey(
      parcelSg26,
      origin,
      this.networkVersion
    );

    const cachedScorecard = this.scorecardCache.get(scorecardKey);
    if (cachedScorecard) {
      // Keep contour cache LRU recency aligned with scorecard hits
      this.contourCache.get(contourKey);
      return { ...cachedScorecard, parcelSg26 };
    }

    const existingScorecardFlight = this.inFlightScorecards.get(scorecardKey);
    if (existingScorecardFlight) {
      const shared = await existingScorecardFlight;
      return { ...shared, parcelSg26 };
    }

    const flight = this.computeDefaultCatalogScorecard(parcelSg26, origin, scorecardKey, contourKey);
    this.inFlightScorecards.set(scorecardKey, flight);
    try {
      return await flight;
    } finally {
      if (this.inFlightScorecards.get(scorecardKey) === flight) {
        this.inFlightScorecards.delete(scorecardKey);
      }
    }
  }

  private async computeDefaultCatalogScorecard(
    parcelSg26: string,
    origin: Wgs84Coord,
    scorecardKey: string,
    contourKey: string
  ): Promise<AccessibilityScorecard> {
    // Reuse cached contours if available for this coordinate + network version
    const cachedContours = this.contourCache.get(contourKey);
    if (cachedContours) {
      const scorecard = await this.service.scoreFromContours(parcelSg26, cachedContours);
      if (scorecard.status === 'available') {
        this.scorecardCache.set(scorecardKey, scorecard);
      }
      return scorecard;
    }

    // Coalesce with any concurrent contour query (including custom-amenity callers)
    const existingContourFlight = this.inFlightContours.get(contourKey);
    if (existingContourFlight) {
      const shared = await existingContourFlight;
      if (shared.status !== 'available' || !shared.isochroneContours) {
        return { ...shared, parcelSg26 };
      }
      const scorecard = await this.service.scoreFromContours(parcelSg26, shared.isochroneContours);
      if (scorecard.status === 'available') {
        this.scorecardCache.set(scorecardKey, scorecard);
      }
      return scorecard;
    }

    const contourFlight = this.service.computeScorecard(parcelSg26, origin);
    this.inFlightContours.set(contourKey, contourFlight);
    try {
      const scorecard = await contourFlight;
      if (scorecard.status === 'available' && scorecard.isochroneContours) {
        this.contourCache.set(contourKey, scorecard.isochroneContours);
        this.scorecardCache.set(scorecardKey, scorecard);
      }
      return scorecard;
    } finally {
      if (this.inFlightContours.get(contourKey) === contourFlight) {
        this.inFlightContours.delete(contourKey);
      }
    }
  }

  private async computeWithCustomAmenities(
    parcelSg26: string,
    origin: Wgs84Coord,
    contourKey: string,
    amenities: readonly AccessibilityAmenity[]
  ): Promise<AccessibilityScorecard> {
    const cachedContours = this.contourCache.get(contourKey);
    if (cachedContours) {
      return this.service.scoreFromContours(parcelSg26, cachedContours, amenities);
    }

    const existingContourFlight = this.inFlightContours.get(contourKey);
    if (existingContourFlight) {
      const shared = await existingContourFlight;
      if (shared.status !== 'available' || !shared.isochroneContours) {
        return { ...shared, parcelSg26 };
      }
      return this.service.scoreFromContours(parcelSg26, shared.isochroneContours, amenities);
    }

    const contourFlight = this.service.computeScorecard(parcelSg26, origin, amenities);
    this.inFlightContours.set(contourKey, contourFlight);
    try {
      const scorecard = await contourFlight;
      if (scorecard.status === 'available' && scorecard.isochroneContours) {
        // Cache only the routed contours, never the custom-amenity scorecard under default keys
        this.contourCache.set(contourKey, scorecard.isochroneContours);
      }
      return scorecard;
    } finally {
      if (this.inFlightContours.get(contourKey) === contourFlight) {
        this.inFlightContours.delete(contourKey);
      }
    }
  }
}
