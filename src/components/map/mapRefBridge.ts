/**
 * ============================================================
 * FILE: src/components/map/mapRefBridge.ts
 * PURPOSE:
 *   Preserve safe camera commands while the asynchronous MapLibre viewport
 *   module and its WebGL map are loading. Exposes a small MapRef-shaped
 *   facade that becomes a direct passthrough after the map reports onLoad.
 * RESPONSIBILITIES:
 *   - Keep only the newest pending absolute camera target
 *   - Replay pending camera modifiers in their original order
 *   - Defer and coalesce resize until the map is ready
 *   - Return safe read defaults until the underlying map is ready
 * ARCHITECTURE ROLE:
 *   Lightweight synchronous boundary shared by MapPage and the lazy viewport;
 *   contains no MapLibre or React runtime imports.
 * KEY ELEMENTS:
 *   - createMapRefBridge()
 *   - MapRefBridge
 * DEPENDENCIES:
 *   - None
 * DATA FLOW:
 *   Input: camera calls + an attached react-map-gl ref + its load signal.
 *   Output: coalesced target, ordered modifiers, then direct camera calls.
 * CHANGE NOTES:
 *   - 2026-12-28: Added panBy and getBearing to support single-pointer camera
 *     navigation controls while keeping pre-load pan/rotation intents queued
 *     in pendingModifiers and keeping zero MapLibre/React runtime imports.
 *   - Pending absolute targets supersede earlier targets; modifier intents are
 *     replayed after the latest target so navigation cannot erase them.
 *   - Settle queued targets before modifiers so a second camera animation does
 *     not cancel the recenter animation before it reaches its destination.
 * AI AGENT NOTES:
 *   - Keep this file free of MapLibre imports so MapPage can use it eagerly.
 *   - Do not silently drop pre-load camera calls or reorder modifiers.
 * ============================================================
 */

type CameraOptions = Record<string, unknown>;
type CameraMethod = "flyTo" | "easeTo" | "jumpTo" | "fitBounds" | "zoomIn" | "zoomOut" | "panBy";

type CameraIntent = {
  method: CameraMethod;
  args: unknown[];
};

type MapCenter = { lng: number; lat: number };
type MapBounds = {
  getWest: () => number;
  getSouth: () => number;
  getEast: () => number;
  getNorth: () => number;
  toArray: () => [[number, number], [number, number]];
};

export type MapRefBridge = {
  getMap: () => unknown | null;
  getCenter: () => MapCenter;
  getBounds: () => MapBounds | null;
  getZoom: () => number;
  getPitch: () => number;
  getBearing: () => number;
  resize: () => void;
  flyTo: (options: CameraOptions) => void;
  easeTo: (options: CameraOptions) => void;
  jumpTo: (options: CameraOptions) => void;
  fitBounds: (bounds: unknown, options?: CameraOptions) => void;
  zoomIn: (options?: CameraOptions) => void;
  zoomOut: (options?: CameraOptions) => void;
  panBy: (offset: [number, number], options?: CameraOptions) => void;
  attach: (mapRef: unknown | null) => void;
  markReady: () => void;
};

const DEFAULT_CENTER: MapCenter = { lng: 18.4241, lat: -33.9249 };
const DEFAULT_ZOOM = 14;

export function createMapRefBridge(): MapRefBridge {
  let mapRef: Record<string, unknown> | null = null;
  let ready = false;
  let pendingTarget: CameraIntent | null = null;
  let pendingModifiers: CameraIntent[] = [];
  let resizePending = false;

  const invoke = ({ method, args }: CameraIntent) => {
    const target = mapRef?.[method];
    if (typeof target === "function") {
      (target as (...callArgs: unknown[]) => unknown).apply(mapRef, args);
    }
  };

  const flush = () => {
    if (!ready || !mapRef) return;
    if (resizePending) {
      resizePending = false;
      const resize = mapRef.resize;
      if (typeof resize === "function") resize.call(mapRef);
    }
    const target = pendingTarget;
    pendingTarget = null;
    const modifiers = pendingModifiers;
    pendingModifiers = [];

    if (target && modifiers.length > 0) {
      if (target.method === "fitBounds") {
        const [bounds, options] = target.args;
        const fitOptions = typeof options === "object" && options !== null
          ? options as CameraOptions
          : {};
        invoke({
          ...target,
          args: [bounds, { ...fitOptions, duration: 0 }],
        });
      } else if (target.method === "jumpTo") {
        invoke(target);
      } else {
        invoke({ method: "jumpTo", args: target.args });
      }
    } else if (target) {
      invoke(target);
    }

    modifiers.forEach(invoke);
  };

  const schedule = (intent: CameraIntent) => {
    if (ready && mapRef) {
      invoke(intent);
      return;
    }

    const options = intent.args[0];
    const absolute = intent.method === "fitBounds" || (
      intent.method !== "zoomIn" &&
      intent.method !== "zoomOut" &&
      intent.method !== "panBy" &&
      typeof options === "object" && options !== null &&
      "center" in options && (options as { center?: unknown }).center != null
    );

    if (absolute) pendingTarget = intent;
    else pendingModifiers.push(intent);
  };

  const read = (method: string): unknown => {
    const target = mapRef?.[method];
    return ready && typeof target === "function" ? target.call(mapRef) : null;
  };

  return {
    getMap: () => read("getMap"),
    getCenter: () => {
      const center = read("getCenter");
      return center && typeof center === "object" ? center as MapCenter : DEFAULT_CENTER;
    },
    getBounds: () => {
      const bounds = read("getBounds");
      return bounds && typeof bounds === "object" ? bounds as MapBounds : null;
    },
    getZoom: () => {
      const zoom = read("getZoom");
      return typeof zoom === "number" ? zoom : DEFAULT_ZOOM;
    },
    getPitch: () => {
      const pitch = read("getPitch");
      return typeof pitch === "number" ? pitch : 0;
    },
    getBearing: () => {
      const bearing = read("getBearing");
      return typeof bearing === "number" ? bearing : 0;
    },
    resize: () => {
      if (ready && mapRef) {
        const resize = mapRef.resize;
        if (typeof resize === "function") resize.call(mapRef);
      } else {
        resizePending = true;
      }
    },
    flyTo: (options) => schedule({ method: "flyTo", args: [options] }),
    easeTo: (options) => schedule({ method: "easeTo", args: [options] }),
    jumpTo: (options) => schedule({ method: "jumpTo", args: [options] }),
    fitBounds: (bounds, options) => schedule({ method: "fitBounds", args: [bounds, options] }),
    zoomIn: (options) => schedule({ method: "zoomIn", args: [options] }),
    zoomOut: (options) => schedule({ method: "zoomOut", args: [options] }),
    panBy: (offset, options) => schedule({
      method: "panBy",
      args: options === undefined ? [offset] : [offset, options],
    }),
    attach: (nextMapRef) => {
      mapRef = nextMapRef && typeof nextMapRef === "object"
        ? nextMapRef as Record<string, unknown>
        : null;
      ready = false;
    },
    markReady: () => {
      ready = true;
      flush();
    },
  };
}
