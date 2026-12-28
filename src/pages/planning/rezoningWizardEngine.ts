/**
 * ============================================================
 * FILE: src/pages/planning/rezoningWizardEngine.ts
 * PURPOSE:
 *   Pure-TypeScript PermitWise orchestration, overlay screening adapter,
 *   PII-scrubbed motivation prompt builder, and LUM01 Pre-Application &
 *   Section 99 Motivation Pack PDF options builder for RezoningWizard.
 *
 * RESPONSIBILITIES:
 *   - Expose all 12 verified DMS 2015 base zones dynamically from DMS_2015_RULES_MATRIX.
 *   - Define the 6 MPBL Section 42 application pathways and supplemental LUM01 checklists.
 *   - Validate EPSG:4326 [lng, lat] coordinates (rejecting Null Island [0, 0]) before
 *     running fetchLiveHeritageScreening and EnvironmentalHazardService.evaluateCoordinate.
 *   - Feed heritage and environmental outputs as subScreeners into
 *     StatutoryHardBlockerService.evaluate and score all 6 envelope dimensions via
 *     DepartureDeltaService.evaluateDepartures with <= 25 fatal blocker capping.
 *   - Classify land use prerequisites and curated checklists via ConsentPrerequisiteService.
 *   - Scrub all parcel payloads via geminiService.scrubParcelData before LLM prompt creation.
 *   - Build structured LUM01 Pre-Application & Section 99 Motivation Pack PDF options.
 *
 * ARCHITECTURE ROLE:
 *   Domain bridge module consumed by src/pages/planning/RezoningWizard.tsx and tested
 *   directly by unit suites without DOM dependencies.
 * ============================================================
 */

import {
  DMS_2015_RULES_MATRIX,
  type DmsZoneCategory,
  type DmsZoneRules,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  ConsentPrerequisiteService,
  type ConsentPrerequisiteResult,
} from '@/services/permitwise/ConsentPrerequisiteService';
import {
  getChecklistForVerdict,
  type ChecklistItem,
} from '@/services/permitwise/consentPrerequisiteChecklist';
import {
  DepartureDeltaService,
  type DepartureEvaluationResult,
  type ParcelSpatialContext,
  type ProposedBuildingEnvelope,
} from '@/services/permitwise/DepartureDeltaService';
import {
  StatutoryHardBlockerService,
  type BlockerEvidenceStatus,
  type StatutoryBlockerAssessment,
  type SubScreenerAdapters,
} from '@/services/permitwise/StatutoryHardBlockerService';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import {
  ENVIRONMENTAL_DISCLAIMERS,
  type EnvironmentalHazardResult,
} from '@/types/environmentalHazard';
import {
  fetchLiveHeritageScreening,
  type StatutoryClientDeps,
} from '@/services/statutoryDossierClient';
import type {
  HeritageCheckOptions,
  HeritageStatusResult,
} from '@/services/planning/HeritageService';
import { geminiService } from '@/services/geminiService';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';
import type {
  StatutoryDossierProvenance,
  StatutoryHeritageSource,
  StatutoryParcelSource,
} from '@/types/statutoryDossier';
import type { StatutorySummaryPdfOptions } from '@/services/dossierPdfService';

export type MpblApplicationPathway =
  | 'rezoning'
  | 'consent_use'
  | 'permanent_departure'
  | 'subdivision'
  | 'consolidation'
  | 'restrictive_title';

export interface MpblPathwayDefinition {
  id: MpblApplicationPathway;
  label: string;
  section: string;
  description: string;
  supplementalChecklist: Array<{
    id: string;
    label: string;
    description: string;
    citation: string;
  }>;
}

