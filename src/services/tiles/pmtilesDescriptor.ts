/**
 * ============================================================
 * FILE: src/services/tiles/pmtilesDescriptor.ts
 * PURPOSE:
 *   Pure validation and construction helpers for the PBI-051 cadastral
 *   PMTiles archive. Turns the build manifest into the immutable descriptor
 *   served by GET /api/tiles/pmtiles/cadastre, and exposes the small
 *   source-selection helper used by the MapLibre layer.
 *
 * RESPONSIBILITIES:
 *   - Validate manifest and descriptor payloads without trusting input
 *   - Reject credential-bearing, non-https or traversal-shaped archive URLs
 *   - Build the descriptor from an operator-supplied manifest + public base URL
 *   - Serve the descriptor with a kill switch and structured errors
 *   - Choose PMTiles or the legacy /api/tiles fallback for a cadastral layer
 *
 * ARCHITECTURE ROLE:
 *   Server-side contract layer between the build pipeline and the browser.
 *   The Express route in server.ts mounts this handler; the client hook uses
 *   the same validators before mounting a pmtiles:// source.
 *
 * KEY ELEMENTS:
 *   - parseCadastreArchiveManifest
 *   - parseCadastrePmtilesDescriptor
 *   - buildCadastrePmtilesDescriptor
 *   - createCadastrePmtilesDescriptorHandler
 *   - buildCadastralSourceSpec
 *
 * DEPENDENCIES:
 *   - ../../types/pmtiles (contracts and archive-name allowlist)
 *   - express (type-only Request/Response)
 *
 * DATA FLOW:
 *   Input: manifest JSON + PMTILES_CADASTRE_PUBLIC_BASE_URL env
 *   Output: validated CadastrePmtilesDescriptor JSON, or a structured error
 *
 * CHANGE NOTES:
 *   - 2026-11-04 (PBI-051): created for the public read-only tiles container
 *     delivery model (D-051.1-A); no SAS is minted and no auth header is read.
 *
 * AI AGENT NOTES:
 *   - Never widen the archive-name allowlist or accept a query string: a SAS
 *     token in archiveUrl would become public client state.
 *   - The kill switch is exactly "true"; any other value must keep the 404
 *     fallback path for the map.
 * ============================================================
 */

import type { Request, Response } from 'express';
import {
  CADASTRE_ARCHIVE_NAME_PATTERN,
  CADASTRE_PMTILES_LAYER_ID,
  type CadastreArchiveManifest,
  type CadastrePmtilesDescriptor,
} from '../../types/pmtiles';

export interface CadastreValidationFailure {
  ok: false;
  code: string;
  message: string;
}

export type CadastreValidation<T> = { ok: true; value: T } | CadastreValidationFailure;

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const ISO_8601_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_ARCHIVE_URL_LENGTH = 2048;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isIntegerInRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

const isIso8601 = (value: unknown): value is string =>
  typeof value === 'string' && ISO_8601_PATTERN.test(value) && !Number.isNaN(Date.parse(value));

export const isValidCadastreArchiveName = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 128 && CADASTRE_ARCHIVE_NAME_PATTERN.test(value);

const fail = (code: string, message: string): CadastreValidationFailure => ({ ok: false, code, message });

const parseHttpsUrl = (value: unknown, field: string): { ok: true; value: URL } | CadastreValidationFailure => {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ARCHIVE_URL_LENGTH) {
    return fail('INVALID_URL', `${field} must be an https URL.`);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail('INVALID_URL', `${field} must be an https URL.`);
  }
  if (url.protocol !== 'https:') return fail('INVALID_URL', `${field} must use https.`);
  if (url.username || url.password) return fail('CREDENTIALS_IN_URL', `${field} must not contain credentials.`);
  if (url.search) return fail('CREDENTIALS_IN_URL', `${field} must not contain a query string.`);
  if (url.hash) return fail('INVALID_URL', `${field} must not contain a fragment.`);
  return { ok: true, value: url };
};

/**
 * Validate and normalise a build manifest. Unknown extra fields are dropped,
 * so a future publisher field can never leak into the served descriptor.
 */
