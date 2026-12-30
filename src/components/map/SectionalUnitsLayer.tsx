/** * ============================================================
 * FILE: src/components/map/SectionalUnitsLayer.tsx
 * PURPOSE:
 *   Renders sectional title units (points over their parent erf) as a
 *   MapLibre GL clustered GeoJSON layer. Units cluster below zoom 15 with
 *   count badges and break out into individual clickable markers at
 *   zoom >= 15. Clicking a marker or cluster opens the unit detail drawer
 *   (single-unit detail replacing the roster view) via the
 *   capewise:unit-selected window event plus an onUnitSelect prop.
 *
 * RESPONSIBILITIES:
 *   - Build GeoJSON Point features from SectionalUnitRecord[] with
 *     promoteId so feature-state hover/click works
 *   - Null-Island [0,0] rejection + Western Cape bounds
 *     [-35,-30] to [17.5,20] (lng, lat) before features reach the map
 *   - Mount a clustered GeoJSON source (clusterRadius 50px,
 *     clusterMaxZoom 15) with cluster circles + count badge symbol
 *   - Render individual markers at zoom >= 15 (minzoom: CLUSTER_MAX_ZOOM), clusters below
 *   - Click: record pending selection, call onUnitSelect(unit), and dispatch
 *     bubbling capewise:unit-selected CustomEvent
 *   - All paint via maplibreTokens design tokens; no raw hex
 *
 * ARCHITECTURE ROLE:
 *   Map overlay mounted from MapPage inside the MapWorkspaceProvider,
 *   occupying the VECTOR_POINT level of the MapCanvas hierarchy. Integrates
 *   with ActiveVectorLayer (rights-gated via mapLayerRegistry) and the
 *   RightDetailDrawer (single-unit detail).
 *
 * KEY ELEMENTS:
 *   - SectionalUnitsLayer component
 *   - SECTIONAL_UNITS_LAYER_IDS (source + cluster/badge/marker layer ids)
 *   - isValidSectionalUnitCoordinate (Null-Island + bounds guard, exported)
 *   - unitToFeature (GeoJSON feature builder with promoteId)
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (useMap, Source, Layer, type MapMouseEvent)
 *   - ./maplibreTokens (readMapPaintTokens)
 *   - @/registry/mapLayerRegistry (layerDataRights)
 *   - @/types/sectionalTitle (SectionalUnitRecord)
 *
 * DATA FLOW:
 *   Input: visible, units, parentErfId, onUnitSelect
 *   Output: Clustered + individual unit markers on MapLibre canvas
 *   Events: capewise:unit-selected CustomEvent (detail: { unit, lngLat })
 * ============================================================ */

import React, { useEffect, useMemo, useState } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import type { MapMouseEvent } from 'react-map-gl/maplibre';
import { Source, Layer, type LayerProps } from 'react-map-gl/maplibre';
import type { Feature, FeatureCollection, Point } from 'geojson';
import { readMapPaintTokens } from './maplibreTokens';
import { setPendingSectionalUnitSelection } from './sectionalUnitSelection';
import { layerDataRights } from '@/registry/mapLayerRegistry';
import type { SectionalUnitRecord } from '@/types/sectionalTitle';

export const SECTIONAL_UNITS_LAYER_IDS = {
  source: 'sectional-units-source',
  clusters: 'sectional-units-clusters',
  clusterBadge: 'sectional-units-cluster-badge',
  markers: 'sectional-units-markers',
} as const;

export const CLUSTER_RADIUS = 50; // px
export const CLUSTER_MAX_ZOOM = 15; // clusters below zoom 15; individual markers at >= 15
export const UNIT_MARKER_MIN_ZOOM = CLUSTER_MAX_ZOOM;
const WC_MIN_LNG = 17.5;
const WC_MAX_LNG = 20.0;
const WC_MIN_LAT = -35.0;
const WC_MAX_LAT = -30.0;

/** Event name MapPage listens on to open the unit detail drawer. */
export const CAPEWISE_UNIT_SELECTED = 'capewise:unit-selected';

export interface SectionalUnitsLayerProps {
  visible: boolean;
  /** Sectional title units to render. Units without usable coordinates are skipped. */
  units: SectionalUnitRecord[];
  /** Parent erf id used for feature metadata + drawer context. */
  parentErfId?: string;
  /** Callback when a unit marker (or cluster centroid) is clicked. */
  onUnitSelect?: (unit: SectionalUnitRecord, lngLat: [number, number]) => void;
}

/**
 * Null-Island + extent guard. Rejects [0,0], non-finite values and
 * coordinates outside the Western Cape envelope. Exported so tests can pin
 * the contract without mounting a map. Coordinates are [lng, lat] EPSG:4326.
 */
