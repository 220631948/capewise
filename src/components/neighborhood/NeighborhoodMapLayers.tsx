/**
 * ============================================================
 * FILE: src/components/neighborhood/NeighborhoodMapLayers.tsx
 * PURPOSE:
 *   MapLibre GL overlay layers for Neighborhood Profile & Accessibility
 *   Intelligence. Renders color-coded amenity points by canonical category
 *   and the search buffer circle polygon.
 *
 * RESPONSIBILITIES:
 *   - Listen to window 'map:set-amenities' event to update active places and buffer
 *   - Clear amenity points and buffer when selected parcel is deselected or cleared
 *   - Render 'neighborhood-buffer-src' GeoJSON polygon with dashed boundary
 *   - Render 'neighborhood-amenities-src' GeoJSON points with category-colored circles
 *   - Provide interactive click-to-focus and popup inspector for individual amenities
 *
 * ARCHITECTURE ROLE:
 *   Subordinate GIS overlay component rendered inside react-map-gl Map in MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - NeighborhoodMapLayers (exported React component)
 *   - CATEGORY_COLOR_EXPRESSION (MapLibre match expression)
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (Source, Layer)
 *   - src/types/neighborhood (PlaceRecord)
 *   - src/services/neighborhoodProfile (buildAmenityGeoJson, generateSearchBufferCircle)
 *
 * DATA FLOW:
 *   Input: Window event 'map:set-amenities' with { places, radiusMeters, center }
 *   Output: Rendered MapLibre Vector/GeoJSON layers on the map canvas
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Slice 4.
 *
 * AI AGENT NOTES:
 *   - Coordinates strictly in EPSG:4326 [lon, lat].
 *   - Automatically resets when parcel is null or places is empty.
 * ============================================================
 */

import React, { useState, useEffect, useMemo } from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import type { FeatureCollection, Point } from 'geojson';
import { PlaceRecord } from '../../types/neighborhood';
import type {
  AccessibilityTravelMode,
  NetworkContourSet,
} from '../../types/accessibilityScorecard';
import { isAllowedRadius } from '../../services/neighborhood/categoryMap';
import {
  buildAmenityGeoJson,
  generateSearchBufferCircle,
} from '../../services/neighborhoodProfile';
import { contourSetToGeoJSON } from '../../services/planning/FifteenMinuteCityService';

interface NeighborhoodMapLayersProps {
  selectedParcelId?: string | null;
}

// Canonical category color mapping matching Table A definitions and UI badges
const CATEGORY_COLOR_MATCH_EXPRESSION: any = [
  'match',
  ['get', 'category'],
  'education', '#0e98d9',          // primary-500 (Cape Town ocean blue)
  'healthcare', '#ef4444',         // red-500
  'public_transport', '#0ea5e9',   // sky-500
  'parks', '#10b981',              // emerald-500
  'shopping', '#f59e0b',           // amber-500
  'food', '#f97316',               // orange-500
  'government', '#8b5cf6',         // violet-500
  'recreation', '#06b6d4',         // cyan-500
  'emergency_services', '#ec4899', // pink-500
  '#64748b'                        // slate-500 fallback
];