export const MPBL_APPLICATION_PATHWAYS: readonly MpblPathwayDefinition[] = [
  {
    id: 'rezoning',
    label: 'Rezoning',
    section: 'MPBL Section 42(a)',
    description: 'Change base zoning classification under the Development Management Scheme (DMS 2015).',
    supplementalChecklist: [],
  },
  {
    id: 'consent_use',
    label: 'Consent Use',
    section: 'MPBL Section 42(i)',
    description: 'Authorise a land use listed as a consent use within the existing base zone.',
    supplementalChecklist: [],
  },
  {
    id: 'permanent_departure',
    label: 'Permanent Departure',
    section: 'MPBL Section 42(b)',
    description: 'Relax development rules (height, floor factor, coverage, setbacks, or parking).',
    supplementalChecklist: [],
  },
  {
    id: 'subdivision',
    label: 'Subdivision',
    section: 'MPBL Section 42(d)',
    description: 'Divide an existing erf into two or more new cadastral portions.',
    supplementalChecklist: [
      {
        id: 'CHK-SUB-01',
        label: 'Draft Plan of Subdivision (Land Surveyor)',
        description: 'Scale subdivision plan showing proposed portion extents, dimensions, servitudes, and street access.',
        citation: 'CoCT MPBL 2015 s42(d) & s53',
      },
      {
        id: 'CHK-SUB-02',
        label: 'Civil Services & Access Feasibility Report',
        description: 'Confirmation of independent water, sewer, stormwater, and vehicular access to each subdivided portion.',
        citation: 'CoCT MPBL 2015 s54 & s65',
      },
    ],
  },
  {
    id: 'consolidation',
    label: 'Consolidation',
    section: 'MPBL Section 42(f)',
    description: 'Combine two or more contiguous erven into a single consolidated cadastral erf.',
    supplementalChecklist: [
      {
        id: 'CHK-CON-01',
        label: 'Draft Plan of Consolidation (Land Surveyor)',
        description: 'Surveyor diagram illustrating constituent erven, common boundaries to be cancelled, and combined extent.',
        citation: 'CoCT MPBL 2015 s42(f)',
      },
      {
        id: 'CHK-CON-02',
        label: 'Bondholder Consent & Title Deeds for All Constituent Erven',
        description: 'Registered title deeds and mortgage bondholder consent letters for each erf being consolidated.',
        citation: 'CoCT MPBL 2015 s71',
      },
    ],
  },
  {
    id: 'restrictive_title',
    label: 'Removal / Amendment of Restrictive Title Conditions',
    section: 'MPBL Section 42(g)',
    description: 'Remove, suspend, or amend restrictive conditions registered in the property title deed.',
    supplementalChecklist: [
      {
        id: 'CHK-RTC-01',
        label: 'Conveyancer Certificate & Full Title Deed Extract',
        description: 'Certified conveyancer report identifying every restrictive condition, its origin, and beneficiaries.',
        citation: 'CoCT MPBL 2015 s42(g) & s48',
      },
      {
        id: 'CHK-RTC-02',
        label: 'LUPA Section 39(5) & SPLUMA Section 47 Motivation',
        description: 'Statutory motivation addressing financial, personal, and social benefit of removing or amending the condition.',
        citation: 'WC LUPA 3 of 2014 s39(5) & SPLUMA s47',
      },
    ],
  },
];

export const HERITAGE_UNMAPPED_SAFE_HARBOR_NOTICE =
  'Outside mapped HPOZ extent. Note: Outside mapped overlay does not imply heritage-clear; Section 34 NHRA 60-year structure review applies province-wide.';

export const ENVIRONMENTAL_UNMAPPED_SAFE_HARBOR_NOTICE =
  ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT;

export const ENVIRONMENTAL_PROMULGATED_SOURCE_ID = 'coct-environmental-hazards-promulgated';

export const WIZARD_STATUTORY_SAFE_HARBOR_DISCLAIMER =
  'STATUTORY ADVISORY: This tool is an automated spatial planning pre-screening engine. It does NOT constitute a formal Land Use Planning Application under Section 42 of the City of Cape Town Municipal Planning By-law (MPBL 2015), nor does it replace professional planning work reserved under Section 41 of the Planning Profession Act 36 of 2002. Statutory applications must be compiled and submitted by an accredited SACPLAN Professional Planner. Unmapped overlay results never imply a parcel is heritage-clear or flood-clear.';

export interface DmsZoneOption {
  code: string;
  name: string;
  category: DmsZoneCategory;
  label: string;
  rules: DmsZoneRules;
}

/**
 * Returns all 12 verified DMS 2015 base zones dynamically from DMS_2015_RULES_MATRIX.
 */
export function getDmsZoneOptions(): DmsZoneOption[] {
  return Object.values(DMS_2015_RULES_MATRIX).map((rules) => ({
    code: rules.code,
    name: rules.name,
    category: rules.category,
    label: `${rules.code} — ${rules.name}`,
    rules,
  }));
}

export interface WizardOverlayScreeningResult {
  coordinatesValid: boolean;
  coordinateError: string | null;
  heritage: HeritageStatusResult | null;
  environmental: EnvironmentalHazardResult | null;
  heritageSource: StatutoryHeritageSource | null;
  environmentalSource: string | null;
  safeHarborNotices: string[];
}

export interface OverlayScreeningDeps {
  fetchHeritage?: (
    parcelId: string,
    coordinates: [number, number],
    options?: HeritageCheckOptions,
    deps?: StatutoryClientDeps
  ) => Promise<HeritageStatusResult>;
  evaluateEnvironmental?: (
    lngLat: [number, number]
  ) => EnvironmentalHazardResult;
  clientDeps?: StatutoryClientDeps;
}

