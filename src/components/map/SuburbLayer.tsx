/**
 * ============================================================
 * FILE: src/components/map/SuburbLayer.tsx
 * PURPOSE:
 *   Renders Cape Town suburb boundaries as a clickable, hoverable
 *   vector layer on the MapLibre canvas. Suburb polygons are derived
 *   from CADASTRE_PARCELS_STORE (cadastral parcels dissolved by the
 *   suburb field). Clicking a suburb adds it to the active geographic
 *   scope (multi-suburb, additive); hovering highlights the boundary
 *   and shows the suburb name.
 *
 * RESPONSIBILITIES:
 *   - Load suburb polygons from CADASTRE_PARCELS_STORE (Tier 2 parcel store)
 *   - Dissolve parcels by suburb field into suburb boundary features
 *   - Mount MapLibre Source + Layer (fill + line + symbol)
 *   - Hover: temporary highlight + suburb name tooltip
 *   - Click: add suburb to active geographic scope via useGeographicScope
 *   - Scope-aware rendering: selected suburbs render with primary-500 fill
 *
 * ARCHITECTURE ROLE:
 *   Part 3 (Persistent suburb layer and geographic context). Default-on
 *   suburb layer that serves as the geographic selection mechanism.
 *   Interoperates with GeographicScopeBar (scope chips) and any
 *   scope-aware filter/analysis component.
 *
 * KEY ELEMENTS:
 *   - SuburbLayer component
 *   - dissolveSuburbs(): union parcel polygons by suburb name
 *   - SUBURB_LAYER_ID = 'suburb-boundaries' MapLibre layer id
 *   - SUBURB_SOURCE_ID = 'suburb-boundaries-source' MapLibre source id
 *
 * DATA FLOW:
 *   Input:
 *     CADASTRE_PARCELS_STORE (parcels with suburb field)
 *     activeSuburbs from useGeographicScope (for scope-aware styling)
 *   Output:
 *     MapLibre vector layer on canvas
 *     'capewise:suburb-selected' CustomEvent on click
 *   Events:
 *     map click -> useGeographicScope.addSuburb(suburbName)
 *     map mousemove -> hover highlight + tooltip
 * ============================================================
 */

import React, { useEffect, useRef, useState } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import type { MapMouseEvent } from 'react-map-gl/maplibre';
import { union } from '@turf/union';
import { featureCollection, feature } from '@turf/helpers';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import { useGeographicScope } from '@/hooks/useGeographicScope';

const SUBURB_LAYER_ID = 'suburb-boundaries';
const SUBURB_SOURCE_ID = 'suburb-boundaries-source';
const SUBURB_HOVER_LAYER_ID = 'suburb-boundaries-hover';
const SUBURB_SYMBOL_LAYER_ID = 'suburb-boundaries-symbol';

interface SuburbFeature {
  type: 'Feature';
  id: string;
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  properties: {
    suburb: string;
    parcelCount: number;
    extentM2: number;
  };
}

/**
 * Dissolve parcel polygons by suburb name into suburb boundary features.
 * Uses turf.union to merge all parcels sharing a suburb into a single
 * multipolygon boundary.
 */
function dissolveSuburbs(
  parcels: Array<{
    id: string;
    suburb: string;
    coordinates: number[][][];
    center: { lng: number; lat: number };
  }>
): SuburbFeature[] {
  const bySuburb = new Map<string, Array<GeoJSON.Polygon>>();

  parcels.forEach((p) => {
    const geom: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: p.coordinates,
    };
    const existing = bySuburb.get(p.suburb) ?? [];
    existing.push(geom);
    bySuburb.set(p.suburb, existing);
  });

  const suburbs: SuburbFeature[] = [];
  bySuburb.forEach((geoms, suburb) => {
    try {
      const fc = featureCollection(geoms.map((g, i) => feature(g, { index: i })));
      const merged = union(fc);
      if (merged.geometry) {
        suburbs.push({
          type: 'Feature',
          id: `suburb-${suburb.replace(/\s+/g, '_').toLowerCase()}`,
          geometry: merged.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon,
          properties: {
            suburb,
            parcelCount: geoms.length,
            extentM2: geoms.length,
          },
        });
      }
    } catch {
      // Skip suburbs that fail to union (invalid geometry, etc.)
    }
  });

  return suburbs;
}

export interface SuburbLayerProps {
  /** Whether the layer is visible (controlled by activeLayers in MapWorkspaceContext) */
  visible: boolean;
  /** Optional callback when a suburb is selected */
  onSuburbSelect?: (suburbName: string) => void;
}

