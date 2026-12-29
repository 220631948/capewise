/**
 * ============================================================
 * FILE: src/source_connectors/coctSectionalTitleConnector.ts
 * PURPOSE:
 *   Authoritative ingestion and reconciliation connector matching Deeds Office
 *   sectional plans and CSOS governance metadata against per-unit City of
 *   Cape Town GV2025 municipal valuation rolls.
 *
 * RESPONSIBILITIES:
 *   - Pass every external Deeds Office, CSOS, and CoCT GV2025 record through
 *     `scrubSectionalTitleFeed()` before reconciliation or persistence (POPIA zero-PII)
 *   - Match each Deeds Office section to its independent CoCT GV2025 unit valuation
 *     by normalized `(schemeNumber, sectionNumber)` or `(parentErfId, sectionNumber)`
 *   - Stamp matched units with `valuationZar`, `municipalRollYear`, and
 *     `valuationSource` (`COCT_GV2025_ROLL` or `COCT_SUPPLEMENTARY_ROLL`)
 *   - Leave unmatched units with `valuationZar: null` so downstream rate services
 *     report `ratesProvenance: 'PENDING'` under MPRA Act 6 of 2004 s10(1) & s46
 *   - Preserve explicit per-EUA `statutoryOrigin` (`NOTARIAL_DEED_OF_CESSION` vs
 *     `BODY_CORPORATE_RULE_UNRECORDED`)
 *   - Persist reconciled schemes atomically via `SectionalTitleIngestService`
 *
 * ARCHITECTURE ROLE:
 *   Data operations connector invoked by `POST /api/schemes/reconcile` in
 *   `server.ts` and batch CoCT/Deeds sync jobs.
 *
 * KEY ELEMENTS:
 *   - DeedsOfficeSectionalPlanRecord
 *   - CsosSchemeMetadataRecord
 *   - CoctGv2025UnitValuationRecord
 *   - reconcileDeedsWithCoctGv2025()
 *   - syncReconciledScheme()
 *
 * DEPENDENCIES:
 *   - @/types/sectionalTitle (scrubSectionalTitleFeed, domain contracts)
 *   - @/services/property/SectionalTitleIngestService
 *
 * DATA FLOW:
 *   Input: Raw Deeds Office plan + optional CSOS metadata + CoCT GV2025 roll records
 *   Output: POPIA-scrubbed SectionalTitleIngestPayload & atomic PostgreSQL sync report
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for authoritative CoCT GV2025 & Deeds pipeline.
 * ============================================================
 */

import {
  type SchemeStatus,
  type SectionUseType,
  type EuaType,
  type EuaStatutoryOrigin,
  type ValuationSource,
  type SectionalTitleIngestPayload,
  scrubSectionalTitleFeed,
} from '@/types/sectionalTitle';
import {
  SectionalTitleIngestService,
  sectionalTitleIngestService,
  type IngestionResult,
} from '@/services/property/SectionalTitleIngestService';

export interface DeedsOfficeEuaInput {
  euaType: EuaType;
  euaIdentifier: string;
  floorAreaM2?: number | null;
  notarialDeedNumber?: string | null;
  statutoryOrigin?: EuaStatutoryOrigin;
  metadata?: Record<string, unknown>;
}

export interface DeedsOfficeSectionInput {
  sectionNumber: number;
  doorNumber?: string;
  floorAreaM2: number;
  participationQuota: number;
  floorLevel?: string;
  useType: SectionUseType;
  exclusiveUseAreas?: DeedsOfficeEuaInput[];
  metadata?: Record<string, unknown>;
}

export interface DeedsOfficeSectionalPlanRecord {
  schemeNumber: string;
  name: string;
  parentErfId: string;
  totalSections: number;
  totalFloorAreaSqm: number;
  registrationDate: string;
  status: SchemeStatus;
  staS32_4AlteredQuota?: boolean;
  sg26Code?: string;
  sg21Code?: string;
  sections: DeedsOfficeSectionInput[];
  metadata?: Record<string, unknown>;
}

export interface CsosSchemeMetadataRecord {
  schemeNumber: string;
  csosRegistrationNumber: string;
  bodyCorporateManagingAgent?: string;
  governanceStatus?: string;
  lastAnnualReturnYear?: number;
  metadata?: Record<string, unknown>;
}

export interface CoctGv2025UnitValuationRecord {
  schemeNumber?: string;
  parentErfId?: string;
  sectionNumber: number;
  doorNumber?: string;
  valuationZar: number | null;
  rollYear: number;
  rollType?: 'GV2025' | 'GV2022' | 'SUPPLEMENTARY';
  valuationDate?: string;
  propertyCategory?: string;
  municipalAccountRef?: string;
}