/**
 * Validates EPSG:4326 [lng, lat] coordinates (rejecting Null Island [0, 0]) and executes
 * live heritage screening and environmental hazard screening.
 */
export async function runWizardOverlayScreening(
  parcelId: string,
  coordinates: [number, number] | null | undefined,
  options?: HeritageCheckOptions,
  deps: OverlayScreeningDeps = {}
): Promise<WizardOverlayScreeningResult> {
  const validCoords = extractValidLngLat(coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!validCoords) {
    return {
      coordinatesValid: false,
      coordinateError:
        'Parcel coordinates failed EPSG:4326 validation (Null Island [0, 0] or out-of-bounds coordinates rejected).',
      heritage: null,
      environmental: null,
      heritageSource: null,
      environmentalSource: null,
      safeHarborNotices: [
        HERITAGE_UNMAPPED_SAFE_HARBOR_NOTICE,
        ENVIRONMENTAL_UNMAPPED_SAFE_HARBOR_NOTICE,
      ],
    };
  }

  const fetchHeritage = deps.fetchHeritage ?? fetchLiveHeritageScreening;
  const evaluateEnv =
    deps.evaluateEnvironmental ??
    ((coords: [number, number]) => EnvironmentalHazardService.evaluateCoordinate(coords));

  const [heritage, environmental] = await Promise.all([
    fetchHeritage(parcelId || 'erf-unknown', validCoords, options, deps.clientDeps),
    Promise.resolve(evaluateEnv(validCoords)),
  ]);

  const heritageSource: StatutoryHeritageSource =
    heritage.dataSource === 'cct-odp-split3-live'
      ? 'cct-odp-split3-live'
      : 'cct-hpoz-static-seed';

  const environmentalSource =
    environmental.verdict === 'UNKNOWN' ? null : ENVIRONMENTAL_PROMULGATED_SOURCE_ID;

  const safeHarborNotices: string[] = [];
  if (
    heritage.verdict === 'OUTSIDE_MAPPED_EXTENT' ||
    heritage.verdict === 'UNKNOWN_COVERAGE'
  ) {
    safeHarborNotices.push(HERITAGE_UNMAPPED_SAFE_HARBOR_NOTICE);
  }
  if (
    environmental.verdict === 'NO_MAPPED_INTERSECTION' ||
    environmental.verdict === 'UNKNOWN'
  ) {
    safeHarborNotices.push(ENVIRONMENTAL_UNMAPPED_SAFE_HARBOR_NOTICE);
  }

  return {
    coordinatesValid: true,
    coordinateError: null,
    heritage,
    environmental,
    heritageSource,
    environmentalSource,
    safeHarborNotices,
  };
}

export interface WizardEvaluationInput {
  erfNumber: string;
  parcelId: string;
  suburb: string;
  extentM2: number;
  currentZoning: string;
  proposedZoning: string;
  applicationPathways: MpblApplicationPathway[];
  proposedLandUseIntent: string;
  expectedUnits: number;
  proposedCoveragePercent: number;
  proposedHeightMeters: number;
  proposedFar: number;
  proposedParkingBays: number;
  streetSetbackMeters: number;
  commonBoundarySetbackMeters: number;
  coordinates: [number, number];
  parcelProvenance: StatutoryParcelSource;
  heritageScreening?: HeritageStatusResult | null;
  environmentalScreening?: EnvironmentalHazardResult | null;
}

export interface Lum01ChecklistEntry {
  id: string;
  label: string;
  description: string;
  required: boolean;
  citation: string;
  pathwaySource: string;
}

export interface WizardPermitWiseEvaluation {
  departureResult: DepartureEvaluationResult;
  blockerAssessment: StatutoryBlockerAssessment;
  prerequisiteResult: ConsentPrerequisiteResult;
  effectiveFeasibilityScore: number;
  fatalBlockerActive: boolean;
  mergedChecklist: Lum01ChecklistEntry[];
  safeHarborNotices: string[];
}

const sharedPrerequisiteService = new ConsentPrerequisiteService();

function mapHeritageVerdictToSubScreener(
  verdict: HeritageStatusResult['verdict']
): NonNullable<SubScreenerAdapters['heritageScreener']>['verdict'] {
  if (verdict === 'INSIDE_MAPPED_HPOZ') return 'INSIDE_MAPPED_HPOZ';
  if (verdict === 'WITHIN_50M_BUFFER') return 'WITHIN_50M_BUFFER';
  if (verdict === 'OUTSIDE_MAPPED_EXTENT') return 'OUTSIDE_MAPPED_EXTENT';
  if (verdict === 'UNKNOWN_COVERAGE') return 'UNKNOWN_COVERAGE';
  return 'TRIGGERED';
}

