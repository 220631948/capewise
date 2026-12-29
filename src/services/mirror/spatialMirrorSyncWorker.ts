/**
 * ============================================================
 * FILE: src/services/mirror/spatialMirrorSyncWorker.ts
 * PURPOSE:
 *   Scheduled ingestion worker that paginates production City of
 *   Cape Town ArcGIS FeatureServer layers (Building Plan Approvals,
 *   HPOZ polygons, and Cadastre parcel boundaries) into the durable
 *   spatial mirror with atomic snapshot promotion.
 *
 * RESPONSIBILITIES:
 *   - Paginate upstream ArcGIS FeatureServer queries with `resultOffset`
 *     and bounded `resultRecordCount` until `exceededTransferLimit` is false
 *   - Keep every single HTTP response strictly below the 3 MB ceiling
 *   - Retire and reject the QA host `esapqa.capetown.gov.za`
 *   - Validate all geometries in EPSG:4326 `[lng, lat]` with Null Island
 *     rejection before staging
 *   - Log structured sync audit metrics (rowCount, pageCount, sourceHost,
 *     freshnessStatus) before activating a new snapshot
 *   - Never replace an active snapshot if a sync run fails mid-pagination
 *     or produces zero valid features
 *   - Provide an interval scheduler with overlap protection for cron/daemon use
 *
 * ARCHITECTURE ROLE:
 *   Server/worker ingestion pipeline writing to `SpatialMirrorBackend`.
 *
 * KEY ELEMENTS:
 *   - PRODUCTION_BUILDING_PLANS_URL, PRODUCTION_HPOZ_URL, PRODUCTION_CADASTRE_URL
 *   - syncBuildingPlanApprovals(), syncHpozPolygons(), syncCadastreParcels()
 *   - runFullMirrorSync(), startSpatialMirrorScheduler()
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - ./spatialMirrorStore
 *   - ../planning/developmentPrecedentService (normalisers & stage derivation)
 *   - ../planning/hpozLiveAdapter (parseLiveHpozGeoJson)
 *
 * DATA FLOW:
 *   Input:  Paginated City of Cape Town production FeatureServer responses
 *   Output: Atomically promoted mirror snapshots + structured sync audit logs
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for scheduled municipal spatial mirror.
 *
 * AI AGENT NOTES:
 *   - Never default to `esapqa.capetown.gov.za`.
 *   - Never commit a snapshot with zero rows or partial pagination.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import {
  deriveStage,
  normaliseErfNumber,
  normaliseSuburbLabel,
  parseRegisterDate,
} from '../planning/developmentPrecedentService';
import {
  PRODUCTION_HPOZ_FEATURESERVER_URL,
  assertNotRetiredQaHost,
  parseLiveHpozGeoJson,
} from '../planning/hpozLiveAdapter';
import {
  computeGeometryBbox,
  type MirrorDatasetKey,
  type MirrorSnapshotMeta,
  type MirroredBuildingPlanRow,
  type MirroredCadastreParcel,
  type MirroredHpozPolygon,
  type SpatialMirrorBackend,
} from './spatialMirrorStore';

export const PRODUCTION_BUILDING_PLANS_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0/query';

export const PRODUCTION_HPOZ_URL = PRODUCTION_HPOZ_FEATURESERVER_URL;

export const PRODUCTION_CADASTRE_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query';

export const MAX_SYNC_PAGE_BYTES = 2_800_000; // Strict < 3 MB per-page ceiling
export const DEFAULT_BPA_PAGE_SIZE = 500;
export const DEFAULT_HPOZ_PAGE_SIZE = 100;
export const DEFAULT_CADASTRE_PAGE_SIZE = 250;
export const DEFAULT_MAX_PAGES = 2_000;
export const DEFAULT_SYNC_TIMEOUT_MS = 20_000;

export interface MirrorSyncAuditLog {
  snapshotId: string;
  datasetKey: MirrorDatasetKey;
  status: 'active' | 'failed';
  rowCount: number;
  pageCount: number;
  sourceHost: string;
  sourceUrl: string;
  freshnessStatus: 'fresh' | 'unchanged_previous_snapshot';
  syncedAt: string | null;
  errorMessage: string | null;
}

export interface MirrorSyncOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  pageSize?: number;
  maxPages?: number;
  maxPageBytes?: number;
  endpoint?: string;
  logger?: (entry: MirrorSyncAuditLog) => void;
}

export interface MirrorSyncRunResult {
  success: boolean;
  snapshot: MirrorSnapshotMeta;
  audit: MirrorSyncAuditLog;
}

function extractSourceHost(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.toLowerCase();
  } catch {
    return 'unknown';
  }
}

function parseOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

function parseOptionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function hasExceededTransferLimit(payload: Record<string, unknown>): boolean {
  if (payload.exceededTransferLimit === true) return true;
  const props = payload.properties as Record<string, unknown> | undefined;
  if (props && props.exceededTransferLimit === true) return true;
  return false;
}

async function fetchBoundedPage(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  maxPageBytes: number,
): Promise<Record<string, unknown>> {
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: { Accept: 'application/geo+json, application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    throw new Error(`Upstream ArcGIS HTTP ${res.status} for ${url}`);
  }

  const contentLength = Number(res.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxPageBytes) {
    throw new Error(
      `ArcGIS page response (${contentLength} bytes) exceeded ${maxPageBytes} byte page budget`,
    );
  }

  const text = await res.text();
  const byteLength = new TextEncoder().encode(text).byteLength;
  if (byteLength > maxPageBytes) {
    throw new Error(
      `ArcGIS page response (${byteLength} bytes) exceeded ${maxPageBytes} byte page budget`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Upstream ArcGIS returned non-JSON page payload');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Upstream ArcGIS returned invalid JSON object');
  }

  const record = parsed as Record<string, unknown>;
  if (record.error) {
    throw new Error(`ArcGIS error payload: ${JSON.stringify(record.error)}`);
  }

  return record;
}

function defaultAuditLogger(entry: MirrorSyncAuditLog): void {
  console.info('[SPATIAL-MIRROR-SYNC]', JSON.stringify(entry));
}

function mapArcGisBuildingPlanFeature(feature: {
  attributes?: Record<string, unknown>;
}): MirroredBuildingPlanRow | null {
  const attrs = feature.attributes ?? {};
  const caseId = parseOptionalString(attrs.Case_ID);
  const erfNumber = normaliseErfNumber(attrs.ERF_Number as string | number | null | undefined);
  const suburb = parseOptionalString(attrs.Suburb);
  if (!caseId || !erfNumber || !suburb) return null;

  const submissionDate = parseRegisterDate(attrs.Submission_Date);
  const approvalDate = parseRegisterDate(attrs.Approval_Date);
  const commencementDate = parseRegisterDate(attrs.Commencement_Date);
  const completionDate = parseRegisterDate(attrs.Completion_Date);

  return {
    caseId,
    erfNumber,
    suburb,
    normalizedSuburb: normaliseSuburbLabel(suburb),
    caseType: parseOptionalString(attrs.Case_Type),
    typeOfWorkDescription: parseOptionalString(attrs.Type_of_Work_Description),
    submissionDate,
    approvalDate,
    commencementDate,
    completionDate,
    areaOfNewWorkM2: parseOptionalNumber(attrs.Area_of_New_Work),
    numberOfUnits: parseOptionalNumber(attrs.Number_of_Units),
    buildingWorkValueZar: parseOptionalNumber(attrs.Building_Work_Value),
    financialYear: parseOptionalString(attrs.Financial_Year),
    districtOffice: parseOptionalString(attrs.District_Office__),
    stage: deriveStage({ submissionDate, approvalDate, commencementDate, completionDate }),
  };
}

/**
 * Paginate the production City of Cape Town Building Plan Approvals FeatureServer
 * using `resultOffset` until `exceededTransferLimit` is false.
 */
