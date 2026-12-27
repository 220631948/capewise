/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/types/solar.ts
 * PURPOSE:
 *   Domain models, coordinate bounds, CRS contracts, and provenance
 *   types for solar site shells and roof capture digitization (PBI-046 / FEAT-SOL-001).
 *
 * RESPONSIBILITIES:
 *   - Define SolarCrs ('EPSG:4326' | 'EPSG:32734') and GeometryProvenance
 *   - Provide SolarSite and RoofCapture interfaces with GeoJSON polygon rings
 *   - Enforce City of Cape Town coordinate bounds (-34.5 to -33.5 lat, 18.2 to 19.2 lon)
 *   - Declare validation constraints for roof polygons (min/max area, vertices, closure)
 *
 * ARCHITECTURE ROLE:
 *   Core contract shared across SolarSiteService, server.ts solar routes,
 *   and the /app/solar UI shell.
 *
 * KEY ELEMENTS:
 *   - SolarCrs, GeometryProvenance, Position2D
 *   - RoofCapture, SolarSite, CreateSolarSiteInput, CreateRoofCaptureInput
 *   - CAPE_TOWN_BOUNDS, isWithinCapeTownBounds, SOLAR_GEOMETRY_CONSTRAINTS
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript contract)
 *
 * DATA FLOW:
 *   Input:  Raw parcel/roof digitization coordinates
 *   Output: Typed SolarSite and RoofCapture structures
 *
 * CHANGE NOTES:
 *   - Authored for FEAT-SOL-001 solar site shell foundation.
 *   - Restricts coordinates to Western Cape / CoCT bounds.
 *
 * AI AGENT NOTES:
 *   - All GeoJSON coordinates must be [longitude, latitude] in EPSG:4326.
 * ============================================================
 */

export type SolarCrs = 'EPSG:4326' | 'EPSG:32734';

export type GeometryProvenance =
  | 'USER_AUTHORED'
  | 'DEMO_FIXTURE_SPATIAL'
  | 'CADASTRE_DERIVED';

export type Position2D = [longitude: number, latitude: number];

export interface RoofCapture {
  id: string;
  name?: string;
  coordinates: Position2D[][]; // GeoJSON Polygon: [exteriorRing, ...interiorRings]
  estimatedAreaM2: number;
  pitchDegrees: number; // 0..90 deg
  azimuthDegrees: number; // 0..360 deg (0 = North, 90 = East, 180 = South, 270 = West)
  crs: SolarCrs;
  provenance: GeometryProvenance;
  createdAt: string;
  updatedAt?: string;
}

export interface SolarSite {
  id: string;
  tenantId: string;
  name: string;
  description?: string;
  erfNumber?: string;
  address?: string;
  primaryCrs: SolarCrs;
  centerCoordinate: Position2D; // [lng, lat]
  roofCaptures: RoofCapture[];
  totalRoofAreaM2: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRoofCaptureInput {
  id?: string;
  name?: string;
  coordinates: Position2D[][];
  pitchDegrees?: number;
  azimuthDegrees?: number;
  crs?: SolarCrs;
  provenance?: GeometryProvenance;
}

export interface CreateSolarSiteInput {
  name: string;
  description?: string;
  erfNumber?: string;
  address?: string;
  primaryCrs?: SolarCrs;
  centerCoordinate: Position2D;
  roofCaptures?: CreateRoofCaptureInput[];
}

export interface UpdateSolarSiteInput {
  name?: string;
  description?: string;
  erfNumber?: string;
  address?: string;
  primaryCrs?: SolarCrs;
  centerCoordinate?: Position2D;
  roofCaptures?: CreateRoofCaptureInput[];
}

export const CAPE_TOWN_BOUNDS = {
  minLat: -34.5,
  maxLat: -33.5,
  minLon: 18.2,
  maxLon: 19.2,
} as const;

export const SOLAR_GEOMETRY_CONSTRAINTS = {
  minVertices: 4, // 3 distinct vertices + 1 closure point
  minAreaM2: 5,
  maxAreaM2: 50_000,
  minPitchDegrees: 0,
  maxPitchDegrees: 90,
  minAzimuthDegrees: 0,
  maxAzimuthDegrees: 360,
} as const;

export function isNullIslandCoordinate(coord: Position2D): boolean {
  if (!Array.isArray(coord) || coord.length < 2) return false;
  const [lon, lat] = coord;
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) < 1e-9 && Math.abs(lat) < 1e-9;
}

export function isWithinCapeTownBounds(coord: Position2D): boolean {
  if (!Array.isArray(coord) || coord.length < 2) return false;
  if (isNullIslandCoordinate(coord)) return false;
  const [lon, lat] = coord;
  return (
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    lon >= CAPE_TOWN_BOUNDS.minLon &&
    lon <= CAPE_TOWN_BOUNDS.maxLon &&
    lat >= CAPE_TOWN_BOUNDS.minLat &&
    lat <= CAPE_TOWN_BOUNDS.maxLat
  );
}
