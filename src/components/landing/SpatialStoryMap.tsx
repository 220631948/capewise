/**
 * ============================================================
 * FILE: src/components/landing/SpatialStoryMap.tsx
 * PURPOSE:
 *   Pinned MapLibre canvas for the re-authored SpatialStorySection
 *   (Phase 7). The parent pins it behind the story steps and drives
 *   the camera across real Cape Town chapter coordinates as scroll
 *   progresses (easeTo between chapters).
 *
 * RESPONSIBILITIES:
 *   - Mount one MapLibre map (Esri dark canvas + hillshade via
 *     buildStoryMapStyle) when visible (IntersectionObserver + idle)
 *   - Apply easeTo camera moves on activeIndex change
 *   - Stay decorative (aria-hidden canvas; real content lives in the
 *     text steps rendered by SpatialStorySection)
 *   - Validate EPSG:4326 inputs via heroInspectPoints guard
 *
 * ARCHITECTURE ROLE:
 *   Landing section internals only. Lazy-mounted by SpatialStorySection;
 *   never used elsewhere.
 *
 * KEY ELEMENTS:
 *   - SpatialStoryMap (exported React.FC)
 *   - StoryCameraState interface
 *
 * DEPENDENCIES:
 *   - react, maplibre-gl
 *   - ./storyMapStyle (buildStoryMapStyle)
 *   - ./heroInspectPoints (isValidLngLat)
 *
 * DATA FLOW:
 *   Input:
 *     activeIndex: number, points: StoryCameraState[], optional ready cb
 *   Output:
 *     maplibre canvas; camera transitions; no data fetches
 *
 * CHANGE NOTES:
 *   - 2026-09-05: keyboard handler disabled + tabindex stripped on the
 *     decorative canvas (axe aria-hidden-focus fix parity with hero).
 *   - 2026-09-05: pinned-canvas story scene per approved 3D landing spec
 *     (question round 2: "Pinned canvas + camera states").
 *   - 2026-09-14 landing perf: imports @/utils/maplibreConfig so worker URL
 *     + pmtiles protocol init in this lazy chunk (entry is config-free).
 *
 * AI AGENT NOTES:
 *   - This file MUST stay lazy (parent React.lazy) — it imports maplibre.
 *   - interactive: false; AttributeControl compact mounts here.
 *   - Camera moves are delegated to map.easeTo (respect activeIndex
 *     ordering; no double-init guards needed thanks to mapRef).
 * ============================================================
 */

import React from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "@/utils/maplibreConfig";
import { buildStoryMapStyle } from "./storyMapStyle";
import { isValidLngLat } from "./heroInspectPoints";

export interface StoryCameraState {
  id: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface SpatialStoryMapProps {
  points: StoryCameraState[];
  activeIndex: number;
  onReady?: () => void;
}

export const SpatialStoryMap: React.FC<SpatialStoryMapProps> = ({ points, activeIndex, onReady }) => {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<maplibregl.Map | null>(null);
  const onReadyRef = React.useRef(onReady);
  onReadyRef.current = onReady;
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let cancelled = false;
    let map: maplibregl.Map | null = null;

    const boot = () => {
      if (cancelled || mapRef.current || points.length === 0) return;
      const p0 = points[0];
      if (!isValidLngLat(p0.center[0], p0.center[1])) return;
      map = new maplibregl.Map({
        container: el,
        style: buildStoryMapStyle(),
        center: p0.center,
        zoom: p0.zoom,
        pitch: p0.pitch,
        bearing: p0.bearing,
        interactive: false,
        attributionControl: false,
        fadeDuration: 0,
      });
      map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
      // a11y: decorative pinned canvas must not be keyboard-focusable.
      map.keyboard.disable();
      map.getContainer().setAttribute("tabindex", "-1");
      const cv = map.getCanvasContainer().querySelector("canvas");
      if (cv) cv.setAttribute("tabindex", "-1");
      map.on("load", () => {
        if (cancelled) return;
        onReadyRef.current?.();
      });
      mapRef.current = map;
      setVisible(true);
    };

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            io.disconnect();
            const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
              .requestIdleCallback;
            if (ric) ric(() => boot(), { timeout: 1500 });
            else window.setTimeout(boot, 300);
            break;
          }
        }
      },
      { rootMargin: "300px" }
    );
    io.observe(el);

    return () => {
      cancelled = true;
      io.disconnect();
      if (map) {
        map.remove();
        map = null;
      }
      mapRef.current = null;
    };
    // points are stable module-level constants from the parent; no re-init on identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const p = points[activeIndex];
    if (!p) return;
    if (!isValidLngLat(p.center[0], p.center[1])) return;
    map.easeTo({
      center: p.center,
      zoom: p.zoom,
      pitch: p.pitch,
      bearing: p.bearing,
      duration: 1600,
      easing: (t) => t * (2 - t),
      essential: true,
    });
  }, [activeIndex, points]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 h-full w-full transition-opacity duration-1000"
      style={{ opacity: visible ? 1 : 0 }}
    />
  );
};