export const SuburbLayer: React.FC<SuburbLayerProps> = ({ visible, onSuburbSelect }) => {
  const mapRef = useMap();
  const { addSuburb, activeSuburbs, isInScope } = useGeographicScope();
  const [suburbs, setSuburbs] = useState<SuburbFeature[]>([]);
  const [hoveredSuburb, setHoveredSuburb] = useState<string | null>(null);
  const dissolvedRef = useRef<SuburbFeature[]>([]);

  // Dissolve parcels into suburb boundaries on mount
  useEffect(() => {
    if (!CADASTRE_PARCELS_STORE || CADASTRE_PARCELS_STORE.length === 0) {
      setSuburbs([]);
      return;
    }
    const dissolved = dissolveSuburbs(CADASTRE_PARCELS_STORE);
    dissolvedRef.current = dissolved;
    setSuburbs(dissolved);
  }, []);

  // Mount/unmount MapLibre source + layers
  useEffect(() => {
    const mapInstance = mapRef.current?.getMap();
    if (!mapInstance) return;
    if (!visible || suburbs.length === 0) return;

    // Remove existing layers/sources if any (cleanup on re-mount)
    [
      SUBURB_SYMBOL_LAYER_ID,
      SUBURB_HOVER_LAYER_ID,
      `${SUBURB_LAYER_ID}-line`,
      SUBURB_LAYER_ID,
    ].forEach((id) => {
      if (mapInstance.getLayer(id)) mapInstance.removeLayer(id);
    });
    if (mapInstance.getSource(SUBURB_SOURCE_ID)) mapInstance.removeSource(SUBURB_SOURCE_ID);

    // Add source
    mapInstance.addSource(SUBURB_SOURCE_ID, {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: suburbs,
      },
    });

    // Fill layer — selected suburbs use primary-500, others use style color
    mapInstance.addLayer({
      id: SUBURB_LAYER_ID,
      type: 'fill',
      source: SUBURB_SOURCE_ID,
      paint: {
        'fill-color': [
          'case',
          ['boolean', ['feature-state', 'selected'], false],
          '#0e98d9', // primary-500 for selected
          '#0ea5e9', // sky-500 for unselected
        ],
        'fill-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 0.35, 0.15],
        'fill-outline-color': '#0369a1',
      },
    });

    // Line layer — crisp boundary outline
    mapInstance.addLayer({
      id: `${SUBURB_LAYER_ID}-line`,
      type: 'line',
      source: SUBURB_SOURCE_ID,
      paint: {
        'line-color': [
          'case',
          ['boolean', ['feature-state', 'selected'], false],
          '#0e98d9',
          '#0369a1',
        ],
        'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 3, 2],
        'line-opacity': 0.8,
      },
    });

    // Symbol layer — suburb name labels (always visible at sufficient zoom)
    mapInstance.addLayer({
      id: SUBURB_SYMBOL_LAYER_ID,
      type: 'symbol',
      source: SUBURB_SOURCE_ID,
      minzoom: 11,
      layout: {
        'text-field': ['get', 'suburb'],
        'text-font': ['Open Sans Regular', 'Arial Unicode MS Regular'],
        'text-size': 11,
        'text-anchor': 'center',
        'text-allow-overlap': false,
        'text-ignore-placement': false,
      },
      paint: {
        'text-color': '#0f172a', // surface-900
        'text-halo-color': '#ffffff',
        'text-halo-width': 2,
        'text-halo-opacity': 0.8,
      } as any,
    });

    // Hover layer — amber dashed highlight when hovering
    mapInstance.addLayer({
      id: SUBURB_HOVER_LAYER_ID,
      type: 'line',
      source: SUBURB_SOURCE_ID,
      paint: {
        'line-color': '#f59e0b', // amber-500
        'line-width': 4,
        'line-opacity': 0,
        'line-dasharray': [4, 2],
      },
      filter: ['==', ['get', 'suburb'], ''],
    });

    // --- Interaction handlers ---

    const handleMouseMove = (e: MapMouseEvent) => {
      const features = mapInstance.queryRenderedFeatures(e.point, {
        layers: [SUBURB_LAYER_ID],
      });
      const suburbName =
        features.length > 0 ? (features[0].properties as { suburb?: string }).suburb : null;

      if (suburbName !== hoveredSuburb) {
        // Reset previous hover
        if (hoveredSuburb) {
          mapInstance.setFeatureState(
            {
              source: SUBURB_SOURCE_ID,
              id: `suburb-${hoveredSuburb.replace(/\s+/g, '_').toLowerCase()}`,
            },
            { hover: false }
          );
        }
        setHoveredSuburb(suburbName);
        if (suburbName) {
          mapInstance.setFeatureState(
            {
              source: SUBURB_SOURCE_ID,
              id: `suburb-${suburbName.replace(/\s+/g, '_').toLowerCase()}`,
            },
            { hover: true }
          );
          // Highlight hover layer
          mapInstance.setFilter(SUBURB_HOVER_LAYER_ID, ['==', ['get', 'suburb'], suburbName]);
        } else {
          mapInstance.setFilter(SUBURB_HOVER_LAYER_ID, ['==', ['get', 'suburb'], '']);
        }
      }
    };

    const handleClick = (e: MapMouseEvent) => {
      const features = mapInstance.queryRenderedFeatures(e.point, {
        layers: [SUBURB_LAYER_ID],
      });
      if (features.length === 0) return;

      const suburbName = (features[0].properties as { suburb?: string }).suburb;
      if (!suburbName) return;

      // Set feature-state selected for this suburb
      const suburbId = `suburb-${suburbName.replace(/\s+/g, '_').toLowerCase()}`;
      mapInstance.setFeatureState({ source: SUBURB_SOURCE_ID, id: suburbId }, { selected: true });

      // Add to geographic scope
      addSuburb(suburbName);

      // Fire event for external listeners
      mapInstance.getContainer().dispatchEvent(
        new CustomEvent('capewise:suburb-selected', {
          detail: { suburbName, lngLat: e.lngLat },
        })
      );

      // Callback
      onSuburbSelect?.(suburbName);
    };

    const handleMouseLeave = () => {
      if (!hoveredSuburb) return;
      mapInstance.setFeatureState(
        {
          source: SUBURB_SOURCE_ID,
          id: `suburb-${hoveredSuburb.replace(/\s+/g, '_').toLowerCase()}`,
        },
        { hover: false }
      );
      mapInstance.setFilter(SUBURB_HOVER_LAYER_ID, ['==', ['get', 'suburb'], '']);
      setHoveredSuburb(null);
    };

    mapInstance.on('mousemove', SUBURB_LAYER_ID, handleMouseMove);
    mapInstance.on('click', SUBURB_LAYER_ID, handleClick);
    mapInstance.on('mouseleave', SUBURB_LAYER_ID, handleMouseLeave);

    return () => {
      mapInstance.off('mousemove', SUBURB_LAYER_ID, handleMouseMove);
      mapInstance.off('click', SUBURB_LAYER_ID, handleClick);
      mapInstance.off('mouseleave', SUBURB_LAYER_ID, handleMouseLeave);

      // Clear feature states
      suburbs.forEach((s) => {
        const id = `suburb-${s.properties.suburb.replace(/\s+/g, '_').toLowerCase()}`;
        mapInstance.setFeatureState(
          { source: SUBURB_SOURCE_ID, id },
          { hover: false, selected: false }
        );
      });

      [
        SUBURB_SYMBOL_LAYER_ID,
        SUBURB_HOVER_LAYER_ID,
        `${SUBURB_LAYER_ID}-line`,
        SUBURB_LAYER_ID,
      ].forEach((id) => {
        if (mapInstance.getLayer(id)) mapInstance.removeLayer(id);
      });
      if (mapInstance.getSource(SUBURB_SOURCE_ID)) mapInstance.removeSource(SUBURB_SOURCE_ID);
    };
  }, [mapRef, visible, suburbs, hoveredSuburb, addSuburb, onSuburbSelect]);

  // Update feature-state selected when activeSuburbs changes (scope changes from elsewhere)
  useEffect(() => {
    const mapInstance = mapRef.current?.getMap();
    if (!mapInstance) return;
    suburbs.forEach((s) => {
      const id = `suburb-${s.properties.suburb.replace(/\s+/g, '_').toLowerCase()}`;
      const selected = isInScope(s.properties.suburb);
      mapInstance.setFeatureState({ source: SUBURB_SOURCE_ID, id }, { selected });
    });
  }, [mapRef, activeSuburbs, isInScope, suburbs]);

  return null; // SuburbLayer renders into MapLibre canvas, not React DOM
};

export default SuburbLayer;
