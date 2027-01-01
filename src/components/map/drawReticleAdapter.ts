/**
 * ============================================================
 * FILE: src/components/map/drawReticleAdapter.ts
 * PURPOSE:
 *   Pure, MapLibre-runtime-free adapter for center-reticle vertex placement
 *   and single-pointer / keyboard vertex and feature nudging on top of
 *   DrawControl (@mapbox/mapbox-gl-draw).
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates (rejecting [0, 0] and out-of-range latitude)
 *   - Build and update live preview features for point, line, polygon, and rectangle drafts
 *   - Commit completed reticle shapes through MapboxDraw and emit standard draw.create events
 *   - Extract editable vertices, cycle vertex indices, nudge vertices or whole features by
 *     selectable meter steps, and move vertices/features to the reticle center
 *   - Emit standard draw.update events so MapPage onDrawCreate and onDrawUpdate run unchanged
 *   - Gate keyboard shortcuts when focus is inside editable inputs or open modal dialogs
 *
 * ARCHITECTURE ROLE:
 *   Shared geometry and DrawControl command adapter consumed by MapDrawAssistBar
 *   and unit-tested directly without WebGL.
 *
 * KEY ELEMENTS:
 *   - isReticleActiveMode, isDrawCreationMode
 *   - dropReticleVertex, undoReticleVertex, finishReticleShape, cancelReticleDraft
 *   - extractEditableVertices, cycleVertexIndex, nudgeCoordinateMeters
 *   - updateFeatureVertex, translateFeatureMeters, moveFeatureToCenter, commitFeatureEdit
 *   - isDrawShortcutBlocked, isInteractiveKeyboardTarget
 *
 * DEPENDENCIES:
 *   - @/pages/app/map/mapDrawModeControl (MapboxDrawControlMode type only)
 *
 * DATA FLOW:
 *   Input: MapboxDraw-like control instance, map event emitter, reticle [lng, lat], draft/edit state
 *   Output: Updated draft state, GeoJSON features, standard draw.create / draw.update events
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for WCAG 2.2 SC 2.1.1 (Keyboard) and SC 2.5.7
 *     (Dragging Movements) compliance across all four DrawControl workflows.
 *
 * AI AGENT NOTES:
 *   - Interchange coordinates are always EPSG:4326 [longitude, latitude].
 *   - Never import MapLibre or @mapbox/mapbox-gl-draw runtime values here so
 *     this module stays lightweight and testable in Node/JSDOM.
 * ============================================================
 */

import type { MapboxDrawControlMode } from '@/pages/app/map/mapDrawModeControl';

export type LngLatTuple = [number, number];
export type CardinalDirection = 'north' | 'south' | 'east' | 'west';
export type DrawCreationMode = 'draw_point' | 'draw_line_string' | 'draw_polygon' | 'draw_rectangle';

export const MAX_MERCATOR_LAT = 85.0511;
export const METERS_PER_DEGREE_LAT = 111_320;
export const NUDGE_STEP_METERS_OPTIONS = [1, 5, 25, 100] as const;
export type NudgeStepMeters = (typeof NUDGE_STEP_METERS_OPTIONS)[number];

export interface DrawControlLike {
  add: (geojson: GeoJSON.Feature | GeoJSON.FeatureCollection) => string[];
  get: (featureId: string) => GeoJSON.Feature | undefined;
  getAll: () => GeoJSON.FeatureCollection;
  getSelected?: () => GeoJSON.FeatureCollection;
  delete: (featureIds: string | string[]) => unknown;
  changeMode: (mode: string, options?: Record<string, unknown>) => unknown;
  getMode?: () => string;
}

export interface MapEventEmitterLike {
  fire?: (type: string, data?: Record<string, unknown>) => unknown;
}

export interface ReticleDraftState {
  mode: DrawCreationMode;
  vertices: LngLatTuple[];
  previewFeatureId: string | null;
}

export interface ReticleActionResult {
  draft: ReticleDraftState;
  committedFeature: GeoJSON.Feature | null;
  announcement: string;
  error?: string;
}

