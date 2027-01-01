/**
 * ============================================================
 * FILE: src/components/map/mapOverlayPosition.ts
 * PURPOSE:
 *   Shared map overlay positioning and 4-edge boundary clamping utility for
 *   pointer-anchored map overlays (ParcelHoverTooltip, right-click context
 *   menu, and draw-mode cursor hint).
 *
 * RESPONSIBILITIES:
 *   - Translate MapLibre canvas-relative coordinates (evt.point) using the
 *     measured map container bounding rect (#unified-map-wrapper)
 *   - Support both viewport/ancestor-relative translation ('viewport') and
 *     direct container-relative clamping ('container')
 *   - Clamp overlay positions against all four edges (left, right, top, bottom)
 *     using overlay dimensions and edge padding
 *   - Provide deterministic SSR and non-DOM fallback bounds (1280x720) when
 *     window or DOM measurements are unavailable
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency shared helper consumed by ParcelHoverTooltip.tsx and
 *   MapPage.tsx to keep all pointer-anchored overlays aligned with the cursor
 *   and fully inside visible map bounds.
 *
 * KEY ELEMENTS:
 *   - MAP_CONTAINER_ELEMENT_ID, APP_ROOT_CONTAINER_ID
 *   - PARCEL_TOOLTIP_SIZE, CONTEXT_MENU_SIZE, DRAW_HINT_SIZE
 *   - getFallbackViewportSize, getMapContainerBounds, getRelativeMapContainerBounds
 *   - computeClampedOverlayPosition
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript + optional browser DOM guards)
 *
 * DATA FLOW:
 *   Input:
 *     Canvas-relative pointer coordinates (evt.point), container bounds,
 *     overlay dimensions, cursor offset, and edge padding.
 *   Output:
 *     Clamped { x, y } screen coordinates guaranteed inside container bounds.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created shared positioning helper to eliminate desktop
 *     sidebar offset drift and right/bottom/left edge clipping across map
 *     hover tooltips, right-click context menus, and draw-mode cursor hints.
 *
 * AI AGENT NOTES:
 *   - Keep this module dependency-free so both lazy-loaded map overlays and
 *     MapPage can import it without affecting chunk boundaries.
 *   - Always guard window/document access for SSR and non-DOM unit tests.
 * ============================================================
 */

export const MAP_CONTAINER_ELEMENT_ID = 'unified-map-wrapper';
export const APP_ROOT_CONTAINER_ID = 'app-root-container';

export const DEFAULT_FALLBACK_VIEWPORT_WIDTH = 1280;
export const DEFAULT_FALLBACK_VIEWPORT_HEIGHT = 720;
export const DEFAULT_OVERLAY_PADDING = 12;

export const PARCEL_TOOLTIP_SIZE = { width: 256, height: 240 } as const;
export const PARCEL_TOOLTIP_OFFSET = { x: 15, y: -110 } as const;

export const CONTEXT_MENU_SIZE = { width: 208, height: 252 } as const;

export const DRAW_HINT_SIZE = { width: 270, height: 32 } as const;
export const DRAW_HINT_OFFSET = { x: 15, y: 15 } as const;

export interface OverlayPoint {
  x: number;
  y: number;
}

export interface OverlayBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface OverlaySize {
  width: number;
  height: number;
}

export interface OverlayOffset {
  x: number;
  y: number;
}

export type OverlayCoordinateSpace = 'viewport' | 'container';

export interface OverlayPositionOptions {
  /** Canvas-relative pointer coordinates (e.g. MapLibre evt.point). */
  point: OverlayPoint;
  /** Bounds of the map canvas container in the target coordinate space. */
  containerBounds?: OverlayBounds;
  /** Width and height of the overlay card/panel in pixels. */
  overlaySize: OverlaySize;
  /** Optional cursor offset applied prior to clamping (defaults to 0, 0). */
  offset?: OverlayOffset;
  /** Edge margin inside containerBounds on all four sides (defaults to 12px). */
  padding?: number;
  /**
   * 'viewport': translates canvas-relative point by containerBounds.{left,top}
   *   and clamps within [left + padding, left + width - overlayWidth - padding]
   *   and [top + padding, top + height - overlayHeight - padding].
   * 'container': keeps coordinates in container-local space (0, 0 origin) and
   *   clamps within [padding, width - overlayWidth - padding] and
   *   [padding, height - overlayHeight - padding].
   */
  coordinateSpace?: OverlayCoordinateSpace;
}

/**
 * Returns deterministic fallback viewport dimensions when running in SSR or
 * headless non-DOM unit tests.
 */
