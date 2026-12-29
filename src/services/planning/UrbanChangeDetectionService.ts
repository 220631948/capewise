/**
 * ============================================================
 * FILE: src/services/planning/UrbanChangeDetectionService.ts
 * PURPOSE:
 *   Persisted municipal parcel change-event query and planner verification
 *   service. Reads real detected municipal parcel changes (building-plan
 *   milestones, zoning updates, HPOZ shifts, valuation changes) persisted
 *   in the `parcel_change_events` collection by the scheduled poller.
 *
 * RESPONSIBILITIES:
 *   - Query persisted parcel change events from Firestore (`parcel_change_events`)
 *     or an injected repository adapter (never serving hardcoded fixtures)
 *   - Enforce tenant isolation: return only events matching the caller's
 *     tenantId or unscoped municipal events
 *   - Filter by suburb and canonical VerificationStatus enum values
 *   - Support human planner verification updates on persisted observations
 *
 * ARCHITECTURE ROLE:
 *   Domain service backing `GET /api/planning/changes` in `server.ts`.
 *
 * KEY ELEMENTS:
 *   - ALLOWED_VERIFICATION_STATUSES
 *   - UrbanChangeDetectionService.getObservations()
 *   - UrbanChangeDetectionService.updateVerification()
 *   - UrbanChangeDetectionService.setRepository() / resetRepository()
 *
 * DEPENDENCIES:
 *   - @/types/planning (UrbanChangeObservation, VerificationStatus, ChangeCategory)
 *   - @/server/firebaseAdmin (getAdminDb)
 *
 * DATA FLOW:
 *   Input:  Optional suburb, VerificationStatus filter, tenantId scope
 *   Output: Tenant-safe array of persisted UrbanChangeObservation records
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed all hardcoded 2022-2024 Cafda Village / Retreat
 *     fixtures; re-wired to query persisted `parcel_change_events` with
 *     tenant isolation and canonical VerificationStatus alignment.
 *   - 2026-09-03: Initial version.
 *
 * AI AGENT NOTES:
 *   - Never re-introduce hardcoded Retreat or Cafda Village observations.
 *   - Always fail closed on cross-tenant events when `tenantId` is provided.
 * ============================================================
 */

import type { ChangeCategory, UrbanChangeObservation, VerificationStatus } from '@/types/planning';
import { getAdminDb } from '@/server/firebaseAdmin';

export const ALLOWED_VERIFICATION_STATUSES: readonly VerificationStatus[] = [
  'unverified',
  'confirmed_by_planner',
  'false_positive',
  'flagged_for_fieldwork',
] as const;

const VALID_CHANGE_CATEGORIES = new Set<ChangeCategory>([
  'new_structure',
  'increased_density',
  'settlement_expansion',
  'land_clearing',
  'infrastructure_corridor',
  'uncertain_artefact',
]);

const DEFAULT_COCT_COORDS: [number, number] = [18.4241, -33.9249];

export interface PersistedParcelChangeRecord {
  id: string;
  tenantId?: string | null;
  erfNumber?: string;
  suburb: string;
  coordinates?: [number, number];
  polygon?: [number, number][][];
  baselineDate?: string;
  observationDate?: string;
  changeCategory?: string;
  confidence?: number;
  areaChangeM2?: number;
  estimatedUnitsShift?: number;
  verificationStatus?: VerificationStatus;
  verifiedBy?: string;
  verifiedAt?: string;
  evidenceId?: string;
  changeSummary?: string;
  notes?: string;
  eventType?: string;
  eventVersion?: string;
  createdAt?: string;
}

export interface ParcelChangeEventRepository {
  listEvents: (limit?: number) => Promise<PersistedParcelChangeRecord[]>;
  updateEventVerification?: (
    observationId: string,
    status: VerificationStatus,
    plannerUid: string,
    verifiedAt: string
  ) => Promise<PersistedParcelChangeRecord | null>;
}

export interface GetObservationsOptions {
  tenantId?: string | null;
  limit?: number;
}

function isValidVerificationStatus(value: unknown): value is VerificationStatus {
  return (
    typeof value === 'string' &&
    (ALLOWED_VERIFICATION_STATUSES as readonly string[]).includes(value)
  );
}

function toObservation(record: PersistedParcelChangeRecord): UrbanChangeObservation {
  const category: ChangeCategory =
    typeof record.changeCategory === 'string' &&
    VALID_CHANGE_CATEGORIES.has(record.changeCategory as ChangeCategory)
      ? (record.changeCategory as ChangeCategory)
      : 'new_structure';

  const verificationStatus: VerificationStatus = isValidVerificationStatus(record.verificationStatus)
    ? record.verificationStatus
    : 'unverified';

  const coords =
    Array.isArray(record.coordinates) &&
    record.coordinates.length === 2 &&
    Number.isFinite(record.coordinates[0]) &&
    Number.isFinite(record.coordinates[1]) &&
    !(record.coordinates[0] === 0 && record.coordinates[1] === 0)
      ? record.coordinates
      : DEFAULT_COCT_COORDS;

  const fallbackDate = (record.createdAt || new Date().toISOString()).slice(0, 10);

  return {
    id: record.id,
    clusterId: record.erfNumber ? `erf-${record.erfNumber}` : undefined,
    suburb: record.suburb || 'Cape Town',
    coordinates: coords,
    polygon: record.polygon,
    baselineDate: record.baselineDate || fallbackDate,
    observationDate: record.observationDate || fallbackDate,
    changeCategory: category,
    confidence: typeof record.confidence === 'number' && Number.isFinite(record.confidence) ? record.confidence : 1.0,
    areaChangeM2: typeof record.areaChangeM2 === 'number' && Number.isFinite(record.areaChangeM2) ? record.areaChangeM2 : 0,
    estimatedUnitsShift: record.estimatedUnitsShift,
    verificationStatus,
    verifiedBy: record.verifiedBy,
    verifiedAt: record.verifiedAt,
    evidenceId: record.evidenceId || 'coct_municipal_register',
    notes: record.notes || record.changeSummary,
  };
}

