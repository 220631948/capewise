/**
 * ============================================================
 * FILE: scripts/verify-open-data-catalog.ts
 * PURPOSE:
 *   Standalone live drift-verification script for CapeWise's curated
 *   Open Data catalog, WesternCapeProvider health endpoint, and landing
 *   page STORY_CHAPTERS deep links.
 *
 * RESPONSIBILITIES:
 *   - Probe all CURATED_OPEN_DATASETS metadata (?f=json) and query
 *     (?f=geojson&resultRecordCount=1) endpoints against live upstream servers
 *   - Validate HTTP 200 status, non-error ArcGIS JSON, expected geometryType
 *     contract (point/line/polygon/table), non-empty responses, and EPSG:4326
 *     spatial sanity (no Null-Island [0,0])
 *   - Probe WesternCapeProvider health URL (WCG_SERVICES.healthProbeUrl)
 *   - Probe non-null COCT_HUB_ITEM_IDS against ArcGIS Online item metadata
 *   - Probe CoCT AGOL services catalog (COCT_AGOL_SERVICES_CATALOG_URL) and
 *     verify all 5 date-stamped dataset matchers resolve expected FeatureServer roots
 *   - Verify every STORY_CHAPTERS deep link resolves to a passing spatial
 *     dataset in CURATED_OPEN_DATASETS
 *   - Validate every registered connector `outFields` projection from
 *     `CCT_CONNECTOR_FIELD_PROJECTIONS` against live ArcGIS `?f=json` layer metadata
 *   - Emit a structured summary report (table or --json) and exit non-zero
 *     on any contract violation
 *
 * ARCHITECTURE ROLE:
 *   Manual / scheduled drift-detection CLI (intentionally excluded from
 *   offline PR unit tests so municipal server outages do not break CI).
 *
 * KEY ELEMENTS:
 *   - mapArcGisMetadataToGeometryType()
 *   - probeCuratedDataset()
 *   - validateConnectorFieldsAgainstMetadata()
 *   - probeConnectorFieldProjection()
 *   - probeWcgHealth()
 *   - probeCoctHubItems()
 *   - probeCoctCatalogDiscovery()
 *   - verifyStoryChapters()
 *   - runVerification()
 *
 * DEPENDENCIES:
 *   - ../src/services/openDataCatalogService (CURATED_OPEN_DATASETS)
 *   - ../src/source_connectors/cctOpenDataClient (CCT_CONNECTOR_FIELD_PROJECTIONS)
 *   - ../src/registry/gisEndpoints (COCT_HUB_ITEM_IDS, WCG_SERVICES, COCT_AGOL_SERVICES_CATALOG_URL, COCT_AGOL_CATALOG_MATCHERS, COCT_AGOL_SERVICES, selectCoctCatalogServices)
 *   - ../src/components/landing/SpatialStorySection (STORY_CHAPTERS)
 *   - ../src/types/openData (OpenDatasetGeometryType, OpenDatasetItem)
 *
 * DATA FLOW:
 *   Input:  Live ArcGIS REST endpoints + CLI flags (--json, --timeout=<ms>)
 *   Output: Structured pass/fail report on stdout; exit code 0 iff all checks pass
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Wired into `package.json` as `smoke:open-data` and scheduled
 *     daily via `.github/workflows/open-data-drift-check.yml`.
 *   - 2026-12-31: Added live CoCT AGOL catalog discovery probe (`probeCoctCatalogDiscovery`)
 *     validating all 5 date-stamped dataset matchers in text and `--json` reports.
 *   - 2026-12-30: Extended to audit every registered connector `outFields`
 *     projection in `CCT_CONNECTOR_FIELD_PROJECTIONS` against live ArcGIS
 *     layer metadata (`?f=json`) and fail when any projected field is missing.
 *   - 2026-12-29: Created to detect upstream GIS URL, title, and geometry-type
 *     drift across all 16 curated datasets, WCG health, and 6 story chapters.
 *   - 2026-12-31: Added probeCoctHubItems() to verify non-null COCT_HUB_ITEM_IDS
 *     resolve to valid services6.arcgis.com URLs without json.error.
 *
 * AI AGENT NOTES:
 *   - Run manually via `npm run smoke:open-data` (supports `-- --json` and
 *     `-- --timeout=<ms>`)
 *   - Do NOT rename to `*.test.ts` — live network probes must stay out of
 *     blocking offline PR unit test suites.
 * ============================================================
 */

import { CURATED_OPEN_DATASETS } from '../src/services/openDataCatalogService';
import {
  CCT_CONNECTOR_FIELD_PROJECTIONS,
  type ConnectorFieldProjectionSpec,
} from '../src/source_connectors/cctOpenDataClient';
import {
  COCT_AGOL_CATALOG_MATCHERS,
  COCT_AGOL_ORG_BASE,
  COCT_AGOL_SERVICES,
  COCT_AGOL_SERVICES_CATALOG_URL,
  COCT_HUB_ITEM_IDS,
  WCG_SERVICES,
  selectCoctCatalogServices,
  type CoctCatalogDatasetKey,
  type CoctCatalogServiceEntry,
} from '../src/registry/gisEndpoints';
import { STORY_CHAPTERS } from '../src/components/landing/SpatialStorySection';
import type { OpenDatasetGeometryType, OpenDatasetItem } from '../src/types/openData';

