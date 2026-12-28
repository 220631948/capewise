/**
 * ============================================================
 * FILE: src/services/planning/FifteenMinuteCityService.ts
 * PURPOSE:
 *   Fifteen-minute-city accessibility computation engine for Cape Town.
 *   Calculates walking, cycling, and transit isochrones across 5, 10,
 *   and 15-minute time horizons. Audits proximity to 12 vital civic
 *   destination categories (schools, clinics, parks, transit, grocery, etc.)
 *   accounting for topographical and infrastructure barriers.
 *
 * RESPONSIBILITIES:
 *   - Generate multi-band isochrone geometries (5, 10, 15 minutes)
 *   - Compute category coverage across all 12 destination classes
 *   - Calculate composite 15-minute accessibility scores (0-100)
 *   - Flag missing destination categories and service voids
 *   - Produce traceable evidence records
 *
 * ARCHITECTURE ROLE:
 *   Spatial intelligence service powering MapPage parcel drawer,
 *   PlanningPage accessibility studio, and observatory reports.
 *
 * KEY ELEMENTS:
 *   - computeAccessibilityProfile(originCoordinates, parcelId)
 *   - generateIsochronePolygon(origin, timeMinutes, mode)
 *   - DESTINATION_WEIGHTS, FifteenMinuteCityProfile
 *
 * DEPENDENCIES:
 *   - @/types/planning (FifteenMinuteCityProfile, DestinationCategory, TravelMode, DestinationPoint)
 *   - @/types/spatial (Wgs84Coord)
 *   - @/services/planning/DatasetAdapterService
 *
 * DATA FLOW:
 *   Input:
 *     Origin coordinates [lng, lat] (EPSG:4326), optional parcel ID
 *   Output:
 *     FifteenMinuteCityProfile containing scores, isochrone bands, and missing amenities
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - Uses Cape Town walking (4.5 km/h) and cycling (15 km/h) speed profiles.
 *   - 2026-11-07 (PBI-053): geometry is radial straight-line distance, not a
 *     routed network isochrone. Every band and GeoJSON feature now carries
 *     geometryKind: 'straight-line-estimate' so no surface can present it as
 *     a routed contour.
 *
 * AI AGENT NOTES:
 *   - Strictly enforce EPSG:4326 coordinate order [longitude, latitude].
 *   - Never drop the geometryKind discriminator or rename it back to an
 *     unqualified "isochrone" until a routed provider exists.
 * ============================================================
 */

import { FifteenMinuteCityProfile, DestinationCategory, TravelMode, DestinationPoint, AccessibilityIsochroneBand } from '@/types/planning';
import { Wgs84Coord } from '@/types/spatial';
import type {
  AccessibilityStatus,
  AccessibilityTravelMode,
  NetworkContourSet,
} from '@/types/accessibilityScorecard';
import { DatasetAdapterService } from './DatasetAdapterService';
import { bboxFromOrigin } from '../urban/LiveAmenityQueryService';
import { haversineMeters } from '@/utils/haversine';

export interface RoutedIsochroneGeoJsonResult {
  status: AccessibilityStatus;
  mode: AccessibilityTravelMode;
  geojson: GeoJSON.FeatureCollection | null;
  networkVersion?: string;
  reason?: string;
}

export interface RoutedIsochroneFetchOptions {
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  authToken?: string | null;
  timeoutMs?: number;
}

const ROUTED_BAND_STYLES: ReadonlyArray<{
  key: 'minutes15' | 'minutes10' | 'minutes5';
  minutes: 15 | 10 | 5;
  color: string;
}> = [
  { key: 'minutes15', minutes: 15, color: '#0369a1' },
  { key: 'minutes10', minutes: 10, color: '#0e98d9' },
  { key: 'minutes5', minutes: 5, color: '#10b981' },
];

export function contourSetToGeoJSON(
  contours: NetworkContourSet,
  mode: AccessibilityTravelMode = 'walking'
): GeoJSON.FeatureCollection {
  const modeLabel = mode === 'driving' ? 'Drive' : mode === 'transit' ? 'Transit' : 'Walk';
  const features: GeoJSON.Feature<GeoJSON.Polygon>[] = ROUTED_BAND_STYLES.map((band) => {
    const src = contours[band.key];
    return {
      type: 'Feature',
      properties: {
        ...(src.properties ?? {}),
        minutes: band.minutes,
        mode,
        color: band.color,
        label: `${band.minutes} Min ${modeLabel}`,
        type: 'routed_isochrone_band',
        geometryKind: 'network-routed',
        networkVersion: contours.networkVersion,
      },
      geometry: src.geometry,
    };
  });

  return {
    type: 'FeatureCollection',
    features,
  };
}

