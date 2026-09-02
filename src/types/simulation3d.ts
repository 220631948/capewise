/**
 * ============================================================
 * FILE: src/types/simulation3d.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's types layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/types/simulation3d.ts
 * PURPOSE:
 *   Shared types, data contracts, and enums for the CapeWise 3D WebGIS
 *   and Urban Simulation environment at /app/map3d. Governs 3D building
 *   massing envelopes, topographic transect profiles, solar/shadow
 *   astronomical simulations, cinematic flight tours, and HUD docking.
 *
 * RESPONSIBILITIES:
 *   - Shape 3D building bulk features with CoCT statutory parameters
 *   - Define extrusion color modes (valuation density, zoning class, solar suitability)
 *   - Define topographic elevation transects, DEM samples, and slope metrics
 *   - Define astronomical sun position, diurnal/seasonal cycles, and winter solstice compliance
 *   - Define cinematic waypoint flight paths and camera tour controllers
 *   - Model multi-rail HUD docking identifiers and exclusive-expand event payloads
 *
 * ARCHITECTURE ROLE:
 *   Core domain contract file consumed across 3D simulation services
 *   (building3dService, solarSimulationService, topographyElevationService,
 *   flightPathService), HUD components, and Map3DPage.
 *
 * KEY ELEMENTS:
 *   - ZoningExtrusionMode ('valuation_density' | 'zoning_class' | 'solar_suitability')
 *   - ExtrusionBuildingFeature (GeoJSON feature with 3D bulk attributes)
 *   - TopographicTransect, TransectSample, TransectStats
 *   - SolarSimulationState, SunPositionData, SunTimesData, AmbientLightingConfig
 *   - FlightWaypoint, FlightTour, FlightPlaybackState
 *   - ActiveHudDrawer, HudExclusiveExpandEvent
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Polygon, MultiPolygon)
 *
 * DATA FLOW:
 *   Input:
 *     CoCT zoning data, elevation DEM curves, astronomical math, waypoint configs
 *   Output:
 *     Rendered 3D layers, elevation charts, solar timelines, and flight cameras
 *
 * CHANGE NOTES:
 *   - Coordinates conform strictly to WGS84 [lng, lat] EPSG:4326 invariants
 *   - Designed for high-performance WebGL / MapLibre 3D fill-extrusion layers
 *
 * AI AGENT NOTES:
 *   - Single source of truth for 3D simulation types; do not duplicate elsewhere
 *   - Strictly adheres to AGENTS.md §2 spatial invariants and §9 design tokens
 * ============================================================
 */

import type { Feature, Polygon, MultiPolygon } from 'geojson';

/**
 * Supported color modes for 3D building massing extrusions
 */
export type ZoningExtrusionMode = 'valuation_density' | 'zoning_class' | 'solar_suitability';

/**
 * Solar potential qualitative classification
 */
export type SolarSuitabilityRating = 'EXCELLENT' | 'GOOD' | 'MODERATE' | 'POOR';

/**
 * Specific 3D building bulk properties derived from CoCT scheme rules
 */
export interface ExtrusionBuildingProperties {
  id: string;
  erfNumber: string;
  suburb: string;
  address: string;
  zoningCode: string;
  zoningName: string;
  category: 'Residential' | 'Commercial' | 'Mixed Use' | 'Industrial' | 'Community' | 'Open Space' | 'Transport' | 'Other';
  height: number;               // Total building height in meters
  baseHeight: number;           // Base elevation offset in meters
  storeys: number;              // Estimated floor count
  footprintAreaSqm: number;     // Ground footprint area in square meters
  permissibleGlaSqm: number;    // Permissible gross leasable area
  far: number;                  // Floor area ratio
  maxCoveragePercent: number;   // Coverage percentage
  valuationZar: number;         // Municipal valuation in ZAR
  valuationDensityZarPerM2: number; // Valuation per square meter GLA
  color: string;                // Active theme-computed fill color hex
  solarRating: SolarSuitabilityRating;
  solarPotentialKwhM2: number;  // Annual rooftop irradiance potential in kWh/m²/year
  winterSolsticeSunHours: number; // Direct sunlight duration on June 21 (hours)
  isWinterSolsticeCompliant: boolean; // Minimum 2 hours direct light per statutory criteria
  setbacks: {
    street: string;
    side: string;
    rear: string;
  };
  primaryUses: string[];
  consentUses: string[];
}

/**
 * GeoJSON Feature representing an extrudable 3D building envelope
 */
export type ExtrusionBuildingFeature = Feature<Polygon | MultiPolygon, ExtrusionBuildingProperties>;

/**
 * Single sampled point along an elevation transect
 */
export interface TransectSample {
  distanceKm: number;
  elevationM: number;
  lat: number;
  lng: number;
  slopePercent: number;
  slopeDegrees: number;
  landmark?: string;
  isPeak?: boolean;
}

