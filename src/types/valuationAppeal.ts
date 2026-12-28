/**
 * ============================================================
 * FILE: src/types/valuationAppeal.ts
 * PURPOSE:
 *   Domain interfaces, configurable roll-window registry, and statutory
 *   workflow contracts for City of Cape Town municipal valuation roll
 *   comparisons (GV2022 vs GV2025) and Local Government: Municipal Property
 *   Rates Act (MPRA Act 6 of 2004) Sections 50, 52, 54, and 78 workflows.
 *
 * RESPONSIBILITIES:
 *   - Define valuation roll cycle types (GV2018, GV2022, GV2025, Supplementary)
 *   - Provide configurable CoCT roll-window registry (GV2025 close 2026-04-30,
 *     valuation date 2025-07-01, billing start 2026-07-01, SV01/GV2025 batch)
 *   - Structure valuation roll records with statutory tax calculations
 *   - Formulate anomaly classifications, severity scores, and 3-year CoCT
 *     cycle savings (capped at 4 years per MPRA s32(1)(b)(i))
 *   - Specify MPRA Section 50(1)(c) Form A/B objections, Section 78
 *     supplementary valuation reviews, Section 52 compulsory VAB reviews
 *     (>10% adjustment), and Section 54 VAB appeals (30-day deadline)
 *   - Enforce EPSG:4326 coordinate representation standard
 *
 * ARCHITECTURE ROLE:
 *   Domain layer contracts consumed by src/services/valuationAppealService.ts,
 *   src/server/routes/valuationAppealPacket.ts, server.ts valuation endpoints,
 *   ValuationAppealsPage.tsx, and ValuationAppealStudioDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - ValuationRollCycle, MpraAppealPathway, Section78TriggerCode
 *   - COCT_VALUATION_ROLL_REGISTRY & MPRA_SECTION_78_TRIGGERS
 *   - clampCycleYears, isGeneralRollWindowOpen, evaluateSection52Review,
 *     evaluateSection54Deadline
 *   - ValuationRollRecord, ValuationAnomalyAnalysis, MpraObjectionPayload,
 *     MpraObjectionPacketResponse, SuburbAnomalyScanResult
 *
 * DEPENDENCIES:
 *   - None (pure domain types and deterministic statutory helpers)
 *
 * DATA FLOW:
 *   Input:
 *     Cadastral parcel properties, municipal valuation rolls, and user appeal inputs.
 *   Output:
 *     Validated analysis reports, tax differential matrices, and statutory PDF bundles.
 *
 * CHANGE NOTES:
 *   - 2026-09-04: Created for Track B Statutory Valuation Anomaly & Appeal Engine wave.
 *   - 2026-12-28: Aligned with MPRA Act 6 of 2004 Sections 50(1)(c), 52, 54, and 78;
 *     added configurable roll-window registry and 3-year CoCT cycle savings (4-yr cap).
 *   - Strictly enforces WGS84 [longitude, latitude] coordinate pairs.
 *
 * AI AGENT NOTES:
 *   - Rate factors adhere to AGENTS.md §5 via SpatialComputationService.coctFY2025().
 *   - Never anchor calculations at [0,0] (Null-Island guardrail).
 * ============================================================
 */

export type ValuationRollCycle = 'GV2018' | 'GV2022' | 'GV2025' | 'GV2028' | 'SV01' | 'SV02';

export type MpraAppealPathway = 's50_general' | 's78_supplementary' | 's54_appeal_board';

export type Section78TriggerCode =
  | 'SUBDIVISION_CONSOLIDATION'
  | 'PHYSICAL_DAMAGE_DESTRUCTION'
  | 'CATEGORY_CHANGE'
  | 'MATERIAL_VALUE_CHANGE';

export interface Section78TriggerOption {
  code: Section78TriggerCode;
  statutoryRef: string;
  label: string;
  description: string;
}

export const COCT_REVALUATION_REGISTER_EMAIL = 'valuations@capetown.gov.za';
export const COCT_DEFAULT_CYCLE_YEARS = 3;
export const MPRA_MAX_METRO_CYCLE_YEARS = 4; // MPRA s32(1)(b)(i) metropolitan cap
export const MPRA_SECTION_52_THRESHOLD_PERCENT = 10;
export const MPRA_SECTION_54_WINDOW_DAYS = 30;