export async function syncBuildingPlanApprovals(
  backend: SpatialMirrorBackend,
  options: MirrorSyncOptions = {},
): Promise<MirrorSyncRunResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
  const pageSize = options.pageSize ?? DEFAULT_BPA_PAGE_SIZE;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const maxPageBytes = options.maxPageBytes ?? MAX_SYNC_PAGE_BYTES;
  const endpoint =
    options.endpoint ??
    process.env.COCT_BUILDING_PLANS_FEATURESERVER_URL?.trim() ??
    PRODUCTION_BUILDING_PLANS_URL;
  const log = options.logger ?? defaultAuditLogger;

  assertNotRetiredQaHost(endpoint);

  const sourceHost = extractSourceHost(endpoint);
  const snapshotId = `bpa-${randomUUID()}`;
  const startedAt = now().toISOString();

  backend.beginSnapshot({
    id: snapshotId,
    datasetKey: 'building_plan_approvals',
    sourceHost,
    sourceUrl: endpoint,
    startedAt,
  });

  let pageCount = 0;
  let offset = 0;

  try {
    let keepPaging = true;
    while (keepPaging) {
      if (pageCount >= maxPages) {
        throw new Error(`Pagination exceeded maxPages safety cap (${maxPages})`);
      }

      const params = new URLSearchParams({
        where: '1=1',
        outFields: [
          'Case_ID',
          'ERF_Number',
          'Suburb',
          'Case_Type',
          'Type_of_Work_Description',
          'Submission_Date',
          'Approval_Date',
          'Commencement_Date',
          'Completion_Date',
          'Area_of_New_Work',
          'Number_of_Units',
          'Building_Work_Value',
          'Financial_Year',
          'District_Office__',
        ].join(','),
        orderByFields: 'OBJECTID ASC',
        resultOffset: String(offset),
        resultRecordCount: String(pageSize),
        returnGeometry: 'false',
        f: 'json',
      });

      const payload = await fetchBoundedPage(
        `${endpoint}?${params.toString()}`,
        fetchImpl,
        timeoutMs,
        maxPageBytes,
      );
      pageCount += 1;

      const rawFeatures = Array.isArray(payload.features)
        ? (payload.features as Array<{ attributes?: Record<string, unknown> }>)
        : [];
      const exceeded = hasExceededTransferLimit(payload);

      if (rawFeatures.length === 0 && exceeded) {
        throw new Error(
          `Pagination stalled at resultOffset=${offset}: exceededTransferLimit=true with 0 features`,
        );
      }

      const mapped = rawFeatures
        .map(mapArcGisBuildingPlanFeature)
        .filter((row): row is MirroredBuildingPlanRow => row !== null);

      if (mapped.length > 0) {
        backend.stageBuildingPlanRows(snapshotId, mapped);
      }

      offset += rawFeatures.length;
      keepPaging = exceeded && rawFeatures.length > 0;
    }

    const syncedAt = now().toISOString();
    const committed = backend.commitSnapshot({ snapshotId, pageCount, syncedAt });
    const audit: MirrorSyncAuditLog = {
      snapshotId: committed.id,
      datasetKey: 'building_plan_approvals',
      status: 'active',
      rowCount: committed.rowCount,
      pageCount: committed.pageCount,
      sourceHost: committed.sourceHost,
      sourceUrl: committed.sourceUrl,
      freshnessStatus: 'fresh',
      syncedAt: committed.syncedAt,
      errorMessage: null,
    };
    log(audit);
    return { success: true, snapshot: committed, audit };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const failedAt = now().toISOString();
    const existing = backend.listSnapshots('building_plan_approvals').find((s) => s.id === snapshotId);
    const failed =
      existing && existing.status === 'failed'
        ? existing
        : backend.failSnapshot({ snapshotId, pageCount, errorMessage, failedAt });
    const audit: MirrorSyncAuditLog = {
      snapshotId: failed.id,
      datasetKey: 'building_plan_approvals',
      status: 'failed',
      rowCount: failed.rowCount,
      pageCount: failed.pageCount,
      sourceHost: failed.sourceHost,
      sourceUrl: failed.sourceUrl,
      freshnessStatus: 'unchanged_previous_snapshot',
      syncedAt: null,
      errorMessage: failed.errorMessage,
    };
    log(audit);
    return { success: false, snapshot: failed, audit };
  }
}