function createFirestoreRepository(): ParcelChangeEventRepository {
  return {
    listEvents: async (limit = 200) => {
      const db = getAdminDb();
      if (!db) {
        return [];
      }
      const snap = await db
        .collection('parcel_change_events')
        .orderBy('createdAt', 'desc')
        .limit(Math.max(1, Math.min(limit, 500)))
        .get();
      return snap.docs.map((doc) => ({
        id: doc.id,
        ...(doc.data() as Record<string, unknown>),
      })) as PersistedParcelChangeRecord[];
    },
    updateEventVerification: async (observationId, status, plannerUid, verifiedAt) => {
      const db = getAdminDb();
      if (!db) return null;
      const ref = db.collection('parcel_change_events').doc(observationId);
      const snap = await ref.get();
      if (!snap.exists) return null;
      await ref.set(
        {
          verificationStatus: status,
          verifiedBy: plannerUid,
          verifiedAt,
        },
        { merge: true }
      );
      return {
        id: snap.id,
        ...(snap.data() as Record<string, unknown>),
        verificationStatus: status,
        verifiedBy: plannerUid,
        verifiedAt,
      } as PersistedParcelChangeRecord;
    },
  };
}

export class UrbanChangeDetectionService {
  private static repository: ParcelChangeEventRepository | null = null;
  private static lastLoadedObservations: Map<string, UrbanChangeObservation> = new Map();

  public static setRepository(repo: ParcelChangeEventRepository | null): void {
    this.repository = repo;
    this.lastLoadedObservations.clear();
  }

  public static resetRepository(): void {
    this.repository = null;
    this.lastLoadedObservations.clear();
  }

  /**
   * Fetches persisted municipal parcel change observations, scoped to the
   * caller's tenant when provided (fail-closed against cross-tenant events).
   */
  public static async getObservations(
    suburb?: string,
    verificationFilter?: VerificationStatus,
    options: GetObservationsOptions = {}
  ): Promise<UrbanChangeObservation[]> {
    const repo = this.repository ?? createFirestoreRepository();
    const rawRecords = await repo.listEvents(options.limit ?? 200);

    const requestedTenantId =
      typeof options.tenantId === 'string' ? options.tenantId.trim() : '';

    const tenantSafeRecords = rawRecords.filter((rec) => {
      const recordTenantId = typeof rec.tenantId === 'string' ? rec.tenantId.trim() : '';
      if (!recordTenantId) {
        return true;
      }
      return requestedTenantId.length > 0 && recordTenantId === requestedTenantId;
    });

    let list = tenantSafeRecords.map((rec) => toObservation(rec));
    for (const obs of list) {
      this.lastLoadedObservations.set(obs.id, obs);
    }

    if (suburb) {
      const lowerSuburb = suburb.toLowerCase();
      const tokens = lowerSuburb.split(/[\s,/]+/).filter((w) => w.length > 2);
      list = list.filter((o) => {
        const sub = o.suburb.toLowerCase();
        return tokens.length === 0 || tokens.some((t) => sub.includes(t)) || sub.includes(lowerSuburb);
      });
    }

    if (verificationFilter) {
      list = list.filter((o) => o.verificationStatus === verificationFilter);
    }

    return list;
  }

  /**
   * Updates verification status for a detected observation (human planner validation).
   */
  public static updateVerification(
    observationId: string,
    status: VerificationStatus,
    plannerUid: string
  ): UrbanChangeObservation | null {
    const item = this.lastLoadedObservations.get(observationId);
    if (!item) return null;

    const verifiedAt = new Date().toISOString();
    item.verificationStatus = status;
    item.verifiedBy = plannerUid;
    item.verifiedAt = verifiedAt;

    const repo = this.repository ?? createFirestoreRepository();
    if (repo.updateEventVerification) {
      void repo.updateEventVerification(observationId, status, plannerUid, verifiedAt).catch(() => {
        // Best-effort async persistence when invoked through synchronous helper
      });
    }

    return item;
  }

  /**
   * Async verification update that awaits repository persistence.
   */
  public static async updateVerificationAsync(
    observationId: string,
    status: VerificationStatus,
    plannerUid: string
  ): Promise<UrbanChangeObservation | null> {
    const verifiedAt = new Date().toISOString();
    const repo = this.repository ?? createFirestoreRepository();
    if (repo.updateEventVerification) {
      const updated = await repo.updateEventVerification(observationId, status, plannerUid, verifiedAt);
      if (!updated) return null;
      const obs = toObservation(updated);
      this.lastLoadedObservations.set(obs.id, obs);
      return obs;
    }
    return this.updateVerification(observationId, status, plannerUid);
  }
}
