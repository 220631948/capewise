/**
 * ============================================================
 * FILE: src/components/landing/LandingMiniMap.tsx
 * PURPOSE:
 *   High-fidelity SVG micro-canvas mini-map for landing showcase cards. It has two
 *   halves of very different evidential weight: ONE real computation (a Turf.js
 *   geodesic 500 m buffer, steps 64, whose feature and latency leave through
 *   onMetrics) over ONE static schematic underlay (grid, cadastre lines, buffer
 *   ring, parcel quad — fixed coordinates, no projection). The only prop-derived
 *   geography on screen is the coordinate readout. No WebGL context allocated.
 *
 * RESPONSIBILITIES:
 *   - Generate a true turf.circle 500m buffer (steps 64) around the `center` prop
 *   - Measure buffer generation latency via performance.now() and surface it, with the
 *     buffer feature, via onMetrics — this is how the real geometry reaches the parent
 *   - Render a decorative SVG underlay: grid, cadastre lines, a fixed-radius ring
 *     (r=95 in viewBox units) and a fixed 4-point parcel quad. Neither is projected.
 *   - Render three fixed hotspot dots when `hotspotsGeoJSON` is non-null; the fetched
 *     features are never positioned or counted here
 *   - Stay WebGL-free so the landing page keeps to a single context (the hero owns it)
 *
 * ARCHITECTURE ROLE:
 *   Landing showcase component consumed by LiveMvpGisCard and marketing cards.
 *   Stateless, zero-GPU-overhead vector engine.
 *
 * KEY ELEMENTS:
 *   - LandingMiniMap (exported React.FC)
 *   - LandingMiniMapProps (interface contract)
 *   - Turf.js geodesic buffer calculation (steps 64, EPSG:4326)
 *
 * DEPENDENCIES:
 *   - react, dynamic @turf/helpers (point) and @turf/circle (loaded only when onMetrics is provided)
 *   - @/components/landing/heroInspectPoints (isValidLngLat)
 *
 * DATA FLOW:
 *   Input:
 *     center [lng, lat], erfNumber, zoningCode, height, layerMode, onMetrics.
 *   Output:
 *     A decorative SVG underlay that does NOT depend on `center`, the coordinate
 *     readout that does, and buffer metrics callback dispatch carrying the real
 *     geometry for the parent to summarise.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extracted pure SVG schematic markup into ParcelSchematicPreview.tsx
 *     (zero @turf/* imports) so CustomerSolutionsSection avoids vendor-turf; LandingMiniMap
 *     now delegates rendering to ParcelSchematicPreview and dynamically loads @turf/helpers
 *     and @turf/circle inside useEffect only when `onMetrics` is provided.
 *   - 2026-10-11 (batch 14): the accessible name said "Spatial parcel map preview", which is
 *     what the entry below proves it is not — the ring is a fixed `r=95` circle at a fixed
 *     centre, so nothing on screen derives from the `center` prop. Now "Illustrative parcel
 *     schematic". The header was honest about this long before the rendered strings were.
 *   - 2026-10-11: Header corrected, no render code changed. It claimed this component
 *     "renders the exact EPSG:4326 center, Turf.js 500m geodesic buffer (steps 64), erf
 *     polygon footprint" for "real CoCT parcels". Only the coordinate readout is
 *     prop-derived: the buffer ring is a hardcoded r=95 circle, the parcel is a
 *     hardcoded 4-point quad, the cadastre lines are fixed paths, and the hotspot dots
 *     are three fixed circles gated on `hotspotsGeoJSON` merely being non-null. The real
 *     turf geometry leaves through onMetrics and is consumed by LiveMvpGisCard (area via
 *     @turf/area, latency in the buffer tab) — it was never drawn here. The line
 *     "test-contract parity with existing fixtures" was also removed: no test file in
 *     this repo references this component (searched `.test.tsx` and `.spec.tsx` — zero
 *     matches), so there was no contract to have parity with.
 *   - 2026-10-10: Dropped `object-cover` from the `<svg>` class list. `object-fit` applies to
 *     replaced elements only, so on an inline SVG it was a dead class that implied a
 *     fill-and-crop behaviour the canvas never had; the drawing is letterboxed by the
 *     default `preserveAspectRatio="xMidYMid meet"` instead. No visual change intended — the
 *     real cover-crop switch is `preserveAspectRatio="…slice"`, deliberately NOT applied
 *     because it would crop the buffer ring and was never eyeballed at any viewport.
 *   - 2026-10-10: The buffer ring's dashed stroke pulsed unconditionally, so it kept
 *     animating under `prefers-reduced-motion: reduce`. Gated with the CSS
 *     `motion-reduce:animate-none` variant (no JS hook needed for a Tailwind keyframe).
 *   - 2026-09-15: Converted to high-fidelity SVG micro-canvas per CapeWise
 *     Spatial UI Evolution Blueprint (Decision 2, Phase 6) to eliminate WebGL
 *     thrashing and guarantee Mobile Lighthouse >= 95.
 *   - 2026-09-16 perf: modular @turf/helpers + @turf/circle replace the
 *     @turf/turf barrel.
 *
 * AI AGENT NOTES:
 *   - Single-WebGL budget invariant: DO NOT instantiate MapLibre here.
 *   - Maintain EPSG:4326 coordinate validation and Turf.js steps 64.
 *   - The underlay is decoration, not data. Never describe the ring, parcel quad, or
 *     hotspot dots as derived from props, and never add a caption that counts them. If
 *     real geometry must be visible, project it here — do not imply the fixed shapes
 *     are to scale or that three dots represent a fetched feature count.
 *   - `role="img"` plus `aria-label` on the wrapper makes the subtree presentational to
 *     assistive tech, so the erf badge, coordinate readout and latency HUD are not
 *     announced. Anything that must reach a screen reader belongs in the aria-label.
 * ============================================================
 */

