/**
 * ============================================================
 * FILE: src/types/solarAssessment.ts
 * PURPOSE:
 *   Domain models and contracts for FEAT-SOL-001 solar assessment
 *   pipeline (PBI-048). Defines assessment configuration, stage
 *   progress, two-branch comparison results, and SSE stream events.
 *
 * RESPONSIBILITIES:
 *   - AssessmentConfig: user/system configuration for an assessment
 *   - AssessmentResult: full output of a completed assessment
 *   - StageProgress: per-stage SSE progress events
 *   - TwoBranchComparison: CoCT vs Eskom diff (causal primary, ceiling secondary)
 *
 * ARCHITECTURE ROLE:
 *   Core contract consumed by assessmentPipeline.ts, server.ts routes,
 *   and InsightsTab UI component.
 *
 * KEY ELEMENTS:
 *   - AssessmentConfig, AssessmentResult, StageProgress, StageEvent
 *   - TwoBranchComparisonResult, DistributorBranch
 *   - SSE event types for real-time progress streaming
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript contract)
 *
 * CHANGE NOTES:
 *   - Created for FEAT-SOL-001 S3 (assessment pipeline with worker threads).
 *   - Per D-16: astronomy core gate must pass before assessment pipeline runs.
 *   - Per D-35: worker_threads pool keeps Express event loop responsive.
 */

export type DistributorBranch = 'coct' | 'eskom' | 'both';

export type AssessmentStage =
  | 'pvgis'
  | 'astronomy'
  | 'dispatch'
  | 'financing'
  | 'permissions'
  | 'manifest'
  | 'seal'
  | 'pdf';

export type AssessmentStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface AssessmentConfig {
  siteId: string;
  systemKwp: number;
  batteryKwh: number;
  azimuth: number; // 0 = North, 90 = East, 180 = South, 270 = West
  tilt: number; // 0 = flat, 90 = vertical
  distributor: DistributorBranch;
}

export interface StageProgress {
  stage: AssessmentStage;
  progress: number; // 0..100
  message: string;
  durationMs?: number;
  cacheHit?: boolean;
  providerLatencyMs?: number;
}

export interface StageEvent {
  type: 'stage' | 'complete' | 'error';
  stage?: StageProgress;
  assessmentId?: string;
  resultUrl?: string;
  sealedUrl?: string;
  error?: { code: string; message: string };
}

export interface TwoBranchComparisonResult {
  distributor: DistributorBranch;
  causal: {
    totalPvYieldKwh: number;
    totalGridImportKwh: number;
    totalGridExportKwh: number;
    baselineGridCostZar: number;
    actualGridCostZar: number;
    totalSavingsZar: number;
    paybackYears: number;
  };
  ceiling: {
    totalPvYieldKwh: number;
    totalGridImportKwh: number;
    totalGridExportKwh: number;
    baselineGridCostZar: number;
    actualGridCostZar: number;
    totalSavingsZar: number;
    paybackYears: number;
  };
  applicableDistributor: DistributorBranch | null; // null when 'both' and unknown
}

export interface FinancingResult {
  systemCapexZar: number;
  simplePaybackYears: number;
  discountedPaybackYears: number;
  netPresentValueZar: number;
  internalRateOfReturnPercent: number | null;
  totalLifetimeSavingsZar: number;
  assumptions: {
    lifespanYears: number;
    discountRatePercent: number;
    tariffEscalationPercent: number;
    pvDegradationPercent: number;
    opexPercent: number;
  };
}

export interface AssessmentResult {
  assessmentId: string;
  status: AssessmentStatus;
  config: AssessmentConfig;
  twoBranchComparison: TwoBranchComparisonResult;
  financing: FinancingResult;
  permissions: {
    heritage: boolean;
    environmental: boolean;
    buildingControl: boolean;
    utilityRegistration: boolean;
    citations: string[];
  };
  manifest: {
    sources: string[];
    versions: Record<string, string>;
    hashes: Record<string, string>;
    generatedAt: string;
  };
  plainReportUrl: string;
  sealedReportUrl?: string;
  createdAt: string;
  completedAt?: string;
}
