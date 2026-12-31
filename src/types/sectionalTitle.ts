/**
 * ============================================================
 * FILE: src/types/sectionalTitle.ts
 * PURPOSE:
 *   Domain models, data contracts, and ingestion types for Sectional
 *   Title Schemes and Unit Disambiguation (PBI-015, FEAT-PROP-001).
 *
 * RESPONSIBILITIES:
 *   - Export SectionalSchemeRecord interface
 *   - Export SectionalUnitRecord interface
 *   - Export ExclusiveUseAreaRecord interface
 *   - Export SectionalSchemeDetailResponse & SectionalSchemeSummaryResponse
 *   - Export SectionalTitleIngestPayload & scrubSectionalTitleFeed helper
 *   - Enforce Sectional Titles Act 95 of 1986 invariants and POPIA zero-PII boundary
 *
 * ARCHITECTURE ROLE:
 *   Domain contract consumed by SectionalTitleService, SectionalTitleIngestService,
 *   Drizzle ORM schema, Express routes, and React UI components.
 *
 * KEY ELEMENTS:
 *   - SectionalSchemeRecord
 *   - SectionalUnitRecord
 *   - ExclusiveUseAreaRecord
 *   - SectionalSchemeDetailResponse
 *   - SectionalTitleIngestPayload
 *   - scrubSectionalTitleFeed()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript definitions and sanitization logic)
 *
 * DATA FLOW:
 *   Input: Raw external deeds feeds or database rows
 *   Output: Typed, POPIA-sanitized domain records
 *
 * CHANGE NOTES:
 *   - 2026-11-01: Initial creation for PBI-015 (FEAT-PROP-001)
 * ============================================================
 */

export type SchemeStatus = 'DRAFT' | 'REGISTERED' | 'AMENDED' | 'CANCELLED';

export type SectionUseType = 'residential' | 'commercial' | 'retail' | 'industrial' | 'mixed';

export type EuaType = 'parking' | 'storeroom' | 'garden' | 'balcony' | 'terrace' | 'yard';

export type EuaStatutoryOrigin = 'NOTARIAL_DEED_OF_CESSION' | 'BODY_CORPORATE_RULE_UNRECORDED';

export type ValuationSource =
  | 'COCT_GV2025_ROLL'
  | 'COCT_GV2022_ROLL'
  | 'COCT_SUPPLEMENTARY_ROLL'
  | 'MUNICIPAL_ROLL_VERIFIED';

export type RatesProvenance = 'PROVENANCE_MUNICIPAL_ROLL' | 'PROVENANCE_DERIVED_ESTIMATE' | 'PENDING';

export type PqIntegrityStatus = 'BALANCED' | 'PQ_ROUNDING_DISCREPANCY' | 'PQ_SUM_INTEGRITY_VIOLATION';

/**
 * Statutory EUA disclosure covering both STSMA Act 8 of 2011 s10(7)(a) Management Rules
 * and s10(7)(b) Conduct Rules alongside Deeds Office registered notarial deeds of cession.
 */
export const STSMA_EUA_DISCLAIMER =
  'Sectional title exclusive use areas (EUAs) distinguish between registered real rights held under ' +
  'notarial deeds of cession filed at the Deeds Office and unregistered allocations conferred under ' +
  'Body Corporate Management Rules (Section 10(7)(a) of the Sectional Titles Schemes Management Act 8 of 2011, ' +
  'unanimous resolution) or Conduct Rules (Section 10(7)(b), special resolution), which are not registered at the Deeds Office.';

export const STATUTORY_PQ_SUM_MIN = 0.9999;
export const STATUTORY_PQ_SUM_MAX = 1.0001;
export const STATUTORY_STA_S32_1_PQ_TOLERANCE = 0.0005;
export const STATUTORY_FLOOR_AREA_SUM_TOLERANCE_M2 = 0.5;

export interface SectionalSchemeRecord {
  id: string;
  schemeNumber: string; // e.g. "SS 124/2018"
  name: string; // e.g. "THE VERGE"
  parentErfId: string; // PRCL_KEY / SG21 erf code (e.g. "WCPTC016000000000930000111")
  totalSections: number;
  totalFloorAreaSqm: number;
  registrationDate: string; // ISO YYYY-MM-DD
  status: SchemeStatus;
  staS32_4AlteredQuota?: boolean; // STA 95 of 1986 s32(4) non-residential / developer-altered quota flag
  tenantId?: string; // Tenant isolation key
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  provenance?: string;
}

export interface ExclusiveUseAreaRecord {
  id: string;
  sectionId: string;
  euaType: EuaType;
  euaIdentifier: string; // e.g. "P12", "B4", "G1"
  floorAreaM2: number | null;
  statutoryOrigin: EuaStatutoryOrigin;
  metadata?: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
}

