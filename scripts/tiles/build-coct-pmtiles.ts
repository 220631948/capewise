/**
 * ============================================================
 * FILE: scripts/tiles/build-coct-pmtiles.ts
 * PURPOSE:
 *   Repeatable CLI pipeline that pages the live City of Cape Town
 *   Property/FeatureServer layer, validates every parcel, writes a
 *   newline-delimited GeoJSON sequence, packs it with tippecanoe into a
 *   versioned .pmtiles archive, verifies the archive header, and emits a
 *   provenance manifest with SHA-256 and feature counts.
 *
 * RESPONSIBILITIES:
 *   - Preflight tippecanoe >= 2.0 (native PMTiles output is then verified)
 *   - Fetch the source count, layer metadata and all pages with bounded retry
 *   - Fail the build on any rejected feature or count drift
 *   - Pack without feature/tile-size limits (-Z8 -z15 by default)
 *   - Verify tile type, zoom range and SHA-256 before writing the manifest
 *
 * ARCHITECTURE ROLE:
 *   Build-time only. Never imported by the browser bundle or the Express
 *   server. Uploading the resulting archive is a manual operator step.
 *
 * KEY ELEMENTS:
 *   - buildCoctPmtiles
 *   - probeTippecanoe / parseTippecanoeVersion
 *   - verifyPmtilesArchive
 *
 * DEPENDENCIES:
 *   - scripts/tiles/coctCadastreSource.ts
 *   - src/types/pmtiles.ts + src/services/tiles/pmtilesDescriptor.ts
 *   - pmtiles (Node PMTiles reader), node:fs/crypto/child_process
 *
 * AI AGENT NOTES:
 *   - Never add --drop-densest-as-needed: dropping a parcel is a provenance defect.
 *   - Never log an Azure connection string; this script does not upload.
 *   - Tippecanoe is an operator prerequisite, never an npm dependency.
 * ============================================================
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { PMTiles, TileType, type RangeResponse, type Source } from 'pmtiles';

import {
  COCT_CADASTRE_PAGE_SIZE,
  COCT_CADASTRE_QUERY_URL,
  COCT_CADASTRE_SERVICE_URL,
  buildArcGisCountUrl,
  buildArcGisLayerMetadataUrl,
  buildArcGisPageUrl,
  extractArcGisCopyright,
  extractArcGisCount,
  extractGeoJsonFeatures,
  fetchArcGisJson,
  formatRejectionReceipt,
  normalizeCadastreFeature,
  planPageOffsets,
  serializeCadastreFeature,
  shouldFetchNextPage,
  type CadastreFetch,
  type CadastreFeatureRejection,
} from './coctCadastreSource';
import {
  isValidCadastreArchiveName,
  parseCadastreArchiveManifest,
} from '../../src/services/tiles/pmtilesDescriptor';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../src/config/complianceFlags';
import type { CadastreArchiveManifest } from '../../src/types/pmtiles';

export class CoctPmtilesClearanceError extends Error {
  public readonly code = 'COCT_CLEARANCE_PENDING';

  constructor(message: string) {
    super(message);
    this.name = 'CoctPmtilesClearanceError';
  }
}

const DEFAULT_ATTRIBUTION = 'City of Cape Town — Corporate GIS Cadastre';
const DEFAULT_MINZOOM = 8;
const DEFAULT_MAXZOOM = 15;
const MAX_RECORDED_REJECTIONS = 100;

export interface BuildDependencies {
  fetchImpl?: CadastreFetch;
  probeTippecanoe?: () => string;
  runTippecanoe?: (args: string[]) => void;
  verifyArchive?: (archivePath: string, expected: { minzoom: number; maxzoom: number }) => Promise<void>;
}

export interface BuildOptions {
  outputDir?: string;
  archiveName?: string;
  baseQueryUrl?: string;
  pageSize?: number;
  minzoom?: number;
  maxzoom?: number;
  now?: () => Date;
  fetchAttempts?: number;
  fetchTimeoutMs?: number;
  retryDelayMs?: number;
  /** Optional override for unit tests; defaults to compile-time COCT_COMMERCIAL_CLEARANCE_APPROVED. */
  clearanceApproved?: boolean;
  dependencies?: BuildDependencies;
}

export interface BuildResult {
  manifest: CadastreArchiveManifest;
  archivePath: string;
  manifestPath: string;
}

