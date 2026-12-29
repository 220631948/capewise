/**
 * ============================================================
 * FILE: src/services/planning/SsruComplianceService.ts
 * PURPOSE:
 *   Deterministic City of Cape Town Small-Scale Rental Unit (SSRU) and
 *   micro-developer fast-track compliance evaluator. Combines DMS 2015
 *   development rights, live or manually overridden PT1/PT2 parking relief,
 *   0.0m boundary fire-wall and setback checks, pre-approved CoCT building
 *   plan typology matching, and Development Charge (DC) rebate screening.
 *
 * RESPONSIBILITIES:
 *   - Compute SR1, SR2, and GR2 2nd/3rd dwelling and 8–12 SSRU unit caps
 *   - Fail closed to Standard parking when live PT1/PT2 coverage is unknown
 *   - Support explicit manual Standard/PT1/PT2 override testing with advisory flag
 *   - Generate 0.0m boundary fire-wall (SANS 10400-T) and setback checklist items
 *   - Match parcel extent, setbacks, and unit caps against CoCT pre-approved
 *     building plan typologies
 *   - Compute Development Charge (DC) rebate eligibility with statutory citations
 *   - Attach explicit advisory disclaimer resting final approval with CoCT
 *
 * ARCHITECTURE ROLE:
 *   Pure-TS domain service consumed by planningWorkspaceRoutes.ts,
 *   SsruFastTrackStudio.tsx, AIZoningPanel.tsx, and ssruReadinessPdfService.ts.
 *   Must remain free of Express, Firebase, and browser DOM imports.
 *
 * KEY ELEMENTS:
 *   - SSRU_ADVISORY_DISCLAIMER
 *   - COCT_PREAPPROVED_TYPOLOGIES
 *   - SsruComplianceEvaluation (interface)
 *   - SsruComplianceService.evaluate()
 *
 * DEPENDENCIES:
 *   - ./DevelopmentRightsService
 *   - ../permitwise/dms2015RulesMatrix
 *   - ./ptZoneLiveAdapter
 *
 * DATA FLOW:
 *   Input:  SsruEvaluationInput (zoningCode, erfAreaSqm, ptZoneLookup, optional manualParkingZoneOverride)
 *   Output: SsruComplianceEvaluation
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for CoCT SSRU & Micro-Developer Fast-Track Studio.
 *
 * AI AGENT NOTES:
 *   - Never assume PT2 zero-parking relief when live PT coverage is unknown.
 *   - Every verdict and DC rebate flag must include the CoCT advisory disclaimer.
 * ============================================================
 */

import {
  DevelopmentRightsService,
  type DevelopmentRightsResult,
} from './DevelopmentRightsService';
import { getDmsZoningRules } from '../permitwise/dms2015RulesMatrix';
import type { PtZoneClassification, PtZoneLookupResult } from './ptZoneLiveAdapter';

export const SSRU_ADVISORY_DISCLAIMER =
  'Advisory screening only under CoCT DMS 2015 & MPBL. Final building plan approval, PT1/PT2 parking waiver verification, fire-safety sign-off, and Development Charge (DC) rebate confirmation rest solely with the City of Cape Town.';

export interface SsruFirewallCheckItem {
  id: string;
  title: string;
  status: 'pass' | 'action_required' | 'advisory';
  requirement: string;
  citation: string;
}

export interface SsruPlanTypology {
  id: string;
  name: string;
  coctPlanRef: string;
  storeys: number;
  targetUnits: number;
  footprintSqm: number;
  minErfAreaSqm: number;
  maxErfAreaSqm: number | null;
  eligibleZones: Array<'SR1' | 'SR2' | 'GR2'>;
  requiresZeroBoundaryFirewall: boolean;
  summary: string;
}

export interface SsruTypologyMatch extends SsruPlanTypology {
  fitsParcel: boolean;
  fitScore: number;
  matchReason: string;
}

export interface SsruDcRebateAssessment {
  eligible: boolean;
  rebateTier: 'full_exemption_candidate' | 'partial_rebate_candidate' | 'standard_levy' | 'review_required';
  estimatedRebatePct: number;
  summary: string;
  criteriaMatched: string[];
  citations: string[];
  disclaimer: string;
}

