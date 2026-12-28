/**
 * ============================================================
 * FILE: src/services/solar/solarPermissionsService.ts
 * PURPOSE:
 *   Evaluates municipal SSEG (Small-Scale Embedded Generation) application
 *   requirements and heritage review triggers for a solar site, producing a
 *   SolarPermissionsChecklist whose officialReferences are strictly marked
 *   PROPOSED_REFERENCE per Decision D-31 (advisory only, no legal determination).
 *
 * RESPONSIBILITIES:
 *   - Classify SSEG category: GRID_TIED_FEED_IN | GRID_TIED_NO_FEED_IN | OFF_GRID
 *     based on inverter capacity vs main circuit breaker rating and export intent.
 *   - Ingest HeritageService verdict: HPOZ flag or structure > 60 years old =>
 *     Section 34 advisory notice with Heritage Western Cape guideline URL.
 *   - Render recommended next steps and official references (CoCT SSEG guidelines,
 *     MPBL bylaws, Heritage Western Cape Section 34, NERSA) as PROPOSED links.
 *   - Operate as a pure function: no env reads, no network, no database.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts POST /api/solar/reports/dossier and the
 *   solarDossierPdfService. Pure: testable without credentials or network.
 *
 * KEY ELEMENTS:
 *   - PermissionsInput: site/distributor/inverter/heritage inputs.
 *   - assessPermissions(input): returns SolarPermissionsChecklist.
 *   - PROPOSED_REFERENCE status on every official reference (D-31).
 *
 * DEPENDENCIES:
 *   - src/types/solarReport (SolarPermissionsChecklist)
 *   - None at runtime beyond standard library
 *
 * DATA FLOW:
 *   Input:  Inverter capacity, breaker rating, export intent, HPOZ flag,
 *           structure age, distributor branch.
 *   Output: SolarPermissionsChecklist with PROPOSED_REFERENCE links.
 *
 * CHANGE NOTES:
 *   - Authored for PBI-050 (FEAT-SOL-001 S5/S6, Decision D-31).
 *   - All statutory links are PROPOSED_REFERENCE — advisory, not a legal determination.
 *
 * AI AGENT NOTES:
 *   - Never assert statutory compliance or approval; all references are PROPOSED.
 *   - Section 34 triggers on HPOZ OR structure age > 60 years.
 *   - SSEG category logic: export intent + inverter <= breaker => GRID_TIED_FEED_IN;
 *     no export + inverter <= breaker => GRID_TIED_NO_FEED_IN; off-grid => OFF_GRID.
 * ============================================================
 */

import type {
  Nrs097LimitAssessment,
  SolarPermissionsChecklist,
} from '../../types/solarReport';

export interface PermissionsInput {
  siteId: string;
  suburb: string;
  inverterCapacityKva: number;
  mainCircuitBreakerRatingKva: number;
  exportIntended: boolean;
  offGrid: boolean;
  heritageProtectionZone: boolean; // HPOZ flag
  structureAgeYears?: number; // undefined means unknown
  distributor: 'CITY_OF_CAPE_TOWN' | 'ESKOM_DIRECT';
}

const COCT_SSEG_GUIDELINES = {
  title: 'City of Cape Town Small-Scale Embedded Generation (SSEG) Guidelines',
  url: 'https://www.capetown.gov.za/services/electricity/small-scale-embedded-generation',
  regulatoryAuthority: 'CITY_OF_CAPE_TOWN' as const,
  status: 'PROPOSED_REFERENCE' as const,
};

const MPBL_BYLAWS = {
  title: 'Municipal Planning By-Law (MPBL) — Electricity and Solar PV Provisions',
  url: 'https://www.capetown.gov.za/services/planning/municipal-planning-by-law',
  regulatoryAuthority: 'CITY_OF_CAPE_TOWN' as const,
  status: 'PROPOSED_REFERENCE' as const,
};

const ESKOM_SSEG_REGISTRATION = {
  title: 'Eskom Small-Scale Embedded Generation (SSEG) Registration & Application',
  url: 'https://www.eskom.co.za/distribution/small-scale-embedded-generation/',
  regulatoryAuthority: 'ESKOM' as const,
  status: 'PROPOSED_REFERENCE' as const,
};

const NRS_097_2_3_STANDARD = {
  title: 'NRS 097-2-3 — Grid Interconnection of Embedded Generation (Utility Interface)',
  url: 'https://www.eskom.co.za/distribution/wp-content/uploads/2021/06/NRS-097-2-3.pdf',
  regulatoryAuthority: 'ESKOM' as const,
  status: 'PROPOSED_REFERENCE' as const,
};

const HERITAGE_WESTERN_CAPE_SECTION_34 = {
  title: 'Heritage Western Cape — Section 34 Notice (structures over 60 years)',
  url: 'https://www.westerncape.gov.za/heritage/section-34',
  regulatoryAuthority: 'HERITAGE_WESTERN_CAPE' as const,
  status: 'PROPOSED_REFERENCE' as const,
};

