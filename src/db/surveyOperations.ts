/**
 * ============================================================
 * FILE: src/db/surveyOperations.ts
 * PURPOSE:
 *   Data access layer for QField offline survey packages, inspections,
 *   photo metadata, and QA review state transitions.
 *   Supports dual-tier persistence: PostgreSQL (Drizzle ORM) when
 *   SQL is active, with Firestore/in-memory fallback.
 *
 * RESPONSIBILITIES:
 *   - Record imported survey batches (field_import_batches)
 *   - Persist offline field inspections with UUIDs and spatial coordinates (EPSG:4326)
 *   - Store 1:N inspection photos with SHA-256 hashes and Azure Blob paths
 *   - Execute QA approval state transitions and mint immutable VerifiedEvidenceItems
 *
 * ARCHITECTURE ROLE:
 *   Bridge between QField offline mobile packages and CapeWise's
 *   property intelligence & evidence ledger.
 *
 * KEY ELEMENTS:
 *   - createFieldImportBatch(), insertFieldInspections(), insertInspectionPhotos()
 *   - getFieldInspectionsByParcel(), updateFieldInspectionQa()
 *
 * DEPENDENCIES:
 *   - ./index (db as sqlDb)
 *   - ./schema (fieldImportBatches, fieldInspections, inspectionPhotos)
 *   - drizzle-orm (eq, and, desc)
 *   - @/types/evidence (VerifiedEvidenceItem, EvidenceProvenance)
 *
 * AI AGENT NOTES:
 *   - Coordinate Invariant: EPSG:4326 [longitude, latitude].
 *   - Tenant Invariant: All queries must isolate by tenantId.
 *   - Provenance Invariant: Approving an inspection mints an immutable
 *     VerifiedEvidenceItem; base cadastral boundaries remain untouched.
 * ============================================================
 */

import { db as sqlDb } from './index.ts';
import * as sqlSchema from './schema.ts';
import { eq, and, desc, inArray } from 'drizzle-orm';
import type { VerifiedEvidenceItem, EvidenceProvenance } from '../types/evidence.ts';
import { createFieldInspectionSealRecord } from '../services/reports/ReportSealEngine.ts';
import { ReportSealStore } from '../services/reports/ReportSealStore.ts';
import { getAdminDb } from '../server/firebaseAdmin.ts';

const isSqlActive = (): boolean => {
  return !!process.env.SQL_HOST;
};

export interface FieldImportBatchInput {
  id: string; // UUID v4
  tenantId: string;
  surveyorUserId: string;
  packageUuid: string;
  archiveSha256: string;
  recordsCount: number;
  photosCount: number;
  status?: string;
}

export interface FieldInspectionInput {
  id: string; // UUID v4
  batchId: string;
  tenantId: string;
  parcelId: string;
  surveyorUserId: string;
  accessStatus: string;
  blockageReason?: string;
  buildingCondition?: string;
  observedLandUse?: string;
  lat: string;
  lng: string;
  gnssAccuracyM?: string;
  surveyTimestamp?: Date;
  notes?: string;
  qaStatus?: string;
}

export interface InspectionPhotoInput {
  id: string; // UUID v4
  inspectionId: string;
  blobPath: string;
  caption?: string;
  compassHeadingDeg?: string;
  sha256Hash: string;
  photoTimestamp?: Date;
}

// In-memory fallback stores for non-SQL / dev environments
const memBatches = new Map<string, FieldImportBatchInput & { importedAt: Date }>();
const memInspections = new Map<string, FieldInspectionInput & { qaStatus: string; qaNotes?: string; evidenceId?: string; createdAt: Date; updatedAt: Date }>();
const memPhotos = new Map<string, InspectionPhotoInput & { tenantId: string; createdAt: Date }>();

/**
 * Return the subset of inspectionIds that exist and belong to tenantId.
 */