export const MPRA_SECTION_78_TRIGGERS: readonly Section78TriggerOption[] = [
  {
    code: 'SUBDIVISION_CONSOLIDATION',
    statutoryRef: 'MPRA s78(1)(c)',
    label: 'Subdivision or Consolidation',
    description: 'Property was subdivided or consolidated after the general valuation date (1 July 2025).',
  },
  {
    code: 'PHYSICAL_DAMAGE_DESTRUCTION',
    statutoryRef: 'MPRA s78(1)(d)',
    label: 'Physical Damage, Demolition, or Destruction',
    description: 'Property suffered substantial physical damage, fire, structural defect, or demolition reducing market value.',
  },
  {
    code: 'CATEGORY_CHANGE',
    statutoryRef: 'MPRA s78(1)(g)',
    label: 'Rating Category or Permitted Use Change',
    description: 'Property rating category changed (e.g. Commercial to Residential) or was misclassified on the roll.',
  },
  {
    code: 'MATERIAL_VALUE_CHANGE',
    statutoryRef: 'MPRA s78(1)(d)/(f)',
    label: 'Material Market Value Change or Clerical Error',
    description: 'Substantial increase or decrease in market value from any cause, or a clerical/valuation roll error requiring supplementary revaluation.',
  },
] as const;

export interface ValuationRollWindowConfig {
  rollId: string;
  rollCycle: ValuationRollCycle;
  label: string;
  valuationDate: string; // ISO YYYY-MM-DD (e.g. '2025-07-01')
  billingStartDate: string; // ISO YYYY-MM-DD (e.g. '2026-07-01')
  objectionOpenDate: string; // ISO YYYY-MM-DD (e.g. '2026-02-20')
  objectionCloseDate: string; // ISO YYYY-MM-DD (e.g. '2026-04-30')
  cycleYears: number; // CoCT 3-year cycle (capped at 4 per MPRA s32(1)(b)(i))
  activeSupplementaryBatch: string; // e.g. 'SV01/GV2025'
  revaluationRegisterEmail: string; // e.g. 'valuations@capetown.gov.za'
}

export const COCT_VALUATION_ROLL_REGISTRY: Record<string, ValuationRollWindowConfig> = {
  GV2025: {
    rollId: 'GV2025',
    rollCycle: 'GV2025',
    label: 'City of Cape Town General Valuation 2025 (GV2025)',
    valuationDate: '2025-07-01',
    billingStartDate: '2026-07-01',
    objectionOpenDate: '2026-02-20',
    objectionCloseDate: '2026-04-30',
    cycleYears: COCT_DEFAULT_CYCLE_YEARS,
    activeSupplementaryBatch: 'SV01/GV2025',
    revaluationRegisterEmail: COCT_REVALUATION_REGISTER_EMAIL,
  },
  GV2028: {
    rollId: 'GV2028',
    rollCycle: 'GV2028',
    label: 'City of Cape Town General Valuation 2028 (GV2028)',
    valuationDate: '2028-07-01',
    billingStartDate: '2029-07-01',
    objectionOpenDate: '2029-02-20',
    objectionCloseDate: '2029-04-30',
    cycleYears: COCT_DEFAULT_CYCLE_YEARS,
    activeSupplementaryBatch: 'SV01/GV2028',
    revaluationRegisterEmail: COCT_REVALUATION_REGISTER_EMAIL,
  },
};

export interface RollWindowEvaluation {
  isOpen: boolean;
  isClosed: boolean;
  isUpcoming: boolean;
  asOfIsoDate: string;
  roll: ValuationRollWindowConfig;
}

export interface Section52ReviewStatus {
  triggered: boolean;
  thresholdPercent: number;
  adjustmentZar: number;
  adjustmentPercent: number;
  statutoryReference: string;
  summary: string;
  checklist: string[];
}

export interface Section54DeadlineStatus {
  decisionNoticeDate: string | null;
  deadlineDate: string | null;
  windowDays: number;
  daysRemaining: number | null;
  isExpired: boolean;
  isValidDate: boolean;
  statutoryReference: string;
  statusMessage: string;
}

/**
 * Clamps valuation cycle years to CoCT's 3-year default and the statutory
 * 4-year metropolitan cap under MPRA Section 32(1)(b)(i).
 */