export function parseCadastreArchiveManifest(input: unknown): CadastreValidation<CadastreArchiveManifest> {
  if (!isRecord(input)) return fail('INVALID_MANIFEST', 'Manifest must be an object.');
  if (input.schemaVersion !== '1.0.0') return fail('UNSUPPORTED_MANIFEST_VERSION', 'Manifest schemaVersion must be 1.0.0.');
  if (input.layerId !== CADASTRE_PMTILES_LAYER_ID) return fail('UNKNOWN_LAYER', 'Manifest layerId is not supported.');
  if (!isValidCadastreArchiveName(input.archive)) {
    return fail('INVALID_ARCHIVE_NAME', 'Manifest archive must be a versioned coct-cadastre .pmtiles file name.');
  }
  if (typeof input.sha256 !== 'string' || !SHA256_PATTERN.test(input.sha256)) {
    return fail('INVALID_SHA256', 'Manifest sha256 must be 64 lowercase hex characters.');
  }
  if (!isIntegerInRange(input.bytes, 1, Number.MAX_SAFE_INTEGER)) {
    return fail('INVALID_BYTES', 'Manifest bytes must be a positive integer.');
  }
  if (!isIntegerInRange(input.featureCount, 0, Number.MAX_SAFE_INTEGER)) {
    return fail('INVALID_FEATURE_COUNT', 'Manifest featureCount must be a non-negative integer.');
  }
  // A manifest whose digest is all zeroes describes a placeholder, not a built
  // archive. Serving it would hand clients an archiveUrl that answers 404/409
  // while claiming to be the cadastre layer — fabricated data in production.
  if (/^0+$/.test(input.sha256)) {
    return fail('MANIFEST_NOT_BUILT', 'Manifest sha256 is a zero digest: the archive has not been built or published yet.');
  }
  if (input.featureCount === 0) {
    return fail('MANIFEST_NOT_BUILT', 'Manifest featureCount is 0: the archive has not been built or published yet.');
  }

  if (!isRecord(input.counts)) return fail('INVALID_COUNTS', 'Manifest counts must be an object.');
  const { fetched, valid, rejected } = input.counts;
  if (!isIntegerInRange(fetched, 0, Number.MAX_SAFE_INTEGER) ||
      !isIntegerInRange(valid, 0, Number.MAX_SAFE_INTEGER) ||
      !isIntegerInRange(rejected, 0, Number.MAX_SAFE_INTEGER)) {
    return fail('INVALID_COUNTS', 'Manifest counts must be non-negative integers.');
  }
  if (fetched !== valid + rejected) return fail('COUNT_MISMATCH', 'Manifest counts.fetched must equal valid + rejected.');
  if (rejected !== 0) return fail('REJECTED_FEATURES', 'Manifest has rejected features; a lossy archive is not publishable.');
  if (input.featureCount !== valid) return fail('COUNT_MISMATCH', 'Manifest featureCount must equal counts.valid.');

  if (!isRecord(input.source)) return fail('INVALID_SOURCE', 'Manifest source must be an object.');
  if (!isNonEmptyString(input.source.name)) return fail('INVALID_SOURCE', 'Manifest source.name is required.');
  const parsedSourceUrl = parseHttpsUrl(input.source.url, 'Manifest source.url');
  if ('code' in parsedSourceUrl) {
    return fail('INVALID_SOURCE', 'Manifest source.url must be an https URL without credentials.');
  }
  if (input.source.layerId !== 0) return fail('INVALID_SOURCE', 'Manifest source.layerId must be 0.');
  if (!isIso8601(input.source.retrievedAt)) return fail('INVALID_SOURCE', 'Manifest source.retrievedAt must be ISO 8601.');
  if (!isNonEmptyString(input.source.copyrightText)) return fail('INVALID_SOURCE', 'Manifest source.copyrightText is required.');
  if (input.source.licenceBasis !== 'CoCT Open Data Policy 27781 + SDI Act') {
    return fail('INVALID_LICENCE', 'Manifest source.licenceBasis is not the approved basis.');
  }

  if (!isNonEmptyString(input.attribution)) return fail('INVALID_ATTRIBUTION', 'Manifest attribution is required.');
  if (!isIntegerInRange(input.minzoom, 0, 24) || !isIntegerInRange(input.maxzoom, 0, 24)) {
    return fail('INVALID_ZOOM', 'Manifest zoom bounds must be integers between 0 and 24.');
  }
  if (input.minzoom >= input.maxzoom) return fail('INVALID_ZOOM', 'Manifest minzoom must be less than maxzoom.');
  if (input.tileType !== 'mvt') return fail('INVALID_TILE_TYPE', 'Manifest tileType must be mvt.');
  if (input.crs !== 'EPSG:4326') return fail('INVALID_CRS', 'Manifest crs must be EPSG:4326.');
  if (!isRecord(input.build) || input.build.tool !== 'tippecanoe' || !isNonEmptyString(input.build.version)) {
    return fail('INVALID_BUILD', 'Manifest build tool must be tippecanoe with a recorded version.');
  }

  return {
    ok: true,
    value: {
      schemaVersion: '1.0.0',
      layerId: CADASTRE_PMTILES_LAYER_ID,
      archive: input.archive,
      sha256: input.sha256,
      bytes: input.bytes,
      featureCount: input.featureCount,
      counts: { fetched, valid, rejected },
      source: {
        name: input.source.name,
        url: parsedSourceUrl.value.toString(),
        layerId: 0,
        retrievedAt: input.source.retrievedAt,
        copyrightText: input.source.copyrightText,
        licenceBasis: 'CoCT Open Data Policy 27781 + SDI Act',
      },
      attribution: input.attribution,
      minzoom: input.minzoom,
      maxzoom: input.maxzoom,
      tileType: 'mvt',
      crs: 'EPSG:4326',
      build: { tool: 'tippecanoe', version: input.build.version },
    },
  };
}

