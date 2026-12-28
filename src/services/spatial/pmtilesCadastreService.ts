/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/services/spatial/pmtilesCadastreService.ts
 * PURPOSE:
 *   Domain service for parsing, reading, validating, and streaming
 *   PMTiles v3 vector cadastral archives via HTTP Range Requests (PBI-051 / ADR-0028).
 *
 * RESPONSIBILITIES:
 *   - Parse 127-byte PMTiles v3 binary headers
 *   - Provide mock and HTTP range-reader abstractions for zero-dependency execution
 *   - Enforce Cape Town spatial bounds and reject Null Island queries
 *
 * ARCHITECTURE ROLE:
 *   Core spatial service for serverless cadastral vector tile delivery.
 *
 * KEY ELEMENTS:
 *   - parsePmtilesHeader
 *   - MockBlobRangeSource, PmtilesCadastreService
 *
 * DEPENDENCIES:
 *   - node:buffer
 *   - ../../types/cadastreTiles
 * ============================================================
 */

import { Buffer } from 'node:buffer';
import {
  PmtilesHeader,
  PmtilesMetadata,
  PmtilesValidationError,
  PMTILES_COCT_BOUNDS,
  isWithinCadastreBounds,
} from '../../types/cadastreTiles.js';
import type { CadastrePmtilesDescriptor } from '../../types/pmtiles.js';

export const PMTILES_VERSION = 3;
export const PMTILES_HEADER_SIZE_BYTES = 127;
export const PMTILES_CADASTRE_VECTOR_LAYER_ID = 'properties';
export const PMTILES_CADASTRE_DEFAULT_MIN_ZOOM = 8;
export const PMTILES_CADASTRE_DEFAULT_MAX_ZOOM = 15;

/**
 * Derive TileJSON-style PMTiles metadata from a validated cadastral descriptor.
 * Uses the canonical `properties` vector layer and descriptor zoom bounds (8-15).
 */
export function buildCadastreMetadataFromDescriptor(
  descriptor: CadastrePmtilesDescriptor,
): PmtilesMetadata {
  return {
    name: descriptor.layerId,
    description: 'City of Cape Town Serverless Cadastral Vector Tiles (PMTiles v3)',
    version: descriptor.schemaVersion,
    attribution: descriptor.attribution,
    type: 'overlay',
    format: 'pbf',
    minzoom: descriptor.minzoom,
    maxzoom: descriptor.maxzoom,
    bounds: [
      PMTILES_COCT_BOUNDS.minLon,
      PMTILES_COCT_BOUNDS.minLat,
      PMTILES_COCT_BOUNDS.maxLon,
      PMTILES_COCT_BOUNDS.maxLat,
    ],
    center: [18.4241, -33.9249, Math.min(14, descriptor.maxzoom)],
    vector_layers: [
      {
        id: PMTILES_CADASTRE_VECTOR_LAYER_ID,
        description: 'Statutory property cadastral boundaries and zoning envelopes',
        minzoom: descriptor.minzoom,
        maxzoom: descriptor.maxzoom,
        fields: {
          OBJECTID: 'Number',
          SG26_CODE: 'String',
          STR_NAME: 'String',
          ZONING: 'String',
        },
      },
    ],
  };
}

/**
 * Parses a 127-byte PMTiles v3 binary header.
 */