function buildSubScreeners(
  heritage?: HeritageStatusResult | null,
  environmental?: EnvironmentalHazardResult | null
): SubScreenerAdapters | undefined {
  const subScreeners: SubScreenerAdapters = {};

  if (heritage) {
    subScreeners.heritageScreener = {
      verdict: mapHeritageVerdictToSubScreener(heritage.verdict),
      grade: heritage.grade ?? undefined,
      isStructureAge60Plus: heritage.isStructureAge60Plus,
      structureAgeYears: heritage.structureAgeYears,
      source: heritage.section34?.source,
      section34: heritage.section34
        ? {
            yearBuilt: heritage.section34.yearBuilt,
            ageYears: heritage.section34.ageYears,
            isStructureAge60Plus: heritage.section34.isStructureAge60Plus,
            source: heritage.section34.source,
          }
        : undefined,
    };
  }

  if (environmental && environmental.verdict !== 'UNKNOWN') {
    subScreeners.environmentalScreener = EnvironmentalHazardService.toBlockerContext(environmental);
  }

  return Object.keys(subScreeners).length > 0 ? subScreeners : undefined;
}

function deriveSpatialContextFromAssessment(
  assessment: StatutoryBlockerAssessment,
  extentM2: number,
  heritage?: HeritageStatusResult | null
): ParcelSpatialContext {
  const activeKeys = new Set(
    assessment.findings.filter((f) => f.active).map((f) => f.key)
  );
  return {
    areaSqm: Math.max(extentM2, 10),
    isHeritage: activeKeys.has('HERITAGE_GRADE_1_OR_2'),
    isHeritageGrade1Or2: activeKeys.has('HERITAGE_GRADE_1_OR_2'),
    heritageGrade: heritage?.grade ?? null,
    isCoastalSetback: activeKeys.has('COASTAL_HAZARD_BUFFER'),
    isCoastalSetbackZone: activeKeys.has('COASTAL_HAZARD_BUFFER'),
    isFloodline100Yr: activeKeys.has('STORMWATER_100YR_FLOODLINE'),
    is100YrFloodline: activeKeys.has('STORMWATER_100YR_FLOODLINE'),
    hasRoadReservation: activeKeys.has('STATUTORY_ROAD_RESERVATION'),
    isRoadWideningReserve: activeKeys.has('STATUTORY_ROAD_RESERVATION'),
  };
}

function mergeLum01Checklists(
  pathways: MpblApplicationPathway[],
  prerequisiteResult: ConsentPrerequisiteResult,
  departuresRequiredCount: number
): Lum01ChecklistEntry[] {
  const entries: Lum01ChecklistEntry[] = [];
  const seenLabels = new Set<string>();

  const pushItem = (item: Lum01ChecklistEntry) => {
    const key = item.label.trim().toLowerCase();
    if (seenLabels.has(key)) return;
    seenLabels.add(key);
    entries.push(item);
  };

  const pushChecklistItems = (items: ChecklistItem[] | undefined, source: string) => {
    if (!items) return;
    for (const item of items) {
      pushItem({
        id: item.id,
        label: item.label,
        description: item.description,
        required: item.required,
        citation: item.citation?.citation || item.guidanceNote || 'CoCT MPBL 2015',
        pathwaySource: source,
      });
    }
  };

  // 1. Primary prerequisite checklist from ConsentPrerequisiteService
  pushChecklistItems(
    prerequisiteResult.checklist,
    `ConsentPrerequisite (${prerequisiteResult.primaryVerdict})`
  );

  // 2. Selected pathway checklists
  if (pathways.includes('rezoning')) {
    pushChecklistItems(getChecklistForVerdict('REZONING_REQUIRED'), 'Rezoning — MPBL s42(a)');
  }
  if (pathways.includes('consent_use')) {
    pushChecklistItems(getChecklistForVerdict('CONSENT_REQUIRED'), 'Consent Use — MPBL s42(i)');
  }
  if (pathways.includes('permanent_departure') || departuresRequiredCount > 0) {
    pushChecklistItems(
      getChecklistForVerdict('DEPARTURE_REQUIRED'),
      'Permanent Departure — MPBL s42(b)'
    );
  }

  for (const def of MPBL_APPLICATION_PATHWAYS) {
    if (!pathways.includes(def.id)) continue;
    for (const sup of def.supplementalChecklist) {
      pushItem({
        id: sup.id,
        label: sup.label,
        description: sup.description,
        required: true,
        citation: sup.citation,
        pathwaySource: `${def.label} — ${def.section}`,
      });
    }
  }

  return entries;
}

