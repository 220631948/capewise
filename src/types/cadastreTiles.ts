/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/types/cadastreTiles.ts
 * PURPOSE:
 *   Domain models, binary header types, range reader contracts,
 *   and bounding box constraints for PMTiles cadastral vector
 *   streaming (PBI-051 / ADR-0028).
 *
 * RESPONSIBILITIES:
 *   - Define PMTiles v3 binary header and directory structures
 *   - Specify CadastreTileFeature schema with zero-PII guarantee
 *   - Enforce City of Cape Town spatial bounds & Null-Island guards
 *   - Provide error codes and configuration types for MapLibre layer integration
 *
 * ARCHITECTURE ROLE:
 *   Shared contract across pmtilesCadastreService, build-coct-pmtiles,
 *   usePmtilesLayer, and server.ts tile metadata endpoints.
 *
 * KEY ELEMENTS:
 *   - PmtilesSourceConfig, CadastreTileFeature, PmtilesHeader, PmtilesEntry
 *   - PMTILES_COCT_BOUNDS, isWithinCadastreBounds, PmtilesValidationError
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript contract)
 * ============================================================
 */

export interface BoundingBox2D {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

/**
 * Authoritative City of Cape Town cadastral envelope in EPSG:4326.
 * Bounded by Atlantic Ocean west/south, False Bay, Tygerberg hills north, Hottentots Holland east.
 */
export const PMTILES_COCT_BOUNDS: BoundingBox2D = Object.freeze({
  minLon: 18.2,
  minLat: -34.5,
  maxLon: 19.2,
  maxLat: -33.5,
});

export function isWithinCadastreBounds(lon: number, lat: number): boolean {
  if (typeof lon !== 'number' || typeof lat !== 'number' || Number.isNaN(lon) || Number.isNaN(lat)) {
    return false;
  }
  // Null Island rejection
  if (Math.abs(lon) < 0.0001 && Math.abs(lat) < 0.0001) {
    return false;
  }
  return (
    lon >= PMTILES_COCT_BOUNDS.minLon &&
    lon <= PMTILES_COCT_BOUNDS.maxLon &&
    lat >= PMTILES_COCT_BOUNDS.minLat &&
    lat <= PMTILES_COCT_BOUNDS.maxLat
  );
}

export type PmtilesCompression = 'none' | 'gzip' | 'zstd';
export type PmtilesTileType = 'mvt' | 'png' | 'jpeg' | 'webp';

/**
 * PMTiles v3 specification 127-byte binary header.
 */
export interface PmtilesHeader {
  specVersion: number; // 3
  rootDirectoryOffset: number;
  rootDirectoryLength: number;
  jsonMetadataOffset: number;
  jsonMetadataLength: number;
  leafDirectoryOffset: number;
  leafDirectoryLength: number;
  tileDataOffset: number;
  tileDataLength: number;
  numAddressedTiles: number;
  numTileEntries: number;
  numTileContents: number;
  clustered: boolean;
  internalCompression: PmtilesCompression;
  tileCompression: PmtilesCompression;
  tileType: PmtilesTileType;
  minZoom: number;
  maxZoom: number;
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
  centerZoom: number;
  centerLon: number;
  centerLat: number;
}

export interface PmtilesEntry {
  tileId: bigint | number;
  offset: number;
  length: number;
  runLength: number;
}

export interface TileCoordinates {
  z: number;
  x: number;
  y: number;
}

export interface CadastreTileFeature {
  sg26: string;
  erfNumber?: string;
  zoning?: string;
  suburb?: string;
  areaM2?: number;
  provenance: 'cct-cadastre-pmtiles';
}

export interface PmtilesSourceConfig {
  id: string;
  url: string; // e.g. pmtiles://https://capewisefddev.blob.core.windows.net/tiles/coct-parcels-2026.pmtiles
  sourceLayer: string; // 'properties'
  minZoom: number;
  maxZoom: number;
  bounds: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  tileScheme: 'PMTiles';
  attribution: string;
  cacheTtlSeconds?: number;
}

export interface PmtilesMetadata {
  name: string;
  description: string;
  version: string;
  attribution: string;
  type: 'baselayer' | 'overlay';
  format: 'pbf';
  minzoom: number;
  maxzoom: number;
  bounds: [number, number, number, number];
  center: [number, number, number];
  vector_layers: Array<{
    id: string;
    description?: string;
    minzoom?: number;
    maxzoom?: number;
    fields: Record<string, string>;
  }>;
}

export type PmtilesErrorCode =
  | 'PMTILES_CORRUPT_HEADER'
  | 'PMTILES_DISABLED'
  | 'PMTILES_MANIFEST_ABSENT'
  | 'PMTILES_CONFIG_INVALID'
  | 'PMTILES_NOT_CONFIGURED'
  | 'OUT_OF_BOUNDS_TILE'
  | 'RANGE_REQUEST_UNSUPPORTED'
  | 'INVALID_TILE_COORDINATES'
  | 'RANGE_NOT_SATISFIABLE'
  | 'NETWORK_ERROR';

export class PmtilesValidationError extends Error {
  public readonly code: PmtilesErrorCode;
  public readonly details?: unknown;

  constructor(message: string, code: PmtilesErrorCode = 'PMTILES_CORRUPT_HEADER', details?: unknown) {
    super(message);
    this.name = 'PmtilesValidationError';
    this.code = code;
    this.details = details;
  }
}