export interface ReconcileSectionalTitleInput {
  tenantId: string;
  idempotencyKey?: string;
  deedsPlan: DeedsOfficeSectionalPlanRecord;
  csosMetadata?: CsosSchemeMetadataRecord | null;
  coctRollRecords: CoctGv2025UnitValuationRecord[];
}

export interface ReconciliationSummary {
  schemeNumber: string;
  totalSections: number;
  matchedUnitCount: number;
  pendingUnitCount: number;
  unmatchedSectionNumbers: number[];
  rollYears: number[];
  payload: SectionalTitleIngestPayload;
}

export interface SyncReconciledSchemeResult {
  ingestion: IngestionResult;
  reconciliation: Omit<ReconciliationSummary, 'payload'>;
}

function normalizeKey(value: string | undefined | null): string {
  return (value ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
}

function resolveValuationSource(record: CoctGv2025UnitValuationRecord): ValuationSource {
  if (record.rollType === 'SUPPLEMENTARY') return 'COCT_SUPPLEMENTARY_ROLL';
  if (record.rollType === 'GV2022' || record.rollYear === 2022) return 'COCT_GV2022_ROLL';
  if (record.rollType === 'GV2025' || record.rollYear === 2025) return 'COCT_GV2025_ROLL';
  return 'MUNICIPAL_ROLL_VERIFIED';
}

function resolveEuaStatutoryOrigin(eua: DeedsOfficeEuaInput): EuaStatutoryOrigin {
  if (eua.statutoryOrigin === 'NOTARIAL_DEED_OF_CESSION') {
    return 'NOTARIAL_DEED_OF_CESSION';
  }
  if (eua.statutoryOrigin === 'BODY_CORPORATE_RULE_UNRECORDED') {
    return 'BODY_CORPORATE_RULE_UNRECORDED';
  }
  // Only mark as registered notarial deed if a notarial deed number is present
  if (typeof eua.notarialDeedNumber === 'string' && eua.notarialDeedNumber.trim().length > 0) {
    return 'NOTARIAL_DEED_OF_CESSION';
  }
  return 'BODY_CORPORATE_RULE_UNRECORDED';
}

/**
 * Scrubs and reconciles Deeds Office sectional plans, CSOS metadata, and
 * CoCT GV2025 municipal roll unit valuations into a single POPIA-clean
 * ingestion payload.
 */
export function reconcileDeedsWithCoctGv2025(
  rawInput: ReconcileSectionalTitleInput,
): ReconciliationSummary {
  // Mandatory POPIA zero-PII scrubbing across all three external feeds
  const deedsPlan = scrubSectionalTitleFeed(rawInput.deedsPlan);
  const csosMetadata = rawInput.csosMetadata
    ? scrubSectionalTitleFeed(rawInput.csosMetadata)
    : null;
  const coctRollRecords = scrubSectionalTitleFeed(rawInput.coctRollRecords ?? []);

  const normSchemeNum = normalizeKey(deedsPlan.schemeNumber);
  const normParentErf = normalizeKey(deedsPlan.parentErfId);

  // Index CoCT GV2025 roll records by (schemeNumber, sectionNumber) and (parentErfId, sectionNumber)
  const rollBySchemeSection = new Map<string, CoctGv2025UnitValuationRecord>();
  const rollByErfSection = new Map<string, CoctGv2025UnitValuationRecord>();

  for (const rec of coctRollRecords) {
    if (!Number.isInteger(rec.sectionNumber) || rec.sectionNumber <= 0) continue;
    if (rec.schemeNumber) {
      rollBySchemeSection.set(`${normalizeKey(rec.schemeNumber)}::${rec.sectionNumber}`, rec);
    }
    if (rec.parentErfId) {
      rollByErfSection.set(`${normalizeKey(rec.parentErfId)}::${rec.sectionNumber}`, rec);
    }
  }

  let matchedUnitCount = 0;
  let pendingUnitCount = 0;
  const unmatchedSectionNumbers: number[] = [];
  const rollYearSet = new Set<number>();

  const reconciledSections = (deedsPlan.sections ?? []).map((sec) => {
    const matchedRoll =
      rollBySchemeSection.get(`${normSchemeNum}::${sec.sectionNumber}`) ??
      rollByErfSection.get(`${normParentErf}::${sec.sectionNumber}`) ??
      null;

    const hasVerifiedValuation =
      matchedRoll !== null &&
      matchedRoll.valuationZar !== null &&
      matchedRoll.valuationZar !== undefined &&
      Number.isFinite(matchedRoll.valuationZar) &&
      matchedRoll.valuationZar > 0;

    if (hasVerifiedValuation && matchedRoll) {
      matchedUnitCount += 1;
      if (Number.isFinite(matchedRoll.rollYear) && matchedRoll.rollYear >= 2000) {
        rollYearSet.add(matchedRoll.rollYear);
      }
    } else {
      pendingUnitCount += 1;
      unmatchedSectionNumbers.push(sec.sectionNumber);
    }

    const sectionMeta: Record<string, unknown> = {
      ...(sec.metadata ?? {}),
    };
    if (hasVerifiedValuation && matchedRoll) {
      if (matchedRoll.valuationDate) sectionMeta.valuationDate = matchedRoll.valuationDate;
      if (matchedRoll.propertyCategory) sectionMeta.propertyCategory = matchedRoll.propertyCategory;
    }

    return {
      sectionNumber: sec.sectionNumber,
      doorNumber: sec.doorNumber ?? matchedRoll?.doorNumber,
      floorAreaM2: sec.floorAreaM2,
      participationQuota: sec.participationQuota,
      floorLevel: sec.floorLevel,
      useType: sec.useType,
      valuationZar: hasVerifiedValuation && matchedRoll ? matchedRoll.valuationZar : null,
      municipalRollYear: hasVerifiedValuation && matchedRoll ? matchedRoll.rollYear : null,
      valuationSource:
        hasVerifiedValuation && matchedRoll ? resolveValuationSource(matchedRoll) : null,
      metadata: sectionMeta,
      exclusiveUseAreas: (sec.exclusiveUseAreas ?? []).map((eua) => ({
        euaType: eua.euaType,
        euaIdentifier: eua.euaIdentifier,
        floorAreaM2: eua.floorAreaM2 ?? null,
        statutoryOrigin: resolveEuaStatutoryOrigin(eua),
        metadata: {
          ...(eua.metadata ?? {}),
          ...(eua.notarialDeedNumber ? { notarialDeedNumber: eua.notarialDeedNumber } : {}),
        },
      })),
    };
  });

  const mergedSchemeMetadata: Record<string, unknown> = {
    ...(deedsPlan.metadata ?? {}),
    ...(deedsPlan.sg26Code ? { sg26Code: deedsPlan.sg26Code } : {}),
    ...(deedsPlan.sg21Code ? { sg21Code: deedsPlan.sg21Code } : {}),
    ...(csosMetadata
      ? {
          csos_registration_number: csosMetadata.csosRegistrationNumber,
          ...(csosMetadata.bodyCorporateManagingAgent
            ? { body_corporate_managing_agent: csosMetadata.bodyCorporateManagingAgent }
            : {}),
          ...(csosMetadata.governanceStatus
            ? { csos_governance_status: csosMetadata.governanceStatus }
            : {}),
          ...(csosMetadata.lastAnnualReturnYear
            ? { csos_last_annual_return_year: csosMetadata.lastAnnualReturnYear }
            : {}),
        }
      : {}),
  };

  const rollYears = Array.from(rollYearSet).sort((a, b) => a - b);
  const idempotencyKey =
    rawInput.idempotencyKey?.trim() ||
    `reconcile:${rawInput.tenantId.trim()}:${normSchemeNum}:${rollYears[rollYears.length - 1] ?? 'pending'}`;

  const payload: SectionalTitleIngestPayload = {
    schemeNumber: deedsPlan.schemeNumber.trim(),
    parentErfId: deedsPlan.parentErfId.trim(),
    tenantId: rawInput.tenantId.trim(),
    idempotencyKey,
    provenance: 'DEEDS_OFFICE_OFFICIAL',
    dataPayload: {
      scheme: {
        schemeNumber: deedsPlan.schemeNumber.trim(),
        name: deedsPlan.name.trim(),
        parentErfId: deedsPlan.parentErfId.trim(),
        totalSections: deedsPlan.totalSections || reconciledSections.length,
        totalFloorAreaSqm: deedsPlan.totalFloorAreaSqm,
        registrationDate: deedsPlan.registrationDate,
        status: deedsPlan.status,
        staS32_4AlteredQuota: Boolean(deedsPlan.staS32_4AlteredQuota),
        metadata: mergedSchemeMetadata,
      },
      sections: reconciledSections,
    },
  };

  return {
    schemeNumber: payload.schemeNumber,
    totalSections: reconciledSections.length,
    matchedUnitCount,
    pendingUnitCount,
    unmatchedSectionNumbers,
    rollYears,
    payload,
  };
}

/**
 * Reconciles Deeds Office + CSOS + CoCT GV2025 feeds and persists the result
 * atomically to PostgreSQL via `SectionalTitleIngestService`.
 */
export async function syncReconciledScheme(
  input: ReconcileSectionalTitleInput,
  ingestService: SectionalTitleIngestService = sectionalTitleIngestService,
): Promise<SyncReconciledSchemeResult> {
  const { payload, ...reconciliation } = reconcileDeedsWithCoctGv2025(input);
  const ingestion = await ingestService.ingestScheme(payload);
  return {
    ingestion,
    reconciliation,
  };
}