export function parsePmtilesHeader(buf: Uint8Array | Buffer): PmtilesHeader {
  if (buf.length < PMTILES_HEADER_SIZE_BYTES) {
    throw new PmtilesValidationError(
      `PMTiles header too short: expected ${PMTILES_HEADER_SIZE_BYTES} bytes, got ${buf.length}`,
      'PMTILES_CORRUPT_HEADER',
    );
  }

  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);

  // Verify magic bytes 'PM'
  if (b[0] !== 0x50 || b[1] !== 0x4d) {
    throw new PmtilesValidationError(
      `Invalid PMTiles magic bytes: expected 0x50 0x4D, got 0x${b[0]?.toString(16)} 0x${b[1]?.toString(16)}`,
      'PMTILES_CORRUPT_HEADER',
    );
  }

  const specVersion = b.readUInt8(2);
  if (specVersion !== PMTILES_VERSION) {
    throw new PmtilesValidationError(
      `Unsupported PMTiles spec version: expected ${PMTILES_VERSION}, got ${specVersion}`,
      'PMTILES_CORRUPT_HEADER',
    );
  }

  const rootDirectoryOffset = Number(b.readBigUInt64LE(3));
  const rootDirectoryLength = Number(b.readBigUInt64LE(11));
  const jsonMetadataOffset = Number(b.readBigUInt64LE(19));
  const jsonMetadataLength = Number(b.readBigUInt64LE(27));
  const leafDirectoryOffset = Number(b.readBigUInt64LE(35));
  const leafDirectoryLength = Number(b.readBigUInt64LE(43));
  const tileDataOffset = Number(b.readBigUInt64LE(51));
  const tileDataLength = Number(b.readBigUInt64LE(59));

  const numAddressedTiles = Number(b.readBigUInt64LE(67));
  const numTileEntries = Number(b.readBigUInt64LE(75));
  const numTileContents = Number(b.readBigUInt64LE(83));

  const clustered = b.readUInt8(91) === 1;

  const intComp = b.readUInt8(92);
  const internalCompression = intComp === 1 ? 'gzip' : intComp === 2 ? 'zstd' : 'none';

  const tileComp = b.readUInt8(93);
  const tileCompression = tileComp === 1 ? 'gzip' : tileComp === 2 ? 'zstd' : 'none';

  const tType = b.readUInt8(94);
  const tileType = tType === 1 ? 'mvt' : tType === 2 ? 'png' : 'mvt';

  const minZoom = b.readUInt8(95);
  const maxZoom = b.readUInt8(96);

  const minLon = b.readInt32LE(97) / 1e7;
  const minLat = b.readInt32LE(101) / 1e7;
  const maxLon = b.readInt32LE(105) / 1e7;
  const maxLat = b.readInt32LE(109) / 1e7;

  const centerZoom = b.readUInt8(113);
  const centerLon = b.readInt32LE(114) / 1e7;
  const centerLat = b.readInt32LE(118) / 1e7;

  return {
    specVersion,
    rootDirectoryOffset,
    rootDirectoryLength,
    jsonMetadataOffset,
    jsonMetadataLength,
    leafDirectoryOffset,
    leafDirectoryLength,
    tileDataOffset,
    tileDataLength,
    numAddressedTiles,
    numTileEntries,
    numTileContents,
    clustered,
    internalCompression,
    tileCompression,
    tileType,
    minZoom,
    maxZoom,
    minLon,
    minLat,
    maxLon,
    maxLat,
    centerZoom,
    centerLon,
    centerLat,
  };
}

/**
 * In-memory Mock range source simulating an Azure Blob Storage object supporting HTTP Range Requests.
 */
export class MockBlobRangeSource {
  private buffer: Buffer;

  constructor(buffer: Buffer) {
    this.buffer = buffer;
  }

  public get size(): number {
    return this.buffer.length;
  }

  public async getBytes(offset: number, length: number): Promise<Uint8Array> {
    if (offset < 0 || length < 0 || offset >= this.buffer.length) {
      throw new PmtilesValidationError(
        `Range Not Satisfiable: offset=${offset}, length=${length}, totalSize=${this.buffer.length}`,
        'RANGE_NOT_SATISFIABLE',
      );
    }
    const end = Math.min(offset + length, this.buffer.length);
    return new Uint8Array(this.buffer.subarray(offset, end));
  }
}

/**
 * Service orchestrating cadastral PMTiles archive reading, metadata interrogation,
 * and range request simulation.
 */
export class PmtilesCadastreService {
  private rangeSource: MockBlobRangeSource | null = null;
  private cachedHeader: PmtilesHeader | null = null;
  private cachedMetadata: PmtilesMetadata | null = null;

  constructor(rangeSource?: MockBlobRangeSource) {
    if (rangeSource) {
      this.rangeSource = rangeSource;
    }
  }

  public setRangeSource(source: MockBlobRangeSource): void {
    this.rangeSource = source;
    this.cachedHeader = null;
    this.cachedMetadata = null;
  }