export function clampCycleYears(cycleYears?: number | null): number {
  if (typeof cycleYears !== 'number' || !Number.isFinite(cycleYears)) {
    return COCT_DEFAULT_CYCLE_YEARS;
  }
  const rounded = Math.floor(cycleYears);
  if (rounded < 1) return 1;
  if (rounded > MPRA_MAX_METRO_CYCLE_YEARS) return MPRA_MAX_METRO_CYCLE_YEARS;
  return rounded;
}

function toIsoDateOnly(input?: Date | string): string {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}/.test(input.trim())) {
    return input.trim().slice(0, 10);
  }
  const d = input instanceof Date ? input : new Date();
  return d.toISOString().slice(0, 10);
}

/**
 * Evaluates whether a general valuation roll objection window is open on `asOfDate`.
 */
export function isGeneralRollWindowOpen(
  rollId: string = 'GV2025',
  asOfDate?: Date | string,
  registry: Record<string, ValuationRollWindowConfig> = COCT_VALUATION_ROLL_REGISTRY
): RollWindowEvaluation {
  const roll = registry[rollId] ?? registry.GV2025;
  const asOfIsoDate = toIsoDateOnly(asOfDate);
  const isUpcoming = asOfIsoDate < roll.objectionOpenDate;
  const isClosed = asOfIsoDate > roll.objectionCloseDate;
  const isOpen = !isUpcoming && !isClosed;

  return {
    isOpen,
    isClosed,
    isUpcoming,
    asOfIsoDate,
    roll,
  };
}

/**
 * Evaluates MPRA Section 52(1)(a) compulsory Valuation Appeal Board review:
 * triggers automatically when a proposed or decided valuation adjustment
 * exceeds 10% of the certified roll value.
 */
export function evaluateSection52Review(
  rollValuationZar: number,
  proposedOrDecidedValuationZar: number
): Section52ReviewStatus {
  const safeRoll = Number.isFinite(rollValuationZar) ? rollValuationZar : 0;
  const safeTarget = Number.isFinite(proposedOrDecidedValuationZar) ? proposedOrDecidedValuationZar : safeRoll;
  const adjustmentZar = Math.abs(safeRoll - safeTarget);
  const adjustmentPercent = safeRoll > 0 ? Number(((adjustmentZar / safeRoll) * 100).toFixed(2)) : 0;
  const triggered = safeRoll > 0 && adjustmentZar * 10 > safeRoll;

  return {
    triggered,
    thresholdPercent: MPRA_SECTION_52_THRESHOLD_PERCENT,
    adjustmentZar,
    adjustmentPercent,
    statutoryReference: 'MPRA Act 6 of 2004 Section 52(1)(a)',
    summary: triggered
      ? `Adjustment of ${adjustmentPercent.toFixed(1)}% exceeds the 10% statutory threshold. Under MPRA Section 52(1)(a), any Municipal Valuer decision adjusting a valuation by more than 10% is automatically referred to the Valuation Appeal Board for compulsory review and confirmation.`
      : `Adjustment of ${adjustmentPercent.toFixed(1)}% is within the 10% threshold and does not trigger automatic Section 52 Valuation Appeal Board referral.`,
    checklist: [
      'Municipal Valuer submits written decision and valuation reasons to the Valuation Appeal Board within 14 days of decision.',
      'Valuation Appeal Board conducts compulsory statutory review and may confirm, amend, or revoke the Municipal Valuer decision.',
      'Monitor Valuation Appeal Board confirmation notice before relying on permanent municipal rates billing adjustments.',
    ],
  };
}

/**
 * Computes the statutory 30-day Section 54 Valuation Appeal Board filing
 * deadline from the Municipal Valuer decision notice date.
 */