/** Validate a descriptor received from the server before the client mounts it. */
export function parseCadastrePmtilesDescriptor(input: unknown): CadastreValidation<CadastrePmtilesDescriptor> {
  if (!isRecord(input)) return fail('INVALID_DESCRIPTOR', 'Descriptor must be an object.');
  if (input.schemaVersion !== '1.0.0') return fail('UNSUPPORTED_DESCRIPTOR_VERSION', 'Descriptor schemaVersion must be 1.0.0.');
  if (input.layerId !== CADASTRE_PMTILES_LAYER_ID) return fail('UNKNOWN_LAYER', 'Descriptor layerId is not supported.');

  const archiveUrl = parseHttpsUrl(input.archiveUrl, 'Descriptor archiveUrl');
  if ('code' in archiveUrl) return { ok: false, code: archiveUrl.code, message: archiveUrl.message };
  const archiveUrlString = archiveUrl.value.toString();
  const fileName = archiveUrl.value.pathname.split('/').pop() ?? '';
  if (!isValidCadastreArchiveName(fileName)) {
    return fail('INVALID_ARCHIVE_NAME', 'Descriptor archiveUrl must end with a versioned coct-cadastre .pmtiles file name.');
  }

  if (!isNonEmptyString(input.attribution)) return fail('INVALID_ATTRIBUTION', 'Descriptor attribution is required.');
  if (!isIntegerInRange(input.minzoom, 0, 24) || !isIntegerInRange(input.maxzoom, 0, 24)) {
    return fail('INVALID_ZOOM', 'Descriptor zoom bounds must be integers between 0 and 24.');
  }
  if (input.minzoom >= input.maxzoom) return fail('INVALID_ZOOM', 'Descriptor minzoom must be less than maxzoom.');
  if (!isIntegerInRange(input.featureCount, 0, Number.MAX_SAFE_INTEGER)) {
    return fail('INVALID_FEATURE_COUNT', 'Descriptor featureCount must be a non-negative integer.');
  }
  if (typeof input.sha256 !== 'string' || !SHA256_PATTERN.test(input.sha256)) {
    return fail('INVALID_SHA256', 'Descriptor sha256 must be 64 lowercase hex characters.');
  }
  if (!isIso8601(input.sourceRetrievedAt)) {
    return fail('INVALID_RETRIEVED_AT', 'Descriptor sourceRetrievedAt must be ISO 8601.');
  }

  return {
    ok: true,
    value: {
      schemaVersion: '1.0.0',
      layerId: CADASTRE_PMTILES_LAYER_ID,
      archiveUrl: archiveUrlString,
      attribution: input.attribution,
      minzoom: input.minzoom,
      maxzoom: input.maxzoom,
      featureCount: input.featureCount,
      sha256: input.sha256,
      sourceRetrievedAt: input.sourceRetrievedAt,
    },
  };
}

/**
 * Build the served descriptor from a manifest and the public container base
 * URL. The base URL must be an https prefix without credentials or query.
 */
export function buildCadastrePmtilesDescriptor(
  manifestInput: unknown,
  publicBaseUrl: unknown,
): CadastreValidation<CadastrePmtilesDescriptor> {
  const manifest = parseCadastreArchiveManifest(manifestInput);
  if ('code' in manifest) return { ok: false, code: manifest.code, message: manifest.message };

  const base = parseHttpsUrl(publicBaseUrl, 'PMTILES_CADASTRE_PUBLIC_BASE_URL');
  if ('code' in base) return { ok: false, code: base.code, message: base.message };
  const pathSegments = base.value.pathname.split('/');
  if (pathSegments.some((segment) => segment === '.' || segment === '..')) {
    return fail('INVALID_BASE_URL', 'PMTILES_CADASTRE_PUBLIC_BASE_URL must not contain traversal segments.');
  }

  const baseHref = base.value.href.endsWith('/') ? base.value.href : `${base.value.href}/`;
  let archiveUrl: string;
  try {
    archiveUrl = new URL(manifest.value.archive, baseHref).toString();
  } catch {
    return fail('INVALID_BASE_URL', 'PMTILES_CADASTRE_PUBLIC_BASE_URL could not resolve the archive name.');
  }

  return parseCadastrePmtilesDescriptor({
    schemaVersion: '1.0.0',
    layerId: manifest.value.layerId,
    archiveUrl,
    attribution: manifest.value.attribution,
    minzoom: manifest.value.minzoom,
    maxzoom: manifest.value.maxzoom,
    featureCount: manifest.value.featureCount,
    sha256: manifest.value.sha256,
    sourceRetrievedAt: manifest.value.source.retrievedAt,
  });
}