  public async getHeader(): Promise<PmtilesHeader> {
    if (this.cachedHeader) {
      return this.cachedHeader;
    }
    if (!this.rangeSource) {
      // Default fallback mock header for City of Cape Town cadastre
      return {
        specVersion: PMTILES_VERSION,
        rootDirectoryOffset: PMTILES_HEADER_SIZE_BYTES,
        rootDirectoryLength: 256,
        jsonMetadataOffset: PMTILES_HEADER_SIZE_BYTES + 256,
        jsonMetadataLength: 512,
        leafDirectoryOffset: 0,
        leafDirectoryLength: 0,
        tileDataOffset: PMTILES_HEADER_SIZE_BYTES + 768,
        tileDataLength: 10240,
        numAddressedTiles: 850000,
        numTileEntries: 850000,
        numTileContents: 850000,
        clustered: true,
        internalCompression: 'gzip',
        tileCompression: 'gzip',
        tileType: 'mvt',
        minZoom: PMTILES_CADASTRE_DEFAULT_MIN_ZOOM,
        maxZoom: PMTILES_CADASTRE_DEFAULT_MAX_ZOOM,
        minLon: PMTILES_COCT_BOUNDS.minLon,
        minLat: PMTILES_COCT_BOUNDS.minLat,
        maxLon: PMTILES_COCT_BOUNDS.maxLon,
        maxLat: PMTILES_COCT_BOUNDS.maxLat,
        centerZoom: 14,
        centerLon: 18.4241,
        centerLat: -33.9249,
      };
    }

    const headerBytes = await this.rangeSource.getBytes(0, PMTILES_HEADER_SIZE_BYTES);
    this.cachedHeader = parsePmtilesHeader(headerBytes);
    return this.cachedHeader;
  }

  public async getMetadata(): Promise<PmtilesMetadata> {
    if (this.cachedMetadata) {
      return this.cachedMetadata;
    }

    const header = await this.getHeader();

    if (this.rangeSource && header.jsonMetadataLength > 0) {
      const metaBytes = await this.rangeSource.getBytes(header.jsonMetadataOffset, header.jsonMetadataLength);
      try {
        const text = Buffer.from(metaBytes).toString('utf8');
        this.cachedMetadata = JSON.parse(text) as PmtilesMetadata;
        return this.cachedMetadata;
      } catch {
        // Fall back to synthetic canonical metadata if JSON parse fails
      }
    }

    this.cachedMetadata = {
      name: 'coct-cadastre-pmtiles',
      description: 'City of Cape Town Serverless Cadastral Vector Tiles (PMTiles v3)',
      version: '1.0.0',
      attribution: 'City of Cape Town Open Data Portal / Surveyor-General (ODbL)',
      type: 'overlay',
      format: 'pbf',
      minzoom: header.minZoom,
      maxzoom: header.maxZoom,
      bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
      center: [header.centerLon, header.centerLat, header.centerZoom],
      vector_layers: [
        {
          id: PMTILES_CADASTRE_VECTOR_LAYER_ID,
          description: 'Statutory property cadastral boundaries and zoning envelopes',
          minzoom: header.minZoom,
          maxzoom: header.maxZoom,
          fields: {
            sg26: 'String',
            erfNumber: 'String',
            zoning: 'String',
            suburb: 'String',
            areaM2: 'Number',
          },
        },
      ],
    };

    return this.cachedMetadata;
  }

  public async getTile(z: number, x: number, y: number): Promise<Uint8Array | null> {
    const header = await this.getHeader();

    if (z < header.minZoom || z > header.maxZoom) {
      throw new PmtilesValidationError(
        `Zoom level ${z} outside archive bounds [${header.minZoom}, ${header.maxZoom}]`,
        'OUT_OF_BOUNDS_TILE',
      );
    }

    // Verify tile center is within Cape Town
    const lon = (x / Math.pow(2, z)) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, z);
    const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));

    if (!isWithinCadastreBounds(lon, lat)) {
      throw new PmtilesValidationError(
        `Tile (${z}, ${x}, ${y}) center [${lon.toFixed(4)}, ${lat.toFixed(4)}] is outside Cape Town bounds`,
        'OUT_OF_BOUNDS_TILE',
      );
    }

    if (!this.rangeSource) {
      // Mock tile response (minimal MVT byte header)
      return new Uint8Array([0x1a, 0x0a, 0x07, 0x70, 0x61, 0x72, 0x63, 0x65, 0x6c, 0x73]);
    }

    // Read mock tile data at offset
    const tileBytes = await this.rangeSource.getBytes(header.tileDataOffset, Math.min(1024, header.tileDataLength));
    return tileBytes;
  }
}