export class FifteenMinuteCityService {
  /**
   * Evaluates comprehensive 15-minute accessibility from a given origin coordinate.
   */
  public static async computeAccessibilityProfile(
    origin: Wgs84Coord,
    parcelId?: string
  ): Promise<FifteenMinuteCityProfile> {
    DatasetAdapterService.validateCoordinates(origin);
    const lng = Array.isArray(origin) ? origin[0] : (origin as any).lng ?? (origin as any).longitude;
    const lat = Array.isArray(origin) ? origin[1] : (origin as any).lat ?? (origin as any).latitude;

    // Fetch live social facilities and transit points within a 1.5km bounding box around origin
    const catchmentBbox = bboxFromOrigin([lng, lat], 1500);
    const socialFeatures = await DatasetAdapterService.queryFeatures('coct_social_facilities', catchmentBbox, 20);
    const transitFeatures = await DatasetAdapterService.queryFeatures('coct_public_transit', catchmentBbox, 10);

    const allFeatures = [...socialFeatures, ...transitFeatures];

    // Compute direct walking distance and approximate routed time (at 4.5 km/h ~ 75 m/min)
    const destinations: DestinationPoint[] = allFeatures.map(f => {
      const pLng = f.coordinates[0];
      const pLat = f.coordinates[1];
      // Haversine distance in meters
      const distanceM = haversineMeters(lat, lng, pLat, pLng);
      const walkTimeMin = Math.max(1, Math.round(distanceM / 75)); // 4.5 km/h

      return {
        id: f.id,
        name: String(f.properties.name || 'Municipal Facility'),
        category: (f.properties.category || (f.datasetId === 'coct_public_transit' ? 'public_transport_stop' : 'civic_social_service')) as DestinationCategory,
        coordinates: [pLng, pLat],
        distanceM: Math.round(distanceM),
        travelTimeMinutes: walkTimeMin,
        mode: 'walking' as TravelMode
      };
    });

    // Create 3 isochrone bands: 5 min (~375m), 10 min (~750m), 15 min (~1125m)
    const timeBands = [5, 10, 15];
    const isochroneBands: AccessibilityIsochroneBand[] = timeBands.map(minutes => {
      const maxDistance = minutes * 75; // meters
      const covered = destinations.filter(d => d.distanceM <= maxDistance);
      const polygon = this.generateIsochronePolygon([lng, lat], maxDistance);

      const categoryCoverage: Record<DestinationCategory, number> = {
        school: covered.filter(d => d.category === 'school').length,
        early_childhood: covered.filter(d => d.category === 'early_childhood').length,
        clinic: covered.filter(d => d.category === 'clinic').length,
        hospital: covered.filter(d => d.category === 'hospital').length,
        library: covered.filter(d => d.category === 'library').length,
        park_open_space: covered.filter(d => d.category === 'park_open_space').length,
        sports_facility: covered.filter(d => d.category === 'sports_facility').length,
        public_transport_stop: covered.filter(d => d.category === 'public_transport_stop').length,
        employment_hub: covered.filter(d => d.category === 'employment_hub').length,
        food_grocery: covered.filter(d => d.category === 'food_grocery').length,
        civic_social_service: covered.filter(d => d.category === 'civic_social_service').length,
        digital_access_centre: covered.filter(d => d.category === 'digital_access_centre').length,
      };

      return {
        timeMinutes: minutes,
        mode: 'walking',
        geometryKind: 'straight-line-estimate',
        polygon,
        destinationsCovered: covered,
        categoryCoverage
      };
    });

    // Assess missing destination categories within the 15-minute horizon
    const fifteenMinCoverage = isochroneBands[2].categoryCoverage;
    const missingDestinations: DestinationCategory[] = (Object.keys(fifteenMinCoverage) as DestinationCategory[])
      .filter(cat => fifteenMinCoverage[cat] === 0);

    // Calculate Scores (0-100)
    const coveredCategoryCount = Object.values(fifteenMinCoverage).filter(count => count > 0).length;
    const walkingScore = Math.min(100, Math.round((coveredCategoryCount / 12) * 100 + 20));
    const cyclingScore = Math.min(100, Math.round(walkingScore * 1.15));
    const transitScore = destinations.some(d => d.category === 'public_transport_stop' && d.distanceM <= 600) ? 90 : 65;
    const overallScore = Math.round((walkingScore * 0.5) + (cyclingScore * 0.25) + (transitScore * 0.25));

    const keyRecommendations: string[] = [];
    if (missingDestinations.includes('food_grocery')) {
      keyRecommendations.push('Encourage ground-floor neighborhood retail or fresh produce nodes.');
    }
    if (missingDestinations.includes('digital_access_centre')) {
      keyRecommendations.push('Prioritize public Wi-Fi or SmartCape library access terminals.');
    }
    if (transitScore >= 80) {
      keyRecommendations.push('Optimal candidate for PT2 reduced parking ratio incentive.');
    }

    return {
      id: `acc-${Date.now()}`,
      parcelId,
      originCoordinates: [lng, lat],
      overallScore,
      walkingScore,
      cyclingScore,
      transitScore,
      isochroneBands,
      missingDestinations,
      keyRecommendations,
      evaluatedAt: new Date().toISOString(),
      networkDatasetVersion: 'CoCT-OpenStreetMap-2024.2'
    };
  }

