/**
 * ============================================================
 * FILE: src/components/landing/heroCanvasTypes.ts
 * PURPOSE:
 *   Defines the shared runtime contract between the unified hero
 *   MapLibre canvas (TerrainHeroMap) and the UI overlays that drive
 *   it (SandboxPanel, LayerToggles, HeroSection). This module is the
 *   single source of truth for layer toggle ids, camera targets, and
 *   the imperative bridge Surface that lets overlays mutate camera
 *   and layers without owning a second MapLibre instance.
 *
 * RESPONSIBILITIES:
 *   - Export LayerToggleId, CameraTarget, InspectSelection types
 *   - Export HeroCanvasBridge (imperative handle implemented by
 *     TerrainHeroMap via forwardRef/useImperativeHandle)
 *   - Export HeroSceneDataBundle (shape of the static hero dataset)
 *
 * ARCHITECTURE ROLE:
 *   Consumed by TerrainHeroMap (implements HeroCanvasBridge and
 *   consumes HeroSceneDataBundle), SandboxPanel/LayerToggles
 *   (consume HeroCanvasBridge), and HeroSection (orchestrates).
 *   Kept runtime-light: no maplibre import, no side effects, so
 *   overlays and the static data chunk can import it safely.
 *
 * KEY ELEMENTS:
 *   - LayerToggleId = 'buildings' | 'parcels' | 'analysis' | 'flows'
 *   - CameraTarget, InspectSelection, HeroCanvasBridge, HeroSceneDataBundle
 *
 * DEPENDENCIES:
 *   - import type { FeatureCollection, LineString, Polygon } from 'geojson'
 *
 * DATA FLOW:
 *   Input:
 *     - HeroSceneDataBundle shape produced by heroSceneData.ts
 *     - Calls from SandboxPanel/LayerToggles into HeroCanvasBridge
 *   Output:
 *     - heroCanvas types consumed by the hero components
 *
 * CHANGE NOTES:
 *   - Bridges are imperative on purpose: the overlay layer must not
 *     own a second WebGL context (single-canvas constraint).
 *   - Center coordinates are WGS84 [longitude, latitude] (EPSG:4326);
 *     never swap the tuple order.
 *   - setAnalysisRing replaces the live ring source; clearAnalysisRing
 *     empties it back to the static hero rings.
 *
 * AI AGENT NOTES:
 *   - Do not add MapLibre, Turf, or React imports to this module.
 *   - Keep LayerToggleId in sync with every layer group added in
 *     TerrainHeroMap; unknown ids are ignored by setLayerVisible.
 *   - EPSG + Null-Island guards live in TerrainHeroMap, not here.
 * ============================================================
 */
import type {
  FeatureCollection,
  LineString,
  Polygon,
} from "geojson";

/** Identifiers of the hero layer groups a user can toggle. */
export type LayerToggleId = "buildings" | "parcels" | "analysis" | "flows";

/** Static attributes carried by each hero parcel feature. */
export interface ParcelAttributes {
  erfNo: string;
  address: string;
  zoning: string;
  ward: string;
}

/** Ring metadata for the pre-computed analysis bands. */
export interface RingProperties {
  radiusKm: number;
}

/** Metadata for the animated data-flow line features. */
export interface FlowProperties {
  flowId: string;
  label: string;
}

/** Camera positioning target in EPSG:4326 longitude/latitude. */
export interface CameraTarget {
  center: [number, number];
  zoom: number;
  pitch?: number;
  bearing?: number;
}

/** Parcel selected for the detail readout in the sandbox overlay. */
export interface InspectSelection {
  erfNo: string;
  address: string;
  zoning: string;
  lng: number;
  lat: number;
}

/** Layers exposed by the unified canvas today. */
export type LayerVisibility = Record<LayerToggleId, boolean>;

/** Spatial stage modes: macro planetary orbit vs high-density urban district massing. */
export type SpatialStageMode = "orbit" | "district";

/**
 * Imperative handle implemented by TerrainHeroMap. Overlays must drive
 * the canvas exclusively through this surface (single WebGL instance).
 */
export interface HeroCanvasBridge {
  /** Whether the map style is fully loaded and interactions are safe. */
  readonly ready: boolean;
  /** Current spatial stage mode (orbit or district). */
  readonly mode: SpatialStageMode;
  /** Current visibility of each togglable layer group. */
  readonly layers: LayerVisibility;
  /** Switch between planetary orbit and district urban massing. */
  setSpatialMode(mode: SpatialStageMode): void;
  /** Toggle a layer group; unknown ids are ignored. */
  setLayerVisible(id: LayerToggleId, visible: boolean): void;
  /** Fly the camera to a target with an optional duration in ms. */
  flyTo(target: CameraTarget, opts?: { durationMs?: number }): void;
  /** Replace the live analysis-ring source with a caller polygon. */
  setAnalysisRing(polygon: Polygon | FeatureCollection<Polygon>): void;
  /** Clear the live analysis ring, restoring static hero rings. */
  clearAnalysisRing(): void;
  /** Show or clear the parcel highlight for the inspect readout. */
  setInspectedFeature(selection: InspectSelection | null): void;
}

/** The complete static hero dataset emitted by heroSceneData.ts. */
export interface HeroSceneDataBundle {
  sceneCenter: [number, number];
  parcels: FeatureCollection<Polygon, ParcelAttributes>;
  rings: FeatureCollection<Polygon, RingProperties>;
  flows: FeatureCollection<LineString, FlowProperties>;
  macroFlows: FeatureCollection<LineString, FlowProperties>;
}