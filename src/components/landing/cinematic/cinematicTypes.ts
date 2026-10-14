/**
 * ============================================================
 * FILE: src/components/landing/cinematic/cinematicTypes.ts
 * PURPOSE:
 *   Type definitions and contracts for the CapeWise Cinematic
 *   Geospatial Landing Page Transformation.
 *
 * RESPONSIBILITIES:
 *   - Define camera poses, keyframes, and normalized timeline state
 *   - Define layer visibility maps for cinematic storytelling
 *   - Define interaction modes for user takeover and film resumption
 *   - Export bridge interface for imperative MapLibre camera mutation
 *
 * ARCHITECTURE ROLE:
 *   Core type contract shared across CinematicMapCanvas, ScrollDirector,
 *   CameraController, and SceneOverlays.
 *
 * INVARIANTS:
 *   - All geographic coordinates strictly in EPSG:4326 [lng, lat]
 *   - Pitch clamped between 0 and 60 degrees (MapLibre hardware limit)
 *   - Normalized progress strictly bounded in [0.0, 1.0]
 * ============================================================
 */

export interface CinematicCameraPose {
  lng: number;
  lat: number;
  zoom: number;
  pitch: number;
  bearing: number;
  exaggeration?: number;
}

export type CinematicActId =
  | 'act-1-macro'
  | 'act-2-terrain'
  | 'act-3-intelligence'
  | 'act-4-sandbox'
  | 'act-5-commercial'
  | 'act-6-conversion';

export interface CinematicLayerState {
  buildings: boolean;
  parcels: boolean;
  analysis: boolean;
  flows: boolean;
  terrain: boolean;
  corridors: boolean;
}

export interface CinematicKeyframe {
  progress: number;
  camera: CinematicCameraPose;
  layers: Partial<CinematicLayerState>;
  actId: CinematicActId;
  label: string;
}

export type InteractionMode = 'CINEMATIC_SCROLL' | 'USER_EXPLORING' | 'RESUMING';

export interface CinematicCanvasBridge {
  isReady: boolean;
  getMap: () => any | null;
  jumpToPose: (pose: CinematicCameraPose) => void;
  flyToPose: (pose: CinematicCameraPose, durationMs?: number) => void;
  setLayerState: (layers: Partial<CinematicLayerState>) => void;
  setInteractionMode: (mode: InteractionMode) => void;
  resetToTimeline: (progress: number) => void;
}