export async function getOwnedInspectionIds(
  inspectionIds: string[],
  tenantId: string
): Promise<Set<string>> {
  const uniqueIds = [...new Set(inspectionIds.filter((id) => typeof id === 'string' && id.length > 0))];
  if (uniqueIds.length === 0 || !tenantId) {
    return new Set();
  }

  if (isSqlActive()) {
    try {
      const rows = await sqlDb
        .select({ id: sqlSchema.fieldInspections.id })
        .from(sqlSchema.fieldInspections)
        .where(
          and(
            inArray(sqlSchema.fieldInspections.id, uniqueIds),
            eq(sqlSchema.fieldInspections.tenantId, tenantId)
          )
        )
        .limit(uniqueIds.length);
      return new Set(rows.map((r) => r.id));
    } catch (err) {
      console.error('[SURVEY-DB] Error verifying inspection ownership in PostgreSQL:', err);
      throw err;
    }
  }

  const owned = new Set<string>();
  for (const id of uniqueIds) {
    const existing = memInspections.get(id);
    if (existing && existing.tenantId === tenantId) {
      owned.add(id);
    }
  }
  return owned;
}

/**
 * Persist a new field import batch record.
 */
export async function createFieldImportBatch(batch: FieldImportBatchInput): Promise<FieldImportBatchInput> {
  const now = new Date();

  if (isSqlActive()) {
    try {
      await sqlDb.insert(sqlSchema.fieldImportBatches).values({
        id: batch.id,
        tenantId: batch.tenantId,
        surveyorUserId: batch.surveyorUserId,
        packageUuid: batch.packageUuid,
        archiveSha256: batch.archiveSha256,
        recordsCount: batch.recordsCount,
        photosCount: batch.photosCount,
        status: batch.status || 'imported',
        importedAt: now,
      });
      return batch;
    } catch (err) {
      console.error('[SURVEY-DB] Error inserting batch into PostgreSQL:', err);
    }
  }

  // In-memory fallback
  memBatches.set(batch.id, { ...batch, importedAt: now });
  return batch;
}

/**
 * Bulk persist field inspections from an extracted survey package.
 */
export async function insertFieldInspections(inspections: FieldInspectionInput[]): Promise<number> {
  const now = new Date();
  if (!inspections.length) return 0;

  if (isSqlActive()) {
    try {
      const records = inspections.map((insp) => ({
        id: insp.id,
        batchId: insp.batchId,
        tenantId: insp.tenantId,
        parcelId: insp.parcelId,
        surveyorUserId: insp.surveyorUserId,
        accessStatus: insp.accessStatus,
        blockageReason: insp.blockageReason,
        buildingCondition: insp.buildingCondition,
        observedLandUse: insp.observedLandUse,
        lat: insp.lat,
        lng: insp.lng,
        gnssAccuracyM: insp.gnssAccuracyM,
        surveyTimestamp: insp.surveyTimestamp || now,
        notes: insp.notes,
        qaStatus: insp.qaStatus || 'pending_review',
        createdAt: now,
        updatedAt: now,
      }));

      await sqlDb.insert(sqlSchema.fieldInspections).values(records);
      return records.length;
    } catch (err) {
      console.error('[SURVEY-DB] Error bulk inserting inspections into PostgreSQL:', err);
      throw err;
    }
  }

  // In-memory fallback: validate entire batch before mutating state
  const seenTenants = new Map<string, string>();
  for (const insp of inspections) {
    const existing = memInspections.get(insp.id);
    if (existing && existing.tenantId !== insp.tenantId) {
      throw new Error(`Tenant ownership violation: inspection ${insp.id} belongs to another tenant`);
    }
    const batchTenant = seenTenants.get(insp.id);
    if (batchTenant && batchTenant !== insp.tenantId) {
      throw new Error(`Tenant ownership violation: conflicting tenantId for inspection ${insp.id}`);
    }
    seenTenants.set(insp.id, insp.tenantId);
  }

  for (const insp of inspections) {
    memInspections.set(insp.id, {
      ...insp,
      qaStatus: insp.qaStatus || 'pending_review',
      createdAt: now,
      updatedAt: now,
    });
  }
  return inspections.length;
}

/**
 * Bulk persist inspection photo records, verifying that every referenced
 * inspection belongs to tenantId and rejecting cross-tenant photo ID collisions.
 */
