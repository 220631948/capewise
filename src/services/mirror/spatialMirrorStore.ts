/**
 * ============================================================
 * FILE: src/services/mirror/spatialMirrorStore.ts
 * PURPOSE:
 *   Framework-free, browser-safe contract and process registry for
 *   the CapeWise municipal spatial mirror (Building Plan Approvals,
 *   production HPOZ polygons, cadastre parcel boundaries, and
 *   durable tenant-scoped sectional title persistence).
 *
 * RESPONSIBILITIES:
 *   - Define canonical snapshot metadata, freshness evaluation,
 *     and bounding-box/geometry validation in EPSG:4326 [lng, lat]
 *   - Provide process-wide dependency inversion (`getSpatialMirrorBackend` /
 *     `setSpatialMirrorBackend`) so pure domain services and browser
 *     bundles never import Node-only `fs`, `pg`, or `drizzle-orm` modules
 *   - Enforce Null Island [0, 0] rejection and WGS84 coordinate bounds
 *
 * ARCHITECTURE ROLE:
 *   Shared port consumed by `developmentPrecedentService.ts`,
 *   `hpozLiveAdapter.ts`, `PlanningScreeningService.ts`, and
 *   `SectionalTitleStore.ts`. Server/worker entrypoints register
 *   `DurableSpatialMirrorDb` into this registry at startup.
 *
 * KEY ELEMENTS:
 *   - SpatialMirrorBackend, SectionalTitlePersistenceAdapter
 *   - MirrorSnapshotMeta, MirrorFreshnessStatus
 *   - evaluateSnapshotFreshness(), computeGeometryBbox()
 *   - getSpatialMirrorBackend(), setSpatialMirrorBackend()
 *
 * DEPENDENCIES:
 *   - geojson (Polygon, MultiPolygon, Position)
 *   - @/types/developmentPrecedent
 *   - @/types/sectionalTitle
 *
 * DATA FLOW:
 *   Input:  queries from screening services and writes from sync worker
 *   Output: typed mirror snapshots, rows, polygons, and freshness status
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for scheduled municipal spatial mirror.
 *
 * AI AGENT NOTES:
 *   - Keep this module 100% free of Node.js built-ins and DB drivers so
 *     Vite browser builds and `src/agent-core/` can import it safely.
 * ============================================================
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import type { DevelopmentPrecedentRecord } from '@/types/developmentPrecedent';
import type { SectionalSchemeRecord, SectionalUnitRecord } from '@/types/sectionalTitle';

export type MirrorDatasetKey =
  | 'building_plan_approvals'
  | 'hpoz_polygons'
  | 'cadastre_parcels';

export type MirrorSnapshotStatus = 'staging' | 'active' | 'failed' | 'superseded';

export type MirrorFreshnessStatus = 'fresh' | 'stale' | 'missing';

/** Default freshness window: 24 hours. Snapshots older than this are flagged stale. */
export const DEFAULT_MIRROR_FRESHNESS_THRESHOLD_MS = 24 * 60 * 60 * 1000;

export interface MirrorSnapshotMeta {
  id: string;
  datasetKey: MirrorDatasetKey;
  status: MirrorSnapshotStatus;
  isActive: boolean;
  rowCount: number;
  pageCount: number;
  sourceHost: string;
  sourceUrl: string;
  startedAt: string;
  completedAt: string | null;
  syncedAt: string | null;
  errorMessage: string | null;
}

export interface MirrorFreshnessEvaluation {
  freshnessStatus: MirrorFreshnessStatus;
  isStale: boolean;
  syncedAt: string | null;
  ageMs: number | null;
  snapshotId: string | null;
  sourceHost: string | null;
  rowCount: number;
}

export interface BoundingBox4326 {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface MirroredBuildingPlanRow extends DevelopmentPrecedentRecord {
  erfNumber: string;
  suburb: string;
  normalizedSuburb: string;
}

export interface MirroredHpozPolygon {
  zoneId: string;
  zoneName: string;
  grading: string;
  proclamationGazette: string;
  protectionTier: 'National' | 'Provincial' | 'Local';
  regulatoryNotice: string;
  managementLevel: string | null;
  statementOfSignificance: string | null;
  specialProvisions: string | null;
  planNumber: string | null;
  fileNumber: string | null;
  bbox: BoundingBox4326;
  geometry: Polygon | MultiPolygon;
}

export interface MirroredCadastreParcel {
  prclKey: string;
  sg26: string | null;
  sg21: string | null;
  erfNumber: string;
  suburb: string;
  normalizedSuburb: string;
  bbox: BoundingBox4326;
  geometry: Polygon | MultiPolygon;
}

export interface BuildingPlanMirrorQueryResult {
  snapshot: MirrorSnapshotMeta | null;
  freshness: MirrorFreshnessEvaluation;
  records: MirroredBuildingPlanRow[];
}

export interface HpozMirrorQueryResult {
  snapshot: MirrorSnapshotMeta | null;
  freshness: MirrorFreshnessEvaluation;
  polygons: MirroredHpozPolygon[];
}

export interface CadastrePointQueryResult {
  snapshot: MirrorSnapshotMeta | null;
  freshness: MirrorFreshnessEvaluation;
  parcels: MirroredCadastreParcel[];
}

export interface SpatialMirrorBackend {
  getActiveSnapshot(datasetKey: MirrorDatasetKey): MirrorSnapshotMeta | null;
  listSnapshots(datasetKey?: MirrorDatasetKey): MirrorSnapshotMeta[];