const RETICLE_ACTIVE_MODES: ReadonlySet<string> = new Set([
  'draw_point',
  'draw_line_string',
  'draw_polygon',
  'draw_rectangle',
  'direct_select',
]);

const CREATION_MODES: ReadonlySet<string> = new Set([
  'draw_point',
  'draw_line_string',
  'draw_polygon',
  'draw_rectangle',
]);

export function isReticleActiveMode(mode: MapboxDrawControlMode | string | undefined): boolean {
  return typeof mode === 'string' && RETICLE_ACTIVE_MODES.has(mode);
}

export function isDrawCreationMode(mode: MapboxDrawControlMode | string | undefined): mode is DrawCreationMode {
  return typeof mode === 'string' && CREATION_MODES.has(mode);
}

export function createEmptyReticleDraft(mode: DrawCreationMode): ReticleDraftState {
  return {
    mode,
    vertices: [],
    previewFeatureId: null,
  };
}

export function roundCoord(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Validates an EPSG:4326 [lng, lat] coordinate pair.
 * Rejects non-finite numbers, [0, 0], out-of-range longitude, and Web Mercator polar overflow.
 */
export function isValidReticleCoordinate(coord: LngLatTuple): boolean {
  if (!Array.isArray(coord) || coord.length < 2) return false;
  const [lng, lat] = coord;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false;
  if (Math.abs(lng) > 180) return false;
  if (Math.abs(lat) > MAX_MERCATOR_LAT) return false;
  return true;
}

export function formatWgs84Readout(coord: LngLatTuple): string {
  const [lng, lat] = coord;
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/**
 * Builds a closed 5-point GeoJSON Polygon ring from two opposite rectangle corners,
 * matching mapbox-gl-draw-rectangle-mode's corner order.
 */
export function buildRectangleRing(cornerA: LngLatTuple, cornerB: LngLatTuple): LngLatTuple[] {
  return [
    [cornerA[0], cornerA[1]],
    [cornerB[0], cornerA[1]],
    [cornerB[0], cornerB[1]],
    [cornerA[0], cornerB[1]],
    [cornerA[0], cornerA[1]],
  ];
}

function buildDraftPreviewFeature(
  mode: DrawCreationMode,
  vertices: LngLatTuple[],
  existingId: string | null,
): GeoJSON.Feature | null {
  if (vertices.length === 0) return null;

  const baseProperties: Record<string, unknown> = {
    user_reticleDraft: true,
  };

  let geometry: GeoJSON.Geometry;
  if (mode === 'draw_point' || vertices.length === 1) {
    geometry = {
      type: 'Point',
      coordinates: [...vertices[0]],
    };
  } else if (mode === 'draw_line_string') {
    geometry = {
      type: 'LineString',
      coordinates: vertices.map((v) => [...v]),
    };
  } else if (mode === 'draw_polygon') {
    if (vertices.length === 2) {
      geometry = {
        type: 'LineString',
        coordinates: vertices.map((v) => [...v]),
      };
    } else {
      geometry = {
        type: 'Polygon',
        coordinates: [[...vertices.map((v) => [...v]), [...vertices[0]]]],
      };
    }
  } else {
    // draw_rectangle with 2 opposite corners
    geometry = {
      type: 'Polygon',
      coordinates: [buildRectangleRing(vertices[0], vertices[1])],
    };
  }

  const feature: GeoJSON.Feature = {
    type: 'Feature',
    properties: baseProperties,
    geometry,
  };
  if (existingId) {
    feature.id = existingId;
  }
  return feature;
}

function buildFinalGeometry(mode: DrawCreationMode, vertices: LngLatTuple[]): GeoJSON.Geometry | null {
  if (mode === 'draw_point') {
    if (vertices.length < 1) return null;
    return { type: 'Point', coordinates: [...vertices[0]] };
  }
  if (mode === 'draw_line_string') {
    if (vertices.length < 2) return null;
    return { type: 'LineString', coordinates: vertices.map((v) => [...v]) };
  }
  if (mode === 'draw_polygon') {
    if (vertices.length < 3) return null;
    return {
      type: 'Polygon',
      coordinates: [[...vertices.map((v) => [...v]), [...vertices[0]]]],
    };
  }
  if (mode === 'draw_rectangle') {
    if (vertices.length < 2) return null;
    const [a, b] = vertices;
    if (a[0] === b[0] || a[1] === b[1]) return null;
    return {
      type: 'Polygon',
      coordinates: [buildRectangleRing(a, b)],
    };
  }
  return null;
}

function isEmptyPluginDraftFeature(feature: GeoJSON.Feature): boolean {
  const geom = feature.geometry;
  if (!geom) return true;
  if (geom.type === 'Point') {
    return !Array.isArray(geom.coordinates) || geom.coordinates.length < 2 || typeof geom.coordinates[0] !== 'number';
  }
  if (geom.type === 'LineString') {
    return !Array.isArray(geom.coordinates) || geom.coordinates.length < 2;
  }
  if (geom.type === 'Polygon') {
    const ring = Array.isArray(geom.coordinates) ? geom.coordinates[0] : null;
    return !Array.isArray(ring) || ring.length < 4;
  }
  return false;
}

function cleanupEmptyPluginDrafts(draw: DrawControlLike, keepId?: string | null): void {
  try {
    const all = draw.getAll();
    if (!all || !Array.isArray(all.features)) return;
    const staleIds: string[] = [];
    for (const f of all.features) {
      if (f.id == null) continue;
      const idStr = String(f.id);
      if (keepId && idStr === keepId) continue;
      if (f.properties?.user_isSnapGuide === 'true') continue;
      if (isEmptyPluginDraftFeature(f)) {
        staleIds.push(idStr);
      }
    }
    if (staleIds.length > 0) {
      draw.delete(staleIds);
    }
  } catch {
    // Ignore cleanup errors on partial draw instances
  }
}

function emitDrawEvent(
  map: MapEventEmitterLike | null | undefined,
  eventName: 'draw.create' | 'draw.update',
  feature: GeoJSON.Feature,
  fallbackCallback?: (evt: { features: GeoJSON.Feature[]; action?: string }) => void,
  action?: string,
): void {
  const payload: { features: GeoJSON.Feature[]; action?: string } = action
    ? { features: [feature], action }
    : { features: [feature] };

  if (map && typeof map.fire === 'function') {
    map.fire(eventName, payload);
  } else if (fallbackCallback) {
    fallbackCallback(payload);
  }
}

function syncPreviewInDraw(
  draw: DrawControlLike | null,
  mode: DrawCreationMode,
  vertices: LngLatTuple[],
  currentPreviewId: string | null,
): string | null {
  if (!draw) return currentPreviewId;
  if (vertices.length === 0) {
    if (currentPreviewId) {
      try {
        draw.delete(currentPreviewId);
      } catch {
        // Already removed
      }
    }
    return null;
  }

  const preview = buildDraftPreviewFeature(mode, vertices, currentPreviewId);
  if (!preview) return null;

  // When geometry type changes (Point -> LineString -> Polygon), delete old preview first
  if (currentPreviewId) {
    const existing = draw.get(currentPreviewId);
    if (existing && existing.geometry?.type !== preview.geometry.type) {
      try {
        draw.delete(currentPreviewId);
      } catch {
        // Ignore
      }
      delete preview.id;
    }
  }

  const ids = draw.add(preview);
  return ids[0] ?? currentPreviewId;
}

export function getMinVerticesForMode(mode: DrawCreationMode): number {
  switch (mode) {
    case 'draw_point':
      return 1;
    case 'draw_line_string':
      return 2;
    case 'draw_polygon':
      return 3;
    case 'draw_rectangle':
      return 2;
  }
}

export function canFinishReticleDraft(draft: ReticleDraftState): boolean {
  if (draft.mode === 'draw_rectangle') {
    return draft.vertices.length >= 1;
  }
  return draft.vertices.length >= getMinVerticesForMode(draft.mode);
}

/**
 * Drops a vertex at the current map reticle center.
 * For draw_point, immediately commits the point and emits draw.create.
 */
export function dropReticleVertex(
  draw: DrawControlLike | null,
  map: MapEventEmitterLike | null | undefined,
  draft: ReticleDraftState,
  center: LngLatTuple,
  fallbackOnCreate?: (evt: { features: GeoJSON.Feature[] }) => void,
): ReticleActionResult {
  const normalized: LngLatTuple = [roundCoord(center[0]), roundCoord(center[1])];
  if (!isValidReticleCoordinate(normalized)) {
    return {
      draft,
      committedFeature: null,
      announcement: 'Cannot place vertex: map center coordinates are outside valid bounds.',
      error: 'Invalid coordinate',
    };
  }

  if (draft.mode === 'draw_point') {
    const pointFeature: GeoJSON.Feature = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Point',
        coordinates: normalized,
      },
    };
    let finalFeature: GeoJSON.Feature = pointFeature;
    if (draw) {
      const ids = draw.add(pointFeature);
      const id = ids[0];
      finalFeature = (id ? draw.get(id) : undefined) ?? { ...pointFeature, id: id ?? `reticle-pt-${Date.now()}` };
      cleanupEmptyPluginDrafts(draw, String(finalFeature.id));
      try {
        draw.changeMode('simple_select');
      } catch {
        // Ignore mode switch errors
      }
    } else {
      finalFeature = { ...pointFeature, id: `reticle-pt-${Date.now()}` };
    }
    emitDrawEvent(map, 'draw.create', finalFeature, fallbackOnCreate);
    return {
      draft: createEmptyReticleDraft('draw_point'),
      committedFeature: finalFeature,
      announcement: `Point placed at ${formatWgs84Readout(normalized)}.`,
    };
  }

  if (draft.mode === 'draw_rectangle') {
    if (draft.vertices.length === 0) {
      const nextVertices: LngLatTuple[] = [normalized];
      const previewId = syncPreviewInDraw(draw, 'draw_rectangle', nextVertices, draft.previewFeatureId);
      return {
        draft: { mode: 'draw_rectangle', vertices: nextVertices, previewFeatureId: previewId },
        committedFeature: null,
        announcement: `First rectangle corner placed at ${formatWgs84Readout(normalized)}. Pan to the opposite corner and drop the second corner.`,
      };
    }

    const firstCorner = draft.vertices[0];
    if (firstCorner[0] === normalized[0] || firstCorner[1] === normalized[1]) {
      return {
        draft,
        committedFeature: null,
        announcement: 'Pan diagonally away from the first corner before placing the opposite rectangle corner.',
        error: 'Degenerate rectangle corner',
      };
    }

    const nextVertices: LngLatTuple[] = [firstCorner, normalized];
    const previewId = syncPreviewInDraw(draw, 'draw_rectangle', nextVertices, draft.previewFeatureId);
    return {
      draft: { mode: 'draw_rectangle', vertices: nextVertices, previewFeatureId: previewId },
      committedFeature: null,
      announcement: `Second rectangle corner placed at ${formatWgs84Readout(normalized)}. Activate Finish shape to complete.`,
    };
  }

  // draw_line_string or draw_polygon
  const nextVertices: LngLatTuple[] = [...draft.vertices, normalized];
  const previewId = syncPreviewInDraw(draw, draft.mode, nextVertices, draft.previewFeatureId);
  return {
    draft: { mode: draft.mode, vertices: nextVertices, previewFeatureId: previewId },
    committedFeature: null,
    announcement: `Vertex ${nextVertices.length} placed at ${formatWgs84Readout(normalized)}.`,
  };
}

