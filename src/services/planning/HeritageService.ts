/**
 * ============================================================
 * FILE: src/services/planning/HeritageService.ts
 * PURPOSE:
 *   Domain spatial evaluation service for City of Cape Town Heritage Protection
 *   Overlay Zones (HPOZ) under the National Heritage Resources Act (Act 25 of 1999)
 *   Section 34 and the City of Cape Town Municipal Planning By-Law (MPBL).
 *
 * RESPONSIBILITIES:
 *   - Evaluate EPSG:4326 parcel coordinates against promulgated CoCT HPOZ polygons
 *   - Determine exact statutory inclusion ('inside'), 50m visual advisory buffer ('buffer_50m'),
 *     or clear standing ('clear')
 *   - Safely handle null, uninitialized, or Null Island [0, 0] coordinates with 'unknown' status
 *   - Return heritage grading, gazette proclamations, and Section 34 permit requirements
 *   - Provide GeoJSON accessor utilities for mapping and export pipelines
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by RightDetailDrawer, PropertyOverviewCard,
 *   MapLayerRegistry, and future Dossier/Planning Due Diligence modules.
 *
 * KEY ELEMENTS:
 *   - HeritageService.checkHeritageStatus(lngLat)
 *   - HeritageService.getHeritageBoundariesGeoJson()
 *   - HeritageService.getAllHeritageZones()
 *   - HeritageStatusResult (interface)
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon
 *   - @turf/point-to-polygon-distance
 *   - @turf/helpers
 *   - @/data/coctHeritageBoundaries
 *
 * DATA FLOW:
 *   Input:
 *     Parcel coordinates [lng, lat] or { lat, lng } in EPSG:4326
 *   Output:
 *     HeritageStatusResult (status, zoneName, grade, permitRequired, advisoryReview, distanceMeters)
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Initial creation for Planning Scheme & Heritage Spatial Register Package (Task 1).
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (WGS84).
 *   - Never throws on invalid or uninitialized coordinates.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { point, polygon } from '@turf/helpers';
import type { FeatureCollection, Polygon } from 'geojson';
import {
  COCT_HERITAGE_BOUNDARIES,
  HeritageZoneFeature,
  HeritageZoneProperties,
} from '@/data/coctHeritageBoundaries';

export interface HeritageStatusResult {
  status: 'inside' | 'buffer_50m' | 'clear' | 'unknown';
  zoneId: string | null;
  zoneName: string | null;
  grade: string | null;
  protectionTier: 'National' | 'Provincial' | 'Local' | null;
  permitRequired: boolean;
  advisoryReview: boolean;
  distanceMeters: number;
  provenanceNote: string;
  proclamationGazette: string | null;
}

export class HeritageService {
  /**
   * Evaluates whether a given [longitude, latitude] coordinate or { lat, lng } object
   * is within a promulgated City of Cape Town Heritage Protection Overlay Zone (HPOZ),
   * within a 50m visual advisory buffer, or clear.
   *
   * Enforces EPSG:4326, guards against Null Island [0, 0], and never throws on bad inputs.
   */
  public static checkHeritageStatus(
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined
  ): HeritageStatusResult {
    let lng: number | null = null;
    let lat: number | null = null;

    if (Array.isArray(lngLat) && lngLat.length >= 2) {
      lng = Number(lngLat[0]);
      lat = Number(lngLat[1]);
    } else if (
      typeof lngLat === 'object' &&
      lngLat !== null &&
      'lng' in lngLat &&
      'lat' in lngLat
    ) {
      lng = Number((lngLat as { lng: number; lat: number }).lng);
      lat = Number((lngLat as { lng: number; lat: number }).lat);
    }

    // Guard against invalid coordinates and Null Island [0, 0]
    if (
      lng === null ||
      lat === null ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      lng < -180 ||
      lng > 180 ||
      lat < -90 ||
      lat > 90 ||
      (Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4)
    ) {
      return {
        status: 'unknown',
        zoneId: null,
        zoneName: null,
        grade: null,
        protectionTier: null,
        permitRequired: false,
        advisoryReview: false,
        distanceMeters: -1,
        provenanceNote:
          'Coordinates outside valid EPSG:4326 bounds or uninitialized [0, 0]. Heritage status could not be evaluated.',
        proclamationGazette: null,
      };
    }

    try {
      const evalPt = point([lng, lat]);

      // 1. Exact inclusion check via booleanPointInPolygon
      for (const feature of COCT_HERITAGE_BOUNDARIES.features) {
        const poly = polygon(feature.geometry.coordinates);
        if (booleanPointInPolygon(evalPt, poly)) {
          return {
            status: 'inside',
            zoneId: feature.properties.zoneId,
            zoneName: feature.properties.zoneName,
            grade: feature.properties.grading,
            protectionTier: feature.properties.protectionTier,
            permitRequired: true,
            advisoryReview: true,
            distanceMeters: 0,
            provenanceNote: `Promulgated HPOZ precinct (${feature.properties.proclamationGazette}). NHRA Section 34 permit and CoCT MPBL heritage approval mandatory.`,
            proclamationGazette: feature.properties.proclamationGazette,
          };
        }
      }

      // 2. Minimum geodesic distance check to nearest HPOZ boundary
      let minDistanceMeters = Infinity;
      let nearestFeature: HeritageZoneFeature = COCT_HERITAGE_BOUNDARIES.features[0];

      for (const feature of COCT_HERITAGE_BOUNDARIES.features) {
        const poly = polygon(feature.geometry.coordinates);
        const d = pointToPolygonDistance(evalPt, poly, { units: 'meters' });
        const dist = Math.max(0, d);
        if (dist < minDistanceMeters) {
          minDistanceMeters = dist;
          nearestFeature = feature;
        }
      }

      const roundedDistance = Math.round(minDistanceMeters);

      // 3. Proximity buffer evaluation (50m statutory review zone)
      if (minDistanceMeters <= 50) {
        return {
          status: 'buffer_50m',
          zoneId: nearestFeature.properties.zoneId,
          zoneName: nearestFeature.properties.zoneName,
          grade: nearestFeature.properties.grading,
          protectionTier: nearestFeature.properties.protectionTier,
          permitRequired: false,
          advisoryReview: true,
          distanceMeters: roundedDistance,
          provenanceNote: `Within 50m statutory buffer of ${nearestFeature.properties.zoneName} (${nearestFeature.properties.proclamationGazette}). Heritage visual impact assessment advisory review applies.`,
          proclamationGazette: nearestFeature.properties.proclamationGazette,
        };
      }

      // 4. Outside all HPOZ zones and buffers
      return {
        status: 'clear',
        zoneId: null,
        zoneName: null,
        grade: null,
        protectionTier: null,
        permitRequired: false,
        advisoryReview: false,
        distanceMeters: roundedDistance,
        provenanceNote: 'Property is beyond 50m buffer of any promulgated CoCT HPOZ precinct.',
        proclamationGazette: null,
      };
    } catch {
      return {
        status: 'unknown',
        zoneId: null,
        zoneName: null,
        grade: null,
        protectionTier: null,
        permitRequired: false,
        advisoryReview: false,
        distanceMeters: -1,
        provenanceNote: 'Heritage spatial evaluation error degraded gracefully.',
        proclamationGazette: null,
      };
    }
  }

  /**
   * Returns the complete Promulgated CoCT Heritage Boundaries GeoJSON FeatureCollection.
   */
  public static getHeritageBoundariesGeoJson(): FeatureCollection<Polygon, HeritageZoneProperties> {
    return COCT_HERITAGE_BOUNDARIES;
  }

  /**
   * Returns an array of all promulgated HPOZ features.
   */
  public static getAllHeritageZones(): HeritageZoneFeature[] {
    return COCT_HERITAGE_BOUNDARIES.features;
  }
}