/**
 * Runs all three PermitWise domain engines (StatutoryHardBlockerService,
 * DepartureDeltaService, ConsentPrerequisiteService) against the current wizard state.
 */
export function evaluateWizardPermitWise(
  input: WizardEvaluationInput
): WizardPermitWiseEvaluation {
  const sg26OrId = input.parcelId?.trim() || `erf-${input.erfNumber.trim() || 'unknown'}`;
  const subScreeners = buildSubScreeners(
    input.heritageScreening,
    input.environmentalScreening
  );

  const evidenceProvenance: BlockerEvidenceStatus =
    input.parcelProvenance === 'live-cadastre' && subScreeners
      ? 'SERVER_VERIFIED_SPATIAL'
      : subScreeners
        ? 'DEMO_FIXTURE_SPATIAL'
        : 'USER_SUPPLIED_UNVERIFIED';

  const currentZoneRules = DMS_2015_RULES_MATRIX[input.currentZoning.toUpperCase()];
  const additionalFar =
    currentZoneRules?.maxFloorFactor !== undefined
      ? Math.max(0, input.proposedFar - currentZoneRules.maxFloorFactor)
      : 0;

  const blockerAssessment = StatutoryHardBlockerService.evaluate(
    sg26OrId,
    {
      evidenceProvenance,
      subScreeners,
    },
    {
      additionalUnits: Math.max(0, (input.expectedUnits || 1) - 1),
      additionalFar,
    }
  );

  const proposedEnvelope: ProposedBuildingEnvelope = {
    proposedHeightM: Math.max(0, input.proposedHeightMeters),
    proposedFloorFactor: Math.max(0, input.proposedFar),
    proposedCoveragePct: Math.min(100, Math.max(0, input.proposedCoveragePercent)),
    proposedStreetSetbackM: Math.max(0, input.streetSetbackMeters),
    proposedCommonSetbackM: Math.max(0, input.commonBoundarySetbackMeters),
    proposedParkingBays: Math.max(0, Math.round(input.proposedParkingBays)),
    expectedUnits: Math.max(1, Math.round(input.expectedUnits || 1)),
  };

  const spatialContext = deriveSpatialContextFromAssessment(
    blockerAssessment,
    input.extentM2,
    input.heritageScreening
  );

  const departureResult = DepartureDeltaService.evaluateDepartures(
    sg26OrId,
    input.currentZoning,
    proposedEnvelope,
    spatialContext
  );

  const effectiveFeasibilityScore =
    blockerAssessment.scoreCap !== null
      ? Math.min(departureResult.feasibilityScore, blockerAssessment.scoreCap)
      : departureResult.feasibilityScore;

  const fatalBlockerActive =
    blockerAssessment.hasFatalBlocker || departureResult.fatalBlockerDetected;

  const useQuery =
    input.proposedLandUseIntent?.trim() ||
    (input.applicationPathways.includes('consent_use') ? 'Guest house' : 'Flats');

  const prerequisiteResult = sharedPrerequisiteService.evaluatePrerequisites({
    sg26: sg26OrId,
    zoningCode: input.currentZoning,
    intentQuery: useQuery,
  });

  const mergedChecklist = mergeLum01Checklists(
    input.applicationPathways,
    prerequisiteResult,
    departureResult.departuresRequiredCount
  );

  const safeHarborNotices: string[] = [];
  if (
    !input.heritageScreening ||
    input.heritageScreening.verdict === 'OUTSIDE_MAPPED_EXTENT' ||
    input.heritageScreening.verdict === 'UNKNOWN_COVERAGE'
  ) {
    safeHarborNotices.push(HERITAGE_UNMAPPED_SAFE_HARBOR_NOTICE);
  }
  if (
    !input.environmentalScreening ||
    input.environmentalScreening.verdict === 'NO_MAPPED_INTERSECTION' ||
    input.environmentalScreening.verdict === 'UNKNOWN'
  ) {
    safeHarborNotices.push(ENVIRONMENTAL_UNMAPPED_SAFE_HARBOR_NOTICE);
  }

  return {
    departureResult,
    blockerAssessment,
    prerequisiteResult,
    effectiveFeasibilityScore,
    fatalBlockerActive,
    mergedChecklist,
    safeHarborNotices,
  };
}

export function formatSelectedPathwaysSummary(pathways: MpblApplicationPathway[]): string {
  const active = MPBL_APPLICATION_PATHWAYS.filter((p) => pathways.includes(p.id));
  if (active.length === 0) return 'Rezoning (MPBL Section 42(a))';
  return active.map((p) => `${p.label} (${p.section})`).join('; ');
}