/**
 * Removes the most recently placed reticle vertex.
 */
export function undoReticleVertex(
  draw: DrawControlLike | null,
  draft: ReticleDraftState,
): ReticleActionResult {
  if (draft.vertices.length === 0) {
    return {
      draft,
      committedFeature: null,
      announcement: 'No vertices to undo.',
    };
  }
  const removedIndex = draft.vertices.length;
  const nextVertices = draft.vertices.slice(0, -1);
  const previewId = syncPreviewInDraw(draw, draft.mode, nextVertices, draft.previewFeatureId);
  return {
    draft: { mode: draft.mode, vertices: nextVertices, previewFeatureId: previewId },
    committedFeature: null,
    announcement:
      nextVertices.length === 0
        ? `Removed vertex ${removedIndex}. No vertices remaining.`
        : `Removed vertex ${removedIndex}. ${nextVertices.length} ${nextVertices.length === 1 ? 'vertex' : 'vertices'} remaining.`,
  };
}

/**
 * Commits the in-progress reticle shape through DrawControl and emits draw.create.
 */
export function finishReticleShape(
  draw: DrawControlLike | null,
  map: MapEventEmitterLike | null | undefined,
  draft: ReticleDraftState,
  fallbackCenter?: LngLatTuple,
  fallbackOnCreate?: (evt: { features: GeoJSON.Feature[] }) => void,
): ReticleActionResult {
  let verticesToCommit = draft.vertices;

  // Convenience for rectangle: if user placed corner 1 and panned to corner 2 then pressed Finish
  if (draft.mode === 'draw_rectangle' && verticesToCommit.length === 1 && fallbackCenter) {
    const normalized: LngLatTuple = [roundCoord(fallbackCenter[0]), roundCoord(fallbackCenter[1])];
    if (
      isValidReticleCoordinate(normalized) &&
      verticesToCommit[0][0] !== normalized[0] &&
      verticesToCommit[0][1] !== normalized[1]
    ) {
      verticesToCommit = [verticesToCommit[0], normalized];
    }
  }

  const finalGeometry = buildFinalGeometry(draft.mode, verticesToCommit);
  if (!finalGeometry) {
    const min = getMinVerticesForMode(draft.mode);
    const label = draft.mode === 'draw_rectangle' ? '2 opposite corners' : `${min} vertices`;
    return {
      draft,
      committedFeature: null,
      announcement: `Place at least ${label} before finishing the shape.`,
      error: 'Insufficient vertices',
    };
  }

  // Delete preview feature before adding clean committed feature
  if (draw && draft.previewFeatureId) {
    try {
      draw.delete(draft.previewFeatureId);
    } catch {
      // Ignore
    }
  }

  const featureToAdd: GeoJSON.Feature = {
    type: 'Feature',
    properties: {},
    geometry: finalGeometry,
  };

  let finalFeature: GeoJSON.Feature = featureToAdd;
  if (draw) {
    const ids = draw.add(featureToAdd);
    const id = ids[0];
    finalFeature = (id ? draw.get(id) : undefined) ?? { ...featureToAdd, id: id ?? `reticle-shape-${Date.now()}` };
    cleanupEmptyPluginDrafts(draw, String(finalFeature.id));
    try {
      draw.changeMode('simple_select');
    } catch {
      // Ignore
    }
  } else {
    finalFeature = { ...featureToAdd, id: `reticle-shape-${Date.now()}` };
  }

  emitDrawEvent(map, 'draw.create', finalFeature, fallbackOnCreate);

  const shapeLabel =
    draft.mode === 'draw_line_string'
      ? `Line completed with ${verticesToCommit.length} vertices.`
      : draft.mode === 'draw_polygon'
        ? `Polygon completed with ${verticesToCommit.length} vertices.`
        : draft.mode === 'draw_rectangle'
          ? 'Rectangle completed.'
          : 'Point completed.';

  return {
    draft: createEmptyReticleDraft(draft.mode),
    committedFeature: finalFeature,
    announcement: shapeLabel,
  };
}