/**
 * Statistical summary of a topographic transect profile
 */
export interface TransectStats {
  minElevationM: number;
  maxElevationM: number;
  avgElevationM: number;
  totalGainM: number;
  totalLossM: number;
  maxSlopePercent: number;
  avgSlopePercent: number;
  totalDistanceKm: number;
  peakCount: number;
}

/**
 * Topographic transect cross-section profile definition
 */
export interface TopographicTransect {
  id: string;
  name: string;
  precinct: string;
  description: string;
  startPoint: { lat: number; lng: number; name: string };
  endPoint: { lat: number; lng: number; name: string };
  samples: TransectSample[];
  stats: TransectStats;
}

/**
 * Astronomical solar position calculation result
 */
export interface SunPositionData {
  azimuthDeg: number;       // Compass heading degrees (0 = North, 90 = East, 180 = South, 270 = West)
  altitudeDeg: number;      // Elevation above horizon in degrees (-90 to +90)
  zenithDeg: number;        // Angle from directly overhead (90 - altitude)
  isDaylight: boolean;
  sunlightMultiplier: number; // 0.0 (night) to 1.0 (peak noon)
  shadowLengthRatio: number; // Shadow length multiplier (1 / tan(altitude))
  shadowVector: [number, number]; // Normalized 2D shadow vector direction [dx, dy]
}

/**
 * Key solar event timestamps for a given date in Cape Town
 */
export interface SunTimesData {
  solarNoon: string;
  sunrise: string;
  sunset: string;
  dawn: string;
  dusk: string;
  goldenHour: string;
}

/**
 * Seasonal preset types
 */
export type SeasonalPreset = 'summer_solstice' | 'winter_solstice' | 'autumn_equinox' | 'spring_equinox' | 'custom';

/**
 * Lighting and shadow parameters computed from sun position
 */
export interface AmbientLightingConfig {
  lightColor: string;       // Ambient light hex or rgba
  skyColor: string;         // MapLibre sky layer color
  shadowColor: string;      // Shadow cast color
  lightIntensity: number;   // 0.0 to 1.0
  lightDirection: [number, number, number]; // [radial, azimuth, altitude] for MapLibre light
}

/**
 * Comprehensive state of the solar and shadow simulation engine
 */
export interface SolarSimulationState {
  hour: number;             // Hour of day (0.0 to 23.99)
  day: number;              // Day of month (1 to 31)
  month: number;            // Month (0 = Jan, 5 = Jun, 11 = Dec)
  year: number;
  seasonPreset: SeasonalPreset;
  isPlaying: boolean;
  playbackSpeed: number;    // 1x, 5x, 30x, 60x
  sunPosition: SunPositionData;
  sunTimes: SunTimesData;
  lighting: AmbientLightingConfig;
  peakIrradianceKwhM2: number;
  statutorySolsticeCompliance: {
    minimumSunHoursRequired: number;
    achievedSunHours: number;
    isCompliant: boolean;
    statutoryCitation: string;
  };
}

/**
 * Waypoint in a 3D camera flight path
 */
export interface FlightWaypoint {
  id: string;
  name: string;
  description: string;
  center: { lat: number; lng: number };
  zoom: number;
  pitch: number;            // Camera tilt in degrees (0 to 80)
  bearing: number;          // Camera heading in degrees (0 to 360)
  altitudeM: number;        // Camera altitude in meters
  durationSec: number;      // Interpolation travel time to this waypoint in seconds
  holdSec: number;          // Dwell / pause time at this waypoint
}

/**
 * Complete curated cinematic flight tour across a Cape Town precinct
 */
export interface FlightTour {
  id: string;
  title: string;
  precinct: string;
  description: string;
  iconName: string;
  totalDurationSec: number;
  waypoints: FlightWaypoint[];
  tags: string[];
}

/**
 * Real-time playback status of the camera flight controller
 */
export interface FlightPlaybackState {
  activeTourId: string | null;
  currentWaypointIndex: number;
  progressPercent: number;  // 0 to 100
  isPlaying: boolean;
  isPaused: boolean;
  speedMultiplier: number;  // 0.5, 1.0, 2.0
  isLooping: boolean;
  elapsedSec: number;
}

/**
 * Active drawer / panel identifier in the coordinated multi-rail docking stack
 */
export type ActiveHudDrawer =
  | 'none'
  | 'zoning_bulk'
  | 'elevation_profile'
  | 'solar_simulation'
  | 'flight_controller'
  | 'parcel_inspector';

/**
 * Custom event payload for the 'capewise:hud:exclusive-expand' event bus
 */
export interface HudExclusiveExpandEventDetail {
  activeDrawer: ActiveHudDrawer;
  senderId?: string;
  meta?: Record<string, unknown>;
}