export function evaluateSection54Deadline(
  decisionNoticeDate?: string | null,
  asOfDate?: Date | string
): Section54DeadlineStatus {
  const trimmed = typeof decisionNoticeDate === 'string' ? decisionNoticeDate.trim() : '';
  if (!trimmed || !/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return {
      decisionNoticeDate: null,
      deadlineDate: null,
      windowDays: MPRA_SECTION_54_WINDOW_DAYS,
      daysRemaining: null,
      isExpired: false,
      isValidDate: false,
      statutoryReference: 'MPRA Act 6 of 2004 Section 54(2)',
      statusMessage: 'Enter the Municipal Valuer decision notice date to calculate the statutory 30-day Valuation Appeal Board filing deadline.',
    };
  }

  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    return {
      decisionNoticeDate: trimmed,
      deadlineDate: null,
      windowDays: MPRA_SECTION_54_WINDOW_DAYS,
      daysRemaining: null,
      isExpired: false,
      isValidDate: false,
      statutoryReference: 'MPRA Act 6 of 2004 Section 54(2)',
      statusMessage: 'Invalid decision notice date. Use YYYY-MM-DD format.',
    };
  }

  const deadlineMs = parsed.getTime() + MPRA_SECTION_54_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const deadlineDate = new Date(deadlineMs).toISOString().slice(0, 10);
  const asOfIso = toIsoDateOnly(asOfDate);
  const asOfMs = new Date(`${asOfIso}T00:00:00Z`).getTime();
  const daysRemaining = Math.floor((deadlineMs - asOfMs) / (24 * 60 * 60 * 1000));
  const isExpired = daysRemaining < 0;

  return {
    decisionNoticeDate: trimmed,
    deadlineDate,
    windowDays: MPRA_SECTION_54_WINDOW_DAYS,
    daysRemaining,
    isExpired,
    isValidDate: true,
    statutoryReference: 'MPRA Act 6 of 2004 Section 54(2)',
    statusMessage: isExpired
      ? `The statutory 30-day Section 54 appeal window expired on ${deadlineDate} (${Math.abs(daysRemaining)} day(s) overdue). Late appeals require formal condonation motivation or an alternative Section 78 supplementary review.`
      : `Statutory 30-day Section 54 appeal deadline: ${deadlineDate} (${daysRemaining} day(s) remaining).`,
  };
}

export type AnomalySeverity = 'NORMAL' | 'MODERATE' | 'HIGH' | 'CRITICAL';

export type AnomalyType =
  | 'critical_overvaluation'
  | 'moderate_overvaluation'
  | 'undervaluation'
  | 'zoning_category_mismatch'
  | 'extent_discrepancy'
  | 'adverse_encumbrance_unaccounted'
  | 'normal';

export interface ValuationRollRecord {
  rollCycle: ValuationRollCycle;
  valuationDate: string; // e.g., '2022-07-01' or '2025-07-01'
  effectiveDate: string; // e.g., '2023-07-01' or '2026-07-01'
  marketValueZar: number;
  extentM2: number;
  ratingCategory: string; // 'Residential', 'Business & Commercial', 'Industrial'
  zoningCode: string;
  isCommercial: boolean;
  rateFactor: number; // 0.0063 (residential) or 0.0126 (commercial)
  exemptValueZar: number; // R300,000 for residential, 0 for commercial
  taxableValueZar: number;
  monthlyRatesZar: number;
  annualRatesZar: number;
  valuationSource?: string;
  // Dual-Model fields (SAPOA v City of Cape Town, 30 April 2026)
  uniformRateFactor?: number;
  uniformMonthlyRatesZar?: number;
  uniformAnnualRatesZar?: number;
  sapoaLitigationNotice?: string;
}

export interface StatutoryGroundItem {
  code: 'OVERSTATED_MARKET_VALUE' | 'INCORRECT_CATEGORY' | 'EXTENT_MISMATCH' | 'ADVERSE_ENCUMBRANCE';
  label: string;
  statutoryReference: string; // e.g. "MPRA Act 6 of 2004 Section 50(1)(c)"
  description: string;
  strength: 'STRONG' | 'MODERATE' | 'EVIDENTIARY';
  recommendedEvidence: string;
  selected: boolean;
}

export interface ComparableAppealEvidence {
  id: string;
  erfNumber: string;
  address: string;
  suburb: string;
  saleDate: string;
  salePriceZar: number;
  extentM2: number;
  ratePerM2Zar: number;
  distanceMeters: number;
  varianceFromSubjectPercent: number;
  selected: boolean;
}

