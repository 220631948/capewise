/** * ============================================================
 * FILE: src/components/map/SectionalUnitsLayer.tsx
 * PURPOSE:
 *   Renders sectional title units (points over their parent erf) as a
 *   MapLibre GL clustered GeoJSON layer. Units cluster below zoom 16 with
 *   count badges and break out into individual clickable markers at
 *   zoom >= 16. Clicking a marker or single-leaf cluster opens the unit
 *   detail drawer via a bubbling capewise:unit-selected event plus
 *   onUnitSelect(unit, lngLat). Clicking a multi-unit cluster zooms to
 *   its expansion zoom or opens a stacked-unit picker when units share
 *   coordinates.
 *
 * RESPONSIBILITIES:
 *   - Build GeoJSON Point features from SectionalUnitRecord[] with
 *     promoteId so feature-state hover/click works
 *   - Reject [0,0] and coordinates outside Western Cape bounds
 *     [-35,-30] to [17.5,20] (lng, lat) before features reach the map
 *   - Mount a clustered GeoJSON source (clusterRadius 50px,
 *     clusterMaxZoom 15) with cluster circles + count badge symbol
 *   - Render individual markers at zoom >= 16, clusters below, and
 *     highlight the active selectedUnitId marker via readMapPaintTokens()
 *   - Click: dispatch bubbling capewise:unit-selected + call onUnitSelect
 *   - Cluster click: resolve leaves with getClusterLeaves and
 *     getClusterExpansionZoom; show stacked-unit picker when co-located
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
 *   - isValidSectionalUnitCoordinate (bounds guard, exported)
 *   - unitToFeature (GeoJSON feature builder with promoteId)
 *   - buildMarkerLayerPaint, areLeavesCoLocated, createSectionalUnitsClickHandlers
 *   - StackedUnitPickerCard (stacked-unit picker popover body)
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (useMap, Source, Layer, Popup, type MapMouseEvent)
 *   - lucide-react (X)
 *   - ./maplibreTokens (readMapPaintTokens, type MapPaintTokens)
 *   - @/registry/mapLayerRegistry (layerDataRights)
 *   - @/types/sectionalTitle (SectionalUnitRecord)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: visible, units, parentErfId, selectedUnitId, onUnitSelect
 *   Output: Clustered + individual unit markers and stacked-unit picker
 *   Events: bubbling capewise:unit-selected CustomEvent (detail: { unit, lngLat, parentErfId })
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Set bubbles: true on capewise:unit-selected, highlight
 *     selectedUnitId marker using readMapPaintTokens(), replace dead
 *     markers query in handleClusterClick with getClusterLeaves and
 *     getClusterExpansionZoom, and add stacked-unit picker popover for
 *     co-located units.
 * ============================================================ */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useMap, Source, Layer, Popup } from 'react-map-gl/maplibre';
import type { LayerProps, MapMouseEvent } from 'react-map-gl/maplibre';
import type { Feature, FeatureCollection, Point } from 'geojson';
import { readMapPaintTokens, type MapPaintTokens } from './maplibreTokens';
import { layerDataRights } from '@/registry/mapLayerRegistry';
import { cn } from '@/lib/utils';
import type { SectionalUnitRecord } from '@/types/sectionalTitle';

export const SECTIONAL_UNITS_LAYER_IDS = {
  source: 'sectional-units-source',
  clusters: 'sectional-units-clusters',
  clusterBadge: 'sectional-units-cluster-badge',
  markers: 'sectional-units-markers',
} as const;

export const CLUSTER_RADIUS = 50; // px
export const CLUSTER_MAX_ZOOM = 15; // clusters below this zoom; individual markers at >= 16
export const UNIT_MARKER_MIN_ZOOM = 16;
const WC_MIN_LNG = 17.5;
const WC_MAX_LNG = 20.0;
const WC_MIN_LAT = -35.0;
const WC_MAX_LAT = -30.0;
const CO_LOCATED_EPSILON_DEG = 1e-6;
const MAX_CLUSTER_LEAVES = 100;

/** Event name MapPage / SectionalUnitsTab listens on to open the unit detail drawer. */
export const CAPEWISE_UNIT_SELECTED = 'capewise:unit-selected';

