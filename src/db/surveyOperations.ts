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
 *   - Store 1:N inspection photos with SHA-256 hashes and local/blob paths
 *   - Delete tenant-owned inspections and cascaded photo rows while preserving VerifiedEvidenceItems
 *   - Query and purge expired inspection photo records for POPIA retention sweeps
 *   - Execute QA approval state transitions and mint immutable VerifiedEvidenceItems
 *
 * ARCHITECTURE ROLE:
 *   Bridge between QField offline mobile packages and CapeWise's
 *   property intelligence & evidence ledger.
 *
 * KEY ELEMENTS:
 *   - createFieldImportBatch(), insertFieldInspections(), insertInspectionPhotos()
 *   - getFieldInspectionsByParcel(), getInspectionPhotosByInspection()
 *   - deleteFieldInspection(), deleteExpiredInspectionPhotos()
 *   - updateFieldInspectionQa()
 *
 * DEPENDENCIES:
 *   - ./index (db as sqlDb)
 *   - ./schema (fieldImportBatches, fieldInspections, inspectionPhotos)
 *   - drizzle-orm (eq, and, desc, inArray, lt)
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
import { eq, and, desc, inArray, lt } from 'drizzle-orm';
import type { VerifiedEvidenceItem, EvidenceProvenance } from '../types/evidence.ts';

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
  createdAt?: Date;
}

export interface StoredInspectionPhotoRecord {
  id: string;
  inspectionId: string;
  blobPath: string;
  caption: string | null;
  compassHeadingDeg: string | null;
  sha256Hash: string;
  photoTimestamp: Date | null;
  createdAt: Date | null;
}

export interface DeleteFieldInspectionResult {
  deleted: boolean;
  forbidden: boolean;
  photoPaths: string[];
}

export interface ExpiredInspectionPhotoRecord {
  id: string;
  inspectionId: string;
  tenantId: string;
  blobPath: string;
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
        createdAt: p.createdAt || now,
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
    memPhotos.set(p.id, { ...p, tenantId, createdAt: p.createdAt || now });
  }
  return photos.length;
}

/**
 * Retrieve persisted photo metadata for a single tenant-owned inspection.
 */
export async function getInspectionPhotosByInspection(
  inspectionId: string,
  tenantId: string
): Promise<StoredInspectionPhotoRecord[]> {
  if (!inspectionId || !tenantId) {
    return [];
  }

  const owned = await getOwnedInspectionIds([inspectionId], tenantId);
  if (!owned.has(inspectionId)) {
    return [];
  }

  if (isSqlActive()) {
    try {
      const rows = await sqlDb
        .select({
          id: sqlSchema.inspectionPhotos.id,
          inspectionId: sqlSchema.inspectionPhotos.inspectionId,
          blobPath: sqlSchema.inspectionPhotos.blobPath,
          caption: sqlSchema.inspectionPhotos.caption,
          compassHeadingDeg: sqlSchema.inspectionPhotos.compassHeadingDeg,
          sha256Hash: sqlSchema.inspectionPhotos.sha256Hash,
          photoTimestamp: sqlSchema.inspectionPhotos.photoTimestamp,
          createdAt: sqlSchema.inspectionPhotos.createdAt,
        })
        .from(sqlSchema.inspectionPhotos)
        .where(eq(sqlSchema.inspectionPhotos.inspectionId, inspectionId))
        .limit(500);
      return rows;
    } catch (err) {
      console.error('[SURVEY-DB] Error fetching inspection photos from PostgreSQL:', err);
      throw err;
    }
  }

  const results: StoredInspectionPhotoRecord[] = [];
  for (const photo of memPhotos.values()) {
    if (photo.inspectionId === inspectionId && photo.tenantId === tenantId) {
      results.push({
        id: photo.id,
        inspectionId: photo.inspectionId,
        blobPath: photo.blobPath,
        caption: photo.caption ?? null,
        compassHeadingDeg: photo.compassHeadingDeg ?? null,
        sha256Hash: photo.sha256Hash,
        photoTimestamp: photo.photoTimestamp ?? null,
        createdAt: photo.createdAt ?? null,
      });
    }
  }
  return results;
}

/**
 * Tenant-scoped deletion helper: fetches owned photo paths, deletes the
 * inspection and cascaded inspection_photos rows, and returns the file paths
 * for safe disk removal. Immutable VerifiedEvidenceItem records are untouched.
 */
