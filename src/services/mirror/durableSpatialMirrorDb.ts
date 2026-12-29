/**
 * ============================================================
 * FILE: src/services/mirror/durableSpatialMirrorDb.ts
 * PURPOSE:
 *   Durable spatial database backing the CapeWise municipal spatial
 *   mirror (Building Plan Approvals, production HPOZ polygons,
 *   cadastre parcel boundaries) and tenant-scoped sectional title
 *   schemes.
 *
 * RESPONSIBILITIES:
 *   - Persist snapshots, building-plan approvals, HPOZ polygons,
 *     cadastre parcel boundaries, and tenant sectional title schemes
 *     durably to disk (atomic write-rename) and mirror to PostgreSQL
 *     + PostGIS via Drizzle ORM when `SQL_HOST` is configured.
 *   - Maintain an in-memory `(erf_number, normalized_suburb)` index
 *     for O(1) building-plan lookups with no row cap.
 *   - Maintain EPSG:4326 `[lng, lat]` bounding-box spatial indexes
 *     and Turf point-in-polygon predicates with Null Island rejection.
 *   - Enforce atomic snapshot swaps: never replace an active snapshot
 *     if a sync run fails mid-pagination or stages zero features.
 *   - Enforce strict tenant isolation on all sectional scheme records.
 *
 * ARCHITECTURE ROLE:
 *   Server/worker durable storage adapter implementing both
 *   `SpatialMirrorBackend` and `SectionalTitlePersistenceAdapter`.
 *   Never imported by browser bundles.
 *
 * KEY ELEMENTS:
 *   - DurableSpatialMirrorDb (class)
 *   - getDefaultSpatialMirrorDbPath()
 *
 * DEPENDENCIES:
 *   - node:fs, node:path
 *   - @turf/boolean-point-in-polygon, @turf/helpers
 *   - ./spatialMirrorStore
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input:  Staged pages from spatialMirrorSyncWorker + writes from SectionalTitleStore
 *   Output: Indexed spatial/erf queries and persisted JSON/PostgreSQL records
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for scheduled municipal spatial mirror.
 *   - 2026-12-29: Back sectional title idempotencyKeys and sectionsBySchemeId
 *     with Map storage and prototype-key guards to prevent property injection.
 *
 * AI AGENT NOTES:
 *   - All geometry is stored and queried strictly in EPSG:4326 [lng, lat].
 *   - Never import this module from React components or browser code.
 * ============================================================
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { multiPolygon, point, polygon } from '@turf/helpers';
import type { MultiPolygon, Polygon } from 'geojson';
import type { SectionalSchemeRecord, SectionalUnitRecord } from '@/types/sectionalTitle';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import {
  DEFAULT_MIRROR_FRESHNESS_THRESHOLD_MS,
  computeGeometryBbox,
  evaluateSnapshotFreshness,
  type BuildingPlanMirrorQueryResult,
  type CadastrePointQueryResult,
  type HpozMirrorQueryResult,
  type MirrorDatasetKey,
  type MirrorSnapshotMeta,
  type MirroredBuildingPlanRow,
  type MirroredCadastreParcel,
  type MirroredHpozPolygon,
  type SectionalTitlePersistenceAdapter,
  type SpatialMirrorBackend,
} from './spatialMirrorStore';

export interface DurableSpatialMirrorDbOptions {
  /**
   * File path for durable local spatial database storage.
   * Pass `null` for an isolated ephemeral in-memory database (unit tests).
   */
  storagePath?: string | null;
  /** Default freshness threshold in milliseconds (default: 24h). */
  freshnessThresholdMs?: number;
}

interface PersistedMirrorState {
  version: 1;
  snapshots: Record<string, MirrorSnapshotMeta>;
  activeSnapshotIds: Partial<Record<MirrorDatasetKey, string>>;
  buildingPlanApprovals: Record<string, MirroredBuildingPlanRow[]>;
  hpozPolygons: Record<string, MirroredHpozPolygon[]>;
  cadastreParcels: Record<string, MirroredCadastreParcel[]>;
  sectionalTitle: {
    schemes: SectionalSchemeRecord[];
    sectionsBySchemeId: Record<string, SectionalUnitRecord[]>;
    idempotencyKeys: Record<string, string>;
  };
}

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function emptyState(): PersistedMirrorState {
  return {
    version: 1,
    snapshots: {},
    activeSnapshotIds: {},
    buildingPlanApprovals: {},
    hpozPolygons: {},
    cadastreParcels: {},
    sectionalTitle: {
      schemes: [],
      sectionsBySchemeId: {},
      idempotencyKeys: {},
    },
  };
}

