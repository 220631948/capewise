/**
 * ============================================================
 * FILE: src/components/map/parcelHoverController.ts
 * PURPOSE:
 *   Imperative hover controller and pure helpers for MapLibre parcel
 *   highlighting, GPU-composited tooltip positioning, and camera drift
 *   threshold checks. Decouples 60fps pointer movement from React
 *   reconciliation in MapPage.tsx.
 *
 * RESPONSIBILITIES:
 *   - Maintain the active hovered parcel content and pointer screen position
 *     outside React state so intra-parcel mousemove triggers zero React renders
 *   - Notify tooltip position listeners on every pointer move (for direct DOM
 *     translate3d updates) and content listeners only when the hovered parcel ID
 *     changes or clears
 *   - Imperatively update the persistent MapLibre GeoJSON source
 *     ('hover-highlight-src') via setData() only on parcel ID transitions, with
 *     defensive guards against undefined map/source during initialization and
 *     style reloads
 *   - Provide pure viewport clamping and camera drift comparison helpers
 *
 * ARCHITECTURE ROLE:
 *   Lightweight synchronous boundary shared by MapPage and the lazy
 *   ParcelHoverTooltip chunk. Contains zero maplibre-gl runtime imports so
 *   MapPage keeps its lazy MapLibre bundle boundary intact.
 *
 * KEY ELEMENTS:
 *   - HOVER_HIGHLIGHT_SOURCE_ID / HOVER_HIGHLIGHT_LAYER_ID
 *   - EMPTY_HOVER_FEATURE_COLLECTION
 *   - getHoverFeatureId()
 *   - toHoverFeatureCollection()
 *   - computeClampedTooltipPosition()
 *   - hasMeaningfulViewStateChange()
 *   - createParcelHoverController()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; structural MapLibre interfaces only)
 *
 * DATA FLOW:
 *   Input: MapLibre mousemove / mouseleave / style.load events from MapPage.
 *   Output: Imperative GeoJSONSource.setData() calls on the map and scoped
 *     position/content notifications to ParcelHoverTooltip.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to eliminate 60fps React reconciliation in MapPage and
 *     ParcelHoverTooltip during pointer movement and fix stale viewState drift
 *     comparisons.
 *   - 2026-12-24: Added imperative dismissTooltip() with dismissedId tracking for
 *     WCAG 2.2 SC 1.4.13 Escape dismissal and setCardHovered() to pause cursor
 *     repositioning while inspecting the floating card.
 *
 * AI AGENT NOTES:
 *   - Keep this file free of maplibre-gl and React runtime imports so MapPage
 *     can import it eagerly without pulling heavy chunks into first paint.
 * ============================================================
 */

export const HOVER_HIGHLIGHT_SOURCE_ID = 'hover-highlight-src';
export const HOVER_HIGHLIGHT_LAYER_ID = 'hover-highlight-layer';

export interface HoverPoint {
  x: number;
  y: number;
}

export interface HoverFeatureGeometry {
  type: string;
  coordinates?: unknown;
  geometries?: unknown;
}

export interface HoverFeatureLike {
  id?: string | number | null;
  source?: string;
  layer?: { id?: string } | null;
  geometry?: HoverFeatureGeometry | null;
  properties?: Record<string, unknown> | null;
}

export interface HoverFeatureCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry: HoverFeatureGeometry;
    properties: Record<string, unknown>;
  }>;
}

export interface HoveredParcelSnapshot {
  id: string;
  properties: Record<string, unknown>;
}

export interface MapGeoJSONSourceLike {
  setData?: (data: HoverFeatureCollection) => void;
}

export interface MapLikeForHover {
  getSource?: (id: string) => MapGeoJSONSourceLike | undefined;
}