export interface SectionalUnitsLayerProps {
  visible: boolean;
  /** Sectional title units to render. Units without usable coordinates are skipped. */
  units: SectionalUnitRecord[];
  /** Parent erf id used for feature metadata + drawer context. */
  parentErfId?: string;
  /** Currently selected unit ID (lifted to MapPage) for marker highlight. */
  selectedUnitId?: string | null;
  /** Callback when a unit marker (or cluster leaf / stacked picker item) is clicked. */
  onUnitSelect?: (unit: SectionalUnitRecord, lngLat: [number, number]) => void;
}

export interface StackedUnitPickerState {
  lngLat: [number, number];
  units: SectionalUnitRecord[];
}

interface ClusterGeoJSONSourceLike {
  getClusterLeaves?: (
    clusterId: number,
    limit: number,
    offset: number,
  ) => Promise<GeoJSON.Feature[]>;
  getClusterExpansionZoom?: (clusterId: number) => Promise<number>;
}

export interface SectionalUnitsMapLike {
  queryRenderedFeatures: (
    point: MapMouseEvent['point'],
    options?: { layers?: string[] },
  ) => Array<{
    geometry: GeoJSON.Geometry;
    properties?: Record<string, unknown> | null;
  }>;
  getSource?: (id: string) => unknown;
  getContainer: () => EventTarget;
  getZoom: () => number;
  flyTo: (options: { center: [number, number]; zoom: number; duration?: number }) => void;
  on: (event: string, layerId: string, handler: (e: MapMouseEvent) => void) => void;
  off: (event: string, layerId: string, handler: (e: MapMouseEvent) => void) => void;
}

/**
 * Extent guard. Rejects [0,0], non-finite values and coordinates outside the
 * Western Cape envelope. Exported so tests can pin the contract without
 * mounting a map. Coordinates are [lng, lat] EPSG:4326.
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
  index: number,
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

/** Returns true when 2+ leaf coordinates are co-located and cannot separate on zoom. */
export function areLeavesCoLocated(coordsList: ReadonlyArray<[number, number]>): boolean {
  if (coordsList.length < 2) return false;
  const [baseLng, baseLat] = coordsList[0];
  return coordsList.every(
    ([lng, lat]) =>
      Math.abs(lng - baseLng) <= CO_LOCATED_EPSILON_DEG &&
      Math.abs(lat - baseLat) <= CO_LOCATED_EPSILON_DEG,
  );
}

/** Builds marker circle paint with active selectedUnitId highlight using design tokens. */
export function buildMarkerLayerPaint(
  tokens: MapPaintTokens,
  selectedUnitId?: string | null,
): Record<string, unknown> {
  const defaultFill = tokens.fill ?? '#0e98d9';
  const defaultHalo = tokens.halo ?? '#ffffff';
  const selectedFill = tokens.accentStrong ?? tokens.line ?? defaultFill;
  const selectedStroke = tokens.accent ?? defaultHalo;
  const activeId = selectedUnitId ? String(selectedUnitId) : '';

  if (!activeId) {
    return {
      'circle-color': defaultFill,
      'circle-radius': 7,
      'circle-stroke-width': 2,
      'circle-stroke-color': defaultHalo,
      'circle-opacity': 0.95,
    };
  }

  const isSelectedExpr = ['==', ['to-string', ['get', 'id']], activeId];
  return {
    'circle-color': ['case', isSelectedExpr, selectedFill, defaultFill],
    'circle-radius': ['case', isSelectedExpr, 10, 7],
    'circle-stroke-width': ['case', isSelectedExpr, 3, 2],
    'circle-stroke-color': ['case', isSelectedExpr, selectedStroke, defaultHalo],
    'circle-opacity': 0.95,
  };
}

function resolveUnitFromProperties(
  props: Record<string, unknown> | null | undefined,
  units: SectionalUnitRecord[],
): SectionalUnitRecord | null {
  if (!props) return null;
  const rawId = props.id;
  if (rawId != null) {
    const matched = units.find((u) => String(u.id) === String(rawId));
    if (matched) return matched;
  }
  const cloned = { ...props } as Record<string, unknown>;
  delete cloned.index;
  if (cloned.id == null) return null;
  return cloned as unknown as SectionalUnitRecord;
}

