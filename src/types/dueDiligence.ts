/**
 * ============================================================
 * FILE: src/types/dueDiligence.ts
 * PURPOSE:
 *   Canonical domain types for the CapeWise multimodal legal document
 *   extraction pipeline and deterministic cadastre cross-check engine.
 *
 * RESPONSIBILITIES:
 *   - Define supported legal document types (title_deed, sg_diagram,
 *     zoning_certificate, unknown).
 *   - Define structured extraction output, per-field confidence, and
 *     POPIA redaction summary contracts.
 *   - Define cadastre truth, field-level discrepancy matrix rows
 *     (MATCH | MISMATCH | UNVERIFIED), and persisted due_diligence
 *     StatutoryDossierRecord payload types.
 *
 * ARCHITECTURE ROLE:
 *   Shared contract imported by server extraction/cross-check services,
 *   Express routes, agent-core tools, projectVerification helpers, and
 *   frontend due-diligence UI components.
 * ============================================================
 */

export type DueDiligenceDocumentType =
  | 'title_deed'
  | 'sg_diagram'
  | 'zoning_certificate'
  | 'unknown';

export type CrossCheckStatus = 'MATCH' | 'MISMATCH' | 'UNVERIFIED';

export type FieldConfidence = 'high' | 'medium' | 'low' | 'unreadable';

export interface RedactionSummary {
  ownerNamesRedacted: number;
  saIdNumbersRedacted: number;
  bondAmountsRedacted: number;
}

export interface ExtractedFieldConfidence {
  documentType: FieldConfidence;
  erfNumber: FieldConfidence;
  suburb: FieldConfidence;
  registeredExtentSqm: FieldConfidence;
  zoningCode: FieldConfidence;
  servitudeClauses: FieldConfidence;
  restrictiveConditions: FieldConfidence;
}

export interface ExtractedDocumentFields {
  documentType: DueDiligenceDocumentType;
  erfNumber: string | null;
  suburb: string | null;
  registeredExtentSqm: number | null;
  zoningCode: string | null;
  servitudeClauses: string[];
  restrictiveConditions: string[];
  confidence: ExtractedFieldConfidence;
  unverifiedReasons: Record<string, string>;
  piiRedacted: boolean;
  redactionSummary: RedactionSummary;
}

export type CadastreTruthSource =
  | 'coct-live'
  | 'postgis'
  | 'provided'
  | 'unavailable';

export interface CadastreTruthRecord {
  source: CadastreTruthSource;
  parcelId: string | null;
  erfNumber: string | null;
  suburb: string | null;
  extentSqm: number | null;
  zoningCode: string | null;
  knownServitudes: string[] | null;
  retrievedAt: string;
}

export type DiscrepancyFieldKey =
  | 'erfNumber'
  | 'registeredExtentSqm'
  | 'zoningCode'
  | 'servitudes';

export interface DiscrepancyMatrixRow {
  field: DiscrepancyFieldKey;
  label: string;
  documentValue: string | number | string[] | null;
  cadastreValue: string | number | string[] | null;
  status: CrossCheckStatus;
  numericDeltaSqm?: number | null;
  percentDelta?: number | null;
  advisory: string;
}

export interface DiscrepancySummaryCounts {
  matchCount: number;
  mismatchCount: number;
  unverifiedCount: number;
}

export interface DocumentVerificationResult {
  documentId: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  fallback: boolean;
  warning?: string;
  extracted: ExtractedDocumentFields;
  cadastreTruth: CadastreTruthRecord;
  discrepancyMatrix: DiscrepancyMatrixRow[];
  summary: DiscrepancySummaryCounts;
  advisoryDisclaimer: string;
  verifiedAt: string;
}

export interface DueDiligenceParcelSummary {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  cadastreSource: CadastreTruthSource;
}

export interface DueDiligenceDossierPayload {
  runMode: 'single_parcel' | 'portfolio';
  parcelsChecked: DueDiligenceParcelSummary[];
  documents: DocumentVerificationResult[];
  overallSummary: DiscrepancySummaryCounts & {
    totalDocuments: number;
  };
  advisoryDisclaimer: string;
  executedAt: string;
}

export interface DueDiligenceExtractResponse {
  success: boolean;
  fallback: boolean;
  warning?: string;
  documents: DocumentVerificationResult[];
  overallSummary: DiscrepancySummaryCounts & {
    totalDocuments: number;
  };
  advisoryDisclaimer: string;
}

export interface DueDiligencePortfolioRunResponse extends DueDiligenceExtractResponse {
  projectId: string;
  runMode: 'single_parcel' | 'portfolio';
  parcelsChecked: DueDiligenceParcelSummary[];
  dossierId?: string | null;
  dossierVersion?: number | null;
  persisted: boolean;
}
