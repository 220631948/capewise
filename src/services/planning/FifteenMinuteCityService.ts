/**
 * ============================================================
 * FILE: src/services/planning/FifteenMinuteCityService.ts
 * PURPOSE:
 *   Fifteen-minute-city accessibility computation engine for Cape Town.
 *   Computes geodesic 5, 10, and 15-minute radial distance bands using
 *   Turf geodesic geometry and evaluates verified live civic and public
 *   transit datasets within the parcel bounding box, degrading honestly
 *   to UNAVAILABLE when transport or social data is absent.
 *
 * RESPONSIBILITIES:
 *   - Generate true geodesic multi-band distance polygons (5, 10, 15 minutes)
 *     via @turf/circle with geometryKind: 'straight-line-estimate'
 *   - Query DatasetAdapterService within a bounded geodesic search envelope
 *   - Compute unfloored category coverage and accessibility scores when live data exists
 *   - Return explicit UNAVAILABLE status when transport or social datasets are absent
 *   - Emit truthful networkDatasetVersion provenance (never fabricated OSM stamps)
 *
 * ARCHITECTURE ROLE:
 *   Spatial intelligence service powering MapPage parcel drawer,
 *   PlanningPage accessibility studio, and observatory reports.
 *
 * KEY ELEMENTS:
 *   - computeAccessibilityProfile(originCoordinates, parcelId, queryOptions)
 *   - getIsochronesGeoJSON(center)
 *
 * DEPENDENCIES:
 *   - @turf/circle, @turf/bbox
 *   - @/types/planning (FifteenMinuteCityProfile, DestinationCategory, TravelMode, DestinationPoint)
 *   - @/types/spatial (Wgs84Coord)
 *   - @/services/planning/DatasetAdapterService
 *   - @/utils/haversine
 *
 * DATA FLOW:
 *   Input:
 *     Origin coordinates [lng, lat] (EPSG:4326), optional parcel ID and query options
 *   Output:
 *     FifteenMinuteCityProfile with geodesic bands, truthful scores, and availability status
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - 2026-11-07 (PBI-053): Added geometryKind: 'straight-line-estimate'.
 *   - 2026-12-28: Replaced synthetic trefoil-distorted Cartesian circles with
 *     geodesic @turf/circle bands, added geodesic bounding-box scoping on
 *     DatasetAdapterService queries, removed artificial score floors (+20 / 65)
 *     and fabricated 'CoCT-OpenStreetMap-2024.2' stamp, and added explicit
 *     UNAVAILABLE status when transport/social data is absent.
 *
 * AI AGENT NOTES:
 *   - Strictly enforce EPSG:4326 coordinate order [longitude, latitude].
 *   - Never drop geometryKind: 'straight-line-estimate' until a routed provider exists.
 * ============================================================
 */

import turfCircle from '@turf/circle';
import turfBbox from '@turf/bbox';
import {
  FifteenMinuteCityProfile,
  DestinationCategory,
  TravelMode,
  DestinationPoint,
  AccessibilityIsochroneBand,
} from '@/types/planning';
import { Wgs84Coord } from '@/types/spatial';
import { DatasetAdapterService, BoundingBox, DatasetQueryOptions } from './DatasetAdapterService';
import { haversineMeters } from '@/utils/haversine';

const WALKING_METERS_PER_MIN = 75; // 4.5 km/h
const CYCLING_METERS_PER_MIN = 250; // 15 km/h

