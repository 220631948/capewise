/**
 * ============================================================
 * FILE: src/components/landing/heroInspectPoints.ts
 * PURPOSE:
 *   Shared, dependency-free data module for the landing hero 3D scene:
 *   the three "urban intelligence" inspect points (CBD valuation core,
 *   Khayelitsha C3 corridor, coastal SR1 belt) with real Cape Town
 *   coordinates and copy sourced from existing landing fixtures.
 *   Kept maplibre-free so the static SVG fallback stays out of the
 *   vendor-gis chunk.
 *
 * RESPONSIBILITIES:
 *   - Export HeroInspectPoint type + HERO_INSPECT_POINTS list
 *   - Provide EPSG:4326 validation helper (null-island + range guards)
 *
 * ARCHITECTURE ROLE:
 *   Shared data atom. Consumers, verified by import (2026-10-11): HeroSection imports
 *   HERO_INSPECT_POINTS for the chips, the inspect card and to pass down as `points`;
 *   ReducedMotionFallback renders them as beacons and arcs; TerrainHeroMap uses them as
 *   interactive inspect targets; LandingMiniMap imports ONLY isValidLngLat, not the data.
 *
 * KEY ELEMENTS:
 *   - HeroInspectPoint interface
 *   - HERO_INSPECT_POINTS (3 entries)
 *   - isValidLngLat helper
 *
 * DEPENDENCIES:
 *   - none (pure TypeScript; intentionally no maplibre-gl import)
 *
 * DATA FLOW:
 *   Input:
 *     None (static curated fixture data)
 *   Output:
 *     Typed inspect-point records consumed by scene components
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Aligned Valuation Core inspect point stat/label with FY2026/27 post-SAPOA uniform rating factors.
 *   - 2026-09-05: created from TerrainHeroMap data (split so the SVG
 *     fallback never pulls maplibre-gl into its bundle).
 *
 * AI AGENT NOTES:
 *   - All coordinates EPSG:4326 [lng, lat]; guards per AGENTS.md §3.
 *   - These are curated illustrative fixtures, not a municipal feed. Do not restore
 *     roll/cycle labels (GV2025) or statutory rate figures here — AGENTS.md §5 keeps
 *     rate factors inside SpatialComputationService via coctFY2025().
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_EXACT,
  isValidLngLat as isValidLngLatGuard,
} from '../../utils/coordinateGuards';

export interface HeroInspectPoint {
  id: string;
  label: string;
  coordinates: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  heading: string;
  body: string;
  stat: string;
  statLabel: string;
}

/** EPSG:4326 invariant guards (AGENTS.md §3): reject null-island + range. */
export function isValidLngLat(lng: number, lat: number): boolean {
  return isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT);
}

export const HERO_INSPECT_POINTS: HeroInspectPoint[] = [
  {
    id: "cbd-valuation-core",
    label: "Valuation Core",
    coordinates: [18.4241, -33.9249],
    zoom: 14.5,
    pitch: 60,
    bearing: -30,
    heading: "Cape Town CBD — Valuation Density",
    body:
      "Densest assessment cluster in the demonstration dataset. CapeWise lines up zoning, " +
      "erf extent and municipal rate factors band by band, and states which source each " +
      "figure came from so you can check it.",
    stat: "FY2026/27",
    statLabel: "post-SAPOA uniform rating factors — advisory",
  },
  {
    id: "khayelitsha-corridor",
    label: "Growth Corridor",
    coordinates: [18.6674, -34.0403],
    zoom: 12.5,
    pitch: 55,
    bearing: 15,
    heading: "Khayelitsha — Service-Delivery Corridor",
    body:
      "Service-request hotspots are spatially binned alongside valuation growth pressure so " +
      "maintenance debt is visible before it prices in. In this demonstration the hotspot " +
      "points are sample data, not a live CoCT feed.",
    stat: "C3",
    statLabel: "sample hotspot layer · not live service data",
  },
  {
    id: "coastal-belt",
    label: "Zoning Coverage",
    coordinates: [18.3775, -33.9055],
    zoom: 12,
    pitch: 50,
    bearing: -75,
    heading: "Coastal Belt — Zoning & Single-Residential Coverage",
    body:
      "SR1-dominated littoral with flood and setback overlays. CapeWise surfaces scheme rules " +
      "and rate estimates for one parcel in a single query. Overlays here are illustrative — " +
      "confirm rights and constraints with the City's scheme.",
    stat: "SR1",
    statLabel: "illustrative zoning overlay · verify rights with CoCT",
  },
];