export interface CreateSectionalUnitsClickHandlersOptions {
  mapInstance: SectionalUnitsMapLike;
  units: SectionalUnitRecord[];
  parentErfId?: string;
  onUnitSelect?: (unit: SectionalUnitRecord, lngLat: [number, number]) => void;
  onOpenStackedPicker: (picker: StackedUnitPickerState) => void;
  onCloseStackedPicker: () => void;
  isMounted?: () => boolean;
}

export function createSectionalUnitsClickHandlers({
  mapInstance,
  units,
  parentErfId,
  onUnitSelect,
  onOpenStackedPicker,
  onCloseStackedPicker,
  isMounted = () => true,
}: CreateSectionalUnitsClickHandlersOptions) {
  const dispatchUnitSelected = (unit: SectionalUnitRecord, lngLat: [number, number]) => {
    onUnitSelect?.(unit, lngLat);
    mapInstance.getContainer().dispatchEvent(
      new CustomEvent(CAPEWISE_UNIT_SELECTED, {
        bubbles: true,
        detail: { unit, lngLat, parentErfId },
      }),
    );
  };

  const handleMarkerClick = (e: MapMouseEvent) => {
    const rendered = mapInstance.queryRenderedFeatures(e.point, {
      layers: [SECTIONAL_UNITS_LAYER_IDS.markers],
    });
    if (rendered.length === 0) return;
    const unit = resolveUnitFromProperties(rendered[0].properties, units);
    if (!unit) return;
    const lngLat: [number, number] = [e.lngLat.lng, e.lngLat.lat];
    onCloseStackedPicker();
    dispatchUnitSelected(unit, lngLat);
  };

  const handleClusterClick = async (e: MapMouseEvent) => {
    const rendered = mapInstance.queryRenderedFeatures(e.point, {
      layers: [SECTIONAL_UNITS_LAYER_IDS.clusters],
    });
    if (rendered.length === 0) return;

    const clusterFeature = rendered[0];
    const props = (clusterFeature.properties ?? {}) as {
      cluster_id?: number;
      point_count?: number;
    };
    const count = props.point_count ?? 0;
    const clusterId = props.cluster_id;
    const coords: [number, number] =
      clusterFeature.geometry.type === 'Point'
        ? (clusterFeature.geometry.coordinates as [number, number])
        : [e.lngLat.lng, e.lngLat.lat];

    const source = mapInstance.getSource?.(SECTIONAL_UNITS_LAYER_IDS.source) as
      | ClusterGeoJSONSourceLike
      | undefined;

    if (!source || typeof clusterId !== 'number' || typeof source.getClusterLeaves !== 'function') {
      if (count > 1) {
        mapInstance.flyTo({
          center: coords,
          zoom: Math.min(mapInstance.getZoom() + 2, 17),
          duration: 600,
        });
      }
      return;
    }

    let leaves: GeoJSON.Feature[];
    try {
      const limit = Math.min(Math.max(count, 1), MAX_CLUSTER_LEAVES);
      leaves = await source.getClusterLeaves(clusterId, limit, 0);
    } catch {
      return;
    }

    if (!isMounted() || !Array.isArray(leaves) || leaves.length === 0) return;

    const resolvedLeaves: Array<{ unit: SectionalUnitRecord; lngLat: [number, number] }> = [];
    for (const leaf of leaves) {
      const unit = resolveUnitFromProperties(
        (leaf.properties ?? null) as Record<string, unknown> | null,
        units,
      );
      if (!unit) continue;
      const leafCoords: [number, number] =
        leaf.geometry && leaf.geometry.type === 'Point'
          ? (leaf.geometry.coordinates as [number, number])
          : coords;
      resolvedLeaves.push({ unit, lngLat: leafCoords });
    }

    if (resolvedLeaves.length === 0) return;

    if (count === 1 || resolvedLeaves.length === 1) {
      onCloseStackedPicker();
      dispatchUnitSelected(resolvedLeaves[0].unit, resolvedLeaves[0].lngLat);
      return;
    }

    // Stacked units at identical coordinates cannot separate on zoom — show picker.
    if (areLeavesCoLocated(resolvedLeaves.map((l) => l.lngLat))) {
      onOpenStackedPicker({
        lngLat: coords,
        units: resolvedLeaves.map((l) => l.unit),
      });
      return;
    }

    let expansionZoom = Number.NaN;
    if (typeof source.getClusterExpansionZoom === 'function') {
      try {
        expansionZoom = await source.getClusterExpansionZoom(clusterId);
      } catch {
        expansionZoom = Number.NaN;
      }
    }

    if (!isMounted()) return;

    const currentZoom = mapInstance.getZoom();
    if (Number.isFinite(expansionZoom) && expansionZoom > currentZoom && expansionZoom <= 22) {
      onCloseStackedPicker();
      mapInstance.flyTo({
        center: coords,
        zoom: Math.min(Math.max(expansionZoom, currentZoom + 1), 18),
        duration: 600,
      });
    } else {
      onOpenStackedPicker({
        lngLat: coords,
        units: resolvedLeaves.map((l) => l.unit),
      });
    }
  };

  return {
    handleMarkerClick,
    handleClusterClick,
    dispatchUnitSelected,
  };
}