export function isValidSectionalUnitCoordinate(coord: unknown): coord is [number, number] {
  if (!Array.isArray(coord) || coord.length !== 2) return false;
  const [lng, lat] = coord;
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false;
  if (lng < WC_MIN_LNG || lng > WC_MAX_LNG) return false;
  if (lat < WC_MIN_LAT || lat > WC_MAX_LAT) return false;
  return true;
}

function unitCoordinate(unit: SectionalUnitRecord): [number, number] | null {
  const center = (unit.metadata as { center?: [number, number] } | undefined)?.center;
  if (center && isValidSectionalUnitCoordinate(center)) return center;
  const meta = unit.metadata as Record<string, unknown> | undefined;
  const lng = meta && typeof meta.lng === 'number' ? meta.lng : undefined;
  const lat = meta && typeof meta.lat === 'number' ? meta.lat : undefined;
  if (lng !== undefined && lat !== undefined && isValidSectionalUnitCoordinate([lng, lat]))
    return [lng, lat];
  return null;
}

export function unitToFeature(
  unit: SectionalUnitRecord,
  index: number
): Feature<Point, SectionalUnitRecord & { index: number }> | null {
  const coord = unitCoordinate(unit);
  if (!coord) return null;
  const [lng, lat] = coord;
  return {
    type: 'Feature',
    id: String(unit.id ?? `sectional-unit-${index}`),
    geometry: { type: 'Point', coordinates: [lng, lat] },
    properties: { ...unit, index },
  };
}

type SectionalFeature = Feature<Point, SectionalUnitRecord & { index: number }>;