export function getFallbackViewportSize(fallback?: {
  width?: number;
  height?: number;
}): OverlaySize {
  const width =
    typeof fallback?.width === 'number' && Number.isFinite(fallback.width) && fallback.width > 0
      ? fallback.width
      : typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
      ? window.innerWidth
      : DEFAULT_FALLBACK_VIEWPORT_WIDTH;

  const height =
    typeof fallback?.height === 'number' && Number.isFinite(fallback.height) && fallback.height > 0
      ? fallback.height
      : typeof window !== 'undefined' && Number.isFinite(window.innerHeight) && window.innerHeight > 0
      ? window.innerHeight
      : DEFAULT_FALLBACK_VIEWPORT_HEIGHT;

  return { width, height };
}

function resolveElement(elementOrId?: HTMLElement | string | null): HTMLElement | null {
  if (!elementOrId) return null;
  if (typeof elementOrId !== 'string') return elementOrId;
  if (typeof document === 'undefined') return null;
  return document.getElementById(elementOrId);
}

/**
 * Reads the map container's viewport-relative bounding rectangle, falling back
 * to `{ left: 0, top: 0, width, height }` when the DOM element is missing or
 * unmeasured (e.g., SSR or JSDOM zero-rect).
 */
export function getMapContainerBounds(
  elementOrId: HTMLElement | string | null = MAP_CONTAINER_ELEMENT_ID,
  fallback?: { width?: number; height?: number }
): OverlayBounds {
  const element = resolveElement(elementOrId);
  if (element && typeof element.getBoundingClientRect === 'function') {
    const rect = element.getBoundingClientRect();
    if (
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      rect.width > 0 &&
      rect.height > 0
    ) {
      return {
        left: Number.isFinite(rect.left) ? rect.left : 0,
        top: Number.isFinite(rect.top) ? rect.top : 0,
        width: rect.width,
        height: rect.height,
      };
    }
  }

  const size = getFallbackViewportSize(fallback);
  return {
    left: 0,
    top: 0,
    width: size.width,
    height: size.height,
  };
}

/**
 * Computes the map container's bounds relative to an ancestor positioning
 * container (e.g. `#unified-map-wrapper` relative to `#app-root-container`),
 * so `position: absolute` overlays mounted in the ancestor align accurately
 * with MapLibre canvas `evt.point` coordinates.
 */
export function getRelativeMapContainerBounds(
  mapElementOrId: HTMLElement | string | null = MAP_CONTAINER_ELEMENT_ID,
  anchorElementOrId: HTMLElement | string | null = APP_ROOT_CONTAINER_ID,
  fallback?: { width?: number; height?: number }
): OverlayBounds {
  const mapElement = resolveElement(mapElementOrId);
  const anchorElement = resolveElement(anchorElementOrId);

  if (
    mapElement &&
    anchorElement &&
    typeof mapElement.getBoundingClientRect === 'function' &&
    typeof anchorElement.getBoundingClientRect === 'function'
  ) {
    const mapRect = mapElement.getBoundingClientRect();
    const anchorRect = anchorElement.getBoundingClientRect();
    if (
      Number.isFinite(mapRect.width) &&
      Number.isFinite(mapRect.height) &&
      mapRect.width > 0 &&
      mapRect.height > 0 &&
      Number.isFinite(anchorRect.width) &&
      Number.isFinite(anchorRect.height) &&
      anchorRect.width > 0 &&
      anchorRect.height > 0
    ) {
      return {
        left: mapRect.left - anchorRect.left,
        top: mapRect.top - anchorRect.top,
        width: mapRect.width,
        height: mapRect.height,
      };
    }
  }

  return getMapContainerBounds(mapElementOrId, fallback);
}

/**
 * Translates canvas-relative coordinates into the target coordinate space and
 * clamps the overlay against all four edges (left, right, top, bottom).
 */
export function computeClampedOverlayPosition(options: OverlayPositionOptions): OverlayPoint {
  const {
    point,
    overlaySize,
    offset = { x: 0, y: 0 },
    padding = DEFAULT_OVERLAY_PADDING,
    coordinateSpace = 'viewport',
  } = options;

  const bounds = options.containerBounds ?? getMapContainerBounds();
  const originX = coordinateSpace === 'viewport' ? bounds.left : 0;
  const originY = coordinateSpace === 'viewport' ? bounds.top : 0;

  const safePointX = Number.isFinite(point.x) ? point.x : 0;
  const safePointY = Number.isFinite(point.y) ? point.y : 0;
  const safeOffsetX = Number.isFinite(offset.x) ? offset.x : 0;
  const safeOffsetY = Number.isFinite(offset.y) ? offset.y : 0;
  const safePadding = Number.isFinite(padding) && padding >= 0 ? padding : DEFAULT_OVERLAY_PADDING;

  const desiredX = originX + safePointX + safeOffsetX;
  const desiredY = originY + safePointY + safeOffsetY;

  const minX = originX + safePadding;
  const maxX = originX + bounds.width - overlaySize.width - safePadding;
  const minY = originY + safePadding;
  const maxY = originY + bounds.height - overlaySize.height - safePadding;

  return {
    x: Math.max(minX, Math.min(maxX, desiredX)),
    y: Math.max(minY, Math.min(maxY, desiredY)),
  };
}