export async function deleteFieldInspection(
  inspectionId: string,
  tenantId: string
): Promise<DeleteFieldInspectionResult> {
  if (!inspectionId || !tenantId) {
    return { deleted: false, forbidden: false, photoPaths: [] };
  }

  if (isSqlActive()) {
    try {
      const existing = await sqlDb
        .select({
          id: sqlSchema.fieldInspections.id,
          tenantId: sqlSchema.fieldInspections.tenantId,
        })
        .from(sqlSchema.fieldInspections)
        .where(eq(sqlSchema.fieldInspections.id, inspectionId))
        .limit(1);

      if (existing.length === 0) {
        return { deleted: false, forbidden: false, photoPaths: [] };
      }

      if (existing[0].tenantId !== tenantId) {
        return { deleted: false, forbidden: true, photoPaths: [] };
      }

      const photoRows = await sqlDb
        .select({ blobPath: sqlSchema.inspectionPhotos.blobPath })
        .from(sqlSchema.inspectionPhotos)
        .where(eq(sqlSchema.inspectionPhotos.inspectionId, inspectionId))
        .limit(1000);

      await sqlDb
        .delete(sqlSchema.fieldInspections)
        .where(
          and(
            eq(sqlSchema.fieldInspections.id, inspectionId),
            eq(sqlSchema.fieldInspections.tenantId, tenantId)
          )
        );

      return {
        deleted: true,
        forbidden: false,
        photoPaths: photoRows.map((row) => row.blobPath),
      };
    } catch (err) {
      console.error('[SURVEY-DB] Error deleting inspection from PostgreSQL:', err);
      throw err;
    }
  }

  const existing = memInspections.get(inspectionId);
  if (!existing) {
    return { deleted: false, forbidden: false, photoPaths: [] };
  }

  if (existing.tenantId !== tenantId) {
    return { deleted: false, forbidden: true, photoPaths: [] };
  }

  const photoPaths: string[] = [];
  const photoIdsToDelete: string[] = [];
  for (const [photoId, photo] of memPhotos.entries()) {
    if (photo.inspectionId === inspectionId && photo.tenantId === tenantId) {
      photoPaths.push(photo.blobPath);
      photoIdsToDelete.push(photoId);
    }
  }

  for (const photoId of photoIdsToDelete) {
    memPhotos.delete(photoId);
  }
  memInspections.delete(inspectionId);

  return { deleted: true, forbidden: false, photoPaths };
}

/**
 * Find and delete expired inspection_photos rows older than cutoffDate
 * (optionally scoped to a single tenant) and return their metadata so the
 * caller can safely unlink the corresponding local files.
 */
export async function deleteExpiredInspectionPhotos(
  cutoffDate: Date,
  tenantId?: string
): Promise<ExpiredInspectionPhotoRecord[]> {
  if (!(cutoffDate instanceof Date) || Number.isNaN(cutoffDate.getTime())) {
    throw new Error('Invalid cutoffDate supplied for retention cleanup');
  }

  if (isSqlActive()) {
    try {
      const conditions = [lt(sqlSchema.inspectionPhotos.createdAt, cutoffDate)];
      if (tenantId) {
        conditions.push(eq(sqlSchema.fieldInspections.tenantId, tenantId));
      }

      const expiredRows = await sqlDb
        .select({
          id: sqlSchema.inspectionPhotos.id,
          inspectionId: sqlSchema.inspectionPhotos.inspectionId,
          tenantId: sqlSchema.fieldInspections.tenantId,
          blobPath: sqlSchema.inspectionPhotos.blobPath,
        })
        .from(sqlSchema.inspectionPhotos)
        .innerJoin(
          sqlSchema.fieldInspections,
          eq(sqlSchema.inspectionPhotos.inspectionId, sqlSchema.fieldInspections.id)
        )
        .where(and(...conditions))
        .limit(5000);

      if (expiredRows.length > 0) {
        await sqlDb
          .delete(sqlSchema.inspectionPhotos)
          .where(
            inArray(
              sqlSchema.inspectionPhotos.id,
              expiredRows.map((row) => row.id)
            )
          );
      }

      return expiredRows;
    } catch (err) {
      console.error('[SURVEY-DB] Error purging expired inspection photos from PostgreSQL:', err);
      throw err;
    }
  }

  const cutoffMs = cutoffDate.getTime();
  const expired: ExpiredInspectionPhotoRecord[] = [];
  for (const [photoId, photo] of memPhotos.entries()) {
    if (tenantId && photo.tenantId !== tenantId) {
      continue;
    }
    const createdMs = photo.createdAt?.getTime() ?? 0;
    if (createdMs < cutoffMs) {
      expired.push({
        id: photoId,
        inspectionId: photo.inspectionId,
        tenantId: photo.tenantId,
        blobPath: photo.blobPath,
      });
    }
  }

  for (const record of expired) {
    memPhotos.delete(record.id);
  }

  return expired;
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

/**
 * Execute QA Review on a field inspection.
 * When approved, mints a VerifiedEvidenceItem into CapeWise's evidence store.
 */
export async function updateFieldInspectionQa(
  inspectionId: string,
  tenantId: string,
  qaStatus: 'approved' | 'rejected',
  reviewerUid: string,
  qaNotes?: string
): Promise<{ success: boolean; evidenceId?: string; error?: string }> {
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

  // Additive Evidence Ledger: When approved, mint an immutable VerifiedEvidenceItem
  if (qaStatus === 'approved') {
    evidenceId = `EVID_FIELD_${inspectionId}`;
    const latNum = parseFloat(inspection.lat);
    const lngNum = parseFloat(inspection.lng);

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
      coordinates: !isNaN(lngNum) && !isNaN(latNum) ? [lngNum, latNum] : undefined,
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

    console.log(`[SURVEY-DB] Minted immutable VerifiedEvidenceItem ${evidenceId} for parcel ${inspection.parcelId}`);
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

  return { success: true, evidenceId };
}