/** Parse the `tippecanoe --version` output and require major version >= 2. */
export function parseTippecanoeVersion(output: string): { major: number; version: string } {
  const match = output.match(/v?(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) throw new Error('Could not parse tippecanoe version output');
  const major = Number(match[1]);
  const version = `v${match[1]}.${match[2]}${match[3] ? `.${match[3]}` : ''}`;
  return { major, version };
}

export function probeTippecanoe(): string {
  const result = spawnSync('tippecanoe', ['--version'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(
      'tippecanoe is not installed; install tippecanoe >= 2.0 with native PMTiles output before building',
    );
  }
  const parsed = parseTippecanoeVersion(`${result.stdout ?? ''}${result.stderr ?? ''}`);
  if (parsed.major < 2) {
    throw new Error(`tippecanoe >= 2.0 is required; found ${parsed.version}`);
  }
  return parsed.version;
}

export function runTippecanoe(args: string[]): void {
  const result = spawnSync('tippecanoe', args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`tippecanoe exited with status ${String(result.status)}`);
}

class NodeFileSource implements Source {
  constructor(private readonly filePath: string) {}

  getKey(): string {
    return this.filePath;
  }

  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const handle = await fs.promises.open(this.filePath, 'r');
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return {
        data: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + bytesRead) as ArrayBuffer,
      };
    } finally {
      await handle.close();
    }
  }
}

/** Open the produced archive and assert it is an MVT PMTiles file at the requested zooms. */
export async function verifyPmtilesArchive(
  archivePath: string,
  expected: { minzoom: number; maxzoom: number },
): Promise<void> {
  const header = await new PMTiles(new NodeFileSource(archivePath)).getHeader();
  if (header.tileType !== TileType.Mvt) {
    throw new Error(`Archive tile type is ${TileType[header.tileType] ?? header.tileType}, expected MVT`);
  }
  if (header.minZoom !== expected.minzoom || header.maxZoom !== expected.maxzoom) {
    throw new Error(
      `Archive zoom range is ${header.minZoom}-${header.maxZoom}, expected ${expected.minzoom}-${expected.maxzoom}`,
    );
  }
  if (header.numAddressedTiles === 0) {
    throw new Error('Archive contains no addressed tiles');
  }
}