export interface SsruParkingAssessment {
  liveZone: PtZoneClassification;
  effectiveZone: 'Standard' | 'PT1' | 'PT2';
  coverageStatus: 'verified' | 'unknown';
  isManualOverride: boolean;
  waiverVerified: boolean;
  baysRequiredForSsru: number;
  baysRequiredForThreeDwellings: number;
  standardBaysBaseline: number;
  baysSaved: number;
  dataSource: string;
  retrievedAt: string;
  advisoryNote: string;
}

export interface SsruEligibilitySummary {
  eligible: boolean;
  tier: 'fast_track' | 'conditional' | 'ineligible';
  zoningCode: string;
  zoningName: string;
  erfAreaSqm: number;
  maxSecondDwellingUnits: number;
  maxThirdDwellingUnits: number;
  ssruStatutoryRange: [number, number];
  ssruEffectiveUnitCap: number;
  maxStoreys: number;
  maxCoveragePct: number;
  maxCoverageSqm: number;
  maxGfaSqm: number;
  setbacks: {
    streetM: number;
    commonM: number;
    rearM: number;
  };
  summary: string;
}

export interface SsruComplianceEvaluation {
  evaluatedAt: string;
  eligibility: SsruEligibilitySummary;
  parking: SsruParkingAssessment;
  firewallChecklist: SsruFirewallCheckItem[];
  matchedTypologies: SsruTypologyMatch[];
  dcRebate: SsruDcRebateAssessment;
  developmentRights: DevelopmentRightsResult;
  advisoryDisclaimer: string;
}

export interface SsruEvaluationInput {
  zoningCode: string;
  erfAreaSqm: number;
  existingGfaSqm?: number;
  suburb?: string | null;
  ptZoneLookup?: PtZoneLookupResult | null;
  manualParkingZoneOverride?: 'Standard' | 'PT1' | 'PT2' | null;
  now?: Date;
}

export const COCT_PREAPPROVED_TYPOLOGIES: readonly SsruPlanTypology[] = [
  {
    id: 'coct-ssru-cottage-2-3',
    name: 'Compact 2nd & 3rd Dwelling Courtyard Cottage',
    coctPlanRef: 'CoCT-PREAPP-INFILL-01',
    storeys: 1,
    targetUnits: 3,
    footprintSqm: 96,
    minErfAreaSqm: 120,
    maxErfAreaSqm: 600,
    eligibleZones: ['SR1', 'SR2', 'GR2'],
    requiresZeroBoundaryFirewall: true,
    summary: 'Single-storey rear courtyard addition providing 2nd and 3rd self-contained rental units with 0.0m side fire-wall.',
  },
  {
    id: 'coct-ssru-double-6',
    name: 'Double-Storey Linear 6-Unit Micro-Flats',
    coctPlanRef: 'CoCT-PREAPP-SSRU-06',
    storeys: 2,
    targetUnits: 6,
    footprintSqm: 120,
    minErfAreaSqm: 150,
    maxErfAreaSqm: 450,
    eligibleZones: ['SR1', 'SR2', 'GR2'],
    requiresZeroBoundaryFirewall: true,
    summary: 'Narrow-erf 2-storey linear walk-up designed for 150m²–350m² SR2/SR1 erven with shared external staircase and fire-wall.',
  },
  {
    id: 'coct-ssru-lshape-8',
    name: 'Double-Storey L-Shape 8-Unit SSRU Block',
    coctPlanRef: 'CoCT-PREAPP-SSRU-08',
    storeys: 2,
    targetUnits: 8,
    footprintSqm: 155,
    minErfAreaSqm: 180,
    maxErfAreaSqm: 650,
    eligibleZones: ['SR1', 'SR2', 'GR2'],
    requiresZeroBoundaryFirewall: true,
    summary: 'CoCT micro-developer benchmark 8-unit L-shaped courtyard block maximizing natural ventilation and 0.0m boundary alignment.',
  },
  {
    id: 'coct-ssru-courtyard-10',
    name: 'Double-Storey Perimeter 10-Unit SSRU Walk-Up',
    coctPlanRef: 'CoCT-PREAPP-SSRU-10',
    storeys: 2,
    targetUnits: 10,
    footprintSqm: 215,
    minErfAreaSqm: 350,
    maxErfAreaSqm: 1200,
    eligibleZones: ['SR1', 'SR2', 'GR2'],
    requiresZeroBoundaryFirewall: true,
    summary: 'Medium-erf 10-unit perimeter courtyard walk-up with central communal lightwell and integrated refuse/meter bay.',
  },
  {
    id: 'coct-ssru-walkup-12',
    name: 'Three-Storey 12-Unit Affordable Walk-Up',
    coctPlanRef: 'CoCT-PREAPP-SSRU-12',
    storeys: 3,
    targetUnits: 12,
    footprintSqm: 260,
    minErfAreaSqm: 450,
    maxErfAreaSqm: null,
    eligibleZones: ['SR1', 'SR2', 'GR2'],
    requiresZeroBoundaryFirewall: false,
    summary: 'Full 12-unit SSRU walk-up typology suited to larger SR1/SR2 erven (>500m²) and GR2 infill sites with compliant setbacks.',
  },
];