/**
 * Paginate the production City of Cape Town HPOZ FeatureServer (ODP_SPLIT_3/3)
 * using `resultOffset` until `exceededTransferLimit` is false.
 */
export async function syncHpozPolygons(
  backend: SpatialMirrorBackend,
  options: MirrorSyncOptions = {},
): Promise<MirrorSyncRunResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
  const pageSize = options.pageSize ?? DEFAULT_HPOZ_PAGE_SIZE;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const maxPageBytes = options.maxPageBytes ?? MAX_SYNC_PAGE_BYTES;
  const endpoint =
    options.endpoint ??
    process.env.COCT_HPOZ_FEATURESERVER_URL?.trim() ??
    PRODUCTION_HPOZ_URL;
  const log = options.logger ?? defaultAuditLogger;

  assertNotRetiredQaHost(endpoint);

  const sourceHost = extractSourceHost(endpoint);
  const snapshotId = `hpoz-${randomUUID()}`;
  const startedAt = now().toISOString();

  backend.beginSnapshot({
    id: snapshotId,
    datasetKey: 'hpoz_polygons',
    sourceHost,
    sourceUrl: endpoint,
    startedAt,
  });

  let pageCount = 0;
  let offset = 0;

  try {
    let keepPaging = true;
    while (keepPaging) {
      if (pageCount >= maxPages) {
        throw new Error(`Pagination exceeded maxPages safety cap (${maxPages})`);
      }

      const params = new URLSearchParams({
        where: '1=1',
        outFields:
          'OBJECTID,CNSR_AREA,GZT_NMBR,GZT_DATE,STTS,STMT_SGNF,HPO,GRD,ML,PLAN_NMBR,FILE_NMBR,SPCL_PRVS',
        orderByFields: 'OBJECTID ASC',
        returnGeometry: 'true',
        outSR: '4326',
        geometryPrecision: '6',
        resultOffset: String(offset),
        resultRecordCount: String(pageSize),
        f: 'geojson',
      });

      const payload = await fetchBoundedPage(
        `${endpoint}?${params.toString()}`,
        fetchImpl,
        timeoutMs,
        maxPageBytes,
      );
      pageCount += 1;

      const rawFeatures = Array.isArray(payload.features) ? payload.features : [];
      const exceeded = hasExceededTransferLimit(payload);

      if (rawFeatures.length === 0 && exceeded) {
        throw new Error(
          `HPOZ pagination stalled at resultOffset=${offset}: exceededTransferLimit=true with 0 features`,
        );
      }

      const normalized = parseLiveHpozGeoJson(payload);
      const mirrored: MirroredHpozPolygon[] = [];
      for (const feat of normalized) {
        const bbox = computeGeometryBbox(feat.geometry);
        if (!bbox) continue;
        mirrored.push({
          ...feat.properties,
          bbox,
          geometry: feat.geometry,
        });
      }

      if (mirrored.length > 0) {
        backend.stageHpozPolygons(snapshotId, mirrored);
      }

      offset += rawFeatures.length;
      keepPaging = exceeded && rawFeatures.length > 0;
    }

    const syncedAt = now().toISOString();
    const committed = backend.commitSnapshot({ snapshotId, pageCount, syncedAt });
    const audit: MirrorSyncAuditLog = {
      snapshotId: committed.id,
      datasetKey: 'hpoz_polygons',
      status: 'active',
      rowCount: committed.rowCount,
      pageCount: committed.pageCount,
      sourceHost: committed.sourceHost,
      sourceUrl: committed.sourceUrl,
      freshnessStatus: 'fresh',
      syncedAt: committed.syncedAt,
      errorMessage: null,
    };
    log(audit);
    return { success: true, snapshot: committed, audit };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const failedAt = now().toISOString();
    const existing = backend.listSnapshots('hpoz_polygons').find((s) => s.id === snapshotId);
    const failed =
      existing && existing.status === 'failed'
        ? existing
        : backend.failSnapshot({ snapshotId, pageCount, errorMessage, failedAt });
    const audit: MirrorSyncAuditLog = {
      snapshotId: failed.id,
      datasetKey: 'hpoz_polygons',
      status: 'failed',
      rowCount: failed.rowCount,
      pageCount: failed.pageCount,
      sourceHost: failed.sourceHost,
      sourceUrl: failed.sourceUrl,
      freshnessStatus: 'unchanged_previous_snapshot',
      syncedAt: null,
      errorMessage: failed.errorMessage,
    };
    log(audit);
    return { success: false, snapshot: failed, audit };
  }
}

