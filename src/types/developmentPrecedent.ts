/**
 * ============================================================
 * FILE: src/types/developmentPrecedent.ts
 * PURPOSE: Domain contracts for statutory development precedent — the official
 *          City of Cape Town building-plan approval history for a parcel.
 * RESPONSIBILITIES:
 *   - Define the evidence-tier union that separates an official municipal
 *     record from an absence of record, from an upstream failure.
 *   - Define the approval-record shape returned to the client.
 *   - Define the aggregate precedent summary derived from those records.
 *   - Carry mandatory attribution and the no-clearance statutory notice.
 * ARCHITECTURE ROLE:
 *   Canonical types consumed by the development-precedent service, the Express
 *   route, the drawer card, and the focused test suite.
 * KEY ELEMENTS:
 *   - DevelopmentPrecedentEvidenceTier
 *   - DevelopmentPrecedentRecord
 *   - DevelopmentPrecedentResult
 * DEPENDENCIES: none (pure type declarations)
 * DATA FLOW:
 *   Input:  none (declarations only)
 *   Output: typed contracts shared by service, route, and card
 * CHANGE NOTES:
 *   - 2026-11-30: Initial release. Backs the development-precedent vertical
 *     built on the official CoCT "Building Plan Approvals 2014 to 2026"
 *     register (ArcGIS Online item a9a32e2ecc074b318ee0ad136fb7e2af).
 * AI AGENT NOTES:
 *   - An absence of approval history is NOT a clearance, a refusal, or a zero.
 *     It is the absence of a record in this register, and must render as such.
 *   - Never infer an approval from a submission, or a completion from an
 *     approval. The register's own field semantics are authoritative.
 * ============================================================
 */

/**
 * How strong the returned evidence is.
 *
 * - TIER_1_OFFICIAL_REGISTER — the official municipal register returned rows
 *   for this parcel. This is the only tier that carries statutory weight.
 * - NO_RECORD_ON_REGISTER — the register was reached and answered, but holds no
 *   approval history for this parcel. Absence of record, never a clearance.
 * - UPSTREAM_UNAVAILABLE — the register could not be reached or returned an
 *   unusable response. No inference is drawn from this state.
 */
export type DevelopmentPrecedentEvidenceTier =
  | 'TIER_1_OFFICIAL_REGISTER'
  | 'NO_RECORD_ON_REGISTER'
  | 'UPSTREAM_UNAVAILABLE';

/**
 * The lifecycle state of one approval case, taken from the register's own
 * dates. The register exposes separate submission, approval, commencement and
 * completion dates, so the stage is derived rather than assumed.
 */
export type DevelopmentPrecedentStage =
  | 'SUBMITTED'
  | 'APPROVED'
  | 'COMMENCED'
  | 'COMPLETED'
  | 'UNKNOWN_STAGE';

export interface DevelopmentPrecedentRecord {
  /** The register's own case identifier. Never synthesised. */
  caseId: string;
  caseType: string | null;
  typeOfWorkDescription: string | null;
  /** ISO-8601 date string, or null when the register has no value. */
  submissionDate: string | null;
  approvalDate: string | null;
  commencementDate: string | null;
  completionDate: string | null;
  /** Square metres of new work as recorded, or null. */
  areaOfNewWorkM2: number | null;
  /** Number of units as recorded, or null. */
  numberOfUnits: number | null;
  /** Declared building work value in ZAR as recorded, or null. */
  buildingWorkValueZar: number | null;
  financialYear: string | null;
  districtOffice: string | null;
  /** The lifecycle stage derived from the register's own dates. */
  stage: DevelopmentPrecedentStage;
}

export interface DevelopmentPrecedentSummary {
  /** Number of approval cases on record. Zero only with NO_RECORD_ON_REGISTER. */
  approvalCount: number;
  /** Distinct cases that reached an approval date. */
  approvedCount: number;
  /** Distinct cases that reached a completion date. */
  completedCount: number;
  /** Sum of recorded new-work area in m², or null when nothing was recorded. */
  totalRecordedAreaM2: number | null;
  /** Sum of recorded building work value in ZAR, or null. */
  totalRecordedValueZar: number | null;
  /** Earliest submission date on record, or null. */
  earliestSubmissionDate: string | null;
  /** Latest submission date on record, or null. */
  latestSubmissionDate: string | null;
}

export interface DevelopmentPrecedentResult {
  /** The parcel this result describes. */
  parcelSg26: string | null;
  /** The erf number used for the lookup, as supplied by the cadastral layer. */
  erfNumber: string | null;
  /** The suburb label used for the lookup, as supplied by the cadastral layer. */
  suburb: string | null;
  evidenceTier: DevelopmentPrecedentEvidenceTier;
  /** Empty when the tier is not TIER_1_OFFICIAL_REGISTER. */
  records: DevelopmentPrecedentRecord[];
  /** Null when the tier is not TIER_1_OFFICIAL_REGISTER. */
  summary: DevelopmentPrecedentSummary | null;
  /** Present only when the tier is UPSTREAM_UNAVAILABLE. */
  unavailableReason: 'timeout' | 'upstream_error' | 'invalid_response' | null;
  /** Dated provenance for the exact dataset and query that produced this result. */
  provenance: {
    provider: string;
    dataset: string;
    datasetItemId: string;
    serviceUrl: string;
    retrievedAt: string;
    licence: string;
    attribution: string;
    /** Documents the register's own coverage window, as published. */
    registerCoverage: string;
  };
  /** Mandatory notice. Present on every result, including empty ones. */
  statutoryNotice: string;
}

export type DevelopmentPrecedentCountBand = 'none' | '1-2' | '3-5' | '6+';

export type DevelopmentPrecedentActivityWindow = 'recent' | 'historical' | 'none';

/**
 * Coarse, anonymized, non-PII public teaser summary returned to unauthenticated
 * guests. Never includes case identifiers, dates, building values, floor areas,
 * district office metadata, applicant details, or gated commercial ODP fields.
 */
export interface DevelopmentPrecedentTeaserSummary {
  evidenceTier: DevelopmentPrecedentEvidenceTier;
  hasRecords: boolean;
  recordCountBand: DevelopmentPrecedentCountBand;
  hasCompletedWorks: boolean;
  latestActivityWindow: DevelopmentPrecedentActivityWindow;
  commercialClearanceApproved: boolean;
  statutoryNotice: string;
}