export interface ValuationAnomalyAnalysis {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  address: string;
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  previousRoll: ValuationRollRecord; // GV2022
  currentRoll: ValuationRollRecord;  // GV2025
  varianceZar: number;
  percentageChange: number;
  suburbMedianPercentageChange: number;
  relativeAnomalyDelta: number; // Percentage points above suburb median
  anomalyType: AnomalyType;
  anomalySeverity: AnomalySeverity;
  anomalyScore: number; // 0-100 severity index
  appealViability: 'HIGH' | 'MODERATE' | 'LOW' | 'UNLIKELY';
  fairMarketEstimateZar: number;
  potentialMonthlySavingsZar: number;
  potentialAnnualSavingsZar: number;
  cycleYears: number; // Default 3 (CoCT cycle), capped at 4 per MPRA s32(1)(b)(i)
  potentialCycleSavingsZar: number;
  section52Review: Section52ReviewStatus;
  statutoryGrounds: StatutoryGroundItem[];
  comparableEvidence: ComparableAppealEvidence[];
  cadastralExtentM2: number;
  rollExtentM2: number;
  hasExtentDiscrepancy: boolean;
  zoningActual: string;
  ratingCategoryRoll: string;
  hasCategoryMismatch: boolean;
  dualModelComparison?: {
    bandedModelMonthlyZar: number;
    bandedModelAnnualZar: number;
    uniformModelMonthlyZar: number;
    uniformModelAnnualZar: number;
    monthlyDifferentialZar: number;
    annualDifferentialZar: number;
    statutoryDisclaimer: string;
  };
  sapoaLitigationNotice?: string;
}

export type MpraObjectionFormType = 'FORM_A_RESIDENTIAL' | 'FORM_B_COMMERCIAL';

export interface ObjectorDetails {
  fullName: string;
  idOrRegistrationNumber: string;
  role: 'OWNER' | 'AUTHORIZED_REPRESENTATIVE' | 'TENANT' | 'ASSET_MANAGER';
  contactPhone: string;
  emailAddress: string;
  postalAddress: string;
  representativeCapacity?: string;
}

export interface MpraObjectionPayload {
  pathway?: MpraAppealPathway;
  rollId?: string;
  cycleYears?: number;
  section78Triggers?: Section78TriggerCode[];
  supplementaryRollBatch?: string;
  decisionNoticeDate?: string;
  decidedValuationZar?: number;
  formType: MpraObjectionFormType;
  erfNumber: string;
  suburb: string;
  allotmentArea?: string;
  streetAddress: string;
  sg21Code?: string;
  objector: ObjectorDetails;
  rollValuationZar: number;
  proposedValuationZar: number;
  currentRatesMonthlyZar: number;
  proposedRatesMonthlyZar: number;
  selectedGrounds: string[];
  motivationNarrative: string;
  selectedComparables: ComparableAppealEvidence[];
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  tenantId?: string;
  dualModelComparison?: {
    bandedModelMonthlyZar: number;
    bandedModelAnnualZar: number;
    uniformModelMonthlyZar: number;
    uniformModelAnnualZar: number;
    monthlyDifferentialZar: number;
    annualDifferentialZar: number;
    statutoryDisclaimer: string;
  };
  sapoaLitigationNotice?: string;
}

export interface MpraObjectionPacketResponse {
  success: boolean;
  packetId: string;
  objectionNumber: string;
  pathway: MpraAppealPathway;
  rollId: string;
  generatedAt: string;
  filename: string;
  pdfBase64: string;
  formType: MpraObjectionFormType;
  summary: {
    erfNumber: string;
    suburb: string;
    currentRollValuationZar: number;
    proposedValuationZar: number;
    valuationReductionZar: number;
    projectedMonthlySavingsZar: number;
    projectedAnnualSavingsZar: number;
    cycleYears: number;
    projectedCycleSavingsZar: number;
    groundsCount: number;
    comparablesCount: number;
    section52Review?: Section52ReviewStatus;
    section54Deadline?: Section54DeadlineStatus;
    supplementaryRollBatch?: string;
    revaluationRegisterEmail?: string;
  };
}

export interface SuburbAnomalyScanItem {
  erfNumber: string;
  address: string;
  suburb: string;
  zoning: string;
  extentM2: number;
  gv2022ValuationZar: number;
  gv2025ValuationZar: number;
  percentageChange: number;
  excessOverSuburbMedian: number;
  anomalySeverity: AnomalySeverity;
  cycleYears: number;
  potentialCycleSavingsZar: number;
  coordinates: [number, number];
}

export interface SuburbAnomalyScanResult {
  suburb: string;
  scannedParcelsCount: number;
  medianSuburbGrowthPercent: number;
  anomalousCount: number;
  cycleYears: number;
  totalPotentialCycleSavingsZar: number;
  anomalies: SuburbAnomalyScanItem[];
}