function parseCadastreGeoJsonPage(payload: Record<string, unknown>): MirroredCadastreParcel[] {
  const fc = payload as unknown as FeatureCollection;
  if (!Array.isArray(fc.features)) {
    throw new Error('Cadastre GeoJSON payload missing features array');
  }
  const out: MirroredCadastreParcel[] = [];
  for (const feat of fc.features) {
    if (!feat || !feat.geometry) continue;
    if (feat.geometry.type !== 'Polygon' && feat.geometry.type !== 'MultiPolygon') continue;
    const geom = feat.geometry as Polygon | MultiPolygon;
    const bbox = computeGeometryBbox(geom);
    if (!bbox) continue;

    const p = (feat.properties ?? {}) as Record<string, unknown>;
    const prclKey =
      parseOptionalString(p.SL_LAND_PRCL_KEY) ??
      parseOptionalString(p.PRCL_KEY) ??
      parseOptionalString(p.SG26_CODE) ??
      parseOptionalString(p.OBJECTID);
    const erfNumber = normaliseErfNumber(
      (p.PRTY_NMBR ?? p.ERF_NUMBER ?? p.ERF_NO) as string | number | null | undefined,
    );
    const suburb =
      parseOptionalString(p.OFC_SBRB_NAME) ??
      parseOptionalString(p.SUBURB) ??
      'UNKNOWN';

    if (!prclKey || !erfNumber) continue;

    out.push({
      prclKey: prclKey.toUpperCase(),
      sg26: parseOptionalString(p.SG26_CODE ?? p.SG26)?.toUpperCase() ?? null,
      sg21: parseOptionalString(p.SG21_CODE ?? p.SG21)?.toUpperCase() ?? null,
      erfNumber,
      suburb,
      normalizedSuburb: normaliseSuburbLabel(suburb),
      bbox,
      geometry: geom,
    });
  }
  return out;
}

