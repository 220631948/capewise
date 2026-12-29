/**
 * ============================================================
 * FILE: src/services/property/SectionalTitleIngestService.ts
 * PURPOSE:
 *   Sectional Title schemes and sections ingestion pipeline (PBI-015).
 *   Enforces Sectional Titles Act 95 of 1986 §32 Participation Quota
 *   integrity, zero-PII POPIA sanitization, and batch idempotency.
 *
 * RESPONSIBILITIES:
 *   - Pre-flight sanitize feeds via scrubSectionalTitleFeed()
 *   - Enforce bounded Participation Quota (PQ) rounding band [0.9999, 1.0001]
 *   - Reject out-of-tolerance batches with PQ_SUM_INTEGRITY_VIOLATION
 *   - Flag Deeds Office fractional rounding with PQ_ROUNDING_DISCREPANCY
 *   - Execute idempotent batch upserts without duplicating sections
 *
 * ARCHITECTURE ROLE:
 *   Ingestion domain service implementing QDR-081 and QDR-127 decisions.
 *   Can be invoked by JobType.SectionalTitleIngest or administrative controllers.
 *
 * KEY ELEMENTS:
 *   - SectionalTitleIngestService
 *   - ingestScheme()
 *
 * DEPENDENCIES:
 *   - src/types/sectionalTitle (SectionalTitleIngestPayload, scrubSectionalTitleFeed, etc.)
 *   - src/services/property/SectionalTitleStore
 *
 * DATA FLOW:
 *   Input: SectionalTitleIngestPayload
 *   Output: Ingestion summary with pqIntegrityStatus and persisted schemeId
 *
 * CHANGE NOTES:
 *   - 2026-11-01: Initial creation for PBI-015 (FEAT-PROP-001)
 *   - 2026-11-30: Tenant isolation (C-2): ingestion requires a valid caller
 *     tenantId and rejects the reserved 'system' tenant; cross-tenant scheme
 *     number / parent erf collisions are rejected with TENANT_MISMATCH.
 */

import { randomUUID } from 'node:crypto';
import {
  type SectionalTitleIngestPayload,
  type SectionalSchemeRecord,
  type SectionalUnitRecord,
  type ExclusiveUseAreaRecord,
  type PqIntegrityStatus,
  scrubSectionalTitleFeed,
} from '@/types/sectionalTitle';
import {
  SectionalTitleStore,
  sectionalTitleStore,
} from '@/services/property/SectionalTitleStore';

export const SCHEME_NUMBER_REGEX = /^SS\s+[0-9]{1,6}\/[0-9]{4}$/;

export interface IngestionResult {
  success: boolean;
  schemeId: string;
  schemeNumber: string;
  pqSum: number;
  pqIntegrityStatus: PqIntegrityStatus;
  sectionsCount: number;
  warnings?: string[];
}

export class SectionalTitleIngestService {
  constructor(private store: SectionalTitleStore = sectionalTitleStore) {}

  /**
   * Confirms an existing scheme record belongs to the ingesting tenant.
   * Cross-tenant ownership is a hard collision rejected with TENANT_MISMATCH.
   * Only the owning tenant id is compared — scheme contents are never exposed
   * through this check.
   */
  private assertSameTenant(schemeId: string, tenantId: string, what: string): string {
    const owningTenant = this.store.getOwningTenantId(schemeId);
    if (owningTenant && owningTenant !== tenantId) {
      const err = new Error(`TENANT_MISMATCH: ${what} is already owned by tenant "${owningTenant}"`);
      (err as any).code = 'TENANT_MISMATCH';
      throw err;
    }
    return schemeId;
  }