export interface ViewStateComparable {
  latitude: number;
  longitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export const EMPTY_HOVER_FEATURE_COLLECTION: HoverFeatureCollection = Object.freeze({
  type: 'FeatureCollection',
  features: [],
}) as HoverFeatureCollection;

/**
 * Derives a stable identifier for a hovered MapLibre feature so intra-parcel
 * pointer movement does not trigger redundant setData() calls or tooltip
 * content re-renders.
 */
export function getHoverFeatureId(feature: HoverFeatureLike | null | undefined): string | null {
  if (!feature) return null;

  const scope = feature.source || feature.layer?.id || 'feature';

  if (feature.id !== undefined && feature.id !== null && feature.id !== '') {
    return `${scope}:${String(feature.id)}`;
  }

  const props = feature.properties;
  if (props && typeof props === 'object') {
    const primaryKey =
      props.SG26_CODE ??
      props.sg26Code ??
      props.SL_LAND_PRCL_KEY ??
      props.PRCL_KEY ??
      props.OBJECTID ??
      props.objectId ??
      props.id;

    if (primaryKey !== undefined && primaryKey !== null && primaryKey !== '') {
      return `${scope}:${String(primaryKey)}`;
    }

    const erfKey = props.ERF_NMBR ?? props.PRTY_NMBR ?? props.erfNumber;
    if (erfKey !== undefined && erfKey !== null && erfKey !== '') {
      const suburbKey = props.ALLOTMENT_AREA ?? props.ADRS_SBRB ?? props.suburb ?? '';
      return `${scope}:erf:${String(erfKey)}:${String(suburbKey)}`;
    }

    try {
      return `${scope}:props:${JSON.stringify(props)}`;
    } catch {
      return `${scope}:unknown`;
    }
  }

  return `${scope}:unknown`;
}

/**
 * Safely wraps a MapLibre rendered feature into a plain GeoJSON FeatureCollection
 * suitable for GeoJSONSource.setData().
 */
export function toHoverFeatureCollection(
  feature: HoverFeatureLike | null | undefined
): HoverFeatureCollection {
  if (!feature || !feature.geometry) {
    return EMPTY_HOVER_FEATURE_COLLECTION;
  }

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: feature.geometry,
        properties: feature.properties ? { ...feature.properties } : {},
      },
    ],
  };
}

/**
 * Clamps tooltip viewport coordinates using the canonical edge margins
 * (right margin 250px, top floor 20px, cursor offset +15x / -110y).
 */
export function computeClampedTooltipPosition(
  x: number,
  y: number,
  viewportWidth: number = typeof window !== 'undefined' ? window.innerWidth : 1280
): HoverPoint {
  return {
    x: Math.min(viewportWidth - 250, x + 15),
    y: Math.max(20, y - 110),
  };
}

/**
 * Returns true only when camera coordinates moved beyond MapLibre's sub-pixel
 * drift threshold.
 */
export function hasMeaningfulViewStateChange(
  cur: ViewStateComparable,
  next: ViewStateComparable
): boolean {
  return (
    Math.abs(next.latitude - cur.latitude) > 0.0001 ||
    Math.abs(next.longitude - cur.longitude) > 0.0001 ||
    Math.abs(next.zoom - cur.zoom) > 0.001 ||
    Math.abs(next.pitch - cur.pitch) > 0.1 ||
    Math.abs(next.bearing - cur.bearing) > 0.1
  );
}

/**
 * Safely writes GeoJSON data to the persistent hover highlight source,
 * returning true if setData was invoked and false if the map or source is
 * unavailable (e.g. during initialization or style reloads).
 */
export function setHoverHighlightSourceData(
  map: MapLikeForHover | null | undefined,
  data: HoverFeatureCollection
): boolean {
  if (!map || typeof map.getSource !== 'function') return false;
  try {
    const source = map.getSource(HOVER_HIGHLIGHT_SOURCE_ID);
    if (!source || typeof source.setData !== 'function') return false;
    source.setData(data);
    return true;
  } catch {
    return false;
  }
}

export interface ParcelHoverController {
  updateTooltip: (
    feature: HoverFeatureLike | null | undefined,
    point: HoverPoint | null | undefined
  ) => void;
  clearTooltip: () => void;
  dismissTooltip: () => boolean;
  setCardHovered: (hovered: boolean) => void;
  isCardHovered: () => boolean;
  updateHighlight: (
    map: MapLikeForHover | null | undefined,
    feature: HoverFeatureLike | null | undefined
  ) => boolean;
  clearHighlight: (map: MapLikeForHover | null | undefined) => boolean;
  clearAll: (map: MapLikeForHover | null | undefined) => void;
  handleStyleReload: (map: MapLikeForHover | null | undefined) => boolean;
  getContentSnapshot: () => HoveredParcelSnapshot | null;
  getPositionSnapshot: () => HoverPoint | null;
  subscribeContent: (listener: () => void) => () => void;
  subscribePosition: (listener: (point: HoverPoint) => void) => () => void;
}