export interface MotivationDraftState extends WizardEvaluationInput {
  splumaAlignment: {
    spatialJustice: string;
    sustainability: string;
    efficiency: string;
    resilience: string;
    goodAdministration: string;
  };
  owner?: string;
  ownerName?: string;
  idNumber?: string;
}

/**
 * Builds an LLM prompt for MPBL Section 99 motivation drafting after explicitly
 * stripping PII via geminiService.scrubParcelData.
 */
export function buildScrubbedMotivationPrompt(
  state: MotivationDraftState,
  evaluation: WizardPermitWiseEvaluation
): string {
  const scrubbedParcel = geminiService.scrubParcelData({
    id: state.parcelId,
    erfNumber: state.erfNumber,
    suburb: state.suburb,
    extentM2: state.extentM2,
    zoning: state.currentZoning,
    owner: state.owner,
    ownerName: state.ownerName,
    idNumber: state.idNumber,
  } as Record<string, unknown>);

  const activePathways = formatSelectedPathwaysSummary(state.applicationPathways);
  const deltaLines = evaluation.departureResult.deltas
    .map(
      (d) =>
        `- ${d.label}: Proposed ${d.proposedValue}${d.unit} vs DMS limit ${d.statutoryLimit}${d.unit} (${
          d.departureRequired ? `Departure Required: delta ${d.deltaAbs}${d.unit} / ${d.deltaPct}%` : 'Compliant'
        })`
    )
    .join('\n');

  const activeBlockers = evaluation.blockerAssessment.findings.filter((f) => f.active);
  const blockerLines =
    activeBlockers.length > 0
      ? activeBlockers
          .map((b) => `- [${b.severity}] ${b.name} (${b.statute}): ${b.statutoryNotice}`)
          .join('\n')
      : '- No mapped fatal blockers identified in screened layers (statutory safe-harbor caveats still apply).';

  const checklistSummary = evaluation.mergedChecklist
    .slice(0, 8)
    .map((item) => `- ${item.label} (${item.citation})`)
    .join('\n');

  return `Draft an evidence-based South African statutory planning motivation under Section 42 and Section 99 of the City of Cape Town Municipal Planning By-Law (MPBL 2015) for this scrubbed parcel payload:
Parcel Context (PII Scrubbed): ${JSON.stringify(scrubbedParcel)}
Selected MPBL Section 42 Pathways: ${activePathways}
Current Zoning: ${state.currentZoning} | Target Zoning: ${state.proposedZoning} | Proposed Use Intent: ${state.proposedLandUseIntent}
Feasibility Score: ${evaluation.effectiveFeasibilityScore}/100 (${evaluation.departureResult.riskCategory})

6-Dimension DMS 2015 Envelope Assessment:
${deltaLines}

Statutory Hard Blocker & Overlay Findings:
${blockerLines}

LUM01 Prerequisite Checklist Highlights:
${checklistSummary}

SPLUMA Act 16 of 2013 Section 7 Alignment:
- Spatial Justice: ${state.splumaAlignment.spatialJustice}
- Spatial Sustainability: ${state.splumaAlignment.sustainability}
- Efficiency: ${state.splumaAlignment.efficiency}
- Spatial Resilience: ${state.splumaAlignment.resilience}
- Good Administration: ${state.splumaAlignment.goodAdministration}

Ground every point in actual DMS 2015 and MPBL Section 99 adjudication criteria. Include explicit disclaimers citing Planning Profession Act 36 of 2002 Section 41 and MPBL Section 42 that CapeWise is a decision-support engine, not a statutory authority or SACPLAN planner.`;
}

/**
 * Deterministic fallback Section 99 motivation draft used when Gemini AI is unavailable or unauthenticated.
 */