  beginSnapshot(params: {
    id: string;
    datasetKey: MirrorDatasetKey;
    sourceHost: string;
    sourceUrl: string;
    startedAt: string;
  }): MirrorSnapshotMeta;

  stageBuildingPlanRows(snapshotId: string, rows: MirroredBuildingPlanRow[]): void;
  stageHpozPolygons(snapshotId: string, polygons: MirroredHpozPolygon[]): void;
  stageCadastreParcels(snapshotId: string, parcels: MirroredCadastreParcel[]): void;

  commitSnapshot(params: {
    snapshotId: string;
    pageCount: number;
    syncedAt: string;
  }): MirrorSnapshotMeta;

  failSnapshot(params: {
    snapshotId: string;
    pageCount: number;
    errorMessage: string;
    failedAt: string;
  }): MirrorSnapshotMeta;

  queryBuildingPlans(
    erfNumber: string,
    normalizedSuburb: string,
    options?: { now?: Date; freshnessThresholdMs?: number },
  ): BuildingPlanMirrorQueryResult;

  queryHpozPolygons(options?: {
    now?: Date;
    freshnessThresholdMs?: number;
    point?: [number, number];
    bufferDegrees?: number;
  }): HpozMirrorQueryResult;

  findCadastreParcelsContainingPoint(
    lng: number,
    lat: number,
    options?: { now?: Date; freshnessThresholdMs?: number },
  ): CadastrePointQueryResult;
}

export interface SectionalTitlePersistenceAdapter {
  loadAll(): {
    schemes: SectionalSchemeRecord[];
    sectionsBySchemeId: Record<string, SectionalUnitRecord[]>;
    idempotencyKeys: Record<string, string>;
  };
  saveScheme(scheme: SectionalSchemeRecord, idempotencyKey?: string): void;
  saveSections(schemeId: string, sections: SectionalUnitRecord[]): void;
  deleteScheme(schemeId: string): void;
  clearAll(): void;
}

/**
 * Evaluate snapshot freshness against a threshold.
 * Missing snapshots are `'missing'` (isStale: true so callers fail closed).
 */
export function evaluateSnapshotFreshness(
  snapshot: MirrorSnapshotMeta | null,
  now: Date = new Date(),
  freshnessThresholdMs: number = DEFAULT_MIRROR_FRESHNESS_THRESHOLD_MS,
): MirrorFreshnessEvaluation {
  if (!snapshot || !snapshot.isActive || !snapshot.syncedAt || snapshot.rowCount <= 0) {
    return {
      freshnessStatus: 'missing',
      isStale: true,
      syncedAt: null,
      ageMs: null,
      snapshotId: snapshot?.id ?? null,
      sourceHost: snapshot?.sourceHost ?? null,
      rowCount: snapshot?.rowCount ?? 0,
    };
  }

  const syncedMs = Date.parse(snapshot.syncedAt);
  if (!Number.isFinite(syncedMs)) {
    return {
      freshnessStatus: 'stale',
      isStale: true,
      syncedAt: snapshot.syncedAt,
      ageMs: null,
      snapshotId: snapshot.id,
      sourceHost: snapshot.sourceHost,
      rowCount: snapshot.rowCount,
    };
  }

  const ageMs = Math.max(0, now.getTime() - syncedMs);
  const isStale = ageMs > freshnessThresholdMs;

  return {
    freshnessStatus: isStale ? 'stale' : 'fresh',
    isStale,
    syncedAt: snapshot.syncedAt,
    ageMs,
    snapshotId: snapshot.id,
    sourceHost: snapshot.sourceHost,
    rowCount: snapshot.rowCount,
  };
}

function isValidCoordinate4326(pt: Position): boolean {
  if (!Array.isArray(pt) || pt.length < 2) return false;
  const lng = Number(pt[0]);
  const lat = Number(pt[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  if (Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4) return false;
  return true;
}

/**
 * Compute EPSG:4326 bounding box for a Polygon or MultiPolygon while validating
 * WGS84 bounds and rejecting Null Island [0, 0] vertices.
 */
export function computeGeometryBbox(geometry: Polygon | MultiPolygon): BoundingBox4326 | null {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  const visitRing = (ring: Position[]): boolean => {
    if (!Array.isArray(ring) || ring.length < 4) return false;
    for (const pt of ring) {
      if (!isValidCoordinate4326(pt)) return false;
      const lng = Number(pt[0]);
      const lat = Number(pt[1]);
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    return true;
  };

  if (geometry.type === 'Polygon') {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) return null;
    for (const ring of geometry.coordinates) {
      if (!visitRing(ring)) return null;
    }
  } else if (geometry.type === 'MultiPolygon') {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) return null;
    for (const poly of geometry.coordinates) {
      if (!Array.isArray(poly) || poly.length === 0) return null;
      for (const ring of poly) {
        if (!visitRing(ring)) return null;
      }
    }
  } else {
    return null;
  }

  if (!Number.isFinite(minLng) || !Number.isFinite(minLat)) return null;
  return { minLng, minLat, maxLng, maxLat };
}

let activeMirrorBackend: SpatialMirrorBackend | null = null;

export function getSpatialMirrorBackend(): SpatialMirrorBackend | null {
  return activeMirrorBackend;
}

export function setSpatialMirrorBackend(backend: SpatialMirrorBackend | null): void {
  activeMirrorBackend = backend;
}