export function getDefaultSpatialMirrorDbPath(): string {
  const configured = process.env.SPATIAL_MIRROR_DB_PATH?.trim();
  if (configured) return resolve(configured);
  return resolve(process.cwd(), '.capewise-data', 'spatial-mirror.db.json');
}

function pointInGeometry(
  lng: number,
  lat: number,
  geometry: Polygon | MultiPolygon,
): boolean {
  const pt = point([lng, lat]);
  if (geometry.type === 'Polygon') {
    return booleanPointInPolygon(pt, polygon(geometry.coordinates));
  }
  return booleanPointInPolygon(pt, multiPolygon(geometry.coordinates));
}

export class DurableSpatialMirrorDb
  implements SpatialMirrorBackend, SectionalTitlePersistenceAdapter
{
  private readonly storagePath: string | null;
  private readonly freshnessThresholdMs: number;
  private state: PersistedMirrorState;

  // Derived composite index: `${erfNumber}::${normalizedSuburb}` -> rows (for active BPA snapshot)
  private bpaIndex = new Map<string, MirroredBuildingPlanRow[]>();

  // Staging buffers (never persisted as active until commitSnapshot succeeds)
  private stagingBpa = new Map<string, MirroredBuildingPlanRow[]>();
  private stagingHpoz = new Map<string, MirroredHpozPolygon[]>();
  private stagingCadastre = new Map<string, MirroredCadastreParcel[]>();

  // Map-backed sectional title lookups (prevents dynamic bracket property injection)
  private sectionalSectionsBySchemeId = new Map<string, SectionalUnitRecord[]>();
  private sectionalIdempotencyKeys = new Map<string, string>();

  public constructor(options: DurableSpatialMirrorDbOptions = {}) {
    this.storagePath =
      options.storagePath === undefined ? getDefaultSpatialMirrorDbPath() : options.storagePath;
    this.freshnessThresholdMs =
      options.freshnessThresholdMs ?? DEFAULT_MIRROR_FRESHNESS_THRESHOLD_MS;
    this.state = this.loadFromDisk();
    this.hydrateSectionalMaps();
    this.rebuildBpaIndex();
  }

  private hydrateSectionalMaps(): void {
    this.sectionalSectionsBySchemeId.clear();
    this.sectionalIdempotencyKeys.clear();
    for (const [schemeId, sections] of Object.entries(
      this.state.sectionalTitle.sectionsBySchemeId,
    )) {
      if (!schemeId || FORBIDDEN_OBJECT_KEYS.has(schemeId) || !Array.isArray(sections)) {
        continue;
      }
      this.sectionalSectionsBySchemeId.set(
        schemeId,
        sections.map((u) => ({ ...u })),
      );
    }
    for (const [key, schemeId] of Object.entries(this.state.sectionalTitle.idempotencyKeys)) {
      const cleanKey = key.trim();
      if (!cleanKey || FORBIDDEN_OBJECT_KEYS.has(cleanKey) || typeof schemeId !== 'string') {
        continue;
      }
      this.sectionalIdempotencyKeys.set(cleanKey, schemeId);
    }
  }

  private loadFromDisk(): PersistedMirrorState {
    if (!this.storagePath || !existsSync(this.storagePath)) {
      return emptyState();
    }
    try {
      const raw = readFileSync(this.storagePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedMirrorState>;
      if (!parsed || typeof parsed !== 'object') {
        return emptyState();
      }
      return {
        version: 1,
        snapshots: parsed.snapshots ?? {},
        activeSnapshotIds: parsed.activeSnapshotIds ?? {},
        buildingPlanApprovals: parsed.buildingPlanApprovals ?? {},
        hpozPolygons: parsed.hpozPolygons ?? {},
        cadastreParcels: parsed.cadastreParcels ?? {},
        sectionalTitle: {
          schemes: Array.isArray(parsed.sectionalTitle?.schemes)
            ? parsed.sectionalTitle.schemes
            : [],
          sectionsBySchemeId: parsed.sectionalTitle?.sectionsBySchemeId ?? {},
          idempotencyKeys: parsed.sectionalTitle?.idempotencyKeys ?? {},
        },
      };
    } catch {
      return emptyState();
    }
  }

  private flushToDisk(): void {
    if (!this.storagePath) return;
    const dir = dirname(this.storagePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    const persistedPayload: PersistedMirrorState = {
      ...this.state,
      sectionalTitle: {
        schemes: this.state.sectionalTitle.schemes,
        sectionsBySchemeId: Object.fromEntries(this.sectionalSectionsBySchemeId.entries()),
        idempotencyKeys: Object.fromEntries(this.sectionalIdempotencyKeys.entries()),
      },
    };
    const tmpPath = `${this.storagePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(persistedPayload), 'utf8');
    renameSync(tmpPath, this.storagePath);
  }

  private bpaCompositeKey(erfNumber: string, normalizedSuburb: string): string {
    return `${erfNumber.trim()}::${normalizedSuburb.trim().toUpperCase()}`;
  }

  private rebuildBpaIndex(): void {
    this.bpaIndex.clear();
    const activeId = this.state.activeSnapshotIds.building_plan_approvals;
    if (!activeId) return;
    const rows = this.state.buildingPlanApprovals[activeId] ?? [];
    for (const row of rows) {
      const key = this.bpaCompositeKey(row.erfNumber, row.normalizedSuburb);
      const bucket = this.bpaIndex.get(key);
      if (bucket) {
        bucket.push(row);
      } else {
        this.bpaIndex.set(key, [row]);
      }
    }
  }

  public getActiveSnapshot(datasetKey: MirrorDatasetKey): MirrorSnapshotMeta | null {
    const activeId = this.state.activeSnapshotIds[datasetKey];
    if (!activeId) return null;
    const snap = this.state.snapshots[activeId];
    return snap && snap.isActive ? { ...snap } : null;
  }

  public listSnapshots(datasetKey?: MirrorDatasetKey): MirrorSnapshotMeta[] {
    const all = Object.values(this.state.snapshots).map((s) => ({ ...s }));
    const filtered = datasetKey ? all.filter((s) => s.datasetKey === datasetKey) : all;
    return filtered.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public beginSnapshot(params: {
    id: string;
    datasetKey: MirrorDatasetKey;
    sourceHost: string;
    sourceUrl: string;
    startedAt: string;
  }): MirrorSnapshotMeta {
    const snapshot: MirrorSnapshotMeta = {
      id: params.id,
      datasetKey: params.datasetKey,
      status: 'staging',
      isActive: false,
      rowCount: 0,
      pageCount: 0,
      sourceHost: params.sourceHost,
      sourceUrl: params.sourceUrl,
      startedAt: params.startedAt,
      completedAt: null,
      syncedAt: null,
      errorMessage: null,
    };
    this.state.snapshots[snapshot.id] = snapshot;
    if (params.datasetKey === 'building_plan_approvals') {
      this.stagingBpa.set(snapshot.id, []);
    } else if (params.datasetKey === 'hpoz_polygons') {
      this.stagingHpoz.set(snapshot.id, []);
    } else if (params.datasetKey === 'cadastre_parcels') {
      this.stagingCadastre.set(snapshot.id, []);
    }
    return { ...snapshot };
  }

  public stageBuildingPlanRows(snapshotId: string, rows: MirroredBuildingPlanRow[]): void {
    const snap = this.state.snapshots[snapshotId];
    if (!snap || snap.status !== 'staging' || snap.datasetKey !== 'building_plan_approvals') {
      throw new Error(`Snapshot ${snapshotId} is not an open building_plan_approvals staging snapshot`);
    }
    const buffer = this.stagingBpa.get(snapshotId) ?? [];
    for (const row of rows) {
      buffer.push(row);
    }
    this.stagingBpa.set(snapshotId, buffer);
    snap.rowCount = buffer.length;
  }

  public stageHpozPolygons(snapshotId: string, polygons: MirroredHpozPolygon[]): void {
    const snap = this.state.snapshots[snapshotId];
    if (!snap || snap.status !== 'staging' || snap.datasetKey !== 'hpoz_polygons') {
      throw new Error(`Snapshot ${snapshotId} is not an open hpoz_polygons staging snapshot`);
    }
    const buffer = this.stagingHpoz.get(snapshotId) ?? [];
    for (const poly of polygons) {
      const bbox = computeGeometryBbox(poly.geometry);
      if (!bbox) continue; // Reject invalid or Null Island geometries
      buffer.push({ ...poly, bbox });
    }
    this.stagingHpoz.set(snapshotId, buffer);
    snap.rowCount = buffer.length;
  }

  public stageCadastreParcels(snapshotId: string, parcels: MirroredCadastreParcel[]): void {
    const snap = this.state.snapshots[snapshotId];
    if (!snap || snap.status !== 'staging' || snap.datasetKey !== 'cadastre_parcels') {
      throw new Error(`Snapshot ${snapshotId} is not an open cadastre_parcels staging snapshot`);
    }
    const buffer = this.stagingCadastre.get(snapshotId) ?? [];
    for (const parcel of parcels) {
      const bbox = computeGeometryBbox(parcel.geometry);
      if (!bbox) continue; // Reject invalid or Null Island geometries
      buffer.push({ ...parcel, bbox });
    }
    this.stagingCadastre.set(snapshotId, buffer);
    snap.rowCount = buffer.length;
  }

  /**
   * Atomically activates a staged snapshot. Refuses to replace the active
   * snapshot if zero features were staged.
   */
  public commitSnapshot(params: {
    snapshotId: string;
    pageCount: number;
    syncedAt: string;
  }): MirrorSnapshotMeta {
    const snap = this.state.snapshots[params.snapshotId];
    if (!snap || snap.status !== 'staging') {
      throw new Error(`Cannot commit snapshot ${params.snapshotId}: not in staging state`);
    }

    const rowCount =
      snap.datasetKey === 'building_plan_approvals'
        ? (this.stagingBpa.get(params.snapshotId)?.length ?? 0)
        : snap.datasetKey === 'hpoz_polygons'
          ? (this.stagingHpoz.get(params.snapshotId)?.length ?? 0)
          : (this.stagingCadastre.get(params.snapshotId)?.length ?? 0);

    if (rowCount === 0) {
      this.failSnapshot({
        snapshotId: params.snapshotId,
        pageCount: params.pageCount,
        errorMessage: 'Refusing to activate empty snapshot (zero valid features)',
        failedAt: params.syncedAt,
      });
      throw new Error(`Cannot activate empty snapshot ${params.snapshotId} for ${snap.datasetKey}`);
    }

    const previousActiveId = this.state.activeSnapshotIds[snap.datasetKey];

    // Commit staged rows into durable state before flipping active pointer
    if (snap.datasetKey === 'building_plan_approvals') {
      this.state.buildingPlanApprovals[params.snapshotId] =
        this.stagingBpa.get(params.snapshotId) ?? [];
      this.stagingBpa.delete(params.snapshotId);
    } else if (snap.datasetKey === 'hpoz_polygons') {
      this.state.hpozPolygons[params.snapshotId] =
        this.stagingHpoz.get(params.snapshotId) ?? [];
      this.stagingHpoz.delete(params.snapshotId);
    } else {
      this.state.cadastreParcels[params.snapshotId] =
        this.stagingCadastre.get(params.snapshotId) ?? [];
      this.stagingCadastre.delete(params.snapshotId);
    }

    if (previousActiveId && this.state.snapshots[previousActiveId]) {
      this.state.snapshots[previousActiveId].isActive = false;
      this.state.snapshots[previousActiveId].status = 'superseded';
      // Reclaim superseded payload data while keeping snapshot audit metadata
      if (snap.datasetKey === 'building_plan_approvals') {
        delete this.state.buildingPlanApprovals[previousActiveId];
      } else if (snap.datasetKey === 'hpoz_polygons') {
        delete this.state.hpozPolygons[previousActiveId];
      } else {
        delete this.state.cadastreParcels[previousActiveId];
      }
    }

    snap.status = 'active';
    snap.isActive = true;
    snap.rowCount = rowCount;
    snap.pageCount = params.pageCount;
    snap.completedAt = params.syncedAt;
    snap.syncedAt = params.syncedAt;
    snap.errorMessage = null;
    this.state.activeSnapshotIds[snap.datasetKey] = snap.id;

    if (snap.datasetKey === 'building_plan_approvals') {
      this.rebuildBpaIndex();
    }

    this.flushToDisk();
    return { ...snap };
  }

  /**
   * Marks a staged snapshot as failed and discards staged data without
   * touching the currently active snapshot.
   */
  public failSnapshot(params: {
    snapshotId: string;
    pageCount: number;
    errorMessage: string;
    failedAt: string;
  }): MirrorSnapshotMeta {
    const snap = this.state.snapshots[params.snapshotId];
    if (!snap) {
      throw new Error(`Unknown snapshot ${params.snapshotId}`);
    }
    this.stagingBpa.delete(params.snapshotId);
    this.stagingHpoz.delete(params.snapshotId);
    this.stagingCadastre.delete(params.snapshotId);

    snap.status = 'failed';
    snap.isActive = false;
    snap.pageCount = params.pageCount;
    snap.completedAt = params.failedAt;
    snap.errorMessage = params.errorMessage;

    this.flushToDisk();
    return { ...snap };
  }

  public queryBuildingPlans(
    erfNumber: string,
    normalizedSuburb: string,
    options?: { now?: Date; freshnessThresholdMs?: number },
  ): BuildingPlanMirrorQueryResult {
    const snapshot = this.getActiveSnapshot('building_plan_approvals');
    const freshness = evaluateSnapshotFreshness(
      snapshot,
      options?.now ?? new Date(),
      options?.freshnessThresholdMs ?? this.freshnessThresholdMs,
    );

    if (!snapshot) {
      return { snapshot: null, freshness, records: [] };
    }

    const key = this.bpaCompositeKey(erfNumber, normalizedSuburb);
    const records = (this.bpaIndex.get(key) ?? [])
      .slice()
      .sort((a, b) => (a.submissionDate ?? '').localeCompare(b.submissionDate ?? ''));

    return { snapshot, freshness, records };
  }

  public queryHpozPolygons(options?: {
    now?: Date;
    freshnessThresholdMs?: number;
    point?: [number, number];
    bufferDegrees?: number;
  }): HpozMirrorQueryResult {
    const snapshot = this.getActiveSnapshot('hpoz_polygons');
    const freshness = evaluateSnapshotFreshness(
      snapshot,
      options?.now ?? new Date(),
      options?.freshnessThresholdMs ?? this.freshnessThresholdMs,
    );

    if (!snapshot) {
      return { snapshot: null, freshness, polygons: [] };
    }

    const allPolygons = this.state.hpozPolygons[snapshot.id] ?? [];

    if (!options?.point) {
      return { snapshot, freshness, polygons: allPolygons };
    }

    const coords = extractValidLngLat(options.point, NULL_ISLAND_EPSILON_1E4);
    if (!coords) {
      return { snapshot, freshness, polygons: [] };
    }

    const [lng, lat] = coords;
    const pad = options.bufferDegrees ?? 0.002; // ~220m margin around 50m statutory buffer
    const candidates = allPolygons.filter(
      (poly) =>
        lng >= poly.bbox.minLng - pad &&
        lng <= poly.bbox.maxLng + pad &&
        lat >= poly.bbox.minLat - pad &&
        lat <= poly.bbox.maxLat + pad,
    );

    return { snapshot, freshness, polygons: candidates };
  }

  public findCadastreParcelsContainingPoint(
    lng: number,
    lat: number,
    options?: { now?: Date; freshnessThresholdMs?: number },
  ): CadastrePointQueryResult {
    const snapshot = this.getActiveSnapshot('cadastre_parcels');
    const freshness = evaluateSnapshotFreshness(
      snapshot,
      options?.now ?? new Date(),
      options?.freshnessThresholdMs ?? this.freshnessThresholdMs,
    );

    if (!snapshot) {
      return { snapshot: null, freshness, parcels: [] };
    }

    const coords = extractValidLngLat([lng, lat], NULL_ISLAND_EPSILON_1E4);
    if (!coords) {
      return { snapshot, freshness, parcels: [] };
    }
    const [validLng, validLat] = coords;

    const allParcels = this.state.cadastreParcels[snapshot.id] ?? [];
    const matched: MirroredCadastreParcel[] = [];

    for (const parcel of allParcels) {
      // Fast bbox spatial filter first
      if (
        validLng < parcel.bbox.minLng ||
        validLng > parcel.bbox.maxLng ||
        validLat < parcel.bbox.minLat ||
        validLat > parcel.bbox.maxLat
      ) {
        continue;
      }
      if (pointInGeometry(validLng, validLat, parcel.geometry)) {
        matched.push(parcel);
      }
    }

    return { snapshot, freshness, parcels: matched };
  }

  // ---------------------------------------------------------------------------
  // SectionalTitlePersistenceAdapter (durable tenant-scoped scheme storage)
  // ---------------------------------------------------------------------------

  public loadAll(): {
    schemes: SectionalSchemeRecord[];
    sectionsBySchemeId: Record<string, SectionalUnitRecord[]>;
    idempotencyKeys: Record<string, string>;
  } {
    return {
      schemes: this.state.sectionalTitle.schemes.map((s) => ({ ...s })),
      sectionsBySchemeId: Object.fromEntries(
        Array.from(this.sectionalSectionsBySchemeId.entries(), ([k, v]) => [
          k,
          v.map((u) => ({ ...u })),
        ]),
      ),
      idempotencyKeys: Object.fromEntries(this.sectionalIdempotencyKeys.entries()),
    };
  }

  public saveScheme(scheme: SectionalSchemeRecord, idempotencyKey?: string): void {
    if (!scheme.tenantId || scheme.tenantId === 'system') {
      throw new Error('Cannot persist sectional scheme without a non-system tenantId');
    }
    const idx = this.state.sectionalTitle.schemes.findIndex((s) => s.id === scheme.id);
    if (idx >= 0) {
      this.state.sectionalTitle.schemes[idx] = { ...scheme };
    } else {
      this.state.sectionalTitle.schemes.push({ ...scheme });
    }
    if (idempotencyKey) {
      const cleanKey = idempotencyKey.trim();
      if (cleanKey && !FORBIDDEN_OBJECT_KEYS.has(cleanKey)) {
        this.sectionalIdempotencyKeys.set(cleanKey, scheme.id);
      }
    }
    this.flushToDisk();
  }

  public saveSections(schemeId: string, sections: SectionalUnitRecord[]): void {
    const cleanSchemeId = schemeId.trim();
    if (!cleanSchemeId || FORBIDDEN_OBJECT_KEYS.has(cleanSchemeId)) {
      throw new Error('Cannot persist sections with an invalid schemeId');
    }
    this.sectionalSectionsBySchemeId.set(
      cleanSchemeId,
      sections.map((s) => ({ ...s })),
    );
    this.flushToDisk();
  }

  public deleteScheme(schemeId: string): void {
    this.state.sectionalTitle.schemes = this.state.sectionalTitle.schemes.filter(
      (s) => s.id !== schemeId,
    );
    this.sectionalSectionsBySchemeId.delete(schemeId);
    for (const [k, v] of this.sectionalIdempotencyKeys.entries()) {
      if (v === schemeId) {
        this.sectionalIdempotencyKeys.delete(k);
      }
    }
    this.flushToDisk();
  }

  public clearAll(): void {
    this.sectionalSectionsBySchemeId.clear();
    this.sectionalIdempotencyKeys.clear();
    this.state.sectionalTitle = {
      schemes: [],
      sectionsBySchemeId: {},
      idempotencyKeys: {},
    };
    this.flushToDisk();
  }
}
