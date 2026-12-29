/**
 * ============================================================
 * FILE: src/services/agriculture/agricultureComplianceStore.ts
 * PURPOSE:
 *   Tenant-isolated store for SALA Act 70 of 1970 subdivision screening,
 *   DWS WARMS Section 21 water-use checklists, and tenant-scoped Azure
 *   Blob evidence document metadata.
 *
 * RESPONSIBILITIES:
 *   - Enforce strict tenantId scoping on every read and write
 *   - Persist updates best-effort to PostgreSQL (agriculture_compliance_records)
 *     when SQL_HOST is configured while keeping deterministic in-memory state
 *   - Generate safe, tenant-confined Azure Blob paths under
 *     `users/{uid}/tenants/{tenantId}/agriculture/{prclKey}/{filename}`
 *
 * ARCHITECTURE ROLE:
 *   Domain persistence module consumed by `agricultureRoutes.ts`.
 *
 * KEY ELEMENTS:
 *   - AgricultureComplianceStore
 *   - buildTenantScopedAgricultureBlobPath()
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - @/services/agriculture/types
 * ============================================================
 */

import crypto from 'node:crypto';
import type {
  AgriculturalEvidenceDocument,
  AgricultureComplianceRecord,
  SalaStatus,
  WarmsStatus,
} from './types.ts';

export interface ComplianceUpdateInput {
  dealId?: string | null;
  salaStatus?: SalaStatus;
  salaSubdivisionProposed?: boolean;
  salaConsentNumber?: string | null;
  salaNotes?: string | null;
  warmsStatus?: WarmsStatus;
  warmsRegistrationNumber?: string | null;
  warmsSection21Uses?: string[];
  warmsAnnualVolumeM3?: number | null;
}

export interface AddEvidenceInput {
  category: AgriculturalEvidenceDocument['category'];
  fileName: string;
  contentType: string;
  sizeBytes: number;
  blobPath: string;
  status?: AgriculturalEvidenceDocument['status'];
}

export function sanitizeBlobSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '_').slice(0, 120);
}

/**
 * Builds a strictly tenant- and user-confined Azure Blob path so no caller can
 * read or overwrite another tenant's SALA/WARMS evidence documents.
 */
export function buildTenantScopedAgricultureBlobPath(params: {
  uid: string;
  tenantId: string;
  prclKey: string;
  fileName: string;
}): string {
  const safeUid = sanitizeBlobSegment(params.uid);
  const safeTenant = sanitizeBlobSegment(params.tenantId);
  const safePrcl = sanitizeBlobSegment(params.prclKey);
  const safeFile = sanitizeBlobSegment(params.fileName || 'evidence.pdf');
  const uniquePrefix = crypto.randomBytes(4).toString('hex');
  return `users/${safeUid}/tenants/${safeTenant}/agriculture/${safePrcl}/${uniquePrefix}-${safeFile}`;
}

export class AgricultureComplianceStore {
  private readonly records = new Map<string, AgricultureComplianceRecord>();

  private key(tenantId: string, prclKey: string): string {
    return `${tenantId.trim()}::${prclKey.trim().toUpperCase()}`;
  }

  public getOrDefault(tenantId: string, prclKey: string): AgricultureComplianceRecord {
    const k = this.key(tenantId, prclKey);
    const existing = this.records.get(k);
    if (existing) {
      return {
        ...existing,
        warmsSection21Uses: [...existing.warmsSection21Uses],
        evidenceDocuments: existing.evidenceDocuments.map((d) => ({ ...d })),
      };
    }

    return {
      id: `${tenantId}:${prclKey}`,
      tenantId,
      prclKey,
      dealId: null,
      salaStatus: 'screening_required',
      salaSubdivisionProposed: false,
      salaConsentNumber: null,
      salaNotes: null,
      warmsStatus: 'unverified',
      warmsRegistrationNumber: null,
      warmsSection21Uses: [],
      warmsAnnualVolumeM3: null,
      evidenceDocuments: [],
      updatedByUid: 'system',
      updatedAt: new Date(0).toISOString(),
    };
  }