/**
 * Cancels the current reticle draft and returns DrawControl to simple_select.
 */
export function cancelReticleDraft(
  draw: DrawControlLike | null,
  draft: ReticleDraftState,
): ReticleActionResult {
  if (draw) {
    if (draft.previewFeatureId) {
      try {
        draw.delete(draft.previewFeatureId);
      } catch {
        // Ignore
      }
    }
    cleanupEmptyPluginDrafts(draw);
    try {
      draw.changeMode('simple_select');
    } catch {
      // Ignore
    }
  }
  return {
    draft: createEmptyReticleDraft(draft.mode),
    committedFeature: null,
    announcement: 'Drawing cancelled.',
  };
}

// ---------------------------------------------------------------------------
// Single-Pointer & Keyboard Feature / Vertex Editing (WCAG 2.2 SC 2.5.7 / G219)
// ---------------------------------------------------------------------------

/**
 * Extracts editable vertices from a Point, LineString, or Polygon feature.
 * For Polygons, omits the duplicate closing vertex of the outer ring.
 */
export function extractEditableVertices(feature: GeoJSON.Feature | null | undefined): LngLatTuple[] {
  if (!feature?.geometry) return [];
  const geom = feature.geometry;
  if (geom.type === 'Point') {
    const c = geom.coordinates;
    if (Array.isArray(c) && c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number') {
      return [[c[0], c[1]]];
    }
    return [];
  }
  if (geom.type === 'LineString') {
    return geom.coordinates
      .filter((c): c is number[] => Array.isArray(c) && c.length >= 2)
      .map((c) => [c[0], c[1]] as LngLatTuple);
  }
  if (geom.type === 'Polygon') {
    const ring = geom.coordinates?.[0];
    if (!Array.isArray(ring) || ring.length < 3) return [];
    const first = ring[0];
    const last = ring[ring.length - 1];
    const isClosed =
      ring.length >= 4 &&
      first &&
      last &&
      first[0] === last[0] &&
      first[1] === last[1];
    const slice = isClosed ? ring.slice(0, -1) : ring;
    return slice
      .filter((c): c is number[] => Array.isArray(c) && c.length >= 2)
      .map((c) => [c[0], c[1]] as LngLatTuple);
  }
  return [];
}