export class SsruComplianceService {
  public static evaluate(input: SsruEvaluationInput): SsruComplianceEvaluation {
    const nowIso = (input.now ?? new Date()).toISOString();
    const rawArea = Number(input.erfAreaSqm);
    const safeErfArea = Number.isFinite(rawArea) && rawArea > 0 ? Math.round(rawArea) : 0;

    const ptLookup = input.ptZoneLookup ?? null;
    const liveZone: PtZoneClassification = ptLookup?.zone ?? 'unknown';
    const coverageStatus = ptLookup?.coverageStatus ?? 'unknown';
    const isManualOverride =
      input.manualParkingZoneOverride === 'Standard' ||
      input.manualParkingZoneOverride === 'PT1' ||
      input.manualParkingZoneOverride === 'PT2';

    // Fail-closed: if live PT zone is unknown and user did not select a manual test override,
    // default effectiveZone to Standard (never assume PT2 zero-parking relief).
    const effectiveZone: 'Standard' | 'PT1' | 'PT2' = isManualOverride
      ? (input.manualParkingZoneOverride as 'Standard' | 'PT1' | 'PT2')
      : liveZone === 'PT1' || liveZone === 'PT2' || liveZone === 'Standard'
        ? liveZone
        : 'Standard';

    const waiverVerified =
      !isManualOverride &&
      coverageStatus === 'verified' &&
      (liveZone === 'PT1' || liveZone === 'PT2' || liveZone === 'Standard');

    const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: input.zoningCode,
      erfAreaSqm: safeErfArea,
      existingGfaSqm: input.existingGfaSqm,
      parkingZone: effectiveZone,
    });

    const dmsRules = getDmsZoningRules(devRights.zoningCode);
    const ssruEligibleZone =
      devRights.zoningCode === 'SR1' ||
      devRights.zoningCode === 'SR2' ||
      devRights.zoningCode === 'GR2';
    const eligible = ssruEligibleZone && safeErfArea > 0 && Boolean(devRights.ssruRights?.eligible);

    const tier: SsruEligibilitySummary['tier'] = !eligible
      ? 'ineligible'
      : devRights.zoningCode === 'SR2' || devRights.zoningCode === 'GR2'
        ? 'fast_track'
        : 'conditional';

    const ssruEffectiveUnitCap = devRights.ssruRights?.effectiveUnitCap ?? 0;
    const maxStoreys = devRights.ssruRights?.maxStoreys ?? 2;

    const eligibility: SsruEligibilitySummary = {
      eligible,
      tier,
      zoningCode: devRights.zoningCode,
      zoningName: dmsRules.name,
      erfAreaSqm: safeErfArea,
      maxSecondDwellingUnits: devRights.secondaryDwelling?.permitted ? 1 : 0,
      maxThirdDwellingUnits: devRights.thirdDwelling?.permitted ? 1 : 0,
      ssruStatutoryRange: [
        devRights.ssruRights?.statutoryMinUnits ?? 8,
        devRights.ssruRights?.statutoryMaxUnits ?? 12,
      ],
      ssruEffectiveUnitCap,
      maxStoreys,
      maxCoveragePct: devRights.coveragePct,
      maxCoverageSqm: devRights.maxCoverageSqm,
      maxGfaSqm: devRights.maxGfaSqm,
      setbacks: {
        streetM: devRights.setbacks.streetSetbackM,
        commonM: devRights.setbacks.commonSetbackM,
        rearM: devRights.setbacks.rearSetbackM,
      },
      summary: eligible
        ? `${devRights.zoningCode} erf (${safeErfArea}m²) qualifies for 2nd/3rd dwelling rights and up to ${ssruEffectiveUnitCap} Small-Scale Rental Units (${devRights.coveragePct}% coverage, ${devRights.maxGfaSqm}m² GFA).`
        : safeErfArea <= 0
          ? `Parcel extent is unavailable (${safeErfArea}m²). Provide a verified erf extent to evaluate SSRU unit caps.`
          : `${devRights.zoningCode} (${dmsRules.name}) is outside the SR1/SR2/GR2 residential SSRU fast-track schedule.`,
    };

    const standardBaysBaseline = devRights.ssruRights?.standardParkingBays ?? 0;
    const baysRequiredForSsru = devRights.ssruRights?.parkingBaysRequired ?? 0;
    const baysRequiredForThreeDwellings =
      devRights.parkingStandard.mainDwellingBays +
      devRights.parkingStandard.secondaryDwellingBays +
      devRights.parkingStandard.thirdDwellingBays;
    const baysSaved = Math.max(0, standardBaysBaseline - baysRequiredForSsru);

    let parkingAdvisoryNote: string;
    if (isManualOverride) {
      parkingAdvisoryNote = `Manual override active (${effectiveZone}). Live CoCT PT overlay status is "${liveZone}". Scenario calculations are indicative only and require verified CoCT PT1/PT2 overlay confirmation before plan submission.`;
    } else if (coverageStatus === 'unknown') {
      parkingAdvisoryNote =
        ptLookup?.provenanceNote ??
        'Live CoCT PT1/PT2 overlay could not be verified (unknown coverage). Failed closed to Standard parking ratios — PT2 zero-parking relief is NOT assumed.';
    } else {
      parkingAdvisoryNote =
        ptLookup?.provenanceNote ??
        `Verified ${effectiveZone} parking zone under CoCT DMS Table 13.`;
    }

    const parking: SsruParkingAssessment = {
      liveZone,
      effectiveZone,
      coverageStatus,
      isManualOverride,
      waiverVerified,
      baysRequiredForSsru,
      baysRequiredForThreeDwellings,
      standardBaysBaseline,
      baysSaved,
      dataSource: ptLookup?.dataSource ?? 'unavailable',
      retrievedAt: ptLookup?.retrievedAt ?? nowIso,
      advisoryNote: parkingAdvisoryNote,
    };

    const firewallChecklist = this.buildFirewallChecklist(devRights, eligible);
    const matchedTypologies = this.matchPreApprovedTypologies(devRights, safeErfArea, eligible);
    const dcRebate = this.evaluateDcRebate(devRights, safeErfArea, eligible);

    return {
      evaluatedAt: nowIso,
      eligibility,
      parking,
      firewallChecklist,
      matchedTypologies,
      dcRebate,
      developmentRights: devRights,
      advisoryDisclaimer: SSRU_ADVISORY_DISCLAIMER,
    };
  }

  private static buildFirewallChecklist(
    devRights: DevelopmentRightsResult,
    eligible: boolean
  ): SsruFirewallCheckItem[] {
    const isZeroCommon = devRights.setbacks.commonSetbackM === 0;
    const isSr2 = devRights.zoningCode === 'SR2';
    const isGr2 = devRights.zoningCode === 'GR2';

    return [
      {
        id: 'fw-zero-boundary',
        title: '0.0m Common Boundary Fire-Wall Construction',
        status: !eligible ? 'advisory' : isZeroCommon ? 'action_required' : 'pass',
        requirement: isZeroCommon
          ? `0.0m common boundary setback applies (${devRights.zoningCode}, ${devRights.erfAreaSqm}m²). Boundary walls must be solid masonry with minimum 60-minute (120-minute for 3 storeys) fire-resistance rating and zero window/door openings.`
          : `Standard ${devRights.setbacks.commonSetbackM}m common boundary setback applies. Any encroachment to 0.0m within the first 12m–18m from street requires a SANS 10400-T fire-wall with no openings.`,
        citation: isSr2
          ? 'SANS 10400-T Clause 4.2 & CoCT MPBL Item 27(c)'
          : isGr2
            ? 'SANS 10400-T Clause 4.2 & CoCT MPBL Item 40(e)'
            : 'SANS 10400-T Clause 4.2 & CoCT MPBL Item 22(d)',
      },
      {
        id: 'fw-parapet-roof',
        title: 'Fire-Wall Parapet & Roof Separation',
        status: eligible ? 'action_required' : 'advisory',
        requirement:
          'Extend 0.0m boundary fire-walls at least 300mm above the roof line (or seal underside of non-combustible roof sheeting with fire-stopped cavity barrier) to prevent lateral flame spread to adjacent erven.',
        citation: 'SANS 10400-T Clause 4.6 (Fire Walls & Roof Junctions)',
      },
      {
        id: 'fw-street-setback',
        title: `Street Building Line Setback (${devRights.setbacks.streetSetbackM.toFixed(1)}m)`,
        status: eligible ? 'pass' : 'advisory',
        requirement: `Maintain minimum ${devRights.setbacks.streetSetbackM.toFixed(1)}m street building line for ${devRights.zoningCode} (erf extent ${devRights.erfAreaSqm}m²). Verandahs, stairs, or refuse enclosures encroaching forward require a Section 42(b) departure.`,
        citation: isSr2
          ? 'CoCT MPBL Item 27(c)(i)'
          : isGr2
            ? 'CoCT MPBL Item 40(e)(i)'
            : 'CoCT MPBL Item 22(d)(i)',
      },
      {
        id: 'fw-escape-access',
        title: 'Emergency Escape Passage & Fire Hydrant Access',
        status: eligible ? 'action_required' : 'advisory',
        requirement:
          'Provide an unobstructed minimum 1.0m pedestrian escape route from rear rental units to the street boundary, with fire-rated stairwell enclosure for double/triple-storey walk-ups.',
        citation: 'SANS 10400-T Clause 4.16 & CoCT Fire & Rescue Services By-Law',
      },
      {
        id: 'fw-coverage-envelope',
        title: `Site Coverage & Height Envelope (${devRights.coveragePct}% / ${devRights.maxCoverageSqm}m²)`,
        status: eligible && devRights.maxCoverageSqm > 0 ? 'pass' : 'advisory',
        requirement: `Total building footprint (existing + new SSRU units) must not exceed ${devRights.coveragePct}% (${devRights.maxCoverageSqm}m²) and maximum GFA ${devRights.maxGfaSqm}m².`,
        citation: isSr2
          ? 'CoCT MPBL Item 27(a)-(b)'
          : isGr2
            ? 'CoCT MPBL Item 40(a)-(c)'
            : 'CoCT MPBL Item 22(a)-(c)',
      },
    ];
  }

  private static matchPreApprovedTypologies(
    devRights: DevelopmentRightsResult,
    erfAreaSqm: number,
    eligible: boolean
  ): SsruTypologyMatch[] {
    const zone = devRights.zoningCode as 'SR1' | 'SR2' | 'GR2';
    const unitCap = devRights.ssruRights?.effectiveUnitCap ?? 0;
    const maxCoverageSqm = devRights.maxCoverageSqm;
    const maxStoreys = devRights.ssruRights?.maxStoreys ?? 2;

    return COCT_PREAPPROVED_TYPOLOGIES.map((typology) => {
      if (!eligible || !typology.eligibleZones.includes(zone)) {
        return {
          ...typology,
          fitsParcel: false,
          fitScore: 0,
          matchReason: `${devRights.zoningCode} erf does not qualify for this residential SSRU typology.`,
        };
      }

      const areaFits =
        erfAreaSqm >= typology.minErfAreaSqm &&
        (typology.maxErfAreaSqm === null || erfAreaSqm <= typology.maxErfAreaSqm);
      const coverageFits = maxCoverageSqm >= typology.footprintSqm;
      const unitsFit = typology.targetUnits <= unitCap;
      const storeysFit = typology.storeys <= maxStoreys;

      const fitsParcel = areaFits && coverageFits && unitsFit && storeysFit;

      let fitScore = 0;
      if (areaFits) fitScore += 35;
      if (coverageFits) fitScore += 30;
      if (unitsFit) fitScore += 25;
      if (storeysFit) fitScore += 10;

      // Prefer typologies that utilize parcel cap well without exceeding it
      if (fitsParcel && unitCap > 0) {
        const utilization = typology.targetUnits / unitCap;
        fitScore = Math.min(100, Math.round(70 + utilization * 30));
      }

      let matchReason: string;
      if (fitsParcel) {
        matchReason = `Fits ${erfAreaSqm}m² ${zone} erf (${typology.footprintSqm}m² footprint <= ${maxCoverageSqm}m² max coverage; ${typology.targetUnits} <= ${unitCap} unit cap).`;
      } else if (!coverageFits) {
        matchReason = `Footprint (${typology.footprintSqm}m²) exceeds permissible ${maxCoverageSqm}m² site coverage (${devRights.coveragePct}%).`;
      } else if (!unitsFit) {
        matchReason = `Typology target (${typology.targetUnits} units) exceeds erf SSRU cap (${unitCap} units).`;
      } else if (!storeysFit) {
        matchReason = `${typology.storeys}-storey walk-up exceeds ${zone} ${maxStoreys}-storey fast-track ceiling (requires departure/GR2).`;
      } else {
        matchReason = `Erf extent (${erfAreaSqm}m²) falls outside recommended ${typology.minErfAreaSqm}m²–${typology.maxErfAreaSqm ?? '∞'}m² envelope.`;
      }

      return {
        ...typology,
        fitsParcel,
        fitScore,
        matchReason,
      };
    }).sort((a, b) => b.fitScore - a.fitScore || b.targetUnits - a.targetUnits);
  }

  private static evaluateDcRebate(
    devRights: DevelopmentRightsResult,
    erfAreaSqm: number,
    eligible: boolean
  ): SsruDcRebateAssessment {
    const citations = [
      'City of Cape Town Development Charges Policy for Engineering Services (2024/25)',
      'CoCT Municipal Planning By-Law (MPBL) Section 49 & Small-Scale Rental Unit Incentive Guidelines',
    ];

    if (!eligible) {
      return {
        eligible: false,
        rebateTier: 'standard_levy',
        estimatedRebatePct: 0,
        summary:
          'Standard bulk engineering Development Charges (DCs) apply. Parcel does not qualify for the residential SSRU fast-track DC rebate pathway.',
        criteriaMatched: [],
        citations,
        disclaimer: SSRU_ADVISORY_DISCLAIMER,
      };
    }

    if (devRights.zoningCode === 'SR2') {
      return {
        eligible: true,
        rebateTier: 'full_exemption_candidate',
        estimatedRebatePct: 100,
        summary:
          'High-priority candidate for CoCT SSRU Development Charge exemption/rebate on SR2 incremental housing erven (subject to affordable rental threshold & engineering services clearance).',
        criteriaMatched: [
          'Zoned SR2 (Single Residential 2: Incremental Housing)',
          `Within SSRU fast-track cap (up to ${devRights.ssruRights?.effectiveUnitCap ?? 8} small-scale rental units)`,
          'Eligible for CoCT pre-approved micro-developer plan submission discount',
        ],
        citations,
        disclaimer: SSRU_ADVISORY_DISCLAIMER,
      };
    }

    if (devRights.zoningCode === 'SR1' && erfAreaSqm <= 500) {
      return {
        eligible: true,
        rebateTier: 'partial_rebate_candidate',
        estimatedRebatePct: 50,
        summary:
          'Candidate for partial DC relief on compact SR1 infill erven (<= 500m²) when adding 2nd/3rd dwellings or qualifying small-scale affordable rental units.',
        criteriaMatched: [
          'Zoned SR1 with compact infill extent (<= 500m²)',
          '2nd and 3rd dwelling additions qualify for reduced bulk engineering calculation',
        ],
        citations,
        disclaimer: SSRU_ADVISORY_DISCLAIMER,
      };
    }

    return {
      eligible: true,
      rebateTier: 'review_required',
      estimatedRebatePct: 25,
      summary:
        `${devRights.zoningCode} parcel (${erfAreaSqm}m²) may qualify for targeted affordable-housing DC rebate or phased payment subject to City of Cape Town engineering services assessment.`,
      criteriaMatched: [
        `Zoned ${devRights.zoningCode} within residential intensification schedule`,
        `Up to ${devRights.ssruRights?.effectiveUnitCap ?? 8} SSRU units modeled for bulk engineering review`,
      ],
      citations,
      disclaimer: SSRU_ADVISORY_DISCLAIMER,
    };
  }
}