export class FifteenMinuteCityService {
  /**
   * Evaluates 15-minute accessibility from a given origin coordinate using
   * bounded live spatial queries and geodesic distance bands.
   */
  public static async computeAccessibilityProfile(
    origin: Wgs84Coord,
    parcelId?: string,
    queryOptions: DatasetQueryOptions = {}
  ): Promise<FifteenMinuteCityProfile> {
    DatasetAdapterService.validateCoordinates(origin);
    const lng = Array.isArray(origin) ? origin[0] : (origin as any).lng ?? (origin as any).longitude;
    const lat = Array.isArray(origin) ? origin[1] : (origin as any).lat ?? (origin as any).latitude;

    // Geodesic 15-min cycling / walking search envelope (~3.75km for cycling, 1.5km for walking)
    const searchDisc = turfCircle([lng, lat], 1500, { units: 'meters', steps: 32 });
    const [minLng, minLat, maxLng, maxLat] = turfBbox(searchDisc);
    const bbox: BoundingBox = { minLng, minLat, maxLng, maxLat };

    const [socialRes, transitRes] = await Promise.all([
      DatasetAdapterService.queryFeaturesWithMeta('coct_social_facilities', bbox, 50, queryOptions),
      DatasetAdapterService.queryFeaturesWithMeta('coct_public_transit', bbox, 25, queryOptions),
    ]);

    const socialAvailable = socialRes.originTier !== 'unavailable';
    const transitAvailable = transitRes.originTier !== 'unavailable';
    const allFeatures = [...socialRes.features, ...transitRes.features];

    const destinations: DestinationPoint[] = allFeatures
      .filter((f) => f.geometryType === 'Point' && Array.isArray(f.coordinates) && f.coordinates.length >= 2)
      .map((f) => {
        const pLng = Number(f.coordinates[0]);
        const pLat = Number(f.coordinates[1]);
        const distanceM = haversineMeters(lat, lng, pLat, pLng);
        const walkTimeMin = Math.max(1, Math.round(distanceM / WALKING_METERS_PER_MIN));

        return {
          id: f.id,
          name: String(f.properties.name || 'Municipal Facility'),
          category: (f.properties.category ||
            (f.datasetId === 'coct_public_transit'
              ? 'public_transport_stop'
              : 'civic_social_service')) as DestinationCategory,
          coordinates: [pLng, pLat] as Wgs84Coord,
          distanceM: Math.round(distanceM),
          travelTimeMinutes: walkTimeMin,
          mode: 'walking' as TravelMode,
        };
      });

    // Generate geodesic straight-line distance bands: 5 min (375m), 10 min (750m), 15 min (1125m)
    const timeBands = [5, 10, 15];
    const isochroneBands: AccessibilityIsochroneBand[] = timeBands.map((minutes) => {
      const maxDistance = minutes * WALKING_METERS_PER_MIN;
      const covered = destinations.filter((d) => d.distanceM <= maxDistance);
      const polygon = this.generateGeodesicBandPolygon([lng, lat], maxDistance);

      const categoryCoverage: Record<DestinationCategory, number> = {
        school: covered.filter((d) => d.category === 'school').length,
        early_childhood: covered.filter((d) => d.category === 'early_childhood').length,
        clinic: covered.filter((d) => d.category === 'clinic').length,
        hospital: covered.filter((d) => d.category === 'hospital').length,
        library: covered.filter((d) => d.category === 'library').length,
        park_open_space: covered.filter((d) => d.category === 'park_open_space').length,
        sports_facility: covered.filter((d) => d.category === 'sports_facility').length,
        public_transport_stop: covered.filter((d) => d.category === 'public_transport_stop').length,
        employment_hub: covered.filter((d) => d.category === 'employment_hub').length,
        food_grocery: covered.filter((d) => d.category === 'food_grocery').length,
        civic_social_service: covered.filter((d) => d.category === 'civic_social_service').length,
        digital_access_centre: covered.filter((d) => d.category === 'digital_access_centre').length,
      };

      return {
        timeMinutes: minutes,
        mode: 'walking',
        geometryKind: 'straight-line-estimate',
        polygon,
        destinationsCovered: covered,
        categoryCoverage,
      };
    });

    const fifteenMinCoverage = isochroneBands[2].categoryCoverage;
    const missingDestinations: DestinationCategory[] = (
      Object.keys(fifteenMinCoverage) as DestinationCategory[]
    ).filter((cat) => fifteenMinCoverage[cat] === 0);

    // Honest availability and unfloored scores
    if (!socialAvailable && !transitAvailable) {
      return {
        id: `acc-${Date.now()}`,
        parcelId,
        originCoordinates: [lng, lat],
        overallScore: 0,
        walkingScore: 0,
        cyclingScore: 0,
        transitScore: 0,
        isochroneBands,
        missingDestinations,
        keyRecommendations: [
          'Live public transit and social facilities datasets are not connected; accessibility score is UNAVAILABLE.',
        ],
        evaluatedAt: new Date().toISOString(),
        networkDatasetVersion: 'geodesic-straight-line-unrouted (data-unavailable)',
        availability: 'UNAVAILABLE',
        transportDataStatus: 'UNAVAILABLE',
        socialDataStatus: 'UNAVAILABLE',
        unavailableReason:
          'Verified live datasets for coct_public_transit and coct_social_facilities are not configured for this environment.',
      };
    }

    const coveredCategoryCount = Object.values(fifteenMinCoverage).filter((count) => count > 0).length;
    const walkingScore = socialAvailable
      ? Math.min(100, Math.round((coveredCategoryCount / 12) * 100))
      : 0;

    // Cycling covers up to 15 min * 250 m/min within queried destinations (no artificial inflation)
    const cyclingCoveredCategories = new Set(
      destinations
        .filter((d) => d.distanceM <= 15 * CYCLING_METERS_PER_MIN)
        .map((d) => d.category)
    ).size;
    const cyclingScore = socialAvailable
      ? Math.min(100, Math.round((cyclingCoveredCategories / 12) * 100))
      : 0;

    // Transit score: 0 when transport data is absent (never floored to 65)
    let transitScore = 0;
    if (transitAvailable) {
      const transitStops = destinations.filter((d) => d.category === 'public_transport_stop');
      const nearestStopM = transitStops.reduce((min, d) => Math.min(min, d.distanceM), Infinity);
      if (nearestStopM <= 400) transitScore = 95;
      else if (nearestStopM <= 600) transitScore = 85;
      else if (nearestStopM <= 1000) transitScore = 65;
      else if (nearestStopM <= 1500) transitScore = 40;
      else transitScore = 0;
    }

    // Composite across available modalities only
    const modalityWeights: Array<{ score: number; weight: number }> = [];
    if (socialAvailable) {
      modalityWeights.push({ score: walkingScore, weight: 0.5 });
      modalityWeights.push({ score: cyclingScore, weight: 0.25 });
    }
    if (transitAvailable) {
      modalityWeights.push({ score: transitScore, weight: 0.25 });
    }
    const weightSum = modalityWeights.reduce((s, m) => s + m.weight, 0);
    const overallScore =
      weightSum > 0
        ? Math.round(modalityWeights.reduce((s, m) => s + m.score * m.weight, 0) / weightSum)
        : 0;

    const availability: 'LIVE' | 'PARTIAL' | 'UNAVAILABLE' =
      socialAvailable && transitAvailable ? 'LIVE' : 'PARTIAL';

    const keyRecommendations: string[] = [];
    if (!transitAvailable) {
      keyRecommendations.push('Public transit dataset is UNAVAILABLE; transit score excluded from composite.');
    } else if (transitScore >= 80) {
      keyRecommendations.push('Strong proximity to verified public transport stops.');
    }
    if (socialAvailable && missingDestinations.includes('food_grocery')) {
      keyRecommendations.push('No verified food/grocery nodes detected within 15-minute radial band.');
    }

    const origins = Array.from(new Set([socialRes.originTier, transitRes.originTier].filter((o) => o !== 'unavailable')));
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
      networkDatasetVersion: `geodesic-straight-line-unrouted (${origins.join(',') || 'data-unavailable'})`,
      availability,
      transportDataStatus: transitAvailable ? 'AVAILABLE' : 'UNAVAILABLE',
      socialDataStatus: socialAvailable ? 'AVAILABLE' : 'UNAVAILABLE',
      unavailableReason: !transitAvailable
        ? 'Verified live public transit dataset is unavailable.'
        : !socialAvailable
          ? 'Verified live social facilities dataset is unavailable.'
          : undefined,
    };
  }

  /**
   * Generates a true geodesic circular distance band polygon in EPSG:4326
   * using @turf/circle (no Cartesian degree approximation or trefoil distortion).
   */
  private static generateGeodesicBandPolygon(
    center: [number, number],
    radiusM: number
  ): [number, number][][] {
    const disc = turfCircle(center, radiusM, { units: 'meters', steps: 64 });
    return disc.geometry.coordinates.map((ring) =>
      ring.map(([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))])
    );
  }

  /**
   * Generates a GeoJSON FeatureCollection of 5, 10, and 15 minute geodesic
   * straight-line radial distance bands.
   */
  public static getIsochronesGeoJSON(center: [number, number]): GeoJSON.FeatureCollection {
    DatasetAdapterService.validateCoordinates(center);
    const timeBands = [
      { minutes: 15, distanceM: 1125, color: '#6366f1', label: '15 Min Walk (1.1 km geodesic)' },
      { minutes: 10, distanceM: 750, color: '#0e98d9', label: '10 Min Walk (750 m geodesic)' },
      { minutes: 5, distanceM: 375, color: '#10b981', label: '5 Min Walk (375 m geodesic)' },
    ];

    const features: GeoJSON.Feature[] = timeBands.map((b) => {
      const coords = this.generateGeodesicBandPolygon(center, b.distanceM);
      return {
        type: 'Feature',
        properties: {
          minutes: b.minutes,
          distanceM: b.distanceM,
          color: b.color,
          label: b.label,
          type: 'straight_line_estimate_band',
          geometryKind: 'straight-line-estimate',
        },
        geometry: {
          type: 'Polygon',
          coordinates: coords,
        },
      };
    });

    return {
      type: 'FeatureCollection',
      features,
    };
  }
}