export function cycleVertexIndex(currentIndex: number, vertexCount: number, delta: 1 | -1): number {
  if (vertexCount <= 0) return 0;
  return (((currentIndex + delta) % vertexCount) + vertexCount) % vertexCount;
}

/**
 * Computes a new WGS84 coordinate nudged by `stepMeters` in a cardinal direction.
 */
export function nudgeCoordinateMeters(
  coord: LngLatTuple,
  direction: CardinalDirection,
  stepMeters: number,
): LngLatTuple {
  const [lng, lat] = coord;
  const deltaLat = stepMeters / METERS_PER_DEGREE_LAT;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const deltaLng = stepMeters / (METERS_PER_DEGREE_LAT * cosLat);

  let nextLng = lng;
  let nextLat = lat;

  switch (direction) {
    case 'north':
      nextLat = lat + deltaLat;
      break;
    case 'south':
      nextLat = lat - deltaLat;
      break;
    case 'east':
      nextLng = lng + deltaLng;
      break;
    case 'west':
      nextLng = lng - deltaLng;
      break;
  }

  const candidate: LngLatTuple = [roundCoord(nextLng), roundCoord(nextLat)];
  if (!isValidReticleCoordinate(candidate)) {
    return coord;
  }
  return candidate;
}

/**
 * Returns a cloned GeoJSON feature with the vertex at `vertexIndex` moved to `nextCoord`.
 * Maintains outer-ring closure on Polygon features when vertex 0 changes.
 */