/**
 * Paginate the production City of Cape Town Cadastre Property FeatureServer
 * using `resultOffset` until `exceededTransferLimit` is false.
 */
export async function syncCadastreParcels(
  backend: SpatialMirrorBackend,
  options: MirrorSyncOptions = {},
): Promise<MirrorSyncRunResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
  const pageSize = options.pageSize ?? DEFAULT_CADASTRE_PAGE_SIZE;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const maxPageBytes = options.maxPageBytes ?? MAX_SYNC_PAGE_BYTES;
  const endpoint =
    options.endpoint ??
    process.env.COCT_CADASTRE_FEATURESERVER_URL?.trim() ??
    PRODUCTION_CADASTRE_URL;
  const log = options.logger ?? defaultAuditLogger;

  assertNotRetiredQaHost(endpoint);

  const sourceHost = extractSourceHost(endpoint);
  const snapshotId = `cadastre-${randomUUID()}`;
  const startedAt = now().toISOString();

  backend.beginSnapshot({
    id: snapshotId,
    datasetKey: 'cadastre_parcels',
    sourceHost,
    sourceUrl: endpoint,
    startedAt,
  });

  let pageCount = 0;
  let offset = 0;

  try {
    let keepPaging = true;
    while (keepPaging) {
      if (pageCount >= maxPages) {
        throw new Error(`Pagination exceeded maxPages safety cap (${maxPages})`);
      }

      const params = new URLSearchParams({
        where: '1=1',
        outFields: 'OBJECTID,SL_LAND_PRCL_KEY,PRCL_KEY,SG26_CODE,SG21_CODE,PRTY_NMBR,OFC_SBRB_NAME',
        orderByFields: 'OBJECTID ASC',
        returnGeometry: 'true',
        outSR: '4326',
        geometryPrecision: '6',
        resultOffset: String(offset),
        resultRecordCount: String(pageSize),
        f: 'geojson',
      });

      const payload = await fetchBoundedPage(
        `${endpoint}?${params.toString()}`,
        fetchImpl,
        timeoutMs,
        maxPageBytes,
      );
      pageCount += 1;

      const rawFeatures = Array.isArray(payload.features) ? payload.features : [];
      const exceeded = hasExceededTransferLimit(payload);

      if (rawFeatures.length === 0 && exceeded) {
        throw new Error(
          `Cadastre pagination stalled at resultOffset=${offset}: exceededTransferLimit=true with 0 features`,
        );
      }

      const parcels = parseCadastreGeoJsonPage(payload);
      if (parcels.length > 0) {
        backend.stageCadastreParcels(snapshotId, parcels);
      }

      offset += rawFeatures.length;
      keepPaging = exceeded && rawFeatures.length > 0;
    }

    const syncedAt = now().toISOString();
    const committed = backend.commitSnapshot({ snapshotId, pageCount, syncedAt });
    const audit: MirrorSyncAuditLog = {
      snapshotId: committed.id,
      datasetKey: 'cadastre_parcels',
      status: 'active',
      rowCount: committed.rowCount,
      pageCount: committed.pageCount,
      sourceHost: committed.sourceHost,
      sourceUrl: committed.sourceUrl,
      freshnessStatus: 'fresh',
      syncedAt: committed.syncedAt,
      errorMessage: null,
    };
    log(audit);
    return { success: true, snapshot: committed, audit };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const failedAt = now().toISOString();
    const existing = backend.listSnapshots('cadastre_parcels').find((s) => s.id === snapshotId);
    const failed =
      existing && existing.status === 'failed'
        ? existing
        : backend.failSnapshot({ snapshotId, pageCount, errorMessage, failedAt });
    const audit: MirrorSyncAuditLog = {
      snapshotId: failed.id,
      datasetKey: 'cadastre_parcels',
      status: 'failed',
      rowCount: failed.rowCount,
      pageCount: failed.pageCount,
      sourceHost: failed.sourceHost,
      sourceUrl: failed.sourceUrl,
      freshnessStatus: 'unchanged_previous_snapshot',
      syncedAt: null,
      errorMessage: failed.errorMessage,
    };
    log(audit);
    return { success: false, snapshot: failed, audit };
  }
}