export function buildDeterministicMotivationDraft(
  state: MotivationDraftState,
  evaluation: WizardPermitWiseEvaluation
): string {
  const activePathways = MPBL_APPLICATION_PATHWAYS.filter((p) =>
    state.applicationPathways.includes(p.id)
  );
  const pathwayBullets =
    activePathways.length > 0
      ? activePathways.map((p) => `- ${p.label} in terms of ${p.section}.`).join('\n')
      : `- Rezoning from ${state.currentZoning} to ${state.proposedZoning} in terms of MPBL Section 42(a).`;

  const deltaBullets = evaluation.departureResult.deltas
    .map(
      (d) =>
        `  * ${d.label}: Proposed ${d.proposedValue} ${d.unit} (DMS 2015 limit: ${d.statutoryLimit} ${d.unit}) — ${
          d.departureRequired ? `DEPARTURE REQUIRED (${d.recommendation})` : 'Compliant'
        }`
    )
    .join('\n');

  const activeFindings = evaluation.blockerAssessment.findings.filter((f) => f.active);
  const blockerSection =
    activeFindings.length > 0
      ? activeFindings
          .map((f) => `- [${f.severity}] ${f.name} — ${f.statutoryNotice}`)
          .join('\n')
      : '- No active fatal blockers detected in screened layers; unmapped overlay safe-harbor caveats apply.';

  return `STATUTORY PLANNING MOTIVATION & LUM01 PRE-APPLICATION BRIEF (ADVISORY DRAFT)
APPLICATION IN TERMS OF SECTION 42 OF THE CITY OF CAPE TOWN MUNICIPAL PLANNING BY-LAW (MPBL 2015)
PROPERTY: ERF ${state.erfNumber}, ${state.suburb.toUpperCase()} (${state.extentM2} m²)

1. EXECUTIVE SUMMARY & MPBL SECTION 42 APPLICATION PATHWAYS
Application is prepared for Erf ${state.erfNumber}, ${state.suburb} (Current Zoning: ${state.currentZoning}; Target Zoning: ${state.proposedZoning}; Proposed Use: ${state.proposedLandUseIntent}) across the following pathways:
${pathwayBullets}

2. 6-DIMENSION DMS 2015 ENVELOPE & DEPARTURE SCHEDULE
Feasibility Score: ${evaluation.effectiveFeasibilityScore}/100 | Risk Category: ${evaluation.departureResult.riskCategory} | Departures Triggered: ${evaluation.departureResult.departuresRequiredCount}/6
${deltaBullets}

3. STATUTORY HARD BLOCKERS & OVERLAY SCREENING
Verdict: ${evaluation.blockerAssessment.verdict} (${evaluation.blockerAssessment.approvalPathway})
${blockerSection}

4. SPATIAL PLANNING AND LAND USE MANAGEMENT ACT (SPLUMA ACT 16 OF 2013) SECTION 7 ALIGNMENT
- Spatial Justice: ${state.splumaAlignment.spatialJustice || 'Promotes spatial integration through well-located infill development.'}
- Spatial Sustainability: ${state.splumaAlignment.sustainability || 'Optimizes existing urban infrastructure and limits sprawl.'}
- Efficiency: ${state.splumaAlignment.efficiency || 'Uses existing municipal bulk engineering capacity.'}
- Spatial Resilience: ${state.splumaAlignment.resilience || 'Incorporates resilient built-form and stormwater design.'}
- Good Administration: ${state.splumaAlignment.goodAdministration || 'Follows transparent MPBL public notification and LUM01 procedures.'}

5. MUNICIPAL PLANNING BY-LAW SECTION 99 ADJUDICATION CRITERIA
The proposed land use is assessed against MPBL Section 99(1)-(3) desirability criteria, including socioeconomic impact, compatibility with surrounding uses, impact on external engineering services, safety/health/wellbeing, heritage and biophysical environment, and traffic/parking impacts.

[${WIZARD_STATUTORY_SAFE_HARBOR_DISCLAIMER}]`;
}

export interface BuildLum01PdfParams {
  state: MotivationDraftState & {
    aiDraftedMotivation?: string;
    heritageSource?: StatutoryHeritageSource | null;
    environmentalSource?: string | null;
  };
  evaluation: WizardPermitWiseEvaluation;
  provenance: StatutoryDossierProvenance;
  projectId: string | null;
  dossierId: string | null;
  version: number;
}

/**
 * Builds structured LUM01 Pre-Application & Section 99 Motivation Pack options
 * for buildStatutorySummaryPdf (keeping pdf-lib dynamically imported in dossierPdfService).
 */