export function updateFeatureVertex(
  feature: GeoJSON.Feature,
  vertexIndex: number,
  nextCoord: LngLatTuple,
): GeoJSON.Feature | null {
  const normalized: LngLatTuple = [roundCoord(nextCoord[0]), roundCoord(nextCoord[1])];
  if (!isValidReticleCoordinate(normalized)) return null;

  const geom = feature.geometry;
  if (!geom) return null;

  if (geom.type === 'Point') {
    return {
      ...feature,
      geometry: {
        type: 'Point',
        coordinates: normalized,
      },
    };
  }

  if (geom.type === 'LineString') {
    if (vertexIndex < 0 || vertexIndex >= geom.coordinates.length) return null;
    const nextCoords = geom.coordinates.map((c, idx) =>
      idx === vertexIndex ? normalized : [c[0], c[1]],
    );
    return {
      ...feature,
      geometry: {
        type: 'LineString',
        coordinates: nextCoords,
      },
    };
  }

  if (geom.type === 'Polygon') {
    const outerRing = geom.coordinates?.[0];
    if (!Array.isArray(outerRing) || outerRing.length < 4) return null;
    const editableCount = outerRing.length - 1;
    if (vertexIndex < 0 || vertexIndex >= editableCount) return null;

    const nextOuter = outerRing.map((c, idx) => {
      if (idx === vertexIndex) return normalized;
      if (vertexIndex === 0 && idx === outerRing.length - 1) return normalized;
      return [c[0], c[1]];
    });

    const otherRings = geom.coordinates.slice(1).map((ring) => ring.map((c) => [c[0], c[1]]));
    return {
      ...feature,
      geometry: {
        type: 'Polygon',
        coordinates: [nextOuter, ...otherRings],
      },
    };
  }

  return null;
}