function SectionalUnitsLayer({
  visible,
  units,
  parentErfId,
  onUnitSelect,
}: SectionalUnitsLayerProps) {
  const mapRef = useMap();
  const tokens = readMapPaintTokens();
  const [features, setFeatures] = useState<SectionalFeature[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Fail-closed rights gate: only render when the layer is rights-approved.
  const rightsApproved = layerDataRights('sectional_units') === 'approved';

  useEffect(() => {
    if (!visible || !rightsApproved) {
      setFeatures([]);
      setError(null);
      return;
    }
    try {
      const built = units
        .map((u, i) => unitToFeature(u, i))
        .filter((f): f is SectionalFeature => f !== null && f.geometry.type === 'Point');
      if (built.length === 0 && units.length > 0) {
        setError('No renderable unit coordinates (all features rejected by bounds/Null-Island guard)');
        setFeatures([]);
      } else {
        setFeatures(built);
        setError(null);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Sectional units layer failed to build');
      setFeatures([]);
    }
  }, [visible, units, rightsApproved]);

  const collection: FeatureCollection = useMemo(
    () => ({ type: 'FeatureCollection', features }),
    [features]
  );

  // --- Interaction: click marker or cluster -> open unit detail drawer ---
  useEffect(() => {
    const mapInstance = mapRef.current?.getMap();
    if (!mapInstance) return;

    const emitUnitSelection = (unit: SectionalUnitRecord, lngLat: [number, number]) => {
      if (unit.id != null) {
        setPendingSectionalUnitSelection({
          parentErfId: parentErfId ?? null,
          unitId: String(unit.id),
        });
      }
      onUnitSelect?.(unit, lngLat);
      const detail = { unit, lngLat, parentErfId };
      const container = mapInstance.getContainer();
      container.dispatchEvent(
        new CustomEvent(CAPEWISE_UNIT_SELECTED, {
          bubbles: true,
          detail,
        })
      );
      if (!container.isConnected && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(CAPEWISE_UNIT_SELECTED, {
            bubbles: true,
            detail,
          })
        );
      }
    };

    const handleMarkerClick = (e: MapMouseEvent) => {
      const rendered = mapInstance.queryRenderedFeatures(e.point, {
        layers: [SECTIONAL_UNITS_LAYER_IDS.markers],
      });
      if (rendered.length === 0) return;
      const props = rendered[0].properties as SectionalUnitRecord & { index: number };
      const unit = { ...props };
      delete unit.index;
      const lngLat: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      emitUnitSelection(unit, lngLat);
    };

    const handleClusterClick = (e: MapMouseEvent) => {
      const rendered = mapInstance.queryRenderedFeatures(e.point, {
        layers: [SECTIONAL_UNITS_LAYER_IDS.clusters],
      });
      if (rendered.length === 0) return;
      const props = rendered[0].properties as {
        point_count?: number;
        point_count_abbreviated?: string;
      };
      const count = props.point_count ?? 0;
      // On cluster click, expand: fly to the cluster + select first unit if single.
      if (count === 1) {
        const geom = rendered[0].geometry;
        if (geom.type === 'Point') {
          const coords: [number, number] = geom.coordinates as [number, number];
          const markerFeatures = mapInstance.queryRenderedFeatures(e.point, {
            layers: [SECTIONAL_UNITS_LAYER_IDS.markers],
          });
          if (markerFeatures.length > 0) {
            const mProps = markerFeatures[0].properties as SectionalUnitRecord & { index: number };
            const unit = { ...mProps };
            delete unit.index;
            emitUnitSelection(unit, [coords[0], coords[1]]);
          }
        }
      } else {
        mapInstance.flyTo({
          center: [e.lngLat.lng, e.lngLat.lat],
          zoom: Math.min(mapInstance.getZoom() + 2, 17),
          duration: 800,
        });
      }
    };

    mapInstance.on('click', SECTIONAL_UNITS_LAYER_IDS.markers, handleMarkerClick);
    mapInstance.on('click', SECTIONAL_UNITS_LAYER_IDS.clusters, handleClusterClick);

    return () => {
      mapInstance.off('click', SECTIONAL_UNITS_LAYER_IDS.markers, handleMarkerClick);
      mapInstance.off('click', SECTIONAL_UNITS_LAYER_IDS.clusters, handleClusterClick);
    };
  }, [mapRef, onUnitSelect, parentErfId]);

  if (!visible || !rightsApproved) return null;
  if (error || features.length === 0) return null;

  const { clusterLayer, clusterBadgeLayer, markerLayer } = buildSectionalUnitsLayers(tokens);

  return (
    <Source
      id={SECTIONAL_UNITS_LAYER_IDS.source}
      type="geojson"
      data={collection}
      cluster={true}
      clusterRadius={CLUSTER_RADIUS}
      clusterMaxZoom={CLUSTER_MAX_ZOOM}
      promoteId="id"
    >
      <Layer {...clusterLayer} />
      <Layer {...clusterBadgeLayer} />
      <Layer {...markerLayer} />
    </Source>
  );
}

export function buildSectionalUnitsLayers(tokens: ReturnType<typeof readMapPaintTokens>): {
  clusterLayer: Extract<LayerProps, { type: 'circle' }>;
  clusterBadgeLayer: Extract<LayerProps, { type: 'symbol' }>;
  markerLayer: Extract<LayerProps, { type: 'circle' }>;
} {
  const clusterLayer: Extract<LayerProps, { type: 'circle' }> = {
    id: SECTIONAL_UNITS_LAYER_IDS.clusters,
    type: 'circle',
    source: SECTIONAL_UNITS_LAYER_IDS.source,
    filter: ['has', 'point_count'],
    minzoom: 0,
    maxzoom: CLUSTER_MAX_ZOOM,
    paint: {
      'circle-color': [
        'step',
        ['get', 'point_count'],
        tokens.accent ?? '#0e98d9',
        100,
        tokens.accentStrong ?? '#006699',
        500,
        '#075985',
      ],
      'circle-radius': [
        'step',
        ['get', 'point_count'],
        18,
        100,
        26,
        500,
        34,
      ],
      'circle-stroke-width': 2,
      'circle-stroke-color': tokens.halo ?? '#ffffff',
      'circle-opacity': 0.9,
    } as any,
  };

  const clusterBadgeLayer: Extract<LayerProps, { type: 'symbol' }> = {
    id: SECTIONAL_UNITS_LAYER_IDS.clusterBadge,
    type: 'symbol',
    source: SECTIONAL_UNITS_LAYER_IDS.source,
    filter: ['has', 'point_count'],
    minzoom: 0,
    maxzoom: CLUSTER_MAX_ZOOM,
    layout: {
      'text-field': '{point_count_abbreviated}',
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-allow-overlap': false,
    },
    paint: {
      'text-color': tokens.label ?? '#0f172a',
    } as any,
  };

  const markerLayer: Extract<LayerProps, { type: 'circle' }> = {
    id: SECTIONAL_UNITS_LAYER_IDS.markers,
    type: 'circle',
    source: SECTIONAL_UNITS_LAYER_IDS.source,
    filter: ['!', ['has', 'point_count']],
    minzoom: CLUSTER_MAX_ZOOM,
    paint: {
      'circle-color': tokens.fill ?? '#0e98d9',
      'circle-radius': 7,
      'circle-stroke-width': 2,
      'circle-stroke-color': tokens.halo ?? '#ffffff',
      'circle-opacity': 0.95,
    } as any,
  };

  return { clusterLayer, clusterBadgeLayer, markerLayer };
}

export { SectionalUnitsLayer };
export default SectionalUnitsLayer;