export interface DatasetProbeResult {
  id: string;
  declaredTitle: string;
  actualTitle: string | null;
  url: string;
  metaHttpStatus: number | null;
  queryHttpStatus: number | null;
  declaredGeometryType: OpenDatasetGeometryType;
  actualGeometryType: OpenDatasetGeometryType | 'unknown';
  featureCount: number;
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
  summary: {
    datasetsTotal: number;
    datasetsPassed: number;
    connectorProjectionsTotal: number;
    connectorProjectionsPassed: number;
    wcgHealthPassed: boolean;
    hubItemsTotal: number;
    hubItemsPassed: number;
    coctCatalogDiscoveryPassed: boolean;
    coctCatalogDatasetsTotal: number;
    coctCatalogDatasetsPassed: number;
    storyChaptersTotal: number;
    storyChaptersPassed: number;
    allPassed: boolean;
  };
  wcgHealth: WcgHealthProbeResult;
  hubItems: CoctHubItemProbeResult[];
  coctCatalogDiscovery: CoctCatalogDiscoveryProbeResult;
  datasets: DatasetProbeResult[];
  connectorProjections: ConnectorProjectionProbeResult[];
  storyChapters: StoryChapterCheckResult[];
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

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
): Promise<{ status: number; ok: boolean; body: unknown }> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: 'application/json' },
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, ok: res.ok, body };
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
        error?: { code?: number; message?: string };
      };
      if (meta.error) {
        errors.push(`Metadata ArcGIS error ${meta.error.code ?? ''}: ${meta.error.message ?? 'unknown'}`);
      } else {
        actualTitle = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : null;
        if (!actualTitle) {
          errors.push('Metadata response missing layer name/title');
        }
        actualGeometryType = mapArcGisMetadataToGeometryType(meta);
        if (actualGeometryType !== dataset.geometryType) {
          errors.push(
            `Geometry mismatch: declared "${dataset.geometryType}", upstream reported "${actualGeometryType}" (type=${meta.type ?? 'n/a'}, geometryType=${meta.geometryType ?? 'null'})`,
          );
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
    featureCount,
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

  return STORY_CHAPTERS.map((chapter) => {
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

export async function runVerification(timeoutMs = 20000): Promise<DriftVerificationReport> {
  const metadataCache = new Map<string, Promise<{ status: number | null; ok: boolean; body: unknown }>>();
  const [wcgHealth, hubItems, coctCatalogDiscovery, datasets, connectorProjections] = await Promise.all([
    probeWcgHealth(timeoutMs),
    probeCoctHubItems(timeoutMs),
    probeCoctCatalogDiscovery(timeoutMs),
    Promise.all(CURATED_OPEN_DATASETS.map((ds) => probeCuratedDataset(ds, timeoutMs))),
    Promise.all(
      CCT_CONNECTOR_FIELD_PROJECTIONS.map((spec) =>
        probeConnectorFieldProjection(spec, timeoutMs, metadataCache),
      ),
    ),
  ]);

  const storyChapters = verifyStoryChapters(datasets);
  const datasetsPassed = datasets.filter((d) => d.passed).length;
  const hubItemsPassed = hubItems.filter((h) => h.passed).length;
  const connectorProjectionsPassed = connectorProjections.filter((p) => p.passed).length;
  const storyChaptersPassed = storyChapters.filter((c) => c.passed).length;
  const allPassed =
    wcgHealth.passed &&
    hubItemsPassed === hubItems.length &&
    coctCatalogDiscovery.passed &&
    datasetsPassed === datasets.length &&
    connectorProjectionsPassed === connectorProjections.length &&
    storyChaptersPassed === storyChapters.length;

  return {
    timestamp: new Date().toISOString(),
    summary: {
      datasetsTotal: datasets.length,
      datasetsPassed,
      connectorProjectionsTotal: connectorProjections.length,
      connectorProjectionsPassed,
      wcgHealthPassed: wcgHealth.passed,
      hubItemsTotal: hubItems.length,
      hubItemsPassed,
      coctCatalogDiscoveryPassed: coctCatalogDiscovery.passed,
      coctCatalogDatasetsTotal: coctCatalogDiscovery.datasetsTotal,
      coctCatalogDatasetsPassed: coctCatalogDiscovery.datasetsPassed,
      storyChaptersTotal: storyChapters.length,
      storyChaptersPassed,
      allPassed,
    },
    wcgHealth,
    hubItems,
    coctCatalogDiscovery,
    datasets,
    connectorProjections,
    storyChapters,
  };
}

function formatTextReport(report: DriftVerificationReport): string {
  const lines: string[] = [];
  lines.push(`=== CapeWise Open Data Catalog Drift Verification (${report.timestamp}) ===`);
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
    `Curated Datasets (${report.summary.datasetsPassed}/${report.summary.datasetsTotal} passed):`,
  );
  for (const ds of report.datasets) {
    const status = ds.passed ? 'PASS' : 'FAIL';
    lines.push(
      `  [${status}] ${ds.id.padEnd(26)} | meta=${String(ds.metaHttpStatus ?? 'ERR').padEnd(3)} query=${String(ds.queryHttpStatus ?? 'ERR').padEnd(3)} | geom=${ds.declaredGeometryType}/${ds.actualGeometryType} | rows=${ds.featureCount} | title="${ds.actualTitle ?? 'n/a'}" (${ds.latencyMs}ms)`,
    );
    if (ds.errors.length > 0) {
      lines.push(`         Errors: ${ds.errors.join('; ')}`);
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

  lines.push('');
  lines.push(`OVERALL: ${report.summary.allPassed ? 'PASS' : 'FAIL'}`);
  return lines.join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const jsonOutput = args.includes('--json');
  const timeoutArg = args.find((a) => a.startsWith('--timeout='));
  const timeoutMs = timeoutArg ? Number(timeoutArg.split('=')[1]) || 20000 : 20000;

  const report = await runVerification(timeoutMs);
  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatTextReport(report));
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
