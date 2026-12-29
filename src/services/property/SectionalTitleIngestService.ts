/**
 * ============================================================
 * FILE: src/services/property/SectionalTitleIngestService.ts
 * PURPOSE:
 *   Authoritative Sectional Title ingestion pipeline backed by PostgreSQL.
 *   Enforces Sectional Titles Act 95 of 1986 s32(1) Participation Quota
 *   summing (`[0.9999, 1.0001]`) and floor-area-to-PQ proportionality,
 *   STA s32(4) altered-quota exemptions, POPIA zero-PII sanitization,
 *   per-EUA statutory origin preservation, and transactional idempotency.
 *
 * RESPONSIBILITIES:
 *   - Pre-flight sanitize all incoming feeds via `scrubSectionalTitleFeed()`
 *   - Enforce statutory PQ sum band `[0.9999, 1.0001]` aligned with PostgreSQL trigger
 *   - Enforce STA s32(1) floor-area sum and per-section floor-area-to-PQ
 *     proportionality unless `status === 'DRAFT'` or `staS32_4AlteredQuota === true`
 *   - Preserve explicit per-EUA `statutoryOrigin` (fail-closed default:
 *     `BODY_CORPORATE_RULE_UNRECORDED`)
 *   - Persist scheme, sections (with `municipalRollYear` & `valuationSource`),
 *     and EUAs atomically via `ISectionalTitleRepository`
 *
 * ARCHITECTURE ROLE:
 *   Ingestion domain service invoked by `POST /api/schemes/ingest`,
 *   `coctSectionalTitleConnector.ts`, and development CLI seed scripts.
 *
 * KEY ELEMENTS:
 *   - SectionalTitleIngestService
 *   - ingestScheme()
 *   - SCHEME_NUMBER_REGEX
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - @/types/sectionalTitle
 *   - @/db/sectionalTitleRepository
 *
 * DATA FLOW:
 *   Input: SectionalTitleIngestPayload
 *   Output: IngestionResult persisted atomically in PostgreSQL `sectional_title`
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced SectionalTitleStore with PostgreSQL repository,
 *     aligned PQ band to [0.9999, 1.0001], added STA s32(1) proportionality
 *     validation with STA s32(4) flag support, and stopped hardcoding
 *     NOTARIAL_DEED_OF_CESSION on EUAs.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';
import {
  type SectionalTitleIngestPayload,
  type SectionalSchemeRecord,
  type SectionalUnitRecord,
  type ExclusiveUseAreaRecord,
  type PqIntegrityStatus,
  type EuaStatutoryOrigin,
  scrubSectionalTitleFeed,
  STATUTORY_PQ_SUM_MIN,
  STATUTORY_PQ_SUM_MAX,
  STATUTORY_STA_S32_1_PQ_TOLERANCE,
  STATUTORY_FLOOR_AREA_SUM_TOLERANCE_M2,
} from '@/types/sectionalTitle';
import {
  type ISectionalTitleRepository,
  type SchemeOwnershipRef,
  sectionalTitleRepository,
} from '@/db/sectionalTitleRepository';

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

interface CodedError extends Error {
  code?: string;
  pqSum?: number;
}

function createCodedError(message: string, code: string, extra?: { pqSum?: number }): CodedError {
  const err = new Error(message) as CodedError;
  err.code = code;
  if (extra?.pqSum !== undefined) {
    err.pqSum = extra.pqSum;
  }
  return err;
}

export class SectionalTitleIngestService {
  constructor(private readonly repository: ISectionalTitleRepository = sectionalTitleRepository) {}

  private assertSameTenant(
    ownership: SchemeOwnershipRef | null,
    tenantId: string,
    what: string,
  ): string | null {
    if (!ownership) return null;
    if (ownership.tenantId && ownership.tenantId !== tenantId) {
      throw createCodedError(
        `TENANT_MISMATCH: ${what} is already owned by tenant "${ownership.tenantId}"`,
        'TENANT_MISMATCH',
      );
    }
    return ownership.id;
  }

  /**
   * Ingests a sectional scheme batch into PostgreSQL with strict statutory validation.
   */
  public async ingestScheme(rawPayload: SectionalTitleIngestPayload): Promise<IngestionResult> {
    // 1. Enforce zero-PII POPIA sanitization before processing
    const payload = scrubSectionalTitleFeed(rawPayload);
    if (!payload || !payload.schemeNumber || !payload.dataPayload) {
      throw createCodedError(
        'INVALID_INGESTION_PAYLOAD: Missing schemeNumber or dataPayload',
        'INVALID_PAYLOAD',
      );
    }

    const { schemeNumber, parentErfId, idempotencyKey, provenance, dataPayload, tenantId } = payload;
    const { scheme: schemeData, sections: sectionsData } = dataPayload;

    // Guard: ingestion always runs under a real tenant context; 'system' is rejected.
    const cleanTenant = (tenantId ?? '').trim();
    if (!cleanTenant || cleanTenant === 'system') {
      throw createCodedError(
        'Sectional title ingestion requires a valid tenantId: the caller tenant context is mandatory and the reserved "system" tenant cannot own schemes',
        'TENANT_REQUIRED',
      );
    }

    if (!SCHEME_NUMBER_REGEX.test(schemeNumber.trim())) {
      throw createCodedError(
        `INVALID_SCHEME_NUMBER_FORMAT: Scheme number "${schemeNumber}" does not match required statutory pattern "SS <number>/<year>" (e.g. "SS 124/2018")`,
        'INVALID_SCHEME_NUMBER_FORMAT',
      );
    }

    if (!Array.isArray(sectionsData)) {
      throw createCodedError(
        'INVALID_INGESTION_PAYLOAD: dataPayload.sections must be an array',
        'INVALID_PAYLOAD',
      );
    }

    // 2. Validate Participation Quota (PQ) Summing aligned with PostgreSQL trigger [0.9999, 1.0001]
    const pqSumRaw = sectionsData.reduce((acc, s) => acc + (s.participationQuota || 0), 0);
    const pqSum = Number(pqSumRaw.toFixed(6));

    const isDraft = schemeData?.status === 'DRAFT';
    const isAlteredQuota = Boolean(schemeData?.staS32_4AlteredQuota);

    if (!isDraft && (pqSum < STATUTORY_PQ_SUM_MIN || pqSum > STATUTORY_PQ_SUM_MAX)) {
      throw createCodedError(
        `PQ_SUM_INTEGRITY_VIOLATION: Scheme ${schemeNumber} sections sum to PQ ${pqSum.toFixed(4)}, ` +
          `outside statutory tolerance band [${STATUTORY_PQ_SUM_MIN.toFixed(4)}, ${STATUTORY_PQ_SUM_MAX.toFixed(4)}] ` +
          'per Section 32 of Sectional Titles Act 95 of 1986',
        'PQ_SUM_INTEGRITY_VIOLATION',
        { pqSum },
      );
    }

    // 3. Validate STA s32(1) floor-area sum and floor-area-to-PQ proportionality
    //    unless explicitly flagged as STA s32(4) non-residential/developer-altered or DRAFT.
    if (!isDraft && !isAlteredQuota && sectionsData.length > 0) {
      const sumFloorArea = sectionsData.reduce((acc, s) => acc + (s.floorAreaM2 || 0), 0);
      const declaredFloorArea = Number(schemeData.totalFloorAreaSqm ?? 0);

      if (
        sumFloorArea <= 0 ||
        Math.abs(sumFloorArea - declaredFloorArea) > STATUTORY_FLOOR_AREA_SUM_TOLERANCE_M2
      ) {
        throw createCodedError(
          `STA_S32_PROPORTIONALITY_VIOLATION: Scheme ${schemeNumber} section floor areas sum to ${sumFloorArea.toFixed(2)} m² ` +
            `vs declared totalFloorAreaSqm ${declaredFloorArea.toFixed(2)} m² (Section 32(1) of Sectional Titles Act 95 of 1986)`,
          'STA_S32_PROPORTIONALITY_VIOLATION',
        );
      }

      for (const sec of sectionsData) {
        const expectedPq = sec.floorAreaM2 / sumFloorArea;
        if (Math.abs(sec.participationQuota - expectedPq) > STATUTORY_STA_S32_1_PQ_TOLERANCE) {
          throw createCodedError(
            `STA_S32_PROPORTIONALITY_VIOLATION: Scheme ${schemeNumber} section ${sec.sectionNumber} ` +
              `(${sec.floorAreaM2} m²) has PQ ${sec.participationQuota.toFixed(4)} vs expected floor-area ratio ` +
              `${expectedPq.toFixed(6)} (Section 32(1) of Sectional Titles Act 95 of 1986; set staS32_4AlteredQuota: true for STA s32(4) schemes)`,
            'STA_S32_PROPORTIONALITY_VIOLATION',
          );
        }
      }
    }

    let pqIntegrityStatus: PqIntegrityStatus = 'BALANCED';
    const warnings: string[] = [];

    if (pqSum < STATUTORY_PQ_SUM_MIN || pqSum > STATUTORY_PQ_SUM_MAX) {
      pqIntegrityStatus = 'PQ_SUM_INTEGRITY_VIOLATION';
      warnings.push(
        `Draft scheme ${schemeNumber} PQ sum ${pqSum.toFixed(4)} is outside the statutory rounding band [${STATUTORY_PQ_SUM_MIN.toFixed(4)}, ${STATUTORY_PQ_SUM_MAX.toFixed(4)}].`,
      );
    } else if (Math.abs(pqSum - 1.0) > 0.00005) {
      pqIntegrityStatus = 'PQ_ROUNDING_DISCREPANCY';
      warnings.push(
        `Scheme ${schemeNumber} PQ sum ${pqSum.toFixed(4)} deviates from unity within allowable Deeds Office rounding band [${STATUTORY_PQ_SUM_MIN.toFixed(4)}, ${STATUTORY_PQ_SUM_MAX.toFixed(4)}].`,
      );
    }

    // 4. Resolve existing scheme idempotently within the caller's tenant boundary.
    //    Cross-tenant scheme number / parent erf / idempotency key collisions fail with TENANT_MISMATCH.
    let schemeId: string | null = null;

    if (idempotencyKey) {
      const keyed = await this.repository.getSchemeOwnershipByIdempotencyKey(idempotencyKey);
      schemeId = this.assertSameTenant(keyed, cleanTenant, `idempotency key "${idempotencyKey}"`);
    }

    if (!schemeId) {
      const byNumber = await this.repository.getSchemeOwnershipByNumber(schemeNumber);
      schemeId = this.assertSameTenant(byNumber, cleanTenant, `scheme number "${schemeNumber}"`);
    }

    if (!schemeId) {
      const byErf = await this.repository.getSchemeOwnershipByParentErf(parentErfId);
      schemeId = this.assertSameTenant(byErf, cleanTenant, `parent erf "${parentErfId}"`);
    }

    if (!schemeId) {
      schemeId = randomUUID();
    }

    const now = new Date().toISOString();
    const schemeRecord: SectionalSchemeRecord = {
      id: schemeId,
      schemeNumber: (schemeData.schemeNumber || schemeNumber).trim(),
      name: schemeData.name.trim(),
      parentErfId: (schemeData.parentErfId || parentErfId).trim(),
      totalSections: schemeData.totalSections || sectionsData.length,
      totalFloorAreaSqm: schemeData.totalFloorAreaSqm,
      registrationDate: schemeData.registrationDate,
      status: schemeData.status || 'REGISTERED',
      staS32_4AlteredQuota: isAlteredQuota,
      tenantId: cleanTenant,
      metadata: schemeData.metadata || {},
      provenance: provenance || 'DEEDS_OFFICE_OFFICIAL',
      createdAt: now,
      updatedAt: now,
    };

    // 5. Map sections & EUAs preserving explicit per-EUA statutoryOrigin and roll valuation provenance
    const unitRecords: SectionalUnitRecord[] = sectionsData.map((s) => {
      const sectionId = randomUUID();
      const euas: ExclusiveUseAreaRecord[] = (s.exclusiveUseAreas || []).map((eua) => {
        const origin: EuaStatutoryOrigin =
          eua.statutoryOrigin === 'NOTARIAL_DEED_OF_CESSION'
            ? 'NOTARIAL_DEED_OF_CESSION'
            : 'BODY_CORPORATE_RULE_UNRECORDED';
        return {
          id: randomUUID(),
          sectionId,
          euaType: eua.euaType,
          euaIdentifier: eua.euaIdentifier,
          floorAreaM2: eua.floorAreaM2 ?? null,
          statutoryOrigin: origin,
          metadata: eua.metadata ?? {},
          createdAt: now,
          updatedAt: now,
        };
      });

      const verifiedValuation =
        s.valuationZar !== null && s.valuationZar !== undefined && Number.isFinite(s.valuationZar) && s.valuationZar > 0
          ? s.valuationZar
          : null;

      return {
        id: sectionId,
        schemeId,
        sectionNumber: s.sectionNumber,
        doorNumber: s.doorNumber || null,
        floorAreaM2: s.floorAreaM2,
        participationQuota: s.participationQuota,
        floorLevel: s.floorLevel || null,
        useType: s.useType || 'residential',
        valuationZar: verifiedValuation,
        municipalValuationZar: verifiedValuation,
        municipalRollYear: verifiedValuation ? (s.municipalRollYear ?? null) : null,
        valuationSource: verifiedValuation ? (s.valuationSource ?? null) : null,
        exclusiveUseAreas: euas,
        metadata: s.metadata ?? {},
        createdAt: now,
        updatedAt: now,
      };
    });

    const persisted = await this.repository.upsertSchemeWithSections(
      schemeRecord,
      unitRecords,
      idempotencyKey,
    );

    return {
      success: true,
      schemeId: persisted.schemeId,
      schemeNumber: schemeRecord.schemeNumber,
      pqSum,
      pqIntegrityStatus,
      sectionsCount: unitRecords.length,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }
}

export const sectionalTitleIngestService = new SectionalTitleIngestService();
