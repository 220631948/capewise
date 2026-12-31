/**
 * ============================================================
 * FILE: scripts/verify-open-data-catalog.ts
 * PURPOSE:
 *   Standalone live drift-verification and snapshot-refresh CLI for
 *   CapeWise's curated Open Data catalog, WCG MapServer raster sources,
 *   COCT_ODP_LAYERS / mapLayerRegistry geometry contracts, and landing
 *   page STORY_CHAPTER_METADATA deep links.
 *
 * RESPONSIBILITIES:
 *   - Run cleanly under Node without importing React or browser UI libraries
 *   - Probe all CURATED_OPEN_DATASETS metadata (?f=json) and query
 *     (?f=geojson&resultRecordCount=1) endpoints, validating HTTP 200,
 *     geometryType, every declared keyField against meta.fields, and
 *     EPSG:4326 spatial sanity
 *   - Probe WesternCapeProvider health URL (WCG_SERVICES.healthProbeUrl)
 *   - Probe non-null COCT_HUB_ITEM_IDS against ArcGIS Online item metadata
 *   - Probe CoCT AGOL services catalog (COCT_AGOL_SERVICES_CATALOG_URL) and
 *     verify all 5 date-stamped dataset matchers resolve expected FeatureServer roots
 *   - Probe WcgpSources.ts MapServer services (WcgpAdminBoundariesSource,
 *     WcgpZoningSource) and verify every requested layers=show:... ID exists
 *   - Probe all COCT_ODP_LAYERS endpoints and verify every MAP_LAYERS entry
 *     targeting them matches upstream geometryType (Point/LineString/Polygon)
 *   - Verify every STORY_CHAPTER_METADATA deep link resolves to a passing spatial
 *     dataset in CURATED_OPEN_DATASETS
 *   - Validate every registered connector `outFields` projection from
 *     `CCT_CONNECTOR_FIELD_PROJECTIONS` against live ArcGIS `?f=json` layer metadata
 *     so missing/renamed upstream fields fail before deployment
 *   - Compare live upstream metadata against committed
 *     src/registry/gisContractSnapshot.json and report exact field, layer-ID,
 *     and geometry diffs
 *   - Support --write-snapshot for deterministic, sorted-key local refreshes
 *
 * ARCHITECTURE ROLE:
 *   Manual / scheduled drift-detection CLI (excluded from offline PR unit
 *   tests so municipal outages do not block PRs).
 *
 * KEY ELEMENTS:
 *   - mapArcGisMetadataToGeometryType()
 *   - probeCuratedDataset()
 *   - probeWcgMapServerSource()
 *   - probeCoctOdpLayer()
 *   - validateConnectorFieldsAgainstMetadata()
 *   - probeConnectorFieldProjection()
 *   - probeWcgHealth()
 *   - probeCoctHubItems()
 *   - probeCoctCatalogDiscovery()
 *   - verifyStoryChapters()
 *   - buildSnapshotFromProbes()
 *   - diffSnapshots()
 *   - runVerification()
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url
 *   - ../src/services/openDataCatalogService (CURATED_OPEN_DATASETS)
 *   - ../src/source_connectors/cctOpenDataClient (CCT_CONNECTOR_FIELD_PROJECTIONS)
 *   - ../src/registry/gisEndpoints (COCT_HUB_ITEM_IDS, COCT_ODP_LAYERS, WCG_SERVICES, COCT_AGOL_SERVICES_CATALOG_URL, COCT_AGOL_CATALOG_MATCHERS, COCT_AGOL_SERVICES, selectCoctCatalogServices)
 *   - ../src/sources/WcgpSources (WcgpAdminBoundariesSource, WcgpZoningSource)
 *   - ../src/registry/mapLayerRegistry (MAP_LAYERS)
 *   - ../src/components/landing/spatialStoryChapters (STORY_CHAPTER_METADATA)
 *   - ../src/types/openData (OpenDatasetGeometryType, OpenDatasetItem)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Merged live CoCT AGOL catalog discovery probe (`probeCoctCatalogDiscovery`)
 *     validating all 5 date-stamped dataset matchers in text and `--json` reports.
 *   - 2026-12-31: Added probeCoctHubItems() to verify non-null COCT_HUB_ITEM_IDS
 *     resolve to valid services6.arcgis.com URLs without json.error.
 *   - 2026-12-30: Decoupled from React story component, added keyFields validation,
 *     WcgpSources MapServer layer-ID checks, COCT_ODP_LAYERS / mapLayerRegistry
 *     geometry checks, committed snapshot diffing, --write-snapshot mode,
 *     --report=<path> output, and connector `outFields` projection validation via
 *     `CCT_CONNECTOR_FIELD_PROJECTIONS`.
 *   - 2026-12-29: Initial drift verification script.
 *
 * AI AGENT NOTES:
 *   - Run manually via `npm run verify:gis-catalog` or `npx tsx scripts/verify-open-data-catalog.ts`
 *   - Do NOT rename to `*.test.ts` — live network probes must stay out of
 *     blocking offline PR unit test suites.
 * ============================================================
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURATED_OPEN_DATASETS } from '../src/services/openDataCatalogService';
import {
  COCT_AGOL_CATALOG_MATCHERS,
  COCT_AGOL_ORG_BASE,
  COCT_AGOL_SERVICES,
  COCT_AGOL_SERVICES_CATALOG_URL,
  COCT_HUB_ITEM_IDS,
  COCT_ODP_LAYERS,
  WCG_SERVICES,
  selectCoctCatalogServices,
  type CoctCatalogDatasetKey,
  type CoctCatalogServiceEntry,
} from '../src/registry/gisEndpoints';
import {
  WcgpAdminBoundariesSource,
  WcgpZoningSource,
} from '../src/sources/WcgpSources';
import { MAP_LAYERS } from '../src/registry/mapLayerRegistry';
import { STORY_CHAPTER_METADATA } from '../src/components/landing/spatialStoryChapters';
import {
  CCT_CONNECTOR_FIELD_PROJECTIONS,
  type ConnectorFieldProjectionSpec,
} from '../src/source_connectors/cctOpenDataClient';
import type { OpenDatasetGeometryType, OpenDatasetItem } from '../src/types/openData';
import type { MapSourceContract } from '../src/contracts/MapSourceContract';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..');
export const SNAPSHOT_PATH = resolve(REPO_ROOT, 'src/registry/gisContractSnapshot.json');

export type RegistryGeometryType = 'Point' | 'LineString' | 'Polygon' | 'unknown';

export interface CuratedDatasetSnapshotEntry {
  serviceUrl: string;
  layerId: number;
  upstreamName: string;
  geometryType: OpenDatasetGeometryType;
  arcgisGeometryType: string | null;
  fields: string[];
  keyFields: string[];
}

export interface WcgMapServerSnapshotEntry {
  serviceUrl: string;
  requestedLayerIds: number[];
  availableLayerIds: number[];
  layers: Array<{ id: number; name: string }>;
}

export interface CoctOdpLayerSnapshotEntry {
  url: string;
  upstreamName: string;
  geometryType: Exclude<RegistryGeometryType, 'unknown'>;
  arcgisGeometryType: string;
  fields: string[];
}

export interface GisContractSnapshot {
  schemaVersion: 1;
  curatedDatasets: Record<string, CuratedDatasetSnapshotEntry>;
  wcgMapServers: Record<string, WcgMapServerSnapshotEntry>;
  coctOdpLayers: Record<string, CoctOdpLayerSnapshotEntry>;
}

export interface SnapshotDiffEntry {
  section: 'curatedDatasets' | 'wcgMapServers' | 'coctOdpLayers';
  id: string;
  kind:
    | 'added_entry'
    | 'removed_entry'
    | 'fields_changed'
    | 'geometry_changed'
    | 'layer_ids_changed'
    | 'endpoint_changed'
    | 'name_changed';
  details: string;
  added?: Array<string | number>;
  removed?: Array<string | number>;
  expected?: string | null;
  actual?: string | null;
}

export interface DatasetProbeResult {
  id: string;
  declaredTitle: string;
  actualTitle: string | null;
  url: string;
  metaHttpStatus: number | null;
  queryHttpStatus: number | null;
  declaredGeometryType: OpenDatasetGeometryType;
  actualGeometryType: OpenDatasetGeometryType | 'unknown';
  arcgisGeometryType: string | null;
  upstreamFields: string[];
  declaredKeyFields: string[];
  missingKeyFields: string[];
  featureCount: number;
  passed: boolean;
  errors: string[];
  latencyMs: number;
}

export interface WcgMapServerProbeResult {
  sourceId: string;
  serviceUrl: string;
  httpStatus: number | null;
  requestedLayerIds: number[];
  availableLayerIds: number[];
  missingLayerIds: number[];
  layers: Array<{ id: number; name: string }>;
  passed: boolean;
  errors: string[];
  latencyMs: number;
}

export interface CoctOdpLayerProbeResult {
  key: string;
  url: string;
  httpStatus: number | null;
  upstreamName: string | null;
  arcgisGeometryType: string | null;
  actualGeometryType: RegistryGeometryType;
  upstreamFields: string[];
  registryMatches: Array<{ layerId: string; declaredGeometryType: string }>;
  mismatchedRegistryLayers: Array<{ layerId: string; declaredGeometryType: string }>;
  passed: boolean;
  errors: string[];
  latencyMs: number;
}

export interface WcgHealthProbeResult {
  url: string;
  httpStatus: number | null;
  foldersCount: number;
  servicesCount: number;
  passed: boolean;
  errors: string[];
  latencyMs: number;
}

export interface StoryChapterCheckResult {
  chapterId: string;
  label: string;
  datasetId: string;
  resolved: boolean;
  isSpatial: boolean;
  datasetProbePassed: boolean;
  passed: boolean;
  errors: string[];
}

export interface CoctHubItemProbeResult {
  key: string;
  itemId: string | null;
  url: string | null;
  httpStatus: number | null;
  resolvedServiceUrl: string | null;
  skipped: boolean;
  passed: boolean;
  errors: string[];
  latencyMs: number;
}

export interface ConnectorProjectionProbeResult {
  id: string;
  constantName: string;
  endpoint: string;
  requestedFields: string[];
  availableFields: string[];
  missingFields: string[];
  metaHttpStatus: number | null;
  passed: boolean;
  errors: string[];
  latencyMs: number;
}

export interface CoctCatalogDatasetDiscoveryResult {
  key: CoctCatalogDatasetKey;
  expectedServiceUrl: string;
  resolvedServiceName: string | null;
  resolvedServiceUrl: string | null;
  matchesExpectedRoot: boolean;
  passed: boolean;
  errors: string[];
}

export interface CoctCatalogDiscoveryProbeResult {
  catalogUrl: string;
  httpStatus: number | null;
  servicesCount: number;
  datasetsTotal: number;
  datasetsPassed: number;
  datasets: CoctCatalogDatasetDiscoveryResult[];
  passed: boolean;
  errors: string[];
  latencyMs: number;
}
export interface DriftVerificationReport {
  timestamp: string;
  snapshotPath: string;
  summary: {
    datasetsTotal: number;
    datasetsPassed: number;
    missingKeyFieldsTotal: number;
    wcgMapServersTotal: number;
    wcgMapServersPassed: number;
    coctOdpLayersTotal: number;
    coctOdpLayersPassed: number;
    geometryMismatchesTotal: number;
    wcgHealthPassed: boolean;
    hubItemsTotal: number;
    hubItemsPassed: number;
    coctCatalogDiscoveryPassed: boolean;
    coctCatalogDatasetsTotal: number;
    coctCatalogDatasetsPassed: number;
    storyChaptersTotal: number;
    storyChaptersPassed: number;
    connectorProjectionsTotal: number;
    connectorProjectionsPassed: number;
    snapshotDiffCount: number;
    codeChecksPassed: boolean;
    allPassed: boolean;
  };
  wcgHealth: WcgHealthProbeResult;
  hubItems: CoctHubItemProbeResult[];
  coctCatalogDiscovery: CoctCatalogDiscoveryProbeResult;
  datasets: DatasetProbeResult[];
  wcgMapServers: WcgMapServerProbeResult[];
  coctOdpLayers: CoctOdpLayerProbeResult[];
  storyChapters: StoryChapterCheckResult[];
  connectorProjections: ConnectorProjectionProbeResult[];
  snapshotDiffs: SnapshotDiffEntry[];
}

export function mapArcGisMetadataToGeometryType(meta: {
  type?: string;
  geometryType?: string | null;
}): OpenDatasetGeometryType | 'unknown' {
  if (meta.type === 'Table' || !meta.geometryType) {
    return meta.type === 'Table' ? 'table' : 'unknown';
  }
  switch (meta.geometryType) {
    case 'esriGeometryPoint':
    case 'esriGeometryMultipoint':
      return 'point';
    case 'esriGeometryPolyline':
      return 'line';
    case 'esriGeometryPolygon':
      return 'polygon';
    default:
      return 'unknown';
  }
}

export function mapArcGisGeometryToRegistryType(
  geometryType?: string | null,
): RegistryGeometryType {
  switch (geometryType) {
    case 'esriGeometryPoint':
    case 'esriGeometryMultipoint':
      return 'Point';
    case 'esriGeometryPolyline':
      return 'LineString';
    case 'esriGeometryPolygon':
      return 'Polygon';
    default:
      return 'unknown';
  }
}

export function parseWcgMapServerTileUrl(tileUrl: string): {
  serviceUrl: string;
  requestedLayerIds: number[];
} {
  const exportIdx = tileUrl.indexOf('/export');
  const serviceUrl = exportIdx >= 0 ? tileUrl.slice(0, exportIdx) : tileUrl;
  const layersMatch = tileUrl.match(/[?&]layers=show:([0-9,]+)/i);
  const requestedLayerIds = layersMatch
    ? layersMatch[1]
        .split(',')
        .map((part) => Number(part.trim()))
        .filter((n) => Number.isInteger(n) && n >= 0)
        .sort((a, b) => a - b)
    : [];
  return { serviceUrl, requestedLayerIds };
}

function sortStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
}

function sortNumbers(values: readonly number[]): number[] {
  return Array.from(new Set(values)).sort((a, b) => a - b);
}

function sortObjectKeys<T>(record: Record<string, T>): Record<string, T> {
  const sorted: Record<string, T> = {};
  for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
    sorted[key] = record[key];
  }
  return sorted;
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  maxAttempts = 2,
): Promise<{ status: number; ok: boolean; body: unknown }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/json' },
      });
      if (res.status >= 500 && res.status <= 599 && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 500 * attempt));
        continue;
      }
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      return { status: res.status, ok: res.ok, body };
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 500 * attempt));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function probeCuratedDataset(
  dataset: OpenDatasetItem,
  timeoutMs: number,
): Promise<DatasetProbeResult> {
  const start = Date.now();
  const layerRoot = `${dataset.serviceUrl}/${dataset.layerId}`;
  const metaUrl = `${layerRoot}?f=json`;
  const queryUrl = `${layerRoot}/query?where=1%3D1&outFields=*&outSR=4326&f=geojson&resultRecordCount=1`;

  const errors: string[] = [];
  let metaHttpStatus: number | null = null;
  let queryHttpStatus: number | null = null;
  let actualTitle: string | null = null;
  let actualGeometryType: OpenDatasetGeometryType | 'unknown' = 'unknown';
  let arcgisGeometryType: string | null = null;
  let upstreamFields: string[] = [];
  let missingKeyFields: string[] = [];
  let featureCount = 0;

  try {
    const [metaRes, queryRes] = await Promise.all([
      fetchJsonWithTimeout(metaUrl, timeoutMs),
      fetchJsonWithTimeout(queryUrl, timeoutMs),
    ]);

    metaHttpStatus = metaRes.status;
    queryHttpStatus = queryRes.status;

    if (!metaRes.ok) {
      errors.push(`Metadata endpoint returned HTTP ${metaRes.status}`);
    } else if (!metaRes.body || typeof metaRes.body !== 'object') {
      errors.push('Metadata endpoint returned non-JSON payload');
    } else {
      const meta = metaRes.body as {
        name?: string;
        type?: string;
        geometryType?: string | null;
        fields?: Array<{ name?: unknown }>;
        error?: { code?: number; message?: string };
      };
      if (meta.error) {
        errors.push(`Metadata ArcGIS error ${meta.error.code ?? ''}: ${meta.error.message ?? 'unknown'}`);
      } else {
        actualTitle = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : null;
        if (!actualTitle) {
          errors.push('Metadata response missing layer name/title');
        }
        arcgisGeometryType = typeof meta.geometryType === 'string' ? meta.geometryType : null;
        actualGeometryType = mapArcGisMetadataToGeometryType(meta);
        if (actualGeometryType !== dataset.geometryType) {
          errors.push(
            `Geometry mismatch: declared "${dataset.geometryType}", upstream reported "${actualGeometryType}" (type=${meta.type ?? 'n/a'}, geometryType=${meta.geometryType ?? 'null'})`,
          );
        }
        if (!Array.isArray(meta.fields) || meta.fields.length === 0) {
          errors.push('Metadata response missing fields array');
        } else {
          upstreamFields = sortStrings(
            meta.fields
              .map((f) => (typeof f?.name === 'string' ? f.name : ''))
              .filter(Boolean),
          );
          const fieldSet = new Set(upstreamFields);
          missingKeyFields = dataset.keyFields.filter((kf) => !fieldSet.has(kf));
          if (missingKeyFields.length > 0) {
            errors.push(`Missing keyFields in upstream schema: ${missingKeyFields.join(', ')}`);
          }
        }
      }
    }

    if (!queryRes.ok) {
      errors.push(`Query endpoint returned HTTP ${queryRes.status}`);
    } else if (!queryRes.body || typeof queryRes.body !== 'object') {
      errors.push('Query endpoint returned non-JSON payload');
    } else {
      const fc = queryRes.body as {
        type?: string;
        features?: Array<{ geometry?: { type?: string; coordinates?: unknown } | null }>;
        error?: { code?: number; message?: string };
      };
      if (fc.error) {
        errors.push(`Query ArcGIS error ${fc.error.code ?? ''}: ${fc.error.message ?? 'unknown'}`);
      } else if (fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) {
        errors.push('Query endpoint did not return a valid GeoJSON FeatureCollection');
      } else {
        featureCount = fc.features.length;
        if (featureCount === 0) {
          errors.push('Query returned 0 features');
        } else {
          const sample = fc.features[0];
          if (dataset.geometryType !== 'table') {
            if (!sample?.geometry) {
              errors.push(`Spatial dataset "${dataset.id}" returned null geometry`);
            } else if (
              sample.geometry.type === 'Point' &&
              Array.isArray(sample.geometry.coordinates)
            ) {
              const [lng, lat] = sample.geometry.coordinates as [number, number];
              if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) {
                errors.push('Sample point landed on Null Island [0, 0]');
              }
            }
          }
        }
      }
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  return {
    id: dataset.id,
    declaredTitle: dataset.title,
    actualTitle,
    url: layerRoot,
    metaHttpStatus,
    queryHttpStatus,
    declaredGeometryType: dataset.geometryType,
    actualGeometryType,
    arcgisGeometryType,
    upstreamFields,
    declaredKeyFields: [...dataset.keyFields],
    missingKeyFields,
    featureCount,
    passed: errors.length === 0,
    errors,
    latencyMs: Date.now() - start,
  };
}

export async function probeWcgMapServerSource(
  source: MapSourceContract,
  timeoutMs: number,
): Promise<WcgMapServerProbeResult> {
  const start = Date.now();
  const tiles = (source.mapLibreSource as { tiles?: string[] })?.tiles ?? [];
  const tileUrl = tiles[0] ?? '';
  const { serviceUrl, requestedLayerIds } = parseWcgMapServerTileUrl(tileUrl);
  const errors: string[] = [];
  let httpStatus: number | null = null;
  let availableLayerIds: number[] = [];
  let missingLayerIds: number[] = [];
  let layers: Array<{ id: number; name: string }> = [];

  if (!serviceUrl) {
    errors.push(`Source "${source.id}" has no tile URL`);
  }
  if (requestedLayerIds.length === 0) {
    errors.push(`Source "${source.id}" does not declare layers=show:<ids> in tile URL`);
  }

  if (serviceUrl) {
    try {
      const res = await fetchJsonWithTimeout(`${serviceUrl}?f=json`, timeoutMs);
      httpStatus = res.status;
      if (!res.ok) {
        errors.push(`MapServer metadata returned HTTP ${res.status}`);
      } else if (!res.body || typeof res.body !== 'object') {
        errors.push('MapServer metadata returned non-JSON payload');
      } else {
        const meta = res.body as {
          layers?: Array<{ id?: unknown; name?: unknown }>;
          error?: { code?: number; message?: string };
        };
        if (meta.error) {
          errors.push(`MapServer ArcGIS error ${meta.error.code ?? ''}: ${meta.error.message ?? 'unknown'}`);
        } else if (!Array.isArray(meta.layers) || meta.layers.length === 0) {
          errors.push('MapServer metadata returned 0 layers');
        } else {
          layers = meta.layers
            .filter((l) => typeof l?.id === 'number' && typeof l?.name === 'string')
            .map((l) => ({ id: l.id as number, name: (l.name as string).trim() }))
            .sort((a, b) => a.id - b.id);
          availableLayerIds = sortNumbers(layers.map((l) => l.id));
          const availSet = new Set(availableLayerIds);
          missingLayerIds = requestedLayerIds.filter((id) => !availSet.has(id));
          if (missingLayerIds.length > 0) {
            errors.push(
              `Requested nonexistent MapServer layer IDs [${missingLayerIds.join(', ')}] (available: [${availableLayerIds.join(', ')}])`,
            );
          }
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  return {
    sourceId: source.id,
    serviceUrl,
    httpStatus,
    requestedLayerIds,
    availableLayerIds,
    missingLayerIds,
    layers,
    passed: errors.length === 0,
    errors,
    latencyMs: Date.now() - start,
  };
}

export async function probeCoctOdpLayer(
  key: string,
  url: string,
  timeoutMs: number,
): Promise<CoctOdpLayerProbeResult> {
  const start = Date.now();
  const errors: string[] = [];
  let httpStatus: number | null = null;
  let upstreamName: string | null = null;
  let arcgisGeometryType: string | null = null;
  let actualGeometryType: RegistryGeometryType = 'unknown';
  let upstreamFields: string[] = [];

  const registryMatches = MAP_LAYERS.filter((layer) => layer.url === url).map((layer) => ({
    layerId: layer.id,
    declaredGeometryType: layer.geometryType,
  }));
  let mismatchedRegistryLayers: Array<{ layerId: string; declaredGeometryType: string }> = [];

  try {
    const res = await fetchJsonWithTimeout(`${url}?f=json`, timeoutMs);
    httpStatus = res.status;
    if (!res.ok) {
      errors.push(`ODP layer metadata returned HTTP ${res.status}`);
    } else if (!res.body || typeof res.body !== 'object') {
      errors.push('ODP layer metadata returned non-JSON payload');
    } else {
      const meta = res.body as {
        name?: string;
        geometryType?: string | null;
        fields?: Array<{ name?: unknown }>;
        error?: { code?: number; message?: string };
      };
      if (meta.error) {
        errors.push(`ODP ArcGIS error ${meta.error.code ?? ''}: ${meta.error.message ?? 'unknown'}`);
      } else {
        upstreamName = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : null;
        arcgisGeometryType = typeof meta.geometryType === 'string' ? meta.geometryType : null;
        actualGeometryType = mapArcGisGeometryToRegistryType(arcgisGeometryType);
        if (actualGeometryType === 'unknown') {
          errors.push(`Unsupported upstream geometryType "${arcgisGeometryType ?? 'null'}"`);
        }
        if (Array.isArray(meta.fields)) {
          upstreamFields = sortStrings(
            meta.fields
              .map((f) => (typeof f?.name === 'string' ? f.name : ''))
              .filter(Boolean),
          );
        }
        if (actualGeometryType !== 'unknown') {
          mismatchedRegistryLayers = registryMatches.filter(
            (m) => m.declaredGeometryType !== actualGeometryType,
          );
          for (const mismatch of mismatchedRegistryLayers) {
            errors.push(
              `mapLayerRegistry "${mismatch.layerId}" declares geometryType="${mismatch.declaredGeometryType}", upstream reported "${actualGeometryType}" (${arcgisGeometryType})`,
            );
          }
        }
      }
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  return {
    key,
    url,
    httpStatus,
    upstreamName,
    arcgisGeometryType,
    actualGeometryType,
    upstreamFields,
    registryMatches,
    mismatchedRegistryLayers,
    passed: errors.length === 0,
    errors,
    latencyMs: Date.now() - start,
  };
}

export async function probeWcgHealth(timeoutMs: number): Promise<WcgHealthProbeResult> {
  const start = Date.now();
  const url = WCG_SERVICES.healthProbeUrl;
  const errors: string[] = [];
  let httpStatus: number | null = null;
  let foldersCount = 0;
  let servicesCount = 0;

  try {
    const res = await fetchJsonWithTimeout(url, timeoutMs);
    httpStatus = res.status;
    if (!res.ok) {
      errors.push(`WCG health endpoint returned HTTP ${res.status}`);
    } else if (!res.body || typeof res.body !== 'object') {
      errors.push('WCG health endpoint returned non-JSON payload');
    } else {
      const body = res.body as {
        folders?: unknown[];
        services?: unknown[];
        error?: { code?: number; message?: string };
      };
      if (body.error) {
        errors.push(`WCG ArcGIS error ${body.error.code ?? ''}: ${body.error.message ?? 'unknown'}`);
      } else {
        foldersCount = Array.isArray(body.folders) ? body.folders.length : 0;
        servicesCount = Array.isArray(body.services) ? body.services.length : 0;
        if (foldersCount === 0 && servicesCount === 0) {
          errors.push('WCG REST directory returned 0 folders and 0 services');
        }
      }
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  return {
    url,
    httpStatus,
    foldersCount,
    servicesCount,
    passed: errors.length === 0,
    errors,
    latencyMs: Date.now() - start,
  };
}

export function verifyStoryChapters(
  datasetResults: DatasetProbeResult[],
): StoryChapterCheckResult[] {
  const datasetMap = new Map(CURATED_OPEN_DATASETS.map((d) => [d.id, d]));
  const probeMap = new Map(datasetResults.map((r) => [r.id, r]));

  return STORY_CHAPTER_METADATA.map((chapter) => {
    const errors: string[] = [];
    const dataset = datasetMap.get(chapter.datasetId);
    const probe = probeMap.get(chapter.datasetId);
    const resolved = Boolean(dataset);
    const isSpatial = Boolean(dataset && dataset.geometryType !== 'table');
    const datasetProbePassed = Boolean(probe?.passed);

    if (!resolved) {
      errors.push(`datasetId "${chapter.datasetId}" not found in CURATED_OPEN_DATASETS`);
    } else if (!isSpatial) {
      errors.push(`datasetId "${chapter.datasetId}" is tabular (geometryType="table"), not spatial`);
    }
    if (resolved && !datasetProbePassed) {
      errors.push(`Linked dataset "${chapter.datasetId}" failed live probe`);
    }

    return {
      chapterId: chapter.id,
      label: chapter.label,
      datasetId: chapter.datasetId,
      resolved,
      isSpatial,
      datasetProbePassed,
      passed: errors.length === 0,
      errors,
    };
  });
}

export async function probeCoctHubItems(timeoutMs: number): Promise<CoctHubItemProbeResult[]> {
  return Promise.all(
    Object.entries(COCT_HUB_ITEM_IDS).map(async ([key, itemId]): Promise<CoctHubItemProbeResult> => {
      if (!itemId) {
        return {
          key,
          itemId: null,
          url: null,
          httpStatus: null,
          resolvedServiceUrl: null,
          skipped: true,
          passed: true,
          errors: [],
          latencyMs: 0,
        };
      }

      const start = Date.now();
      const url = `https://www.arcgis.com/sharing/rest/content/items/${itemId}?f=json`;
      const errors: string[] = [];
      let httpStatus: number | null = null;
      let resolvedServiceUrl: string | null = null;

      try {
        const res = await fetchJsonWithTimeout(url, timeoutMs);
        httpStatus = res.status;
        if (!res.ok) {
          errors.push(`Hub item endpoint returned HTTP ${res.status}`);
        } else if (!res.body || typeof res.body !== 'object') {
          errors.push('Hub item endpoint returned non-JSON payload');
        } else {
          const body = res.body as {
            url?: unknown;
            error?: { code?: number | string; messageCode?: string; message?: string };
          };
          if (body.error) {
            errors.push(
              `Hub item ArcGIS error ${body.error.messageCode ?? body.error.code ?? ''}: ${body.error.message ?? 'unknown'}`,
            );
          } else if (
            typeof body.url !== 'string' ||
            !/^https:\/\/services6\.arcgis\.com\//i.test(body.url)
          ) {
            errors.push(
              `Hub item returned invalid service URL: ${typeof body.url === 'string' ? body.url : 'missing'}`,
            );
          } else {
            resolvedServiceUrl = body.url.replace(/\/+$/, '');
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }

      return {
        key,
        itemId,
        url,
        httpStatus,
        resolvedServiceUrl,
        skipped: false,
        passed: errors.length === 0,
        errors,
        latencyMs: Date.now() - start,
      };
    }),
  );
}

export function validateConnectorFieldsAgainstMetadata(
  spec: ConnectorFieldProjectionSpec,
  metaRes: { status: number | null; ok: boolean; body: unknown },
  latencyMs = 0,
): ConnectorProjectionProbeResult {
  const requestedFields = spec.outFields
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean);
  const errors: string[] = [];
  let availableFields: string[] = [];
  let missingFields: string[] = [];

  if (!metaRes.ok) {
    errors.push(`Metadata endpoint returned HTTP ${metaRes.status ?? 'ERR'}`);
  } else if (!metaRes.body || typeof metaRes.body !== 'object') {
    errors.push('Metadata endpoint returned non-JSON payload');
  } else {
    const meta = metaRes.body as {
      fields?: Array<{ name?: unknown }>;
      error?: { code?: number; message?: string };
    };
    if (meta.error) {
      errors.push(`Metadata ArcGIS error ${meta.error.code ?? ''}: ${meta.error.message ?? 'unknown'}`);
    } else if (!Array.isArray(meta.fields) || meta.fields.length === 0) {
      errors.push('Metadata response missing fields array');
    } else {
      availableFields = meta.fields
        .map((f) => (typeof f?.name === 'string' ? f.name.trim() : ''))
        .filter(Boolean);
      const availableSet = new Set(availableFields.map((f) => f.toLowerCase()));
      missingFields = requestedFields.filter((f) => !availableSet.has(f.toLowerCase()));
      if (missingFields.length > 0) {
        errors.push(
          `${spec.constantName} references field(s) absent from live schema: ${missingFields.join(', ')}`,
        );
      }
    }
  }

  return {
    id: spec.id,
    constantName: spec.constantName,
    endpoint: spec.endpoint,
    requestedFields,
    availableFields,
    missingFields,
    metaHttpStatus: metaRes.status,
    passed: errors.length === 0,
    errors,
    latencyMs,
  };
}

export async function probeConnectorFieldProjection(
  spec: ConnectorFieldProjectionSpec,
  timeoutMs: number,
  sharedMetadataCache?: Map<string, Promise<{ status: number | null; ok: boolean; body: unknown }>>,
): Promise<ConnectorProjectionProbeResult> {
  const start = Date.now();
  const normalizedEndpoint = spec.endpoint.replace(/\/+$/, '');
  const metaUrl = `${normalizedEndpoint}?f=json`;

  try {
    let metaPromise = sharedMetadataCache?.get(normalizedEndpoint);
    if (!metaPromise) {
      metaPromise = fetchJsonWithTimeout(metaUrl, timeoutMs);
      sharedMetadataCache?.set(normalizedEndpoint, metaPromise);
    }
    const metaRes = await metaPromise;
    return validateConnectorFieldsAgainstMetadata(spec, metaRes, Date.now() - start);
  } catch (err) {
    return {
      id: spec.id,
      constantName: spec.constantName,
      endpoint: spec.endpoint,
      requestedFields: spec.outFields.split(',').map((f) => f.trim()).filter(Boolean),
      availableFields: [],
      missingFields: [],
      metaHttpStatus: null,
      passed: false,
      errors: [err instanceof Error ? err.message : String(err)],
      latencyMs: Date.now() - start,
    };
  }
}

export async function probeCoctCatalogDiscovery(
  timeoutMs: number,
): Promise<CoctCatalogDiscoveryProbeResult> {
  const start = Date.now();
  const keys = Object.keys(COCT_AGOL_CATALOG_MATCHERS) as CoctCatalogDatasetKey[];
  const errors: string[] = [];
  let httpStatus: number | null = null;
  let servicesCount = 0;
  let selected = new Map<CoctCatalogDatasetKey, { name: string; url: string }>();

  try {
    const res = await fetchJsonWithTimeout(COCT_AGOL_SERVICES_CATALOG_URL, timeoutMs);
    httpStatus = res.status;
    if (!res.ok) {
      errors.push(`CoCT AGOL catalog returned HTTP ${res.status}`);
    } else if (!res.body || typeof res.body !== 'object') {
      errors.push('CoCT AGOL catalog returned non-JSON payload');
    } else {
      const body = res.body as {
        services?: unknown;
        error?: { code?: number; message?: string };
      };
      if (body.error) {
        errors.push(`CoCT AGOL catalog ArcGIS error ${body.error.code ?? ''}: ${body.error.message ?? 'unknown'}`);
      } else if (!Array.isArray(body.services)) {
        errors.push('CoCT AGOL catalog response missing services array');
      } else {
        const entries = body.services.filter(
          (item): item is CoctCatalogServiceEntry =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as { name?: unknown }).name === 'string' &&
            typeof (item as { type?: unknown }).type === 'string',
        );
        servicesCount = entries.length;
        selected = selectCoctCatalogServices(entries);
      }
    }
  } catch (err) {
    errors.push(`CoCT AGOL catalog probe error: ${err instanceof Error ? err.message : String(err)}`);
  }

  const datasets: CoctCatalogDatasetDiscoveryResult[] = keys.map((key) => {
    const expectedServiceUrl = COCT_AGOL_SERVICES[key];
    const resolved = selected.get(key) ?? null;
    const datasetErrors: string[] = [];

    if (!resolved) {
      datasetErrors.push(`Matcher "${key}" resolved zero FeatureServer services`);
    } else {
      if (
        !resolved.url.startsWith(`${COCT_AGOL_ORG_BASE}/`) ||
        !resolved.url.endsWith('/FeatureServer')
      ) {
        datasetErrors.push(`Resolved URL "${resolved.url}" is outside expected CoCT FeatureServer root`);
      }
      if (resolved.url !== expectedServiceUrl) {
        datasetErrors.push(
          `Resolved FeatureServer "${resolved.url}" does not match expected canonical root "${expectedServiceUrl}"`,
        );
      }
    }

    return {
      key,
      expectedServiceUrl,
      resolvedServiceName: resolved?.name ?? null,
      resolvedServiceUrl: resolved?.url ?? null,
      matchesExpectedRoot: resolved !== null && resolved.url === expectedServiceUrl,
      passed: errors.length === 0 && datasetErrors.length === 0,
      errors: datasetErrors,
    };
  });

  const datasetsPassed = datasets.filter((d) => d.passed).length;

  return {
    catalogUrl: COCT_AGOL_SERVICES_CATALOG_URL,
    httpStatus,
    servicesCount,
    datasetsTotal: datasets.length,
    datasetsPassed,
    datasets,
    passed: errors.length === 0 && datasetsPassed === datasets.length,
    errors,
    latencyMs: Date.now() - start,
  };
}

export function buildSnapshotFromProbes(
  datasets: DatasetProbeResult[],
  wcgMapServers: WcgMapServerProbeResult[],
  coctOdpLayers: CoctOdpLayerProbeResult[],
): GisContractSnapshot {
  const curatedMap: Record<string, CuratedDatasetSnapshotEntry> = {};
  const datasetById = new Map(CURATED_OPEN_DATASETS.map((d) => [d.id, d]));
  for (const probe of datasets) {
    const ds = datasetById.get(probe.id);
    if (!ds || probe.actualGeometryType === 'unknown' || !probe.actualTitle) continue;
    curatedMap[probe.id] = {
      serviceUrl: ds.serviceUrl,
      layerId: ds.layerId,
      upstreamName: probe.actualTitle,
      geometryType: probe.actualGeometryType,
      arcgisGeometryType: probe.arcgisGeometryType,
      fields: sortStrings(probe.upstreamFields),
      keyFields: sortStrings(ds.keyFields),
    };
  }

  const wcgMap: Record<string, WcgMapServerSnapshotEntry> = {};
  for (const probe of wcgMapServers) {
    wcgMap[probe.sourceId] = {
      serviceUrl: probe.serviceUrl,
      requestedLayerIds: sortNumbers(probe.requestedLayerIds),
      availableLayerIds: sortNumbers(probe.availableLayerIds),
      layers: [...probe.layers].sort((a, b) => a.id - b.id),
    };
  }

  const odpMap: Record<string, CoctOdpLayerSnapshotEntry> = {};
  for (const probe of coctOdpLayers) {
    if (probe.actualGeometryType === 'unknown' || !probe.arcgisGeometryType || !probe.upstreamName) {
      continue;
    }
    odpMap[probe.key] = {
      url: probe.url,
      upstreamName: probe.upstreamName,
      geometryType: probe.actualGeometryType,
      arcgisGeometryType: probe.arcgisGeometryType,
      fields: sortStrings(probe.upstreamFields),
    };
  }

  return {
    schemaVersion: 1,
    curatedDatasets: sortObjectKeys(curatedMap),
    wcgMapServers: sortObjectKeys(wcgMap),
    coctOdpLayers: sortObjectKeys(odpMap),
  };
}

export function diffSnapshots(
  committed: GisContractSnapshot | null,
  live: GisContractSnapshot,
): SnapshotDiffEntry[] {
  const diffs: SnapshotDiffEntry[] = [];
  if (!committed) {
    diffs.push({
      section: 'curatedDatasets',
      id: '*',
      kind: 'removed_entry',
      details: 'Committed snapshot src/registry/gisContractSnapshot.json does not exist',
    });
    return diffs;
  }

  // 1. curatedDatasets
  const curatedIds = sortStrings([
    ...Object.keys(committed.curatedDatasets ?? {}),
    ...Object.keys(live.curatedDatasets),
  ]);
  for (const id of curatedIds) {
    const exp = committed.curatedDatasets?.[id];
    const act = live.curatedDatasets[id];
    if (!exp) {
      diffs.push({ section: 'curatedDatasets', id, kind: 'added_entry', details: `Dataset "${id}" present live but missing from snapshot` });
      continue;
    }
    if (!act) {
      diffs.push({ section: 'curatedDatasets', id, kind: 'removed_entry', details: `Dataset "${id}" missing from live probe` });
      continue;
    }
    if (exp.serviceUrl !== act.serviceUrl || exp.layerId !== act.layerId) {
      diffs.push({
        section: 'curatedDatasets',
        id,
        kind: 'endpoint_changed',
        details: `Endpoint changed from ${exp.serviceUrl}/${exp.layerId} to ${act.serviceUrl}/${act.layerId}`,
        expected: `${exp.serviceUrl}/${exp.layerId}`,
        actual: `${act.serviceUrl}/${act.layerId}`,
      });
    }
    if (exp.geometryType !== act.geometryType || exp.arcgisGeometryType !== act.arcgisGeometryType) {
      diffs.push({
        section: 'curatedDatasets',
        id,
        kind: 'geometry_changed',
        details: `Geometry changed from ${exp.geometryType} (${exp.arcgisGeometryType}) to ${act.geometryType} (${act.arcgisGeometryType})`,
        expected: `${exp.geometryType} (${exp.arcgisGeometryType})`,
        actual: `${act.geometryType} (${act.arcgisGeometryType})`,
      });
    }
    if (exp.upstreamName !== act.upstreamName) {
      diffs.push({
        section: 'curatedDatasets',
        id,
        kind: 'name_changed',
        details: `Upstream name changed from "${exp.upstreamName}" to "${act.upstreamName}"`,
        expected: exp.upstreamName,
        actual: act.upstreamName,
      });
    }
    const expFields = new Set(exp.fields);
    const actFields = new Set(act.fields);
    const addedFields = act.fields.filter((f) => !expFields.has(f));
    const removedFields = exp.fields.filter((f) => !actFields.has(f));
    if (addedFields.length > 0 || removedFields.length > 0) {
      diffs.push({
        section: 'curatedDatasets',
        id,
        kind: 'fields_changed',
        details: `Fields drifted (added: [${addedFields.join(', ')}], removed: [${removedFields.join(', ')}])`,
        added: addedFields,
        removed: removedFields,
      });
    }
  }

  // 2. wcgMapServers
  const wcgIds = sortStrings([
    ...Object.keys(committed.wcgMapServers ?? {}),
    ...Object.keys(live.wcgMapServers),
  ]);
  for (const id of wcgIds) {
    const exp = committed.wcgMapServers?.[id];
    const act = live.wcgMapServers[id];
    if (!exp) {
      diffs.push({ section: 'wcgMapServers', id, kind: 'added_entry', details: `WCG MapServer "${id}" missing from snapshot` });
      continue;
    }
    if (!act) {
      diffs.push({ section: 'wcgMapServers', id, kind: 'removed_entry', details: `WCG MapServer "${id}" missing from live probe` });
      continue;
    }
    const expLayerIds = new Set(exp.availableLayerIds);
    const actLayerIds = new Set(act.availableLayerIds);
    const addedIds = act.availableLayerIds.filter((lid) => !expLayerIds.has(lid));
    const removedIds = exp.availableLayerIds.filter((lid) => !actLayerIds.has(lid));
    if (addedIds.length > 0 || removedIds.length > 0) {
      diffs.push({
        section: 'wcgMapServers',
        id,
        kind: 'layer_ids_changed',
        details: `Available MapServer layer IDs drifted (added: [${addedIds.join(', ')}], removed: [${removedIds.join(', ')}])`,
        added: addedIds,
        removed: removedIds,
      });
    }
  }

  // 3. coctOdpLayers
  const odpIds = sortStrings([
    ...Object.keys(committed.coctOdpLayers ?? {}),
    ...Object.keys(live.coctOdpLayers),
  ]);
  for (const id of odpIds) {
    const exp = committed.coctOdpLayers?.[id];
    const act = live.coctOdpLayers[id];
    if (!exp) {
      diffs.push({ section: 'coctOdpLayers', id, kind: 'added_entry', details: `COCT_ODP_LAYERS "${id}" missing from snapshot` });
      continue;
    }
    if (!act) {
      diffs.push({ section: 'coctOdpLayers', id, kind: 'removed_entry', details: `COCT_ODP_LAYERS "${id}" missing from live probe` });
      continue;
    }
    if (exp.geometryType !== act.geometryType || exp.arcgisGeometryType !== act.arcgisGeometryType) {
      diffs.push({
        section: 'coctOdpLayers',
        id,
        kind: 'geometry_changed',
        details: `Geometry changed from ${exp.geometryType} (${exp.arcgisGeometryType}) to ${act.geometryType} (${act.arcgisGeometryType})`,
        expected: `${exp.geometryType} (${exp.arcgisGeometryType})`,
        actual: `${act.geometryType} (${act.arcgisGeometryType})`,
      });
    }
    const expFields = new Set(exp.fields);
    const actFields = new Set(act.fields);
    const addedFields = act.fields.filter((f) => !expFields.has(f));
    const removedFields = exp.fields.filter((f) => !actFields.has(f));
    if (addedFields.length > 0 || removedFields.length > 0) {
      diffs.push({
        section: 'coctOdpLayers',
        id,
        kind: 'fields_changed',
        details: `Fields drifted (added: [${addedFields.join(', ')}], removed: [${removedFields.join(', ')}])`,
        added: addedFields,
        removed: removedFields,
      });
    }
  }

  return diffs;
}

export function loadCommittedSnapshot(snapshotPath = SNAPSHOT_PATH): GisContractSnapshot | null {
  if (!existsSync(snapshotPath)) return null;
  return JSON.parse(readFileSync(snapshotPath, 'utf8')) as GisContractSnapshot;
}

export function serializeSnapshot(snapshot: GisContractSnapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

export async function runVerification(options?: {
  timeoutMs?: number;
  writeSnapshot?: boolean;
  snapshotPath?: string;
}): Promise<{ report: DriftVerificationReport; liveSnapshot: GisContractSnapshot }> {
  const timeoutMs = options?.timeoutMs ?? 20000;
  const writeSnapshot = options?.writeSnapshot ?? false;
  const snapshotPath = options?.snapshotPath ?? SNAPSHOT_PATH;

  const wcgSourcesToProbe: MapSourceContract[] = [
    WcgpAdminBoundariesSource,
    WcgpZoningSource,
  ];
  const odpEntries = Object.entries(COCT_ODP_LAYERS).sort(([a], [b]) => a.localeCompare(b));
  const metadataCache = new Map<string, Promise<{ status: number | null; ok: boolean; body: unknown }>>();
  const [
    wcgHealth,
    hubItems,
    coctCatalogDiscovery,
    datasets,
    wcgMapServers,
    coctOdpLayers,
    connectorProjections,
  ] = await Promise.all([
    probeWcgHealth(timeoutMs),
    probeCoctHubItems(timeoutMs),
    probeCoctCatalogDiscovery(timeoutMs),
    Promise.all(CURATED_OPEN_DATASETS.map((ds) => probeCuratedDataset(ds, timeoutMs))),
    Promise.all(wcgSourcesToProbe.map((src) => probeWcgMapServerSource(src, timeoutMs))),
    Promise.all(odpEntries.map(([key, ep]) => probeCoctOdpLayer(key, ep.url, timeoutMs))),
    Promise.all(
      CCT_CONNECTOR_FIELD_PROJECTIONS.map((spec) =>
        probeConnectorFieldProjection(spec, timeoutMs, metadataCache),
      ),
    ),
  ]);

  const storyChapters = verifyStoryChapters(datasets);
  const datasetsPassed = datasets.filter((d) => d.passed).length;
  const missingKeyFieldsTotal = datasets.reduce((sum, d) => sum + d.missingKeyFields.length, 0);
  const wcgMapServersPassed = wcgMapServers.filter((s) => s.passed).length;
  const coctOdpLayersPassed = coctOdpLayers.filter((l) => l.passed).length;
  const geometryMismatchesTotal =
    datasets.filter((d) => d.actualGeometryType !== d.declaredGeometryType).length +
    coctOdpLayers.reduce((sum, l) => sum + l.mismatchedRegistryLayers.length, 0);
  const hubItemsPassed = hubItems.filter((h) => h.passed).length;
  const storyChaptersPassed = storyChapters.filter((c) => c.passed).length;
  const connectorProjectionsPassed = connectorProjections.filter((p) => p.passed).length;

  const codeChecksPassed =
    wcgHealth.passed &&
    hubItemsPassed === hubItems.length &&
    coctCatalogDiscovery.passed &&
    datasetsPassed === datasets.length &&
    wcgMapServersPassed === wcgMapServers.length &&
    coctOdpLayersPassed === coctOdpLayers.length &&
    storyChaptersPassed === storyChapters.length &&
    connectorProjectionsPassed === connectorProjections.length;

  const liveSnapshot = buildSnapshotFromProbes(datasets, wcgMapServers, coctOdpLayers);

  let snapshotDiffs: SnapshotDiffEntry[] = [];
  if (writeSnapshot) {
    if (codeChecksPassed) {
      writeFileSync(snapshotPath, serializeSnapshot(liveSnapshot), 'utf8');
    }
  } else {
    const committed = loadCommittedSnapshot(snapshotPath);
    snapshotDiffs = diffSnapshots(committed, liveSnapshot);
  }

  const allPassed = codeChecksPassed && snapshotDiffs.length === 0;

  return {
    liveSnapshot,
    report: {
      timestamp: new Date().toISOString(),
      snapshotPath,
      summary: {
        datasetsTotal: datasets.length,
        datasetsPassed,
        missingKeyFieldsTotal,
        wcgMapServersTotal: wcgMapServers.length,
        wcgMapServersPassed,
        coctOdpLayersTotal: coctOdpLayers.length,
        coctOdpLayersPassed,
        geometryMismatchesTotal,
        wcgHealthPassed: wcgHealth.passed,
        hubItemsTotal: hubItems.length,
        hubItemsPassed,
        coctCatalogDiscoveryPassed: coctCatalogDiscovery.passed,
        coctCatalogDatasetsTotal: coctCatalogDiscovery.datasetsTotal,
        coctCatalogDatasetsPassed: coctCatalogDiscovery.datasetsPassed,
        storyChaptersTotal: storyChapters.length,
        storyChaptersPassed,
        connectorProjectionsTotal: connectorProjections.length,
        connectorProjectionsPassed,
        snapshotDiffCount: snapshotDiffs.length,
        codeChecksPassed,
        allPassed,
      },
      wcgHealth,
      hubItems,
      coctCatalogDiscovery,
      datasets,
      wcgMapServers,
      coctOdpLayers,
      storyChapters,
      connectorProjections,
      snapshotDiffs,
    },
  };
}

function formatTextReport(report: DriftVerificationReport, writeSnapshot: boolean): string {
  const lines: string[] = [];
  lines.push(`=== CapeWise GIS Schema & Contract Verification (${report.timestamp}) ===`);
  lines.push(`Mode: ${writeSnapshot ? 'WRITE SNAPSHOT' : 'DRIFT CHECK'}`);
  lines.push('');
  lines.push(
    `WCG Health: ${report.wcgHealth.passed ? 'PASS' : 'FAIL'} | HTTP ${report.wcgHealth.httpStatus ?? 'ERR'} | folders=${report.wcgHealth.foldersCount} services=${report.wcgHealth.servicesCount} | ${report.wcgHealth.latencyMs}ms`,
  );
  if (report.wcgHealth.errors.length > 0) {
    lines.push(`  Errors: ${report.wcgHealth.errors.join('; ')}`);
  }

  lines.push('');
  lines.push(
    `CoCT AGOL Catalog Discovery (${report.coctCatalogDiscovery.datasetsPassed}/${report.coctCatalogDiscovery.datasetsTotal} passed | HTTP ${report.coctCatalogDiscovery.httpStatus ?? 'ERR'} | services=${report.coctCatalogDiscovery.servicesCount} | ${report.coctCatalogDiscovery.latencyMs}ms):`,
  );
  if (report.coctCatalogDiscovery.errors.length > 0) {
    lines.push(`  Errors: ${report.coctCatalogDiscovery.errors.join('; ')}`);
  }
  for (const ds of report.coctCatalogDiscovery.datasets) {
    const status = ds.passed ? 'PASS' : 'FAIL';
    lines.push(
      `  [${status}] ${ds.key.padEnd(22)} -> ${ds.resolvedServiceName ?? 'n/a'} (matchesRoot=${ds.matchesExpectedRoot})`,
    );
    if (ds.errors.length > 0) {
      lines.push(`         Errors: ${ds.errors.join('; ')}`);
    }
  }

  lines.push('');
  lines.push(
    `CoCT Hub Items (${report.summary.hubItemsPassed}/${report.summary.hubItemsTotal} passed):`,
  );
  for (const item of report.hubItems) {
    const status = item.skipped ? 'SKIP' : item.passed ? 'PASS' : 'FAIL';
    const detail = item.skipped
      ? 'itemId=null (static fallback)'
      : `id=${item.itemId} | HTTP ${item.httpStatus ?? 'ERR'} | url="${item.resolvedServiceUrl ?? 'n/a'}" (${item.latencyMs}ms)`;
    lines.push(`  [${status}] ${item.key.padEnd(22)} | ${detail}`);
    if (item.errors.length > 0) {
      lines.push(`         Errors: ${item.errors.join('; ')}`);
    }
  }

  lines.push('');
  lines.push(
    `Curated Datasets (${report.summary.datasetsPassed}/${report.summary.datasetsTotal} passed, missingKeyFields=${report.summary.missingKeyFieldsTotal}):`,
  );
  for (const ds of report.datasets) {
    const status = ds.passed ? 'PASS' : 'FAIL';
    lines.push(
      `  [${status}] ${ds.id.padEnd(26)} | meta=${String(ds.metaHttpStatus ?? 'ERR').padEnd(3)} query=${String(ds.queryHttpStatus ?? 'ERR').padEnd(3)} | geom=${ds.declaredGeometryType}/${ds.actualGeometryType} | fields=${ds.upstreamFields.length} missingKeys=${ds.missingKeyFields.length} (${ds.latencyMs}ms)`,
    );
    if (ds.errors.length > 0) {
      lines.push(`         Errors: ${ds.errors.join('; ')}`);
    }
  }

  lines.push('');
  lines.push(
    `WCG MapServer Sources (${report.summary.wcgMapServersPassed}/${report.summary.wcgMapServersTotal} passed):`,
  );
  for (const src of report.wcgMapServers) {
    const status = src.passed ? 'PASS' : 'FAIL';
    lines.push(
      `  [${status}] ${src.sourceId.padEnd(26)} | HTTP ${src.httpStatus ?? 'ERR'} | requested=[${src.requestedLayerIds.join(',')}] available=[${src.availableLayerIds.join(',')}] (${src.latencyMs}ms)`,
    );
    if (src.errors.length > 0) {
      lines.push(`         Errors: ${src.errors.join('; ')}`);
    }
  }

  lines.push('');
  lines.push(
    `COCT_ODP_LAYERS & mapLayerRegistry (${report.summary.coctOdpLayersPassed}/${report.summary.coctOdpLayersTotal} passed, geometryMismatches=${report.summary.geometryMismatchesTotal}):`,
  );
  for (const odp of report.coctOdpLayers) {
    const status = odp.passed ? 'PASS' : 'FAIL';
    lines.push(
      `  [${status}] ${odp.key.padEnd(24)} | HTTP ${odp.httpStatus ?? 'ERR'} | geom=${odp.actualGeometryType.padEnd(10)} | registryLayers=${odp.registryMatches.length} (${odp.latencyMs}ms)`,
    );
    if (odp.errors.length > 0) {
      lines.push(`         Errors: ${odp.errors.join('; ')}`);
    }
  }

  lines.push('');
  lines.push(
    `Connector Field Projections (${report.summary.connectorProjectionsPassed}/${report.summary.connectorProjectionsTotal} passed):`,
  );
  for (const proj of report.connectorProjections) {
    const status = proj.passed ? 'PASS' : 'FAIL';
    lines.push(
      `  [${status}] ${proj.constantName.padEnd(32)} | meta=${String(proj.metaHttpStatus ?? 'ERR').padEnd(3)} | fields=${proj.requestedFields.length} | missing=${proj.missingFields.length} (${proj.latencyMs}ms)`,
    );
    if (proj.errors.length > 0) {
      lines.push(`         Errors: ${proj.errors.join('; ')}`);
    }
  }

  lines.push('');
  lines.push(
    `Landing Story Chapters (${report.summary.storyChaptersPassed}/${report.summary.storyChaptersTotal} passed):`,
  );
  for (const ch of report.storyChapters) {
    const status = ch.passed ? 'PASS' : 'FAIL';
    lines.push(
      `  [${status}] ${ch.chapterId.padEnd(18)} -> ${ch.datasetId.padEnd(26)} (resolved=${ch.resolved}, spatial=${ch.isSpatial}, probe=${ch.datasetProbePassed})`,
    );
    if (ch.errors.length > 0) {
      lines.push(`         Errors: ${ch.errors.join('; ')}`);
    }
  }

  if (!writeSnapshot) {
    lines.push('');
    lines.push(`Snapshot Diffs (${report.summary.snapshotDiffCount}):`);
    if (report.snapshotDiffs.length === 0) {
      lines.push('  None — live upstream schemas match committed snapshot.');
    } else {
      for (const diff of report.snapshotDiffs) {
        lines.push(`  [DRIFT] ${diff.section}.${diff.id} (${diff.kind}): ${diff.details}`);
      }
    }
  } else if (report.summary.codeChecksPassed) {
    lines.push('');
    lines.push(`Wrote deterministic snapshot to ${report.snapshotPath}`);
  } else {
    lines.push('');
    lines.push('Skipped writing snapshot because live code-contract checks failed.');
  }

  lines.push('');
  lines.push(`OVERALL: ${report.summary.allPassed ? 'PASS' : 'FAIL'}`);
  return lines.join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const jsonOutput = args.includes('--json');
  const writeSnapshot = args.includes('--write-snapshot');
  const timeoutArg = args.find((a) => a.startsWith('--timeout='));
  const timeoutMs = timeoutArg ? Number(timeoutArg.split('=')[1]) || 20000 : 20000;
  const reportArg = args.find((a) => a.startsWith('--report='));
  const reportPath = reportArg ? resolve(process.cwd(), reportArg.slice('--report='.length)) : null;

  const { report } = await runVerification({ timeoutMs, writeSnapshot });

  if (reportPath) {
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatTextReport(report, writeSnapshot));
  }

  if (!report.summary.allPassed) {
    process.exitCode = 1;
  }
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('verify-open-data-catalog.ts');

if (isMainModule) {
  void main();
}