export async function insertInspectionPhotos(
  photos: InspectionPhotoInput[],
  tenantId: string
): Promise<number> {
  const now = new Date();
  if (!photos.length) return 0;

  if (!tenantId) {
    throw new Error('tenantId is required to persist inspection photos');
  }

  const referencedIds = [...new Set(photos.map((p) => p.inspectionId))];
  const ownedIds = await getOwnedInspectionIds(referencedIds, tenantId);
  for (const inspId of referencedIds) {
    if (!ownedIds.has(inspId)) {
      throw new Error(`Tenant ownership violation: inspection ${inspId} is not owned by tenant ${tenantId}`);
    }
  }

  if (isSqlActive()) {
    try {
      const records = photos.map((p) => ({
        id: p.id,
        inspectionId: p.inspectionId,
        blobPath: p.blobPath,
        caption: p.caption,
        compassHeadingDeg: p.compassHeadingDeg,
        sha256Hash: p.sha256Hash,
        photoTimestamp: p.photoTimestamp || now,
        createdAt: now,
      }));

      await sqlDb.insert(sqlSchema.inspectionPhotos).values(records);
      return records.length;
    } catch (err) {
      console.error('[SURVEY-DB] Error bulk inserting photos into PostgreSQL:', err);
      throw err;
    }
  }

  // In-memory fallback: reject cross-tenant photo ID collisions before writing
  for (const p of photos) {
    const existingPhoto = memPhotos.get(p.id);
    if (existingPhoto && existingPhoto.tenantId !== tenantId) {
      throw new Error(`Tenant ownership violation: photo ${p.id} belongs to another tenant`);
    }
  }

  for (const p of photos) {
    memPhotos.set(p.id, { ...p, tenantId, createdAt: now });
  }
  return photos.length;
}

/**
 * Retrieve inspection history for a specific parcel.
 */
export async function getFieldInspectionsByParcel(parcelId: string, tenantId: string): Promise<any[]> {
  if (isSqlActive()) {
    try {
      const rows = await sqlDb
        .select()
        .from(sqlSchema.fieldInspections)
        .where(
          and(
            eq(sqlSchema.fieldInspections.parcelId, parcelId),
            eq(sqlSchema.fieldInspections.tenantId, tenantId)
          )
        )
        .orderBy(desc(sqlSchema.fieldInspections.surveyTimestamp));
      return rows;
    } catch (err) {
      console.error('[SURVEY-DB] Error fetching inspections by parcel:', err);
    }
  }

  // In-memory fallback
  const results: any[] = [];
  for (const insp of memInspections.values()) {
    if (insp.parcelId === parcelId && insp.tenantId === tenantId) {
      results.push(insp);
    }
  }
  return results.sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
}

export interface UpdateFieldInspectionQaOptions {
  sealStore?: ReportSealStore;
}

/**
 * Execute QA Review on a field inspection.
 * When approved, mints a VerifiedEvidenceItem and persists an immutable
 * SHA-256 seal record in ReportSealStore (Firestore /report_seals).
 */
