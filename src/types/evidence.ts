/**
 * ============================================================
 * FILE: src/types/evidence.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's types layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/types/evidence.ts
 * PURPOSE:
 *   Domain type contracts and schemas for GeoVerity's Evidence Workbench,
 *   Research Questions, Deterministic Spatial Findings, Publication
 *   Preflight, and Immutable Report Snapshots.
 *
 * RESPONSIBILITIES:
 *   - Define ResearchBrief and ResearchQuestion contracts
 *   - Define VerifiedEvidenceItem with full provenance metadata
 *   - Define SpatialFinding linking deterministic calculations to evidence
 *   - Define ReportPreflightCheck, PreflightResult, and ImmutableReportSnapshot
 *
 * ARCHITECTURE ROLE:
 *   Shared domain contracts for Slices 04-09 (Research -> Evidence ->
 *   GIS Analysis -> Findings -> Report Preflight -> Approval & Delivery).
 *
 * KEY ELEMENTS:
 *   - ResearchBrief, ResearchQuestion
 *   - VerifiedEvidenceItem, EvidenceProvenance
 *   - SpatialFinding, FindingCategory
 *   - ReportPreflightCheck, PreflightResult
 *   - ImmutableReportSnapshot, SignOffApproval
 *
 * DEPENDENCIES:
 *   - ./spatial (LngLatTuple, MunicipalValuationBand, ValuationMatrixResult)
 *
 * DATA FLOW:
 *   Input:
 *     Raw research inquiries, spatial analysis results, field observations
 *   Output:
 *     Type-safe structures consumed by EvidenceFindingService,
 *     ReportPreflightService, and UI components
 *
 * CHANGE NOTES:
 *   - Initial creation for GeoVerity Evidence & Finding pipeline
 *
 * AI AGENT NOTES:
 *   - All spatial coordinates must adhere to EPSG:4326 [lng, lat]
 *   - Provenance fields (source, crs, timestamp) are required
 * ============================================================
 */

import { LngLatTuple, ValuationMatrixResult } from './spatial';

export type EvidenceType = 'statutory_cadastre' | 'field_observation' | 'spatial_buffer' | 'municipal_valuation' | 'zoning_by_law' | 'imagery' | 'document';

export type FindingCategory = 'statutory_compliance' | 'spatial_suitability' | 'municipal_rates' | 'environmental_risk' | 'development_density' | 'infrastructure_access';

export type PreflightStatus = 'PASSED' | 'FAILED' | 'WARNING';

export interface EvidenceProvenance {
  sourceName: string;
  sourceUri?: string;
  sourceCrs: string;
  capturedAt: string;
  collectorUid: string;
  collectorName?: string;
  method: string;
  versionOrFiscalYear?: string;
}

export interface VerifiedEvidenceItem {
  id: string;
  projectId: string;
  propertyId: string; // ERF number or parcel identifier
  type: EvidenceType;
  title: string;
  description: string;
  coordinates?: LngLatTuple;
  provenance: EvidenceProvenance;
  rawPayload?: Record<string, any>;
  verified: boolean;
  verifiedAt?: string;
  verifierUid?: string;
}

export interface ResearchQuestion {
  id: string;
  question: string;
  category: FindingCategory;
  requiredEvidenceTypes: EvidenceType[];
  isResolved: boolean;
  resolutionSummary?: string;
}

export interface ResearchBrief {
  id: string;
  projectId: string;
  propertyId: string;
  title: string;
  objectives: string[];
  questions: ResearchQuestion[];
  createdAt: string;
  updatedAt: string;
}

export interface SpatialFinding {
  id: string;
  projectId: string;
  propertyId: string;
  briefId?: string;
  category: FindingCategory;
  title: string;
  summary: string;
  deterministicCalculation?: {
    method: string;
    inputParameters: Record<string, any>;
    outputMetrics: Record<string, any>;
    valuationMatrix?: ValuationMatrixResult;
  };
  linkedEvidenceIds: string[];
  confidenceScore: number; // 0.0 to 1.0
  severityOrImpact: 'positive' | 'neutral' | 'advisory' | 'high_risk';
  recommendation?: string;
  createdAt: string;
}

export interface ReportPreflightCheck {
  id: string;
  name: string;
  category: 'identity' | 'spatial' | 'evidence' | 'governance';
  passed: boolean;
  severity: 'fatal' | 'warning' | 'info';
  message: string;
  evaluatedAt: string;
}

export interface PreflightResult {
  overallStatus: PreflightStatus;
  canPublish: boolean;
  checks: ReportPreflightCheck[];
  fatalErrorsCount: number;
  warningsCount: number;
  preflightTimestamp: string;
  evaluatedBy: string;
}

export interface SignOffApproval {
  approverUid: string;
  approverEmail: string;
  approverRole: string;
  approvedAt: string;
  signatureSha256: string;
  decisionNotes?: string;
}

export interface ImmutableReportSnapshot {
  snapshotId: string;
  projectId: string;
  propertyId: string;
  reportVersion: string;
  generatedAt: string;
  title: string;
  siteSummary: {
    erfNumber: string;
    suburb: string;
    municipality: string;
    zoning: string;
    valuationZar: number;
    coordinates: LngLatTuple;
  };
  findings: SpatialFinding[];
  evidenceDigest: Array<{
    id: string;
    type: EvidenceType;
    title: string;
    source: string;
  }>;
  preflight: PreflightResult;
  approval?: SignOffApproval;
  contentHashSha256: string;
}