export function createParcelHoverController(): ParcelHoverController {
  let contentSnapshot: HoveredParcelSnapshot | null = null;
  let positionSnapshot: HoverPoint | null = null;
  let dismissedId: string | null = null;
  let cardHovered = false;

  let activeHighlightId: string | null = null;
  let activeHighlightFeature: HoverFeatureLike | null = null;
  let appliedHighlightId: string | null = null;

  const contentListeners = new Set<() => void>();
  const positionListeners = new Set<(point: HoverPoint) => void>();

  const emitContent = () => {
    contentListeners.forEach((listener) => listener());
  };

  const emitPosition = (point: HoverPoint) => {
    positionListeners.forEach((listener) => listener(point));
  };

  const updateTooltip = (
    feature: HoverFeatureLike | null | undefined,
    point: HoverPoint | null | undefined
  ) => {
    if (cardHovered) {
      return;
    }

    if (!feature) {
      dismissedId = null;
      clearTooltip();
      return;
    }

    const nextId = getHoverFeatureId(feature);
    if (!nextId) {
      dismissedId = null;
      clearTooltip();
      return;
    }

    if (dismissedId === nextId) {
      return;
    }
    dismissedId = null;

    if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
      positionSnapshot = { x: point.x, y: point.y };
      emitPosition(positionSnapshot);
    }

    if (contentSnapshot?.id !== nextId) {
      contentSnapshot = {
        id: nextId,
        properties: feature.properties ? { ...feature.properties } : {},
      };
      emitContent();
    }
  };

  const clearTooltip = () => {
    cardHovered = false;
    if (contentSnapshot !== null) {
      contentSnapshot = null;
      emitContent();
    }
  };

  const dismissTooltip = (): boolean => {
    if (contentSnapshot === null) {
      return false;
    }
    dismissedId = contentSnapshot.id;
    cardHovered = false;
    contentSnapshot = null;
    emitContent();
    return true;
  };

  const setCardHovered = (hovered: boolean) => {
    cardHovered = hovered;
  };

  const isCardHovered = () => cardHovered;

  const updateHighlight = (
    map: MapLikeForHover | null | undefined,
    feature: HoverFeatureLike | null | undefined
  ): boolean => {
    if (!feature) {
      return clearHighlight(map);
    }

    const nextId = getHoverFeatureId(feature);
    if (!nextId) {
      return clearHighlight(map);
    }

    activeHighlightId = nextId;
    activeHighlightFeature = feature;

    if (appliedHighlightId === nextId) {
      return false;
    }

    const ok = setHoverHighlightSourceData(map, toHoverFeatureCollection(feature));
    if (ok) {
      appliedHighlightId = nextId;
    }
    return ok;
  };

  const clearHighlight = (map: MapLikeForHover | null | undefined): boolean => {
    const hadHighlight = activeHighlightId !== null || appliedHighlightId !== null;
    activeHighlightId = null;
    activeHighlightFeature = null;

    if (!hadHighlight) {
      return false;
    }

    const ok = setHoverHighlightSourceData(map, EMPTY_HOVER_FEATURE_COLLECTION);
    appliedHighlightId = null;
    return ok;
  };

  const clearAll = (map: MapLikeForHover | null | undefined) => {
    dismissedId = null;
    clearTooltip();
    clearHighlight(map);
  };

  const handleStyleReload = (map: MapLikeForHover | null | undefined): boolean => {
    appliedHighlightId = null;
    if (activeHighlightFeature && activeHighlightId) {
      const ok = setHoverHighlightSourceData(map, toHoverFeatureCollection(activeHighlightFeature));
      if (ok) {
        appliedHighlightId = activeHighlightId;
      }
      return ok;
    }
    return setHoverHighlightSourceData(map, EMPTY_HOVER_FEATURE_COLLECTION);
  };

  return {
    updateTooltip,
    clearTooltip,
    dismissTooltip,
    setCardHovered,
    isCardHovered,
    updateHighlight,
    clearHighlight,
    clearAll,
    handleStyleReload,
    getContentSnapshot: () => contentSnapshot,
    getPositionSnapshot: () => positionSnapshot,
    subscribeContent: (listener) => {
      contentListeners.add(listener);
      return () => {
        contentListeners.delete(listener);
      };
    },
    subscribePosition: (listener) => {
      positionListeners.add(listener);
      return () => {
        positionListeners.delete(listener);
      };
    },
  };
}
