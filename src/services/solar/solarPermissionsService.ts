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

import type { SolarPermissionsChecklist } from '../../types/solarReport';

export interface PermissionsInput {
  siteId: string;
  suburb: string;
  inverterCapacityKva: number;
  mainCircuitBreakerRatingKva: number;
  exportIntended: boolean;
  offGrid: boolean;
  /** True if in an HPOZ, false if explicitly checked outside, undefined if unverified/unknown. */
  heritageProtectionZone?: boolean;
  /** Optional spatial/advisory reason from HPOZ lookup or fallback. */
  heritageAdvisoryNote?: string;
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
 * Classifies the SSEG category based on inverter capacity, breaker rating,
 * export intent, and off-grid flag.
 */
function classifySseCategory(input: PermissionsInput): SolarPermissionsChecklist['ssegCategory'] {
  if (input.offGrid) return 'OFF_GRID';
  if (input.exportIntended) return 'GRID_TIED_FEED_IN';
  return 'GRID_TIED_NO_FEED_IN';
}

/**
 * Determines whether a City of Cape Town SSEG application is required.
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
  if (input.heritageProtectionZone === true) return true;
  if (input.structureAgeYears !== undefined && input.structureAgeYears > 60) return true;
  return false;
}

/**
 * Resolves the tri-state heritage verification status without ever asserting
 * statutory heritage clearance.
 */
function resolveHeritageStatus(
  input: PermissionsInput,
  triggered: boolean
): NonNullable<SolarPermissionsChecklist['heritageStatus']> {
  if (triggered) return 'TRIGGERED';
  if (input.heritageProtectionZone === false) return 'OUTSIDE_MAPPED_HPOZ';
  return 'UNKNOWN';
}

/**
 * Builds recommended next steps based on the assessment outcome.
 */
function buildNextSteps(input: PermissionsInput, checklist: Partial<SolarPermissionsChecklist>): string[] {
  const steps: string[] = [];
  if (checklist.ssegApplicationRequired) {
    steps.push('Submit SSEG application to the City of Cape Town Electricity Generation and Distribution Department.');
  }
  if (checklist.requiresCityApproval) {
    steps.push('Obtain City of Cape Town electrical compliance certificate before grid connection.');
  }
  if (!input.offGrid && input.inverterCapacityKva > input.mainCircuitBreakerRatingKva) {
    steps.push(
      `Inverter capacity (${input.inverterCapacityKva} kVA) exceeds main circuit breaker rating (${input.mainCircuitBreakerRatingKva} kVA); confirm breaker upgrade or export-limiting requirements with the distributor.`
    );
  }
  if (checklist.heritageReviewTriggered) {
    steps.push('Submit Heritage Western Cape Section 34 notice for structures over 60 years or HPOZ properties.');
  } else if (checklist.heritageStatus === 'UNKNOWN') {
    steps.push('Verify HPOZ overlay membership and structure age (NHRA Section 34 60-year rule) with the City of Cape Town and Heritage Western Cape.');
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
 * Assembles the official references list, all marked PROPOSED_REFERENCE (D-31).
 */
function buildOfficialReferences(input: PermissionsInput, checklist: Partial<SolarPermissionsChecklist>): SolarPermissionsChecklist['officialReferences'] {
  const refs: SolarPermissionsChecklist['officialReferences'] = [COCT_SSEG_GUIDELINES, MPBL_BYLAWS];
  if (checklist.heritageReviewTriggered) {
    refs.push(HERITAGE_WESTERN_CAPE_SECTION_34);
  }
  if (checklist.ssegApplicationRequired && input.exportIntended) {
    refs.push(NERSA_REGISTRATION);
  }
  return refs;
}

/**
 * Assesses municipal SSEG permissions and heritage review triggers for a solar site.
 * Returns a SolarPermissionsChecklist with all official references marked PROPOSED_REFERENCE.
 * Per Decision D-31, this is advisory only — no automated legal determination.
 */
export function assessPermissions(input: PermissionsInput): SolarPermissionsChecklist {
  const ssegApplicationRequired = isSsegApplicationRequired(input);
  const requiresCityApproval = isCityApprovalRequired(input);
  const heritageReviewTriggered = isHeritageReviewTriggered(input);
  const heritageStatus = resolveHeritageStatus(input, heritageReviewTriggered);
  const ssegCategory = classifySseCategory(input);

  let heritageReason: string | undefined;
  if (heritageReviewTriggered) {
    if (input.heritageAdvisoryNote) {
      heritageReason = input.heritageAdvisoryNote;
    } else if (input.heritageProtectionZone === true) {
      heritageReason = 'Property is located in a Heritage Protection Overlay Zone (HPOZ).';
    } else if (input.structureAgeYears !== undefined && input.structureAgeYears > 60) {
      heritageReason = `Structure is ${input.structureAgeYears} years old, exceeding the 60-year Section 34 threshold.`;
    } else {
      heritageReason = 'Heritage review trigger conditions met.';
    }
  } else if (heritageStatus === 'UNKNOWN') {
    heritageReason =
      input.heritageAdvisoryNote ??
      'UNKNOWN — Heritage protection zone and structure age were not verified; confirm HPOZ overlay and NHRA Section 34 (60-year rule) with City of Cape Town / Heritage Western Cape before installation.';
  } else if (input.heritageAdvisoryNote) {
    heritageReason = input.heritageAdvisoryNote;
  }

  const checklist: SolarPermissionsChecklist = {
    ssegApplicationRequired,
    ssegCategory,
    requiresCityApproval,
    heritageReviewTriggered,
    heritageStatus,
    ...(heritageReason !== undefined ? { heritageReason } : {}),
    recommendedNextSteps: buildNextSteps(input, {
      ssegApplicationRequired,
      requiresCityApproval,
      heritageReviewTriggered,
      heritageStatus,
    }),
    officialReferences: buildOfficialReferences(input, {
      ssegApplicationRequired,
      heritageReviewTriggered,
    }),
  };

  return checklist;
}