export type CadastrePmtilesConfigState =
  | {
      ok: true;
      status: 'active';
      descriptor: CadastrePmtilesDescriptor;
    }
  | {
      ok: false;
      status: 'disabled';
      code: 'PMTILES_DISABLED';
      message: string;
    }
  | {
      ok: false;
      status: 'absent';
      code: 'PMTILES_MANIFEST_ABSENT';
      message: string;
    }
  | {
      ok: false;
      status: 'invalid';
      code: 'PMTILES_CONFIG_INVALID';
      message: string;
    };

/**
 * Pure in-memory validator for the cadastral PMTiles runtime configuration.
 * Validates the kill switch, manifest JSON, and public base URL without
 * issuing outbound storage requests. Shared by the descriptor, health,
 * metadata, and legacy PBF fallback routes so they cannot drift out of sync.
 */
export function resolveCadastrePmtilesConfig(
  env: Record<string, string | undefined> = process.env,
): CadastrePmtilesConfigState {
  if (env.PMTILES_CADASTRE_ENABLED !== 'true') {
    return {
      ok: false,
      status: 'disabled',
      code: 'PMTILES_DISABLED',
      message: 'Cadastral vector tile archive is not enabled.',
    };
  }

  const rawManifest = env.PMTILES_CADASTRE_MANIFEST?.trim();
  if (!rawManifest) {
    return {
      ok: false,
      status: 'absent',
      code: 'PMTILES_MANIFEST_ABSENT',
      message: 'Cadastral vector tile archive manifest is not available.',
    };
  }

  let manifest: unknown;
  try {
    manifest = JSON.parse(rawManifest);
  } catch {
    return {
      ok: false,
      status: 'invalid',
      code: 'PMTILES_CONFIG_INVALID',
      message: 'Cadastral vector tile archive configuration is invalid.',
    };
  }

  const descriptor = buildCadastrePmtilesDescriptor(manifest, env.PMTILES_CADASTRE_PUBLIC_BASE_URL);
  if (!descriptor.ok) {
    return {
      ok: false,
      status: 'invalid',
      code: 'PMTILES_CONFIG_INVALID',
      message: 'Cadastral vector tile archive configuration is invalid.',
    };
  }

  return {
    ok: true,
    status: 'active',
    descriptor: descriptor.value,
  };
}

export type CadastrePmtilesDescriptorHandler = (req: Request, res: Response) => void;

/**
 * Public read-only descriptor route (D-051.5-A).
 * 404 = intentionally unavailable (kill switch or absent manifest); the client
 * falls back to /api/tiles. 503 = operator misconfiguration.
 */
export function createCadastrePmtilesDescriptorHandler(
  env: Record<string, string | undefined> = process.env,
): CadastrePmtilesDescriptorHandler {
  return (_req, res) => {
    const config = resolveCadastrePmtilesConfig(env);
    if ('code' in config) {
      const httpStatus = config.status === 'invalid' ? 503 : 404;
      res.status(httpStatus).json({
        code: config.code,
        message: config.message,
      });
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).json(config.descriptor);
  };
}

export interface CadastralPmtilesSourceSpec {
  kind: 'pmtiles';
  url: string;
  attribution: string;
  minzoom: number;
  maxzoom: number;
}

export interface CadastralTileFallbackSpec {
  kind: 'tiles';
  tiles: string[];
}

export type CadastralSourceSpec = CadastralPmtilesSourceSpec | CadastralTileFallbackSpec;

/**
 * Pure source-selection helper: PMTiles only for a fully valid descriptor,
 * otherwise the existing /api/tiles template. Invalid input never throws.
 */
export function buildCadastralSourceSpec(
  descriptorInput: unknown,
  fallbackTilesUrl: string,
): CadastralSourceSpec {
  const descriptor = parseCadastrePmtilesDescriptor(descriptorInput);
  if (!descriptor.ok) {
    return { kind: 'tiles', tiles: [fallbackTilesUrl] };
  }
  return {
    kind: 'pmtiles',
    url: `pmtiles://${descriptor.value.archiveUrl}`,
    attribution: descriptor.value.attribution,
    minzoom: descriptor.value.minzoom,
    maxzoom: descriptor.value.maxzoom,
  };
}