  public async upsert(
    tenantId: string,
    prclKey: string,
    uid: string,
    patch: ComplianceUpdateInput,
  ): Promise<AgricultureComplianceRecord> {
    const current = this.getOrDefault(tenantId, prclKey);
    const updated: AgricultureComplianceRecord = {
      ...current,
      tenantId,
      prclKey,
      dealId: patch.dealId !== undefined ? patch.dealId : current.dealId,
      salaStatus: patch.salaStatus ?? current.salaStatus,
      salaSubdivisionProposed:
        patch.salaSubdivisionProposed !== undefined
          ? patch.salaSubdivisionProposed
          : current.salaSubdivisionProposed,
      salaConsentNumber:
        patch.salaConsentNumber !== undefined
          ? patch.salaConsentNumber
          : current.salaConsentNumber,
      salaNotes: patch.salaNotes !== undefined ? patch.salaNotes : current.salaNotes,
      warmsStatus: patch.warmsStatus ?? current.warmsStatus,
      warmsRegistrationNumber:
        patch.warmsRegistrationNumber !== undefined
          ? patch.warmsRegistrationNumber
          : current.warmsRegistrationNumber,
      warmsSection21Uses:
        patch.warmsSection21Uses !== undefined
          ? [...patch.warmsSection21Uses]
          : current.warmsSection21Uses,
      warmsAnnualVolumeM3:
        patch.warmsAnnualVolumeM3 !== undefined
          ? patch.warmsAnnualVolumeM3
          : current.warmsAnnualVolumeM3,
      updatedByUid: uid,
      updatedAt: new Date().toISOString(),
    };

    this.records.set(this.key(tenantId, prclKey), updated);
    await this.persistSqlBestEffort(updated);
    return this.getOrDefault(tenantId, prclKey);
  }

  public async addEvidenceDocument(
    tenantId: string,
    prclKey: string,
    uid: string,
    input: AddEvidenceInput,
  ): Promise<AgriculturalEvidenceDocument> {
    const current = this.getOrDefault(tenantId, prclKey);
    const doc: AgriculturalEvidenceDocument = {
      id: crypto.randomUUID(),
      tenantId,
      uploadedByUid: uid,
      prclKey,
      category: input.category,
      fileName: input.fileName,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      blobPath: input.blobPath,
      status: input.status ?? 'uploaded',
      uploadedAt: new Date().toISOString(),
    };

    const next: AgricultureComplianceRecord = {
      ...current,
      evidenceDocuments: [...current.evidenceDocuments, doc],
      updatedByUid: uid,
      updatedAt: doc.uploadedAt,
    };

    this.records.set(this.key(tenantId, prclKey), next);
    await this.persistSqlBestEffort(next);
    return doc;
  }

  public listEvidenceForTenant(
    tenantId: string,
    prclKey: string,
  ): AgriculturalEvidenceDocument[] {
    const record = this.getOrDefault(tenantId, prclKey);
    return record.evidenceDocuments.filter((doc) => doc.tenantId === tenantId);
  }

  private async persistSqlBestEffort(record: AgricultureComplianceRecord): Promise<void> {
    if (!process.env.SQL_HOST) return;
    try {
      const [{ db }, { agricultureComplianceRecords }] = await Promise.all([
        import('@/db/index'),
        import('@/db/agricultureSchema'),
      ]);
      await db
        .insert(agricultureComplianceRecords)
        .values({
          id: record.id,
          tenantId: record.tenantId,
          prclKey: record.prclKey,
          dealId: record.dealId,
          salaStatus: record.salaStatus,
          salaSubdivisionProposed: record.salaSubdivisionProposed,
          salaConsentNumber: record.salaConsentNumber,
          salaNotes: record.salaNotes,
          warmsStatus: record.warmsStatus,
          warmsRegistrationNumber: record.warmsRegistrationNumber,
          warmsSection21Uses: record.warmsSection21Uses,
          warmsAnnualVolumeM3: record.warmsAnnualVolumeM3,
          evidenceDocuments: record.evidenceDocuments,
          updatedByUid: record.updatedByUid,
          updatedAt: new Date(record.updatedAt),
        })
        .onConflictDoUpdate({
          target: agricultureComplianceRecords.id,
          set: {
            dealId: record.dealId,
            salaStatus: record.salaStatus,
            salaSubdivisionProposed: record.salaSubdivisionProposed,
            salaConsentNumber: record.salaConsentNumber,
            salaNotes: record.salaNotes,
            warmsStatus: record.warmsStatus,
            warmsRegistrationNumber: record.warmsRegistrationNumber,
            warmsSection21Uses: record.warmsSection21Uses,
            warmsAnnualVolumeM3: record.warmsAnnualVolumeM3,
            evidenceDocuments: record.evidenceDocuments,
            updatedByUid: record.updatedByUid,
            updatedAt: new Date(record.updatedAt),
          },
        });
    } catch {
      // Best-effort SQL upsert
    }
  }
}