export async function updateFieldInspectionQa(
  inspectionId: string,
  tenantId: string,
  qaStatus: 'approved' | 'rejected',
  reviewerUid: string,
  qaNotes?: string,
  options?: UpdateFieldInspectionQaOptions
): Promise<{
  success: boolean;
  evidenceId?: string;
  sealId?: string;
  shortCode?: string;
  error?: string;
}> {
  const now = new Date();
  let inspection: any = null;

  if (isSqlActive()) {
    try {
      const existing = await sqlDb
        .select()
        .from(sqlSchema.fieldInspections)
        .where(
          and(
            eq(sqlSchema.fieldInspections.id, inspectionId),
            eq(sqlSchema.fieldInspections.tenantId, tenantId)
          )
        );
      if (existing.length > 0) {
        inspection = existing[0];
      }
    } catch (err) {
      console.error('[SURVEY-DB] Error fetching inspection for QA review:', err);
    }
  } else {
    inspection = memInspections.get(inspectionId);
    if (inspection && inspection.tenantId !== tenantId) {
      inspection = null;
    }
  }

  if (!inspection) {
    return { success: false, error: `Inspection ${inspectionId} not found for tenant ${tenantId}` };
  }

  let evidenceId: string | undefined = undefined;
  let sealId: string | undefined = undefined;
  let shortCode: string | undefined = undefined;

  // Additive Evidence Ledger: When approved, mint an immutable VerifiedEvidenceItem
  // and persist its SHA-256 seal record in ReportSealStore.
  if (qaStatus === 'approved') {
    evidenceId = `EVID_FIELD_${inspectionId}`;
    const latNum = parseFloat(inspection.lat);
    const lngNum = parseFloat(inspection.lng);
    const hasValidCoords =
      !isNaN(lngNum) &&
      !isNaN(latNum) &&
      !(Math.abs(lngNum) < 0.001 && Math.abs(latNum) < 0.001);

    const provenance: EvidenceProvenance = {
      sourceName: 'CapeWise QField Offline Survey',
      sourceCrs: 'EPSG:4326',
      capturedAt: (inspection.surveyTimestamp || now).toISOString(),
      collectorUid: inspection.surveyorUserId,
      method: 'qfield_offline_ground_truthing',
      versionOrFiscalYear: '2026',
    };

    const evidenceItem: VerifiedEvidenceItem = {
      id: evidenceId,
      projectId: inspection.batchId,
      propertyId: inspection.parcelId,
      type: 'field_observation',
      title: `Field Inspection: ${inspection.parcelId} (${inspection.accessStatus})`,
      description: `Observed Land Use: ${inspection.observedLandUse || 'Unspecified'}; Condition: ${inspection.buildingCondition || 'Unspecified'}. Notes: ${inspection.notes || 'None'}. Blockage: ${inspection.blockageReason || 'None'}.`,
      coordinates: hasValidCoords ? [lngNum, latNum] : undefined,
      provenance,
      rawPayload: {
        inspectionId: inspection.id,
        accessStatus: inspection.accessStatus,
        blockageReason: inspection.blockageReason,
        buildingCondition: inspection.buildingCondition,
        observedLandUse: inspection.observedLandUse,
        gnssAccuracyM: inspection.gnssAccuracyM,
        qaReviewerUid: reviewerUid,
        qaNotes,
      },
      verified: true,
      verifiedAt: now.toISOString(),
      verifierUid: reviewerUid,
    };

    const sealRecord = createFieldInspectionSealRecord({
      evidenceId: evidenceItem.id,
      inspectionId: inspection.id,
      batchId: inspection.batchId,
      parcelId: inspection.parcelId,
      tenantId,
      reviewerUid,
      verifiedAt: evidenceItem.verifiedAt ?? now.toISOString(),
      accessStatus: inspection.accessStatus,
      observedLandUse: inspection.observedLandUse,
      buildingCondition: inspection.buildingCondition,
      coordinates: evidenceItem.coordinates,
      provenance: evidenceItem.provenance as unknown as Record<string, unknown>,
      rawPayload: evidenceItem.rawPayload,
    });
    sealId = sealRecord.id;
    shortCode = sealRecord.shortCode;

    const resolvedSealStore =
      options?.sealStore ??
      (() => {
        const firestoreDb = getAdminDb();
        return firestoreDb ? new ReportSealStore({ db: firestoreDb }) : undefined;
      })();

    if (resolvedSealStore) {
      try {
        await resolvedSealStore.saveSeal(sealRecord);
      } catch (err) {
        console.error('[SURVEY-DB] Failed to persist field inspection seal to ReportSealStore:', err);
      }
    }

    const safeEvidenceId = String(evidenceId).replace(/[\r\n]/g, '');
    const safeParcelId = String(inspection.parcelId).replace(/[\r\n]/g, '');
    console.log(
      `[SURVEY-DB] Minted immutable VerifiedEvidenceItem ${safeEvidenceId} (seal ${shortCode}) for parcel ${safeParcelId}`
    );
  }

  // Update SQL record
  if (isSqlActive()) {
    try {
      await sqlDb
        .update(sqlSchema.fieldInspections)
        .set({
          qaStatus,
          qaNotes,
          qaReviewedBy: reviewerUid,
          qaReviewedAt: now,
          evidenceId,
          updatedAt: now,
        })
        .where(
          and(
            eq(sqlSchema.fieldInspections.id, inspectionId),
            eq(sqlSchema.fieldInspections.tenantId, tenantId)
          )
        );
    } catch (err) {
      console.error('[SURVEY-DB] Error updating inspection QA status in PostgreSQL:', err);
    }
  }

  // Update in-memory record
  if (memInspections.has(inspectionId)) {
    const item = memInspections.get(inspectionId)!;
    item.qaStatus = qaStatus;
    item.qaNotes = qaNotes;
    item.evidenceId = evidenceId;
    item.updatedAt = now;
    memInspections.set(inspectionId, item);
  }

  return { success: true, evidenceId, sealId, shortCode };
}

export const reviewFieldInspection = updateFieldInspectionQa;