/**
 * Translates every vertex of a Point, LineString, or Polygon by `stepMeters` in a cardinal direction.
 */
export function translateFeatureMeters(
  feature: GeoJSON.Feature,
  direction: CardinalDirection,
  stepMeters: number,
): GeoJSON.Feature | null {
  const geom = feature.geometry;
  if (!geom) return null;

  if (geom.type === 'Point') {
    const c = geom.coordinates;
    if (!Array.isArray(c) || c.length < 2) return null;
    return {
      ...feature,
      geometry: {
        type: 'Point',
        coordinates: nudgeCoordinateMeters([c[0], c[1]], direction, stepMeters),
      },
    };
  }

  if (geom.type === 'LineString') {
    return {
      ...feature,
      geometry: {
        type: 'LineString',
        coordinates: geom.coordinates.map((c) =>
          nudgeCoordinateMeters([c[0], c[1]], direction, stepMeters),
        ),
      },
    };
  }

  if (geom.type === 'Polygon') {
    const nextRings = geom.coordinates.map((ring) => {
      if (ring.length < 4) return ring;
      const movedOpen = ring
        .slice(0, -1)
        .map((c) => nudgeCoordinateMeters([c[0], c[1]], direction, stepMeters));
      return [...movedOpen, [...movedOpen[0]]];
    });
    return {
      ...feature,
      geometry: {
        type: 'Polygon',
        coordinates: nextRings,
      },
    };
  }

  return null;
}

/**
 * Translates a whole feature so its vertex centroid aligns with `center`.
 */
export function moveFeatureToCenter(
  feature: GeoJSON.Feature,
  center: LngLatTuple,
): GeoJSON.Feature | null {
  const normalized: LngLatTuple = [roundCoord(center[0]), roundCoord(center[1])];
  if (!isValidReticleCoordinate(normalized)) return null;

  const vertices = extractEditableVertices(feature);
  if (vertices.length === 0) return null;

  if (feature.geometry.type === 'Point') {
    return updateFeatureVertex(feature, 0, normalized);
  }

  const avgLng = vertices.reduce((sum, v) => sum + v[0], 0) / vertices.length;
  const avgLat = vertices.reduce((sum, v) => sum + v[1], 0) / vertices.length;
  const dLng = normalized[0] - avgLng;
  const dLat = normalized[1] - avgLat;

  const shift = (c: number[]): LngLatTuple | null => {
    const next: LngLatTuple = [roundCoord(c[0] + dLng), roundCoord(c[1] + dLat)];
    return isValidReticleCoordinate(next) ? next : null;
  };

  if (feature.geometry.type === 'LineString') {
    const shifted = feature.geometry.coordinates.map(shift);
    if (shifted.some((c) => c === null)) return null;
    return {
      ...feature,
      geometry: {
        type: 'LineString',
        coordinates: shifted as LngLatTuple[],
      },
    };
  }

  if (feature.geometry.type === 'Polygon') {
    const nextRings: LngLatTuple[][] = [];
    for (const ring of feature.geometry.coordinates) {
      if (ring.length < 4) return null;
      const shiftedOpen = ring.slice(0, -1).map(shift);
      if (shiftedOpen.some((c) => c === null)) return null;
      const validOpen = shiftedOpen as LngLatTuple[];
      nextRings.push([...validOpen, [...validOpen[0]]]);
    }
    return {
      ...feature,
      geometry: {
        type: 'Polygon',
        coordinates: nextRings,
      },
    };
  }

  return null;
}