export interface SectionalUnitRecord {
  id: string;
  schemeId: string;
  sectionNumber: number;
  doorNumber: string | null;
  floorAreaM2: number;
  participationQuota: number; // e.g. 0.023600
  floorLevel: string | null;
  useType: SectionUseType;
  valuationZar?: number | null;
  municipalValuationZar?: number | null;
  municipalRollYear?: number | null;
  valuationSource?: ValuationSource | null;
  derivedValuationZar?: number | null;
  monthlyRatesZar?: number | null;
  ratesProvenance?: RatesProvenance;
  ratesEstimate?: {
    monthlyRatesZar: number;
    statutoryExemptionZar: number;
    formula: string;
    advisory: string;
  } | null;
  exclusiveUseAreas: ExclusiveUseAreaRecord[];
  metadata?: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
}

export interface SectionalSchemeDetailResponse {
  scheme: SectionalSchemeRecord;
  units: SectionalUnitRecord[];
  totalUnitsCount: number;
  pqSum: number;
  pqIntegrityStatus: PqIntegrityStatus;
  euaDisclaimer: string;
  limit: number;
  offset: number;
}

export interface SectionalSchemeSummaryResponse {
  hasSectionalScheme: boolean;
  scheme?: SectionalSchemeRecord;
}

/**
 * Sanitized, scheme-level summary safe for unauthenticated guest screening.
 * Intentionally excludes raw Deeds unit rosters, door lists, EUA arrays,
 * tenant identifiers, and arbitrary metadata.
 */
export interface PublicSectionalSchemePreview {
  schemeNumber: string;
  name: string;
  parentErfId: string;
  status: SchemeStatus;
  registrationDate: string;
  totalSections: number;
  totalFloorAreaSqm: number;
  staS32_4AlteredQuota: boolean;
  pqSum: number;
  pqIntegrityStatus: PqIntegrityStatus;
}

export interface PublicSectionalSchemePreviewResponse {
  hasSectionalScheme: boolean;
  scheme: PublicSectionalSchemePreview | null;
  euaDisclaimer: string;
  rosterAccessNotice: string;
  ratesEstimate?: {
    valuationZar: number | null;
    monthlyRatesZar: number | null;
    statutoryExemptionZar: number | null;
    ratesProvenance: RatesProvenance;
    ratesEstimate: SectionalUnitRecord['ratesEstimate'];
  } | null;
}

export interface SectionalTitleIngestPayload {
  schemeNumber: string;
  parentErfId: string;
  tenantId: string;
  idempotencyKey: string;
  provenance: 'DEMO_FIXTURE_CADASTRE' | 'DEEDS_OFFICE_OFFICIAL';
  dataPayload: {
    scheme: {
      schemeNumber: string;
      name: string;
      parentErfId: string;
      totalSections: number;
      totalFloorAreaSqm: number;
      registrationDate: string;
      status: SchemeStatus;
      staS32_4AlteredQuota?: boolean;
      metadata?: Record<string, unknown>;
    };
    sections: Array<{
      sectionNumber: number;
      doorNumber?: string;
      floorAreaM2: number;
      participationQuota: number;
      floorLevel?: string;
      useType: SectionUseType;
      valuationZar?: number | null;
      municipalRollYear?: number | null;
      valuationSource?: ValuationSource | null;
      metadata?: Record<string, unknown>;
      exclusiveUseAreas?: Array<{
        euaType: EuaType;
        euaIdentifier: string;
        floorAreaM2?: number | null;
        statutoryOrigin?: EuaStatutoryOrigin;
        metadata?: Record<string, unknown>;
      }>;
    }>;
  };
}

/**
 * AGENTS.md §6 & POPIA Statutory Sanitization:
 * Strips all personal identifying information (PII) before ingestion or persistence.
 */
const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function scrubSectionalTitleFeed<T>(rawRecord: T): T {
  const FORBIDDEN_KEYS = new Set([
    'ownerName', 'owner_name', 'buyerName', 'buyer_name',
    'sellerName', 'seller_name', 'idNumber', 'id_number',
    'idNumberHash', 'bondholder', 'bondAmount', 'conveyancer',
    'contactNumber', 'email', 'cellPhone', 'telephone',
    'id_document', 'passportNumber', 'identity_number'
  ]);

  if (Array.isArray(rawRecord)) {
    return rawRecord.map((item) =>
      typeof item === 'object' && item !== null ? scrubSectionalTitleFeed(item) : item
    ) as unknown as T;
  }

  if (typeof rawRecord !== 'object' || rawRecord === null) {
    return rawRecord;
  }

  const cleanEntries: Array<[string, unknown]> = [];
  for (const [k, v] of Object.entries(rawRecord as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k) || PROTOTYPE_POLLUTION_KEYS.has(k)) {
      continue;
    }
    if (Array.isArray(v)) {
      cleanEntries.push([
        k,
        v.map((item) =>
          typeof item === 'object' && item !== null ? scrubSectionalTitleFeed(item) : item
        ),
      ]);
    } else if (typeof v === 'object' && v !== null) {
      cleanEntries.push([k, scrubSectionalTitleFeed(v)]);
    } else {
      cleanEntries.push([k, v]);
    }
  }

  return Object.fromEntries(cleanEntries) as T;
}