export function buildLum01PdfOptions(
  params: BuildLum01PdfParams
): StatutorySummaryPdfOptions {
  const { state, evaluation, provenance, projectId, dossierId, version } = params;
  const activePathways = MPBL_APPLICATION_PATHWAYS.filter((p) =>
    state.applicationPathways.includes(p.id)
  );

  const pathwayRows =
    activePathways.length > 0
      ? activePathways.map((p) => ({
          label: p.section,
          value: `${p.label} — ${p.description}`,
        }))
      : [
          {
            label: 'MPBL Section 42(a)',
            value: `Rezoning (${state.currentZoning} to ${state.proposedZoning})`,
          },
        ];

  const departureRows = [
    {
      label: 'Feasibility & Risk',
      value: `${evaluation.effectiveFeasibilityScore}/100 (${evaluation.departureResult.riskCategory}) — ${
        evaluation.fatalBlockerActive ? 'CAPPED <= 25 BY FATAL STATUTORY BLOCKER' : evaluation.departureResult.approvalPathway
      }`,
    },
    ...evaluation.departureResult.deltas.map((d) => ({
      label: d.label,
      value: `Proposed: ${d.proposedValue} ${d.unit} | DMS Limit: ${d.statutoryLimit} ${d.unit} | ${
        d.departureRequired
          ? `DEPARTURE REQUIRED (Delta ${d.deltaAbs} ${d.unit} / ${d.deltaPct}%)`
          : 'Compliant'
      }`,
    })),
  ];

  const activeBlockers = evaluation.blockerAssessment.findings.filter((f) => f.active);
  const blockerRows: Array<{ label: string; value: string }> = [
    {
      label: 'Blocker Gate Verdict',
      value: `${evaluation.blockerAssessment.verdict} (${evaluation.blockerAssessment.approvalPathway})`,
    },
    {
      label: 'Score Cap Status',
      value:
        evaluation.blockerAssessment.scoreCap !== null
          ? `Capped at ${evaluation.blockerAssessment.scoreCap}/100 due to active fatal statutory blocker`
          : 'No fatal blocker score cap applied',
    },
  ];

  if (activeBlockers.length > 0) {
    for (const f of activeBlockers) {
      blockerRows.push({
        label: `${f.severity === 'FATAL_BLOCKER' ? 'FATAL' : 'GATE'}: ${f.name}`,
        value: `${f.statute} — ${f.statutoryNotice}`,
      });
    }
  } else {
    blockerRows.push({
      label: 'Overlay Screening',
      value: 'No active fatal blockers detected in mapped layers.',
    });
  }

  for (const notice of evaluation.safeHarborNotices) {
    blockerRows.push({
      label: 'Safe-Harbor Notice',
      value: notice,
    });
  }

  const checklistRows = evaluation.mergedChecklist.map((item) => ({
    label: `[${item.required ? 'REQUIRED' : 'OPTIONAL'}] ${item.label}`,
    value: `${item.description} (${item.citation} | ${item.pathwaySource})`,
  }));

  const narrative =
    state.aiDraftedMotivation?.trim() ||
    buildDeterministicMotivationDraft(state, evaluation);

  return {
    dossierType: 'rezoning',
    title: `LUM01 Pre-Application & Section 99 Motivation Pack (${state.currentZoning} -> ${state.proposedZoning})`,
    erfNumber: state.erfNumber,
    parcelId: state.parcelId,
    suburb: state.suburb,
    projectId,
    dossierId,
    version,
    coordinates: state.coordinates,
    provenance,
    sections: [
      {
        heading: '1. Parcel Baseline & Overlay Provenance',
        rows: [
          { label: 'Site Extent', value: `${state.extentM2.toLocaleString()} m²` },
          { label: 'Current Zoning (DMS 2015)', value: `${state.currentZoning} (${evaluation.departureResult.zoneName})` },
          { label: 'Target / Proposed Zoning', value: state.proposedZoning },
          { label: 'Proposed Land Use Intent', value: `${state.proposedLandUseIntent} (Prerequisite Verdict: ${evaluation.prerequisiteResult.primaryVerdict})` },
          { label: 'Expected Units', value: String(state.expectedUnits) },
          { label: 'Parcel Source', value: provenance.parcelSource },
          { label: 'Heritage Source', value: provenance.heritageSource ?? 'Not screened' },
          { label: 'Environmental Source', value: provenance.environmentalSource ?? 'Not screened' },
        ],
      },
      {
        heading: '2. Selected MPBL Section 42 Application Pathways',
        rows: pathwayRows,
      },
      {
        heading: '3. 6-Dimension DMS 2015 Departure Schedule',
        rows: departureRows,
      },
      {
        heading: '4. Statutory Hard Blocker & Overlay Findings',
        rows: blockerRows,
      },
      {
        heading: '5. LUM01 Pre-Application Document Checklist',
        rows:
          checklistRows.length > 0
            ? checklistRows
            : [{ label: 'LUM01 Form', value: 'Completed LUM01 application form and motivation report required.' }],
      },
      {
        heading: '6. SPLUMA Act 16 of 2013 Section 7 Alignment Matrix',
        rows: [
          { label: 'Spatial Justice', value: state.splumaAlignment.spatialJustice },
          { label: 'Spatial Sustainability', value: state.splumaAlignment.sustainability },
          { label: 'Efficiency', value: state.splumaAlignment.efficiency },
          { label: 'Spatial Resilience', value: state.splumaAlignment.resilience },
          { label: 'Good Administration', value: state.splumaAlignment.goodAdministration },
        ],
      },
    ],
    narrative,
    disclaimer: WIZARD_STATUTORY_SAFE_HARBOR_DISCLAIMER,
  };
}