const NERSA_REGISTRATION = {
  title: 'NERSA Small-Scale Embedded Generation Registration',
  url: 'https://www.nersa.org.za/small-scale-embedded-generation',
  regulatoryAuthority: 'NERSA' as const,
  status: 'PROPOSED_REFERENCE' as const,
};

/**
 * Evaluates NRS 097-2-3 inverter capacity limits against the main circuit breaker rating.
 * - Shared LV feeder simplified limit: 25% of Notified Maximum Demand (breaker rating).
 * - Dedicated LV feeder ceiling: 75% of breaker rating; >100% exceeds breaker capacity.
 */
function evaluateNrs097Limits(input: PermissionsInput): Nrs097LimitAssessment {
  const breakerKva = Math.max(0, input.mainCircuitBreakerRatingKva);
  const inverterKva = Math.max(0, input.inverterCapacityKva);
  const simplifiedLimitKva = Number((breakerKva * 0.25).toFixed(2));
  const maxBreakerLimitKva = Number((breakerKva * 0.75).toFixed(2));

  if (input.offGrid) {
    return {
      standard: 'NRS 097-2-3',
      inverterCapacityKva: inverterKva,
      mainCircuitBreakerRatingKva: breakerKva,
      simplifiedLimitKva,
      maxBreakerLimitKva,
      exceedsSimplifiedLimit: false,
      exceedsBreakerLimit: false,
      status: 'NOT_APPLICABLE_OFF_GRID',
      advisoryNote: 'Off-grid installation is not interconnected to the utility LV network under NRS 097-2-3.',
    };
  }

  if (inverterKva > breakerKva) {
    return {
      standard: 'NRS 097-2-3',
      inverterCapacityKva: inverterKva,
      mainCircuitBreakerRatingKva: breakerKva,
      simplifiedLimitKva,
      maxBreakerLimitKva,
      exceedsSimplifiedLimit: true,
      exceedsBreakerLimit: true,
      status: 'EXCEEDS_BREAKER_LIMIT',
      advisoryNote: `Inverter rating (${inverterKva} kVA) exceeds the main circuit breaker rating (${breakerKva} kVA) under NRS 097-2-3; downsize inverter or apply for a supply upgrade.`,
    };
  }

  if (inverterKva > simplifiedLimitKva) {
    return {
      standard: 'NRS 097-2-3',
      inverterCapacityKva: inverterKva,
      mainCircuitBreakerRatingKva: breakerKva,
      simplifiedLimitKva,
      maxBreakerLimitKva,
      exceedsSimplifiedLimit: true,
      exceedsBreakerLimit: false,
      status: 'REQUIRES_NETWORK_STUDY',
      advisoryNote: `Inverter rating (${inverterKva} kVA) exceeds the NRS 097-2-3 simplified shared-feeder threshold of ${simplifiedLimitKva} kVA (25% of ${breakerKva} kVA breaker); a utility network impact assessment may be required.`,
    };
  }

  return {
    standard: 'NRS 097-2-3',
    inverterCapacityKva: inverterKva,
    mainCircuitBreakerRatingKva: breakerKva,
    simplifiedLimitKva,
    maxBreakerLimitKva,
    exceedsSimplifiedLimit: false,
    exceedsBreakerLimit: false,
    status: 'WITHIN_SIMPLIFIED_LIMIT',
    advisoryNote: `Inverter rating (${inverterKva} kVA) is within the NRS 097-2-3 simplified threshold of ${simplifiedLimitKva} kVA (25% of ${breakerKva} kVA breaker).`,
  };
}

/**
 * Classifies the SSEG category based on inverter capacity, breaker rating,
 * export intent, and off-grid flag.
 */
function classifySseCategory(input: PermissionsInput): SolarPermissionsChecklist['ssegCategory'] {
  if (input.offGrid) return 'OFF_GRID';
  if (input.exportIntended) return 'GRID_TIED_FEED_IN';
  return 'GRID_TIED_NO_FEED_IN';
}

/**
 * Determines whether a utility SSEG application is required.
 * Required when grid-tied (feed-in or no-feed-in) and not off-grid.
 */
function isSsegApplicationRequired(input: PermissionsInput): boolean {
  return !input.offGrid;
}

/**
 * Determines whether City approval is required.
 * Required for any grid-tied system under CoCT distributor.
 */
function isCityApprovalRequired(input: PermissionsInput): boolean {
  return !input.offGrid && input.distributor === 'CITY_OF_CAPE_TOWN';
}

/**
 * Determines whether a Heritage Western Cape Section 34 review is triggered.
 * Triggered when the property is in an HPOZ or the structure is over 60 years old.
 */
function isHeritageReviewTriggered(input: PermissionsInput): boolean {
  if (input.heritageProtectionZone) return true;
  if (input.structureAgeYears !== undefined && input.structureAgeYears > 60) return true;
  return false;
}

/**
 * Builds recommended next steps based on the assessment outcome and distributor branch.
 */