async function sha256File(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

function deriveServiceUrl(baseQueryUrl: string): string {
  const url = new URL(baseQueryUrl);
  url.pathname = url.pathname.replace(/\/query$/, '');
  url.search = '';
  return url.toString();
}

async function writeInitialPages(args: {
  inputPath: string;
  offsets: number[];
  pageSize: number;
  baseQueryUrl: string;
  totalCount: number;
  fetchImpl: CadastreFetch;
  fetchOptions: { attempts: number; timeoutMs: number; retryDelayMs: number };
}): Promise<{ fetched: number; valid: number; rejections: CadastreFeatureRejection[] }> {
  const stream = fs.createWriteStream(args.inputPath, { encoding: 'utf8' });
  let fetched = 0;
  let valid = 0;
  const rejections: CadastreFeatureRejection[] = [];

  try {
    for (const offset of args.offsets) {
      const pageUrl = buildArcGisPageUrl({
        offset,
        pageSize: args.pageSize,
        baseQueryUrl: args.baseQueryUrl,
      });
      const payload = await fetchArcGisJson(args.fetchImpl, pageUrl, args.fetchOptions);
      const features = extractGeoJsonFeatures(payload);
      fetched += features.length;

      for (const feature of features) {
        const normalized = normalizeCadastreFeature(feature);
        if (!normalized.ok) {
          rejections.push(normalized);
          if (rejections.length >= MAX_RECORDED_REJECTIONS) break;
        } else {
          valid += 1;
          if (!stream.write(serializeCadastreFeature(normalized.value))) {
            await once(stream, 'drain');
          }
        }
      }

      if (rejections.length >= MAX_RECORDED_REJECTIONS) break;
      if (!shouldFetchNextPage({
        offset,
        received: features.length,
        pageSize: args.pageSize,
        totalCount: args.totalCount,
      })) break;
    }

    await new Promise<void>((resolve, reject) => {
      stream.once('error', reject);
      stream.end(resolve);
    });
  } catch (error) {
    stream.destroy();
    throw error;
  }

  return { fetched, valid, rejections };
}

export async function buildCoctPmtiles(options: BuildOptions = {}): Promise<BuildResult> {
  const clearanceApproved = options.clearanceApproved ?? COCT_COMMERCIAL_CLEARANCE_APPROVED;
  if (!clearanceApproved) {
    throw new CoctPmtilesClearanceError(
      'COCT_CLEARANCE_PENDING: Refusing to bulk-extract City of Cape Town Property/FeatureServer/0 into PMTiles while COCT_COMMERCIAL_CLEARANCE_APPROVED is false.'
    );
  }

  const dependencies = options.dependencies ?? {};
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const probe = dependencies.probeTippecanoe ?? probeTippecanoe;
  const pack = dependencies.runTippecanoe ?? runTippecanoe;
  const verifyArchive = dependencies.verifyArchive ?? verifyPmtilesArchive;

  const now = options.now ?? (() => new Date());
  const createdAt = now();
  const minzoom = options.minzoom ?? DEFAULT_MINZOOM;
  const maxzoom = options.maxzoom ?? DEFAULT_MAXZOOM;
  if (!Number.isInteger(minzoom) || !Number.isInteger(maxzoom) || minzoom < 0 || maxzoom > 24 || minzoom >= maxzoom) {
    throw new Error(`Invalid zoom range ${minzoom}-${maxzoom}`);
  }

  const archiveName = options.archiveName ?? `coct-cadastre-v${createdAt.toISOString().slice(0, 10)}.pmtiles`;
  if (!isValidCadastreArchiveName(archiveName)) {
    throw new Error(`Archive name must match coct-cadastre-vYYYY-MM-DD.pmtiles; received ${archiveName}`);
  }

  const baseQueryUrl = options.baseQueryUrl ?? COCT_CADASTRE_QUERY_URL;
  const pageSize = options.pageSize ?? COCT_CADASTRE_PAGE_SIZE;
  const tippecanoeVersion = probe();

  const fetchOptions = {
    attempts: options.fetchAttempts ?? 3,
    timeoutMs: options.fetchTimeoutMs ?? 30_000,
    retryDelayMs: options.retryDelayMs ?? 500,
  };

  const [countPayload, metadataPayload] = await Promise.all([
    fetchArcGisJson(fetchImpl, buildArcGisCountUrl(baseQueryUrl), fetchOptions),
    fetchArcGisJson(fetchImpl, buildArcGisLayerMetadataUrl(baseQueryUrl), fetchOptions),
  ]);
  const totalCount = extractArcGisCount(countPayload);
  const copyrightText = extractArcGisCopyright(metadataPayload) ?? DEFAULT_ATTRIBUTION;
  const offsets = planPageOffsets(totalCount, pageSize);

  const outputDir = path.resolve(options.outputDir ?? 'out/tiles');
  fs.mkdirSync(outputDir, { recursive: true });
  const archivePath = path.join(outputDir, archiveName);
  const manifestPath = path.join(outputDir, 'manifest.json');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-pmtiles-'));
  const inputPath = path.join(tempDir, 'cadastre.geojsonseq');

  try {
    const written = await writeInitialPages({
      inputPath,
      offsets,
      pageSize,
      baseQueryUrl,
      totalCount,
      fetchImpl,
      fetchOptions,
    });

    if (written.rejections.length > 0) {
      throw new Error(formatRejectionReceipt(written.rejections));
    }
    if (written.fetched !== totalCount) {
      throw new Error(
        `Source count drifted during build: counted ${totalCount}, fetched ${written.fetched}; rerun after the publisher settles`,
      );
    }

    const attribution = DEFAULT_ATTRIBUTION;
    pack([
      '-o', archivePath,
      '--force',
      '-l', 'properties',
      `-Z${minzoom}`,
      `-z${maxzoom}`,
      '--no-feature-limit',
      '--no-tile-size-limit',
      '--attribution', attribution,
      inputPath,
    ]);
    await verifyArchive(archivePath, { minzoom, maxzoom });

    const sha256 = await sha256File(archivePath);
    const bytes = fs.statSync(archivePath).size;
    const manifest: CadastreArchiveManifest = {
      schemaVersion: '1.0.0',
      layerId: 'coct-cadastre',
      archive: archiveName,
      sha256,
      bytes,
      featureCount: written.valid,
      counts: { fetched: written.fetched, valid: written.valid, rejected: 0 },
      source: {
        name: 'City of Cape Town Property/FeatureServer layer 0',
        url: deriveServiceUrl(baseQueryUrl),
        layerId: 0,
        retrievedAt: createdAt.toISOString(),
        copyrightText,
        licenceBasis: 'CoCT Open Data Policy 27781 + SDI Act',
      },
      attribution,
      minzoom,
      maxzoom,
      tileType: 'mvt',
      crs: 'EPSG:4326',
      build: { tool: 'tippecanoe', version: tippecanoeVersion },
    };

    const validated = parseCadastreArchiveManifest(manifest);
    if (!validated.ok) {
      throw new Error(`Produced manifest is invalid: ${validated.code} ${validated.message}`);
    }
    fs.writeFileSync(manifestPath, `${JSON.stringify(validated.value, null, 2)}\n`, 'utf8');

    return { manifest: validated.value, archivePath, manifestPath };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const outIndex = argv.indexOf('--out');
  const outputDir = outIndex >= 0 && argv[outIndex + 1] ? argv[outIndex + 1] : 'out/tiles';
  const result = await buildCoctPmtiles({ outputDir });
  console.log(`[pbi051] archive: ${result.archivePath}`);
  console.log(`[pbi051] manifest: ${result.manifestPath}`);
  console.log(`[pbi051] features: ${result.manifest.featureCount}; bytes: ${result.manifest.bytes}; sha256: ${result.manifest.sha256}`);
}

const invokedDirectly = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(`[pbi051] build failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}

export { COCT_CADASTRE_SERVICE_URL };
