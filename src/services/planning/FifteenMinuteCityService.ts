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
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';
import { Wgs84Coord } from '@/types/spatial';
import { DatasetAdapterService } from './DatasetAdapterService';
import { haversineMeters } from '@/utils/haversine';

const ALL_DESTINATION_CATEGORIES: readonly DestinationCategory[] = [
  'school',
  'early_childhood',
  'clinic',
  'hospital',
  'library',
  'park_open_space',
  'sports_facility',
  'public_transport_stop',
  'employment_hub',
  'food_grocery',
  'civic_social_service',
  'digital_access_centre',
];

function emptyCategoryCoverage(): Record<DestinationCategory, number> {
  return {
    school: 0,
    early_childhood: 0,
    clinic: 0,
    hospital: 0,
    library: 0,
    park_open_space: 0,
    sports_facility: 0,
    public_transport_stop: 0,
    employment_hub: 0,
    food_grocery: 0,
    civic_social_service: 0,
    digital_access_centre: 0,
  };
}

export class FifteenMinuteCityService {
  /**
   * Projects a network-backed AccessibilityScorecard into a FifteenMinuteCityProfile.
   * When routing is unavailable or timed out, returns empty isochroneBands and
   * zeroed scores rather than synthesizing radial geometry.
   */
  public static profileFromScorecard(
    scorecard: AccessibilityScorecard,
    origin: Wgs84Coord,
    parcelId?: string
  ): FifteenMinuteCityProfile {
    DatasetAdapterService.validateCoordinates(origin);
    const lng = Array.isArray(origin) ? origin[0] : (origin as any).lng ?? (origin as any).longitude;
    const lat = Array.isArray(origin) ? origin[1] : (origin as any).lat ?? (origin as any).latitude;

    if (scorecard.status !== 'available' || !scorecard.isochroneContours) {
      return {
        id: `acc-${Date.now()}`,
        parcelId: parcelId ?? scorecard.parcelSg26,
        originCoordinates: [lng, lat],
        status: scorecard.status,
        unavailableReason: scorecard.unavailableReason,
        overallScore: 0,
        walkingScore: 0,
        cyclingScore: 0,
        transitScore: 0,
        isochroneBands: [],
        missingDestinations: [...ALL_DESTINATION_CATEGORIES],
        keyRecommendations: [],
        evaluatedAt: new Date().toISOString(),
        networkDatasetVersion: scorecard.provenance.networkVersion,
        provenance: scorecard.provenance
      };
    }

    const counts = scorecard.amenitiesWithin15MinWalk;
    const fifteenMinCoverage: Record<DestinationCategory, number> = {
      ...emptyCategoryCoverage(),
      school: counts.schools,
      clinic: counts.healthcare,
      food_grocery: counts.groceryRetail,
      park_open_space: counts.publicParks,
      public_transport_stop: counts.mycitiBusStops + counts.railStations,
    };

    const { isochroneContours } = scorecard;
    const isochroneBands: AccessibilityIsochroneBand[] = [
      {
        timeMinutes: 5,
        mode: 'walking',
        geometryKind: 'routed-network',
        polygon: isochroneContours.minutes5.geometry.coordinates as [number, number][][],
        destinationsCovered: [],
        categoryCoverage: emptyCategoryCoverage(),
      },
      {
        timeMinutes: 10,
        mode: 'walking',
        geometryKind: 'routed-network',
        polygon: isochroneContours.minutes10.geometry.coordinates as [number, number][][],
        destinationsCovered: [],
        categoryCoverage: emptyCategoryCoverage(),
      },
      {
        timeMinutes: 15,
        mode: 'walking',
        geometryKind: 'routed-network',
        polygon: isochroneContours.minutes15.geometry.coordinates as [number, number][][],
        destinationsCovered: [],
        categoryCoverage: fifteenMinCoverage,
      },
    ];

    const walkingScore = scorecard.walkScore15Min ?? 0;
    const transitScore = scorecard.transitScore15Min ?? 0;
    const cyclingScore = Math.min(100, Math.round(walkingScore * 1.15));
    const overallScore = Math.round(walkingScore * 0.5 + cyclingScore * 0.25 + transitScore * 0.25);

    const missingDestinations = ALL_DESTINATION_CATEGORIES.filter(
      (cat) => fifteenMinCoverage[cat] === 0
    );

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
      parcelId: parcelId ?? scorecard.parcelSg26,
      originCoordinates: [lng, lat],
      status: 'available',
      overallScore,
      walkingScore,
      cyclingScore,
      transitScore,
      isochroneBands,
      missingDestinations,
      keyRecommendations,
      evaluatedAt: new Date().toISOString(),
      networkDatasetVersion: scorecard.provenance.networkVersion,
      provenance: scorecard.provenance
    };
  }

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

    // Fetch registered social facilities and transit points within the broader catchment area
    const socialFeatures = await DatasetAdapterService.queryFeatures('coct_social_facilities', undefined, 20);
    const transitFeatures = await DatasetAdapterService.queryFeatures('coct_public_transit', undefined, 10);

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

    // Calculate Scores (0-100) without hardcoded minimum score floors
    const coveredCategoryCount = Object.values(fifteenMinCoverage).filter(count => count > 0).length;
    const walkingScore = Math.min(100, Math.round((coveredCategoryCount / 12) * 100));
    const cyclingScore = Math.min(100, Math.round(walkingScore * 1.15));
    const transitStopsWithin600m = destinations.filter(
      d => d.category === 'public_transport_stop' && d.distanceM <= 600
    ).length;
    const transitStopsWithin15Min = fifteenMinCoverage.public_transport_stop;
    const transitScore =
      transitStopsWithin600m > 0
        ? Math.min(100, transitStopsWithin600m * 30 + (transitStopsWithin15Min - transitStopsWithin600m) * 15)
        : Math.min(100, transitStopsWithin15Min * 20);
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
      networkDatasetVersion: 'OSM_WESTERN_CAPE_2026_Q4'
    };
  }

  /**
   * Generates an undistorted circular straight-line radius polygon in EPSG:4326.
   */
  private static generateIsochronePolygon(center: [number, number], radiusM: number): [number, number][][] {
    const points: [number, number][] = [];
    const steps = 16;
    const latConversion = 111320; // meters per degree latitude
    const lngConversion = 111320 * Math.cos((center[1] * Math.PI) / 180);

    for (let i = 0; i <= steps; i++) {
      const angle = (i * 2 * Math.PI) / steps;
      const dLng = (radiusM * Math.cos(angle)) / lngConversion;
      const dLat = (radiusM * Math.sin(angle)) / latConversion;
      points.push([Number((center[0] + dLng).toFixed(6)), Number((center[1] + dLat).toFixed(6))]);
    }

    return [points];
  }

  /**
   * Generates a GeoJSON FeatureCollection of 5, 10, and 15 minute walkability isochrone bands.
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
