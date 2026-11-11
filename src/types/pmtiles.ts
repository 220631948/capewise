/**
 * ============================================================
 * FILE: src/types/pmtiles.ts
 * PURPOSE:
 *   Domain contracts for the PBI-051 cadastral PMTiles archive: the
 *   provenance manifest produced by the build pipeline and the immutable
 *   descriptor served to the map client. These types describe public,
 *   derived City of Cape Town cadastral data only.
 *
 * RESPONSIBILITIES:
 *   - Define the versioned manifest emitted by scripts/tiles/build-coct-pmtiles.ts
 *   - Define the read-only descriptor returned by GET /api/tiles/pmtiles/cadastre
 *   - Keep the archive identity, checksum, zoom range and attribution explicit
 *
 * ARCHITECTURE ROLE:
 *   Shared by the build pipeline, the descriptor validator and the client
 *   source hook. No runtime code and no third-party imports live here.
 *
 * KEY ELEMENTS:
 *   - CadastreArchiveManifest
 *   - CadastrePmtilesDescriptor
 *   - CADASTRE_PMTILES_LAYER_ID / CADASTRE_ARCHIVE_NAME_PATTERN
 *
 * DEPENDENCIES:
 *   - None (type declarations and literal constants only)
 *
 * DATA FLOW:
 *   Input: ArcGIS cadastral features (build time)
 *   Output: manifest JSON + validated descriptor JSON (serve time)
 *
 * AI AGENT NOTES:
 *   - schemaVersion is part of the contract; bump it on a breaking change.
 *   - The archive is derived open data, never a statutory source of truth.
 *   - Never add owner, deed or contact fields to this contract.
 * ============================================================
 */

/** Canonical identifier for the City of Cape Town cadastral archive. */
export const CADASTRE_PMTILES_LAYER_ID = 'coct-cadastre';

/** Versioned archive file name. The build pipeline writes this exact shape. */
export const CADASTRE_ARCHIVE_NAME_PATTERN = /^coct-cadastre-v\d{4}-\d{2}-\d{2}\.pmtiles$/;

/** Immutable metadata the browser needs to mount the archive. */
export interface CadastrePmtilesDescriptor {
  schemaVersion: '1.0.0';
  layerId: typeof CADASTRE_PMTILES_LAYER_ID;
  /** Public https URL of the archive. No credentials, SAS token or query string. */
  archiveUrl: string;
  attribution: string;
  minzoom: number;
  maxzoom: number;
  featureCount: number;
  /** Lowercase SHA-256 of the exact archive bytes. */
  sha256: string;
  /** ISO 8601 timestamp of the source retrieval that produced the archive. */
  sourceRetrievedAt: string;
}

/** Provenance record written next to the archive by the build pipeline. */
export interface CadastreArchiveManifest {
  schemaVersion: '1.0.0';
  layerId: typeof CADASTRE_PMTILES_LAYER_ID;
  /** File name only; never a path or URL. */
  archive: string;
  sha256: string;
  bytes: number;
  featureCount: number;
  counts: {
    fetched: number;
    valid: number;
    rejected: number;
  };
  source: {
    name: string;
    url: string;
    layerId: 0;
    retrievedAt: string;
    copyrightText: string;
    licenceBasis: 'CoCT Open Data Policy 27781 + SDI Act';
  };
  attribution: string;
  minzoom: number;
  maxzoom: number;
  tileType: 'mvt';
  crs: 'EPSG:4326';
  build: {
    tool: 'tippecanoe';
    version: string;
  };
}