  /**
   * Ingests a sectional scheme batch with strict statutory validation.
   */
  public async ingestScheme(rawPayload: SectionalTitleIngestPayload): Promise<IngestionResult> {
    // 1. Enforce zero-PII POPIA sanitization before processing
    const payload = scrubSectionalTitleFeed(rawPayload);
    if (!payload || !payload.schemeNumber || !payload.dataPayload) {
      const err = new Error('INVALID_INGESTION_PAYLOAD: Missing schemeNumber or dataPayload');
      (err as any).code = 'INVALID_PAYLOAD';
      throw err;
    }

    const { schemeNumber, parentErfId, idempotencyKey, provenance, dataPayload, tenantId } = payload;
    const { scheme: schemeData, sections: sectionsData } = dataPayload;

    // Guard: ingestion always runs under a real tenant context. A missing
    // tenantId is an isolation failure, and the reserved 'system' tenant
    // cannot own schemes (SectionalTitleStore.upsertScheme rejects it too).
    if (!tenantId || tenantId === 'system') {
      const err = new Error(
        'Sectional title ingestion requires a valid tenantId: the caller tenant context is mandatory and the reserved "system" tenant cannot own schemes'
      );
      (err as any).code = 'TENANT_REQUIRED';
      throw err;
    }

    if (!SCHEME_NUMBER_REGEX.test(schemeNumber.trim())) {
      const err = new Error(
        `INVALID_SCHEME_NUMBER_FORMAT: Scheme number "${schemeNumber}" does not match required statutory pattern "SS <number>/<year>" (e.g. "SS 124/2018")`
      );
      (err as any).code = 'INVALID_SCHEME_NUMBER_FORMAT';
      throw err;
    }

    if (!Array.isArray(sectionsData)) {
      const err = new Error('INVALID_INGESTION_PAYLOAD: dataPayload.sections must be an array');
      (err as any).code = 'INVALID_PAYLOAD';
      throw err;
    }

    // 2. Validate Participation Quota (PQ) Summing (Sectional Titles Act 95/1986 §32 & QDR-127)
    const pqSumRaw = sectionsData.reduce((acc, s) => acc + (s.participationQuota || 0), 0);
    const pqSum = Number(pqSumRaw.toFixed(6));

    const isDraft = schemeData?.status === 'DRAFT';

    // Bounded PQ rounding band aligned with PostgreSQL trigger fn_validate_scheme_pq_sum: [0.9999, 1.0001]
    if (!isDraft && (pqSum < 0.9999 || pqSum > 1.0001)) {
      const err = new Error(
        `PQ_SUM_INTEGRITY_VIOLATION: Scheme ${schemeNumber} sections sum to PQ ${pqSum.toFixed(4)}, ` +
        `outside allowed rounding band [0.9999, 1.0001] (Section 32 of Sectional Titles Act 95 of 1986 requires participation quotas to sum to 1.0000)`
      );
      (err as any).code = 'PQ_SUM_INTEGRITY_VIOLATION';
      (err as any).pqSum = pqSum;
      throw err;
    }

    let pqIntegrityStatus: PqIntegrityStatus = 'BALANCED';
    const warnings: string[] = [];

    if (pqSum < 0.9999 || pqSum > 1.0001) {
      pqIntegrityStatus = 'PQ_SUM_INTEGRITY_VIOLATION';
      warnings.push(
        `Draft scheme ${schemeNumber} PQ sum ${pqSum.toFixed(4)} is outside the allowed rounding band [0.9999, 1.0001].`
      );
    } else if (Math.abs(pqSum - 1.0000) > 0.00005) {
      pqIntegrityStatus = 'PQ_ROUNDING_DISCREPANCY';
      warnings.push(
        `Scheme ${schemeNumber} PQ sum ${pqSum.toFixed(4)} deviates from unity within allowable rounding band [0.9999, 1.0001].`
      );
    }

    // 3. Resolve existing scheme idempotently, strictly within the caller's
    //    tenant. A scheme number or parent erf already claimed by another
    //    tenant is a hard cross-tenant collision rejected with TENANT_MISMATCH.
    let schemeId: string | null = null;

    if (idempotencyKey) {
      const keyedId = this.store.getSchemeIdByIdempotencyKey(idempotencyKey);
      if (keyedId) {
        schemeId = this.assertSameTenant(keyedId, tenantId, `idempotency key "${idempotencyKey}"`);
      }
    }

    if (!schemeId) {
      const byNumber = this.store.getSchemeByNumber(schemeNumber, tenantId);
      schemeId = byNumber ? byNumber.id : null;
    }

    if (!schemeId) {
      const collidingNumberId = this.store.getSchemeIdByNumber(schemeNumber);
      if (collidingNumberId) {
        schemeId = this.assertSameTenant(
          collidingNumberId,
          tenantId,
          `scheme number "${schemeNumber}"`
        );
      }
    }

    if (!schemeId) {
      const byErf = this.store.getSchemeByParentErf(parentErfId, tenantId);
      schemeId = byErf ? byErf.id : null;
    }

    if (!schemeId) {
      const collidingErfId = this.store.getSchemeIdByParentErf(parentErfId);
      if (collidingErfId) {
        schemeId = this.assertSameTenant(
          collidingErfId,
          tenantId,
          `parent erf "${parentErfId}"`
        );
      }
    }

    if (!schemeId) {
      schemeId = randomUUID();
    }

    const now = new Date().toISOString();
    const schemeRecord: SectionalSchemeRecord = {
      id: schemeId,
      schemeNumber: schemeData.schemeNumber || schemeNumber,
      name: schemeData.name,
      parentErfId: schemeData.parentErfId || parentErfId,
      totalSections: schemeData.totalSections || sectionsData.length,
      totalFloorAreaSqm: schemeData.totalFloorAreaSqm,
      registrationDate: schemeData.registrationDate,
      status: schemeData.status || 'REGISTERED',
      tenantId,
      metadata: schemeData.metadata || {},
      provenance: provenance || 'DEMO_FIXTURE_CADASTRE',
      createdAt: now,
      updatedAt: now,
    };

    // 4. Map and persist sections & EUAs
    const unitRecords: SectionalUnitRecord[] = sectionsData.map((s) => {
      const sectionId = `sec-${schemeId}-${s.sectionNumber}`;
      const euas: ExclusiveUseAreaRecord[] = (s.exclusiveUseAreas || []).map((eua, idx) => ({
        id: `eua-${sectionId}-${idx + 1}`,
        sectionId,
        euaType: eua.euaType,
        euaIdentifier: eua.euaIdentifier,
        floorAreaM2: eua.floorAreaM2 ?? null,
        statutoryOrigin:
          eua.statutoryOrigin === 'NOTARIAL_DEED_OF_CESSION'
            ? 'NOTARIAL_DEED_OF_CESSION'
            : 'BODY_CORPORATE_RULE_UNRECORDED',
        metadata: eua.metadata,
        createdAt: now,
        updatedAt: now,
      }));

      return {
        id: sectionId,
        schemeId,
        sectionNumber: s.sectionNumber,
        doorNumber: s.doorNumber || null,
        floorAreaM2: s.floorAreaM2,
        participationQuota: s.participationQuota,
        floorLevel: s.floorLevel || null,
        useType: s.useType || 'residential',
        valuationZar: s.valuationZar ?? null,
        municipalValuationZar: s.valuationZar ?? null,
        exclusiveUseAreas: euas,
        metadata: s.metadata,
        createdAt: now,
        updatedAt: now,
      };
    });

    this.store.upsertScheme(schemeRecord, idempotencyKey);
    this.store.setSectionsForScheme(schemeId, unitRecords);

    return {
      success: true,
      schemeId,
      schemeNumber,
      pqSum,
      pqIntegrityStatus,
      sectionsCount: unitRecords.length,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }
}

export const sectionalTitleIngestService = new SectionalTitleIngestService();
