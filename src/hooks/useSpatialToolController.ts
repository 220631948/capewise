/**
 * ============================================================
 * FILE: src/hooks/useSpatialToolController.ts
 * PURPOSE:
 *   Single wiring hook for /app/map spatial tools (Slice 2). Owns the
 *   useSpatialSelection + useParametricBuffer instances, buffer generate
 *   math, bbox fit-navigation, and the store-backed tool surface state
 *   (buffer layer / buffer panel / measuring / AI spatial builder) so
 *   MapPage keeps one source of truth and zones stay pure layout.
 *
 * RESPONSIBILITIES:
 *   - Instantiate the canonical selection + parametric-buffer hooks ONCE
 *     (MapPage must never instantiate them again — single spatial state)
 *   - Expose store-backed surfaces: showBuffer, isBufferPanelOpen,
 *     isMeasuringMode (derived from primary tool), showSpatialBuilder
 *   - Own generateBuffer math (Turf steps-64, EPSG:4326 guards, toasts)
 *   - Own selectAndFitFeature (bbox fitBounds with point-fly fallback)
 *   - Own clearSelection + flyTo helpers consumed by map zones
 *
 * ARCHITECTURE ROLE:
 *   Composition hook mounted once inside MapPage. Destructured names
 *   mirror the legacy MapPage locals so call sites keep working verbatim.
 *   GIS math lives HERE, never in zone/layout components (7C.14).
 *
 * KEY ELEMENTS:
 *   - SpatialToolController (interface contract)
 *   - useSpatialToolController(mapRef, getAllFeatures) hook
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - @turf/bbox (modular; never the barrel)
 *   - @/hooks/useSpatialSelection, @/hooks/useParametricBuffer
 *   - @/store/overlayRegistryStore (canonical tool-surface state)
 *   - @/components/ui/useToast (singleton toast queue)
 *
 * DATA FLOW:
 *   Input:  map camera ref, feature-collection factory (imported layers +
 *           drawings), user tool actions from zones/MapPage
 *   Output: unified tool state + math-bearing actions
 *
 * CHANGE NOTES:
 *   - 2026-10-04: Initial implementation per Slice 2 (store inversion +
 *     Tools-zone split). Buffer/measure/builder locals deleted from MapPage.
 *
 * AI AGENT NOTES:
 *   - Never re-instantiate useSpatialSelection/useParametricBuffer outside
 *     this hook — two instances would fork selection state.
 *   - EPSG:4326 [lng,lat] + Null-Island guards live in useParametricBuffer;
 *     do not bypass them here.
 * ============================================================
 */
import { useState } from 'react';
import type { MapRef } from 'react-map-gl/maplibre';
import { bbox } from '@turf/bbox';
import { useSpatialSelection } from '@/hooks/useSpatialSelection';
import { useParametricBuffer } from '@/hooks/useParametricBuffer';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { useToast } from '@/components/ui/useToast';

export type LngLatTuple = [number, number];

export interface SpatialToolController {
  /** Canonical spatial selection state (single instance) */
  spatialSelection: ReturnType<typeof useSpatialSelection>;
  /** Canonical parametric buffer state (single instance) */
  parametricBuffer: ReturnType<typeof useParametricBuffer>;
  /** Store-backed: buffer layer/tool active (primary tool 'buffer') */
  showBuffer: boolean;
  setShowBuffer: (open: boolean | ((prev: boolean) => boolean)) => void;
  /** Store-backed: buffer parameter panel expanded */
  isBufferPanelOpen: boolean;
  setIsBufferPanelOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  /** Store-backed: AI Spatial Query builder expanded (search surface) */
  showSpatialBuilder: boolean;
  setShowSpatialBuilder: (open: boolean) => void;
  /** Derived: measuring is primary tool 'measure' (INV-01 exclusive) */
  isMeasuringMode: boolean;
  setIsMeasuringMode: (next: boolean | ((prev: boolean) => boolean)) => void;
  /** Controller-local: buffer center pick-on-map sub-mode */
  isBufferPicking: boolean;
  setIsBufferPicking: (next: boolean | ((prev: boolean) => boolean)) => void;
  /** Controller-local: buffer/intersection error surface */
  intersectionError: string | null;
  setIntersectionError: (err: string | null) => void;
  /** Math: run Turf buffer generation over the current feature collection */
  generateBuffer: (selectedParcelCenter: LngLatTuple | null) => void;
  /** Math: fit the camera to a feature (bbox) and add it to the selection */
  selectAndFitFeature: (feature: GeoJSON.Feature) => void;
  /** Camera helper for zone-local navigation (similar parcels, etc.) */
  flyTo: (center: LngLatTuple, zoom?: number, duration?: number) => void;
  /** Clear selection + buffer error surface (Pill clear action) */
  clearSelection: () => void;
}