function buildNextSteps(
  input: PermissionsInput,
  checklist: Partial<SolarPermissionsChecklist>
): string[] {
  const steps: string[] = [];
  if (checklist.ssegApplicationRequired) {
    if (input.distributor === 'ESKOM_DIRECT') {
      steps.push(
        'Submit SSEG registration application to Eskom Distribution (Small-Scale Embedded Generation).'
      );
      steps.push(
        'Obtain Eskom grid-connection approval and SANS 10142-1 Certificate of Compliance before energising.'
      );
    } else {
      steps.push(
        'Submit SSEG application to the City of Cape Town Electricity Generation and Distribution Department.'
      );
    }
  }
  if (checklist.requiresCityApproval) {
    steps.push('Obtain City of Cape Town electrical compliance certificate before grid connection.');
  }
  if (checklist.nrs097LimitAssessment?.exceedsBreakerLimit) {
    steps.push(
      `NRS 097-2-3 limit exceeded: inverter rating (${checklist.nrs097LimitAssessment.inverterCapacityKva} kVA) exceeds main breaker (${checklist.nrs097LimitAssessment.mainCircuitBreakerRatingKva} kVA); downsize inverter or apply for a supply upgrade.`
    );
  } else if (checklist.nrs097LimitAssessment?.exceedsSimplifiedLimit) {
    steps.push(
      `NRS 097-2-3 simplified threshold (${checklist.nrs097LimitAssessment.simplifiedLimitKva} kVA) exceeded; confirm whether a utility network impact assessment is required.`
    );
  }
  if (checklist.heritageReviewTriggered) {
    steps.push('Submit Heritage Western Cape Section 34 notice for structures over 60 years or HPOZ properties.');
  }
  if (input.offGrid) {
    steps.push('Off-grid systems do not require SSEG registration; confirm local fire and building bylaw compliance.');
  }
  if (steps.length === 0) {
    steps.push('Confirm distributor requirements with your electricity supplier before installation.');
  }
  return steps;
}

/**
 * Assembles the official references list, branched by distributor and all marked PROPOSED_REFERENCE (D-31).
 */
function buildOfficialReferences(
  input: PermissionsInput,
  checklist: Partial<SolarPermissionsChecklist>
): SolarPermissionsChecklist['officialReferences'] {
  const refs: SolarPermissionsChecklist['officialReferences'] =
    input.distributor === 'ESKOM_DIRECT'
      ? [ESKOM_SSEG_REGISTRATION, NRS_097_2_3_STANDARD]
      : [COCT_SSEG_GUIDELINES, MPBL_BYLAWS];

  if (
    input.distributor === 'CITY_OF_CAPE_TOWN' &&
    (checklist.nrs097LimitAssessment?.exceedsSimplifiedLimit ||
      checklist.nrs097LimitAssessment?.exceedsBreakerLimit)
  ) {
    refs.push(NRS_097_2_3_STANDARD);
  }
  if (checklist.heritageReviewTriggered) {
    refs.push(HERITAGE_WESTERN_CAPE_SECTION_34);
  }
  if (checklist.ssegApplicationRequired && input.exportIntended) {
    refs.push(NERSA_REGISTRATION);
  }
  return refs;
}

/**
 * Assesses utility SSEG permissions, NRS 097-2-3 inverter limits, and heritage review triggers for a solar site.
 * Returns a SolarPermissionsChecklist with all official references marked PROPOSED_REFERENCE.
 * Advisory only — no automated legal determination.
 */
export function assessPermissions(input: PermissionsInput): SolarPermissionsChecklist {
  const ssegApplicationRequired = isSsegApplicationRequired(input);
  const requiresCityApproval = isCityApprovalRequired(input);
  const heritageReviewTriggered = isHeritageReviewTriggered(input);
  const ssegCategory = classifySseCategory(input);
  const nrs097LimitAssessment = evaluateNrs097Limits(input);

  const checklist: Partial<SolarPermissionsChecklist> = {
    ssegApplicationRequired,
    ssegCategory,
    requiresCityApproval,
    heritageReviewTriggered,
    heritageReason: heritageReviewTriggered
      ? input.heritageProtectionZone
        ? 'Property is located in a Heritage Protection Overlay Zone (HPOZ).'
        : input.structureAgeYears !== undefined && input.structureAgeYears > 60
        ? `Structure is ${input.structureAgeYears} years old, exceeding the 60-year Section 34 threshold.`
        : 'Heritage review trigger conditions met.'
      : undefined,
    nrs097LimitAssessment,
    recommendedNextSteps: buildNextSteps(input, {
      ssegApplicationRequired,
      requiresCityApproval,
      heritageReviewTriggered,
      nrs097LimitAssessment,
    }),
    officialReferences: buildOfficialReferences(input, {
      ssegApplicationRequired,
      heritageReviewTriggered,
      nrs097LimitAssessment,
    }),
  };

  return checklist as SolarPermissionsChecklist;
}
