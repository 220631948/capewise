/**
 * ============================================================
 * FILE: src/components/landing/storyMapStyle.ts
 * PURPOSE:
 *   Shared, keyless MapLibre style-spec module for landing page scenes
 *   (hero and spatial story). Centralizes the Esri dark-gray canvas raster
 *   base + demotiles raster-dem hillshade so every landing map surface
 *   inherits the same attribution string and provenance discipline.
 *
 * RESPONSIBILITIES:
 *   - Export a single buildStoryMapStyle() returning a valid
 *     maplibregl.StyleSpecification
 *   - Avoid exporting a live object (each caller mutates its style; a
 *     fresh object per call prevents cross-map mutation)
 *
 * ARCHITECTURE ROLE:
 *   ORPHAN — currently has NO importers. Verified 2026-10-11 by grepping
 *   `storyMapStyle` across `src/`: the only hit is this file itself. Neither
 *   TerrainHeroMap nor SpatialStoryMap imports it (SpatialStoryMap renders
 *   plain SVG and deliberately never imports maplibre-gl; TerrainHeroMap
 *   builds its own style). The previous text here asserted both as consumers
 *   and was false, which is how a dead file gets "fixed" under the illusion
 *   it drives the hero. Deletion is NOT approved — it is pending an owner
 *   decision (03-HANDOVER.md, "third orphan").
 *
 * KEY ELEMENTS:
 *   - buildStoryMapStyle (exported function)
 *   - CAPE_TOWN_* camera constants
 *
 * DEPENDENCIES:
 *   - maplibre-gl (type only)
 *
 * DATA FLOW:
 *   Input:
 *     None (compile-time constant style)
 *   Output:
 *     StyleSpecification object literal each call
 *
 * CHANGE NOTES:
 *   - 2026-09-05: extracted shared style during Phase 7 spatial-story
 *     pinned-canvas build so every landing map shares keyless sources
 *     and identical attribution copy.
 *   - 2026-10-11: ARCHITECTURE ROLE corrected. It named TerrainHeroMap and
 *     SpatialStoryMap as consumers; neither imports this file (verified by
 *     grep across src/). No code changed and nothing renders differently —
 *     this file is not reachable from any route.
 *
 * AI AGENT NOTES:
 *   - Before adopting this style, resolve it against the hero's own style: the
 *     `hillshadeSrc` raster-dem below is the same family of declaration the
 *     2026-10-09 LANDING-P0 pass removed from the hero for PERF-025. Do not
 *     re-add terrain to a landing map without re-running that verification
 *     (03-HANDOVER.md maintenance invariant: a raster-dem needs a tile URL
 *     template or a url: TileJSON, and never `tiles:` at a tiles.json).
 *   - Keyless ONLY: Esri World_Dark_Gray_Canvas raster tiles + demotiles
 *     DEM (preview endpoint; self-host note identical to LandingMiniMap).
 *   - Attribution control must be mounted on every consuming map
 *     (compact AttributionControl in bottom-right).
 * ============================================================
 */

import type * as maplibregl from "maplibre-gl";

export const CAPE_TOWN_CENTER: [number, number] = [18.4241, -33.9249];

/** Keyless landing style builder: Esri dark canvas raster + demotiles DEM hillshade. */
export function buildStoryMapStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
    sources: {
      basemap: {
        type: "raster",
        tiles: [
          "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        attribution: "(c) Esri, HERE, Garmin, (c) OpenStreetMap contributors",
      },
      labels: {
        type: "raster",
        tiles: [
          "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        attribution: "(c) Esri, HERE, Garmin, (c) OpenStreetMap contributors",
      },
      hillshadeSrc: {
        type: "raster-dem",
        url: "https://demotiles.maplibre.org/terrain-tiles/tiles.json",
        tileSize: 256,
        maxzoom: 14,
        attribution:
          "DEM: MapLibre terrain tiles (preview); AWS Terrain Tiles contributors",
      },
    },
    layers: [
      {
        id: "basemap",
        type: "raster",
        source: "basemap",
        paint: { "raster-opacity": 0.85 },
      },
      {
        id: "hillshade",
        type: "hillshade",
        source: "hillshadeSrc",
        paint: {
          "hillshade-exaggeration": 0.6,
          "hillshade-shadow-color": "#0b1020",
          "hillshade-highlight-color": "#3fb9f5",
          "hillshade-accent-color": "#10243d",
        },
      },
      {
        id: "labels",
        type: "raster",
        source: "labels",
        paint: { "raster-opacity": 0.7 },
      },
    ],
  } as unknown as maplibregl.StyleSpecification;
}