export function useSpatialToolController(opts: {
  mapRef: React.RefObject<MapRef | null>;
  getAllFeatures: () => unknown[];
}): SpatialToolController {
  const { mapRef, getAllFeatures } = opts;
  const { toast } = useToast();

  // === Canonical GIS math owners (single instances for the whole page) ===
  const spatialSelection = useSpatialSelection();
  const parametricBuffer = useParametricBuffer(null);

  // === Store-backed tool surfaces (Zustand canonical — Slice 2) ===
  const showBuffer = useOverlayRegistry((s) => s.showBuffer);
  const setShowBuffer = useOverlayRegistry((s) => s.setShowBuffer);
  const isBufferPanelOpen = useOverlayRegistry((s) => s.isBufferPanelOpen);
  const setIsBufferPanelOpen = useOverlayRegistry((s) => s.setBufferPanelOpen);
  const showSpatialBuilder = useOverlayRegistry((s) => s.showSpatialBuilder);
  const setShowSpatialBuilder = useOverlayRegistry((s) => s.setSpatialBuilderOpen);
  const activePrimaryTool = useOverlayRegistry((s) => s.activePrimaryTool);
  const setActivePrimaryTool = useOverlayRegistry((s) => s.setActivePrimaryTool);

  // === Controller-local interaction state ===
  const [isBufferPicking, setIsBufferPickingRaw] = useState(false);
  const [intersectionError, setIntersectionError] = useState<string | null>(null);

  const setIsBufferPicking = (next: boolean | ((prev: boolean) => boolean)) =>
    setIsBufferPickingRaw((prev) => (typeof next === 'function' ? next(prev) : next));

  const isMeasuringMode = activePrimaryTool === 'measure';
  const setIsMeasuringMode = (next: boolean | ((prev: boolean) => boolean)) => {
    const on = typeof next === 'function' ? next(activePrimaryTool === 'measure') : next;
    // Store transition claims/releases the primary-tool slot (INV-01):
    // turning measure on yields buffer surfaces, turning it off releases it.
    setActivePrimaryTool(on ? 'measure' : 'none');
  };

  const generateBuffer = (selectedParcelCenter: LngLatTuple | null) => {
    let centerToUse: LngLatTuple | null = parametricBuffer.center ?? selectedParcelCenter;
    if (!centerToUse && selectedParcelCenter) {
      parametricBuffer.setCenter(selectedParcelCenter);
      centerToUse = selectedParcelCenter;
    }
    if (!centerToUse) {
      toast({
        title: 'No center',
        description: 'Pick a center via selected parcel or map click.',
        variant: 'destructive',
      });
      return;
    }
    const allFeatures = getAllFeatures();
    try {
      const result = parametricBuffer.generate({
        center: centerToUse,
        distance: parametricBuffer.distance,
        unit: parametricBuffer.unit,
        allFeatures: allFeatures as unknown[],
      });
      if (result) {
        setIntersectionError(null);
        toast({
          title: 'Buffer generated',
          description: `Turf buffer steps 64 • ${parametricBuffer.distance} ${parametricBuffer.unit} • EPSG:4326`,
        });
      } else if (parametricBuffer.error) {
        setIntersectionError(parametricBuffer.error);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setIntersectionError(msg);
    }
  };

  const selectAndFitFeature = (feature: GeoJSON.Feature) => {
    try {
      const b = bbox(feature as any);
      mapRef.current?.fitBounds(
        [
          [b[0], b[1]],
          [b[2], b[3]],
        ],
        { padding: 80, duration: 900, maxZoom: 18 },
      );
    } catch {
      const lngLat = (feature.geometry as GeoJSON.Point)?.coordinates as
        | LngLatTuple
        | undefined;
      if (lngLat) mapRef.current?.flyTo({ center: lngLat, zoom: 17, duration: 900 });
    }
    // Reflect the row click in the selection so the attribute table matches.
    try {
      spatialSelection.toggleOne(feature);
    } catch {
      // Geometry not selectable — camera move above is the feedback.
    }
  };

  const flyTo = (center: LngLatTuple, zoom = 17.5, duration = 1200) => {
    mapRef.current?.flyTo({ center, zoom, duration });
  };

  const clearSelection = () => {
    spatialSelection.clear();
    setIntersectionError(null);
    toast({
      title: 'Selection cleared',
      description: 'All selected features have been cleared.',
    });
  };

  return {
    spatialSelection,
    parametricBuffer,
    showBuffer,
    setShowBuffer,
    isBufferPanelOpen,
    setIsBufferPanelOpen,
    showSpatialBuilder,
    setShowSpatialBuilder,
    isMeasuringMode,
    setIsMeasuringMode,
    isBufferPicking,
    setIsBufferPicking,
    intersectionError,
    setIntersectionError,
    generateBuffer,
    selectAndFitFeature,
    flyTo,
    clearSelection,
  };
}