/**
 * Commits an edited feature to MapboxDraw and emits standard draw.update.
 */
export function commitFeatureEdit(
  draw: DrawControlLike | null,
  map: MapEventEmitterLike | null | undefined,
  updatedFeature: GeoJSON.Feature,
  keepDirectSelect: boolean,
  fallbackOnUpdate?: (evt: { features: GeoJSON.Feature[]; action?: string }) => void,
): GeoJSON.Feature {
  let committed = updatedFeature;
  if (draw) {
    const ids = draw.add(updatedFeature);
    const id = updatedFeature.id != null ? String(updatedFeature.id) : ids[0];
    committed = (id ? draw.get(id) : undefined) ?? updatedFeature;

    if (keepDirectSelect && id && updatedFeature.geometry.type !== 'Point') {
      try {
        draw.changeMode('direct_select', { featureId: id });
      } catch {
        // Ignore if direct_select cannot be re-entered
      }
    }
  }

  emitDrawEvent(map, 'draw.update', committed, fallbackOnUpdate, 'change_coordinates');
  return committed;
}

// ---------------------------------------------------------------------------
// Keyboard Guard Helpers
// ---------------------------------------------------------------------------

type TargetCandidate = {
  tagName?: unknown;
  isContentEditable?: unknown;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
  parentElement?: unknown;
};

const EDITABLE_ROLES = new Set(['textbox', 'combobox', 'listbox']);
const INTERACTIVE_ROLES = new Set(['button', 'link', 'tab', 'menuitem', 'switch', 'checkbox', 'radio']);

/**
 * Returns true if the target is an editable field or if an open modal dialog
 * is currently active in the document (WCAG keyboard guardrail).
 */
export function isDrawShortcutBlocked(
  target: EventTarget | null,
  doc?: Pick<Document, 'querySelector'> | null,
): boolean {
  const effectiveDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (effectiveDoc && typeof effectiveDoc.querySelector === 'function') {
    if (effectiveDoc.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) {
      return true;
    }
  }

  if (!target || typeof target !== 'object') {
    return false;
  }

  const candidate = target as TargetCandidate;
  if (typeof candidate.tagName === 'string') {
    const tag = candidate.tagName.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
  } else if (candidate.parentElement && typeof candidate.parentElement === 'object') {
    return isDrawShortcutBlocked(candidate.parentElement as EventTarget, effectiveDoc);
  }

  if (candidate.isContentEditable === true) {
    return true;
  }

  if (typeof candidate.getAttribute === 'function') {
    const ce = candidate.getAttribute('contenteditable');
    if (ce === '' || ce?.toLowerCase() === 'true' || ce?.toLowerCase() === 'plaintext-only') {
      return true;
    }
    const role = candidate.getAttribute('role')?.trim().toLowerCase();
    if (role && EDITABLE_ROLES.has(role)) {
      return true;
    }
  }

  if (typeof candidate.closest === 'function') {
    if (
      candidate.closest(
        '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"], [role="combobox"], [role="listbox"], [role="dialog"][aria-modal="true"], dialog[open]',
      )
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Returns true when focus is on a native button/link/interactive control so
 * Space and Enter activate that control rather than firing global canvas shortcuts.
 */
export function isInteractiveKeyboardTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const candidate = target as TargetCandidate;
  if (typeof candidate.tagName === 'string') {
    const tag = candidate.tagName.toUpperCase();
    if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') {
      return true;
    }
  }
  if (typeof candidate.getAttribute === 'function') {
    const role = candidate.getAttribute('role')?.trim().toLowerCase();
    if (role && INTERACTIVE_ROLES.has(role)) {
      return true;
    }
  }
  if (typeof candidate.closest === 'function') {
    if (candidate.closest('button, a[href], [role="button"], [role="tab"], [role="menuitem"]')) {
      return true;
    }
  }
  return false;
}