export interface StackedUnitPickerCardProps {
  units: SectionalUnitRecord[];
  selectedUnitId?: string | null;
  onSelect: (unit: SectionalUnitRecord) => void;
  onClose: () => void;
}

export const StackedUnitPickerCard: React.FC<StackedUnitPickerCardProps> = ({
  units,
  selectedUnitId,
  onSelect,
  onClose,
}) => {
  const sortedUnits = useMemo(
    () => [...units].sort((a, b) => a.sectionNumber - b.sectionNumber),
    [units],
  );

  return (
    <div
      role="dialog"
      aria-label="Select a stacked sectional unit"
      className="min-w-[220px] max-w-[260px] rounded-xl border border-border-default/80 bg-elevated/95 text-fg-primary shadow-lg overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border-default/80 bg-muted/40">
        <span className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary tabular-nums">
          Units at location ({sortedUnits.length})
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close unit picker"
          className="inline-flex items-center justify-center min-h-[28px] min-w-[28px] rounded-md text-fg-secondary hover:text-fg-primary hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <ul className="max-h-56 overflow-y-auto divide-y divide-border-default/60 p-1">
        {sortedUnits.map((unit) => {
          const isSelected = Boolean(selectedUnitId && String(selectedUnitId) === String(unit.id));
          return (
            <li key={unit.id}>
              <button
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelect(unit)}
                className={cn(
                  'w-full min-h-[36px] px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  isSelected
                    ? 'bg-primary-500/15 text-primary-600 dark:text-primary-400 font-semibold'
                    : 'text-fg-primary hover:bg-muted/60',
                )}
              >
                <span className="font-mono tabular-nums font-semibold">
                  Section {unit.sectionNumber}
                  {unit.doorNumber ? ` · Door ${unit.doorNumber}` : ''}
                </span>
                <span className="font-mono tabular-nums text-[11px] text-fg-secondary shrink-0">
                  {unit.floorAreaM2 > 0 ? `${unit.floorAreaM2} m²` : unit.useType}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

type SectionalFeature = Feature<Point, SectionalUnitRecord & { index: number }>;

function SectionalUnitsLayer({
  visible,
  units,
  parentErfId,
  selectedUnitId,
  onUnitSelect,
}: SectionalUnitsLayerProps) {
  const mapRef = useMap();
  const tokens = readMapPaintTokens();
  const [features, setFeatures] = useState<SectionalFeature[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [stackedPicker, setStackedPicker] = useState<StackedUnitPickerState | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Fail-closed rights gate: only render when the layer is rights-approved.
  const rightsApproved = layerDataRights('sectional_units') === 'approved';

  useEffect(() => {
    if (!visible || !rightsApproved) {
      setFeatures([]);
      setError(null);
      setStackedPicker(null);
      return;
    }
    try {
      const built = units
        .map((u, i) => unitToFeature(u, i))
        .filter((f): f is SectionalFeature => f !== null && f.geometry.type === 'Point');
      if (built.length === 0 && units.length > 0) {
        setError('No renderable unit coordinates (all features rejected by coordinate bounds guard)');
      }
      setFeatures(built);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Sectional units layer failed to build');
      setFeatures([]);
    }
  }, [visible, units, rightsApproved]);

  // Reset stacked-unit picker when parent erf or unit roster changes.
  useEffect(() => {
    setStackedPicker(null);
  }, [parentErfId, units]);

  const collection: FeatureCollection = useMemo(
    () => ({ type: 'FeatureCollection', features }),
    [features],
  );

  const handleCloseStackedPicker = useCallback(() => {
    setStackedPicker(null);
  }, []);

  const handlePickerSelectUnit = useCallback(
    (unit: SectionalUnitRecord) => {
      if (!stackedPicker) return;
      const mapInstance = mapRef.current?.getMap();
      const lngLat = stackedPicker.lngLat;
      setStackedPicker(null);
      onUnitSelect?.(unit, lngLat);
      mapInstance?.getContainer().dispatchEvent(
        new CustomEvent(CAPEWISE_UNIT_SELECTED, {
          bubbles: true,
          detail: { unit, lngLat, parentErfId },
        }),
      );
    },
    [mapRef, onUnitSelect, parentErfId, stackedPicker],
  );

  // --- Interaction: click marker or cluster -> open unit detail drawer or stacked picker ---
  useEffect(() => {
    const mapInstance = mapRef.current?.getMap() as unknown as SectionalUnitsMapLike | undefined;
    if (!mapInstance) return;

    const { handleMarkerClick, handleClusterClick } = createSectionalUnitsClickHandlers({
      mapInstance,
      units,
      parentErfId,
      onUnitSelect,
      onOpenStackedPicker: setStackedPicker,
      onCloseStackedPicker: handleCloseStackedPicker,
      isMounted: () => isMountedRef.current,
    });

    const onClusterClick = (e: MapMouseEvent) => {
      void handleClusterClick(e);
    };

    mapInstance.on('click', SECTIONAL_UNITS_LAYER_IDS.markers, handleMarkerClick);
    mapInstance.on('click', SECTIONAL_UNITS_LAYER_IDS.clusters, onClusterClick);

    return () => {
      mapInstance.off('click', SECTIONAL_UNITS_LAYER_IDS.markers, handleMarkerClick);
      mapInstance.off('click', SECTIONAL_UNITS_LAYER_IDS.clusters, onClusterClick);
    };
  }, [mapRef, units, onUnitSelect, parentErfId, handleCloseStackedPicker]);

  const markerPaint = useMemo(
    () => buildMarkerLayerPaint(tokens, selectedUnitId),
    [tokens, selectedUnitId],
  );

  if (!visible || !rightsApproved) return null;
  if (error) return null;

  const clusterLayer: LayerProps = {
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
    } as unknown as NonNullable<Extract<LayerProps, { type: 'circle' }>['paint']>,
  };

  const clusterBadgeLayer: LayerProps = {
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
    } as unknown as NonNullable<Extract<LayerProps, { type: 'symbol' }>['paint']>,
  };

  const markerLayer: LayerProps = {
    id: SECTIONAL_UNITS_LAYER_IDS.markers,
    type: 'circle',
    source: SECTIONAL_UNITS_LAYER_IDS.source,
    filter: [
      'all',
      ['!', ['has', 'point_count']],
      ['>=', ['zoom'], UNIT_MARKER_MIN_ZOOM],
    ],
    paint: markerPaint as unknown as NonNullable<Extract<LayerProps, { type: 'circle' }>['paint']>,
  };

  return (
    <>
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
      {stackedPicker && (
        <Popup
          longitude={stackedPicker.lngLat[0]}
          latitude={stackedPicker.lngLat[1]}
          onClose={handleCloseStackedPicker}
          closeButton={false}
          closeOnClick={false}
          focusAfterOpen={false}
          offset={12}
          maxWidth="280px"
          className="z-[var(--z-dock,40)] !p-0"
        >
          <StackedUnitPickerCard
            units={stackedPicker.units}
            selectedUnitId={selectedUnitId}
            onSelect={handlePickerSelectUnit}
            onClose={handleCloseStackedPicker}
          />
        </Popup>
      )}
    </>
  );
}

export { SectionalUnitsLayer };
export default SectionalUnitsLayer;