export async function runFullMirrorSync(
  backend: SpatialMirrorBackend,
  options: {
    buildingPlans?: MirrorSyncOptions;
    hpoz?: MirrorSyncOptions;
    cadastre?: MirrorSyncOptions;
    includeCadastre?: boolean;
  } = {},
): Promise<{
  buildingPlans: MirrorSyncRunResult;
  hpoz: MirrorSyncRunResult;
  cadastre?: MirrorSyncRunResult;
}> {
  const buildingPlans = await syncBuildingPlanApprovals(backend, options.buildingPlans);
  const hpoz = await syncHpozPolygons(backend, options.hpoz);
  const cadastre = options.includeCadastre
    ? await syncCadastreParcels(backend, options.cadastre)
    : undefined;
  return { buildingPlans, hpoz, cadastre };
}

export interface SpatialMirrorSchedulerHandle {
  stop(): void;
  triggerNow(): Promise<void>;
}

/**
 * Starts a periodic spatial mirror sync scheduler with overlap protection.
 */
export function startSpatialMirrorScheduler(
  backend: SpatialMirrorBackend,
  params: {
    intervalMs?: number;
    runImmediately?: boolean;
    includeCadastre?: boolean;
    syncOptions?: {
      buildingPlans?: MirrorSyncOptions;
      hpoz?: MirrorSyncOptions;
      cadastre?: MirrorSyncOptions;
    };
  } = {},
): SpatialMirrorSchedulerHandle {
  const intervalMs = params.intervalMs ?? 6 * 60 * 60 * 1000; // Default: every 6 hours
  let running = false;
  let stopped = false;

  const triggerNow = async (): Promise<void> => {
    if (running || stopped) return;
    running = true;
    try {
      await runFullMirrorSync(backend, {
        ...params.syncOptions,
        includeCadastre: params.includeCadastre,
      });
    } finally {
      running = false;
    }
  };

  if (params.runImmediately) {
    void triggerNow();
  }

  const timer = setInterval(() => {
    void triggerNow();
  }, intervalMs);

  // Do not keep Node process alive solely for background sync timer
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    triggerNow,
  };
}