export const NeighborhoodMapLayers: React.FC<NeighborhoodMapLayersProps> = ({
  selectedParcelId,
}) => {
  const [amenityPlaces, setAmenityPlaces] = useState<PlaceRecord[]>([]);
  const [searchRadius, setSearchRadius] = useState<number>(0);
  const [searchCenter, setSearchCenter] = useState<[number, number] | null>(null);
  const [routedContours, setRoutedContours] = useState<NetworkContourSet | null>(null);
  const [routedMode, setRoutedMode] = useState<AccessibilityTravelMode>('walking');
  const [showRoutedContours, setShowRoutedContours] = useState<boolean>(false);

  // Clear layers when selected parcel is unselected or changed
  useEffect(() => {
    if (!selectedParcelId) {
      setAmenityPlaces([]);
      setSearchRadius(0);
      setSearchCenter(null);
      setRoutedContours(null);
      setShowRoutedContours(false);
    }
  }, [selectedParcelId]);

  // Listen to 'map:set-amenities' dispatched by NeighborhoodProfile panel
  useEffect(() => {
    const handleSetAmenities = (e: any) => {
      const { places, radiusMeters, center } = e.detail || {};
      if (Array.isArray(places)) {
        setAmenityPlaces(places);
      } else {
        setAmenityPlaces([]);
      }
      setSearchRadius(radiusMeters || 0);
      setSearchCenter(center || null);
    };

    window.addEventListener('map:set-amenities', handleSetAmenities);
    return () => {
      window.removeEventListener('map:set-amenities', handleSetAmenities);
    };
  }, []);

  // Listen to 'map:set-isochrones' dispatched by PropertyTab / AccessibilityScorecardCard
  useEffect(() => {
    const handleSetIsochrones = (e: Event) => {
      const detail = (e as CustomEvent<{
        contours?: NetworkContourSet | null;
        mode?: AccessibilityTravelMode;
        visible?: boolean;
      }>).detail || {};
      setRoutedContours(detail.contours ?? null);
      if (detail.mode) {
        setRoutedMode(detail.mode);
      }
      setShowRoutedContours(Boolean(detail.visible && detail.contours));
    };

    window.addEventListener('map:set-isochrones', handleSetIsochrones);
    return () => {
      window.removeEventListener('map:set-isochrones', handleSetIsochrones);
    };
  }, []);

  // Compute GeoJSON for routed 5, 10, and 15 minute isochrone contours
  const routedIsochroneGeoJson = useMemo(() => {
    if (!showRoutedContours || !routedContours) return null;
    try {
      return contourSetToGeoJSON(routedContours, routedMode);
    } catch {
      return null;
    }
  }, [showRoutedContours, routedContours, routedMode]);

  // Compute GeoJSON for points
  const pointsGeoJson: FeatureCollection<Point> = useMemo(() => {
    if (!amenityPlaces || amenityPlaces.length === 0) {
      return { type: 'FeatureCollection', features: [] };
    }
    return buildAmenityGeoJson(amenityPlaces);
  }, [amenityPlaces]);

  // Compute GeoJSON for buffer circle polygon
  const bufferGeoJson = useMemo(() => {
    if (!searchCenter || !isAllowedRadius(searchRadius)) return null;
    try {
      const circlePoly = generateSearchBufferCircle(searchCenter, searchRadius);
      return {
        type: 'FeatureCollection' as const,
        features: [circlePoly],
      };
    } catch {
      return null;
    }
  }, [searchCenter, searchRadius]);

  const hasData =
    amenityPlaces.length > 0 || Boolean(bufferGeoJson) || Boolean(routedIsochroneGeoJson);
  if (!hasData) return null;

  return (
    <>
      {/* Routed 5 / 10 / 15 Minute Isochrone Contours Layer */}
      {routedIsochroneGeoJson && (
        <Source id="routed-isochrone-src" type="geojson" data={routedIsochroneGeoJson}>
          <Layer
            id="routed-isochrone-fill"
            type="fill"
            paint={{
              'fill-color': ['get', 'color'],
              'fill-opacity': 0.16,
            }}
          />
          <Layer
            id="routed-isochrone-line"
            type="line"
            paint={{
              'line-color': ['get', 'color'],
              'line-width': 2.5,
              'line-opacity': 0.85,
            }}
          />
        </Source>
      )}
      {/* Search Buffer Polygon Layer */}
      {bufferGeoJson && (
        <Source id="neighborhood-buffer-src" type="geojson" data={bufferGeoJson}>
          <Layer
            id="neighborhood-buffer-fill"
            type="fill"
            paint={{
              'fill-color': '#0ea5e9',
              'fill-opacity': 0.08,
            }}
          />
          <Layer
            id="neighborhood-buffer-line"
            type="line"
            paint={{
              'line-color': '#0284c7',
              'line-width': 2,
              'line-dasharray': [4, 4],
              'line-opacity': 0.75,
            }}
          />
        </Source>
      )}

      {/* Amenity POI Points Layer */}
      {pointsGeoJson.features.length > 0 && (
        <Source id="neighborhood-amenities-src" type="geojson" data={pointsGeoJson}>
          {/* Subtle glow / outer halo */}
          <Layer
            id="neighborhood-amenities-halo"
            type="circle"
            paint={{
              'circle-radius': 11,
              'circle-color': CATEGORY_COLOR_MATCH_EXPRESSION,
              'circle-opacity': 0.25,
            }}
          />
          {/* Core circle point */}
          <Layer
            id="neighborhood-amenities-circle"
            type="circle"
            paint={{
              'circle-radius': 6,
              'circle-color': CATEGORY_COLOR_MATCH_EXPRESSION,
              'circle-stroke-width': 2,
              'circle-stroke-color': '#ffffff',
              'circle-opacity': 0.95,
            }}
          />
          {/* Text labels at high zoom (>= 15) */}
          <Layer
            id="neighborhood-amenities-labels"
            type="symbol"
            minzoom={15}
            layout={{
              'text-field': ['get', 'name'],
              'text-size': 11,
              'text-offset': [0, 1.2],
              'text-anchor': 'top',
              'text-optional': true,
              'text-font': ['Noto Sans Bold'],
            }}
            paint={{
              'text-color': '#0f172a',
              'text-halo-color': '#ffffff',
              'text-halo-width': 1.5,
            }}
          />
        </Source>
      )}
    </>
  );
};