import React, { useEffect, useRef, useState } from "react";
import { isValidLngLat } from "./heroInspectPoints";
import { ParcelSchematicPreview } from "./ParcelSchematicPreview";

export interface LandingMiniMapProps {
  center: [number, number];
  erfNumber: string;
  zoningCode: string;
  height?: number;
  onMetrics?: (m: { latencyMs: number; bufferFeature: GeoJSON.Feature<GeoJSON.Polygon> | null }) => void;
  layerMode?: 'buffer' | 'hotspots';
  hotspotsGeoJSON?: GeoJSON.FeatureCollection | null;
}

export const LandingMiniMap: React.FC<LandingMiniMapProps> = ({
  center,
  erfNumber,
  zoningCode,
  height = 260,
  onMetrics,
  layerMode = 'buffer',
  hotspotsGeoJSON,
}) => {
  const onMetricsRef = useRef(onMetrics);
  onMetricsRef.current = onMetrics;
  const hasMetricsCallback = Boolean(onMetrics);
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [lng, lat] = center;

  useEffect(() => {
    if (!hasMetricsCallback) {
      setLatencyMs(0);
      return;
    }

    if (!isValidLngLat(lng, lat)) {
      setLatencyMs(0);
      onMetricsRef.current?.({ latencyMs: 0, bufferFeature: null });
      return;
    }

    let cancelled = false;
    void Promise.all([import("@turf/helpers"), import("@turf/circle")])
      .then(([helpersMod, circleMod]) => {
        if (cancelled) return;
        const circleFn = (
          typeof circleMod.default === "function" ? circleMod.default : circleMod
        ) as typeof import("@turf/circle").default;
        const t0 = performance.now();
        try {
          const pt = helpersMod.point([lng, lat]);
          const buf = circleFn(pt, 0.5, { steps: 64, units: "kilometers" });
          const t1 = performance.now();
          const computedLatency = Math.max(0.1, Number((t1 - t0).toFixed(2)));
          setLatencyMs(computedLatency);
          onMetricsRef.current?.({ latencyMs: computedLatency, bufferFeature: buf });
        } catch {
          setLatencyMs(0);
          onMetricsRef.current?.({ latencyMs: 0, bufferFeature: null });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setLatencyMs(0);
        onMetricsRef.current?.({ latencyMs: 0, bufferFeature: null });
      });

    return () => {
      cancelled = true;
    };
  }, [hasMetricsCallback, lng, lat]);

  return (
    <ParcelSchematicPreview
      center={center}
      erfNumber={erfNumber}
      zoningCode={zoningCode}
      height={height}
      layerMode={layerMode}
      hotspotsGeoJSON={hotspotsGeoJSON}
      latencyMs={latencyMs}
    />
  );
};

export default LandingMiniMap;