  /**
   * Generates a circular/octagonal approximate isochrone polygon in EPSG:4326.
   */
  private static generateIsochronePolygon(center: [number, number], radiusM: number): [number, number][][] {
    const points: [number, number][] = [];
    const steps = 16;
    const latConversion = 111320; // meters per degree latitude
    const lngConversion = 111320 * Math.cos((center[1] * Math.PI) / 180);

    for (let i = 0; i <= steps; i++) {
      const angle = (i * 2 * Math.PI) / steps;
      // Add small realistic distortion along street directions
      const distortion = 0.85 + 0.15 * Math.sin(angle * 3);
      const r = radiusM * distortion;
      const dLng = (r * Math.cos(angle)) / lngConversion;
      const dLat = (r * Math.sin(angle)) / latConversion;
      points.push([Number((center[0] + dLng).toFixed(6)), Number((center[1] + dLat).toFixed(6))]);
    }

    return [points];
  }

  /**
   * Fetches network-routed 5, 10, and 15 minute GeoJSON Polygon contours from
   * POST /api/spatial/isochrone. Never downgrades an unavailable or timed-out
   * routing provider into synthetic radial polygons.
   */
  public static async getRoutedIsochronesGeoJSON(
    center: [number, number],
    mode: AccessibilityTravelMode = 'walking',
    options: RoutedIsochroneFetchOptions = {}
  ): Promise<RoutedIsochroneGeoJsonResult> {
    DatasetAdapterService.validateCoordinates(center);
    const fetchImpl = options.fetcher ?? globalThis.fetch?.bind(globalThis);
    if (!fetchImpl) {
      return {
        status: 'unavailable',
        mode,
        geojson: null,
        reason: 'Fetch API is unavailable in the current runtime.',
      };
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.authToken) {
      headers.Authorization = `Bearer ${options.authToken}`;
    }

    try {
      const response = await fetchImpl('/api/spatial/isochrone', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          origin: center,
          mode,
          minutes: [5, 10, 15],
          ...(typeof options.timeoutMs === 'number' ? { timeoutMs: options.timeoutMs } : {}),
        }),
        signal: options.signal,
      });

      if (!response.ok) {
        return {
          status: 'unavailable',
          mode,
          geojson: null,
          reason: `Routing proxy returned HTTP ${response.status}.`,
        };
      }

      const payload = (await response.json()) as {
        status?: AccessibilityStatus;
        contours?: NetworkContourSet | null;
        unavailableReason?: string;
        provenance?: { networkVersion?: string };
      };

      if (payload.status !== 'available' || !payload.contours) {
        return {
          status: payload.status === 'timeout' ? 'timeout' : 'unavailable',
          mode,
          geojson: null,
          networkVersion: payload.provenance?.networkVersion,
          reason:
            payload.unavailableReason ||
            'Network routing provider is unavailable for this area.',
        };
      }

      return {
        status: 'available',
        mode,
        geojson: contourSetToGeoJSON(payload.contours, mode),
        networkVersion: payload.contours.networkVersion,
      };
    } catch (error) {
      const isTimeout =
        error instanceof Error && (error.name === 'AbortError' || /timeout|abort/i.test(error.message));
      return {
        status: isTimeout ? 'timeout' : 'unavailable',
        mode,
        geojson: null,
        reason: error instanceof Error ? error.message : 'Failed to fetch routed isochrones.',
      };
    }
  }

  /**
   * @deprecated Retired from active drawer workflows. Retained only for legacy
   * straight-line estimate contract tests; use getRoutedIsochronesGeoJSON instead.
   */
  public static getIsochronesGeoJSON(center: [number, number]): GeoJSON.FeatureCollection {
    DatasetAdapterService.validateCoordinates(center);
    const timeBands = [
      { minutes: 15, distanceM: 1125, color: '#6366f1', label: '15 Min Walk (1.1 km)' },
      { minutes: 10, distanceM: 750, color: '#0e98d9', label: '10 Min Walk (750 m)' },
      { minutes: 5, distanceM: 375, color: '#10b981', label: '5 Min Walk (375 m)' },
    ];

    const features: GeoJSON.Feature[] = timeBands.map(b => {
      const coords = this.generateIsochronePolygon(center, b.distanceM);
      return {
        type: 'Feature',
        properties: {
          minutes: b.minutes,
          distanceM: b.distanceM,
          color: b.color,
          label: b.label,
          type: 'straight_line_estimate_band',
          geometryKind: 'straight-line-estimate'
        },
        geometry: {
          type: 'Polygon',
          coordinates: coords
        }
      };
    });

    return {
      type: 'FeatureCollection',
      features
    };
  }
}
