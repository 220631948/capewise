/**
 * ============================================================
 * FILE: src/services/permitwise/hospitalityComplianceScreener.ts
 * PURPOSE:
 *   Pure, deterministic commercial, restaurant, and liquor-licensed
 *   hospitality pre-lease screener for Cape Town properties under CoCT
 *   DMS 2015 and DMS Table 13 off-street parking ratios.
 *
 * RESPONSIBILITIES:
 *   - Classify retail, restaurant, and liquor-licensed hospitality presets
 *     against DMS_2015_RULES_MATRIX (PRIMARY_RIGHT, CONSENT_REQUIRED,
 *     REZONING_REQUIRED) with plain-English MPBL/DMS citations
 *   - Compute deterministic DMS Table 13 off-street parking quotas for
 *     retail and restaurant uses across STANDARD, PT1, and PT2 zones,
 *     matching OpportunityScoringService.calculateDmsParkingRequirement()
 *   - Surface liquor licensing, business licensing, traffic, and fire
 *     compliance prompts grounded in StrHospitalityComplianceService.ts
 *   - Preserve STATUTORY_DISCLAIMER and compliance flag governance
 *     (COCT_COMMERCIAL_CLEARANCE_APPROVED, WD_STAT_01_NO_PI_CLEARED)
 *
 * ARCHITECTURE ROLE:
 *   Pure browser-safe domain module consumed by HospitalityScreenerPage
 *   (/hospitality-screener) and unit tests. Zero network or Node-only APIs.
 *
 * KEY ELEMENTS:
 *   - HOSPITALITY_PRESETS
 *   - HOSPITALITY_SUPPORTED_ZONES
 *   - computeHospitalityParking()
 *   - screenHospitalityCompliance()
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (DMS_2015_RULES_MATRIX, getDmsZoningRules, STATUTORY_DISCLAIMER)
 *   - @/config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED, WD_STAT_01_NO_PI_CLEARED)
 *
 * DATA FLOW:
 *   Input: { zoneCode, usePreset, gfaSqm, parkingZone }
 *   Output: Indicative DMS 2015 pathway, Table 13 parking quota, and
 *           liquor/business/fire compliance prompts
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for dedicated public /hospitality-screener route.
 *
 * AI AGENT NOTES:
 *   - Keep DMS Table 13 retail and restaurant ratios in exact parity with
 *     OpportunityScoringService.calculateDmsParkingRequirement().
 *   - Keep all statutory citations in plain English (no raw section symbols).
 * ============================================================
 */

import {
  DMS_2015_RULES_MATRIX,
  STATUTORY_DISCLAIMER,
  getDmsZoningRules,
  type DmsZoneCategory,
  type RegulatoryStatus,
} from './dms2015RulesMatrix';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';

export type HospitalityUsePreset = 'retail' | 'restaurant' | 'liquor_hospitality';
export type HospitalityParkingZone = 'STANDARD' | 'PT1' | 'PT2';
export type Table13CommercialUse = 'retail' | 'restaurant';

export interface HospitalityPresetOption {
  id: HospitalityUsePreset;
  label: string;
  shortLabel: string;
  description: string;
  table13Use: Table13CommercialUse;
  requiresLiquorScreen: boolean;
}

export const HOSPITALITY_PRESETS: readonly HospitalityPresetOption[] = [
  {
    id: 'retail',
    label: 'Retail / Shop',
    shortLabel: 'Retail',
    description: 'General retail shop, showroom, or customer-facing business premises.',
    table13Use: 'retail',
    requiresLiquorScreen: false,
  },
  {
    id: 'restaurant',
    label: 'Restaurant / Cafe',
    shortLabel: 'Restaurant',
    description: 'Sit-down restaurant, coffee shop, or food-service hospitality premises.',
    table13Use: 'restaurant',
    requiresLiquorScreen: false,
  },
  {
    id: 'liquor_hospitality',
    label: 'Liquor-Licensed Hospitality',
    shortLabel: 'Liquor Hospitality',
    description: 'Licensed restaurant, bar, tasting room, or hotel venue serving alcohol.',
    table13Use: 'restaurant',
    requiresLiquorScreen: true,
  },
] as const;

export interface HospitalityZoneOption {
  code: string;
  label: string;
  category: DmsZoneCategory;
}

export const HOSPITALITY_SUPPORTED_ZONES: readonly HospitalityZoneOption[] = Object.values(
  DMS_2015_RULES_MATRIX
).map((zone) => ({
  code: zone.code,
  label: `${zone.code} — ${zone.name}`,
  category: zone.category,
}));

export interface HospitalityParkingResult {
  landUse: Table13CommercialUse;
  gfaSqm: number;
  parkingZone: HospitalityParkingZone;
  standardBayRequirement: number;
  reliefFactor: number;
  effectiveBayRequirement: number;
  baysSaved: number;
  ratioLabel: string;
  citation: string;
}

export interface HospitalityCompliancePrompt {
  id: string;
  title: string;
  severity: 'info' | 'warning';
  detail: string;
}

export interface HospitalityComplianceInput {
  zoneCode: string;
  usePreset: HospitalityUsePreset;
  gfaSqm: number;
  parkingZone: HospitalityParkingZone;
}

export interface HospitalityComplianceResult {
  zoneCode: string;
  zoneName: string;
  zoneCategory: DmsZoneCategory;
  usePreset: HospitalityUsePreset;
  presetLabel: string;
  pathway: RegulatoryStatus;
  pathwayLabel: string;
  canonicalUseName: string;
  applicationType: string | null;
  statutoryCitation: string;
  summary: string;
  conditions: string[];
  parking: HospitalityParkingResult;
  compliancePrompts: HospitalityCompliancePrompt[];
  disclaimer: string;
  coctAttribution: string;
  commercialClearanceApproved: boolean;
  popiaWarrantyCleared: boolean;
}

function sanitizeCitation(raw: string): string {
  return raw.replace(/§\s*/g, 'Section ');
}

function normalizeGfaSqm(raw: number): number {
  if (!Number.isFinite(raw) || raw < 10) {
    return 10;
  }
  return Math.min(50_000, Math.round(raw));
}

function getPresetSpec(preset: HospitalityUsePreset): HospitalityPresetOption {
  return HOSPITALITY_PRESETS.find((p) => p.id === preset) ?? HOSPITALITY_PRESETS[1];
}

/**
 * Computes DMS Table 13 (Item 137) off-street parking bay quotas for retail
 * and restaurant uses across STANDARD, PT1, and PT2 zones, matching
 * OpportunityScoringService.calculateDmsParkingRequirement().
 */
export function computeHospitalityParking(
  landUse: Table13CommercialUse,
  gfaSqm: number,
  parkingZone: HospitalityParkingZone = 'STANDARD'
): HospitalityParkingResult {
  const safeGfa = normalizeGfaSqm(gfaSqm);

  if (landUse === 'retail') {
    const standard = Math.ceil((safeGfa / 100) * 4);
    if (parkingZone === 'PT2') {
      return {
        landUse,
        gfaSqm: safeGfa,
        parkingZone,
        standardBayRequirement: standard,
        reliefFactor: 0.0,
        effectiveBayRequirement: 0,
        baysSaved: standard,
        ratioLabel: '0 bays (PT2 exemption)',
        citation: `DMS Table 13 (retail): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`,
      };
    }
    if (parkingZone === 'PT1') {
      const effective = Math.ceil((safeGfa / 100) * 2);
      return {
        landUse,
        gfaSqm: safeGfa,
        parkingZone,
        standardBayRequirement: standard,
        reliefFactor: 0.5,
        effectiveBayRequirement: effective,
        baysSaved: Math.max(0, standard - effective),
        ratioLabel: '2 bays per 100m² GFA (PT1)',
        citation: `DMS Table 13 (retail): PT1 zone reduces quota to 2 bays/100m² GFA (${effective} bays vs ${standard} standard).`,
      };
    }
    return {
      landUse,
      gfaSqm: safeGfa,
      parkingZone,
      standardBayRequirement: standard,
      reliefFactor: 1.0,
      effectiveBayRequirement: standard,
      baysSaved: 0,
      ratioLabel: '4 bays per 100m² GFA (Standard)',
      citation: `DMS Table 13 (retail): Standard parking ratio requires 4 bays/100m² GFA (${standard} bays).`,
    };
  }

  // restaurant (also applies to liquor-licensed hospitality)
  const standard = Math.ceil(safeGfa / 25);
  if (parkingZone === 'PT2') {
    return {
      landUse,
      gfaSqm: safeGfa,
      parkingZone,
      standardBayRequirement: standard,
      reliefFactor: 0.0,
      effectiveBayRequirement: 0,
      baysSaved: standard,
      ratioLabel: '0 bays (PT2 exemption)',
      citation: `DMS Table 13 (restaurant): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`,
    };
  }
  if (parkingZone === 'PT1') {
    const effective = Math.ceil(safeGfa / 50);
    return {
      landUse,
      gfaSqm: safeGfa,
      parkingZone,
      standardBayRequirement: standard,
      reliefFactor: 0.5,
      effectiveBayRequirement: effective,
      baysSaved: Math.max(0, standard - effective),
      ratioLabel: '1 bay per 50m² GFA (PT1)',
      citation: `DMS Table 13 (restaurant): PT1 zone reduces quota to 1 bay/50m² GFA (${effective} bays vs ${standard} standard).`,
    };
  }
  return {
    landUse,
    gfaSqm: safeGfa,
    parkingZone,
    standardBayRequirement: standard,
    reliefFactor: 1.0,
    effectiveBayRequirement: standard,
    baysSaved: 0,
    ratioLabel: '1 bay per 25m² GFA (Standard)',
    citation: `DMS Table 13 (restaurant): Standard parking ratio requires 1 bay/25m² GFA (${standard} bays).`,
  };
}

function getTargetUseNames(preset: HospitalityUsePreset): readonly string[] {
  switch (preset) {
    case 'retail':
      return ['business premises', 'shop', 'supermarket'];
    case 'restaurant':
      return ['restaurant', 'business premises'];
    case 'liquor_hospitality':
      return ['restaurant', 'hotel', 'business premises'];
  }
}

function buildCompliancePrompts(
  preset: HospitalityPresetOption,
  parking: HospitalityParkingResult
): HospitalityCompliancePrompt[] {
  const prompts: HospitalityCompliancePrompt[] = [];

  if (preset.requiresLiquorScreen) {
    prompts.push({
      id: 'liquor-licensing',
      title: 'Western Cape Liquor Licence & 500m Sensitive-Use Review',
      severity: 'warning',
      detail:
        'On-consumption liquor trading requires a formal licence under the Western Cape Liquor Act 4 of 2008 and City of Cape Town zoning confirmation. Proximity to schools, health facilities, and places of worship within 500m is routinely scrutinised during public participation.',
    });
  } else if (preset.id === 'restaurant') {
    prompts.push({
      id: 'business-food-licensing',
      title: 'Business Licence & Certificate of Acceptability (Food Premises)',
      severity: 'info',
      detail:
        'Food-service operations require a municipal business licence (Businesses Act 71 of 1991) and Environmental Health Certificate of Acceptability (R638). If alcohol will be served, switch to the Liquor-Licensed Hospitality preset to review 500m sensitive-use flags.',
    });
  } else {
    prompts.push({
      id: 'retail-business-compliance',
      title: 'Commercial Occupancy, Signage & Trading Hours',
      severity: 'info',
      detail:
        'Confirm approved commercial building plans, occupancy certificate, outdoor signage permits, and any title deed restrictive conditions before signing a retail lease.',
    });
  }

  prompts.push({
    id: 'fire-safety',
    title: 'Fire Safety & Occupancy Compliance',
    severity: preset.requiresLiquorScreen ? 'warning' : 'info',
    detail:
      'Traffic impact, liquor/business licensing, and fire compliance apply (City of Cape Town Community Fire Safety By-law and SANS 10400-T). Verify fire-escape capacity, suppression equipment, and emergency vehicle access prior to fit-out.',
  });

  prompts.push({
    id: 'parking-overlay',
    title: 'DMS Table 13 Off-Street Parking & PT1/PT2 Verification',
    severity: parking.effectiveBayRequirement > 0 ? 'info' : 'info',
    detail: `${parking.citation} Confirm on the official City of Cape Town Public Transport Zone overlay whether the erf falls within Standard, PT1, or PT2 boundaries before relying on parking relief.`,
  });

  return prompts;
}

/**
 * Evaluates indicative DMS 2015 zoning rights, DMS Table 13 parking quotas,
 * and hospitality/liquor/fire compliance prompts for a Cape Town parcel.
 */
export function screenHospitalityCompliance(
  input: HospitalityComplianceInput
): HospitalityComplianceResult {
  const preset = getPresetSpec(input.usePreset);
  const rules = getDmsZoningRules(input.zoneCode || 'GB1');
  const parking = computeHospitalityParking(preset.table13Use, input.gfaSqm, input.parkingZone);
  const targetNames = getTargetUseNames(preset.id);

  const primaryMatch = rules.primaryUses.find((u) =>
    targetNames.includes(u.useName.toLowerCase())
  );
  const additionalMatch = rules.additionalUses.find((u) =>
    targetNames.includes(u.useName.toLowerCase())
  );
  const consentMatch = rules.consentUses.find((u) =>
    targetNames.includes(u.useName.toLowerCase())
  );

  let pathway: RegulatoryStatus;
  let pathwayLabel: string;
  let canonicalUseName: string;
  let applicationType: string | null;
  let statutoryCitation: string;
  let summary: string;
  let conditions: string[];

  if (primaryMatch) {
    const citation = sanitizeCitation(primaryMatch.sectionReference || 'CoCT DMS 2015');
    pathway = 'PRIMARY_RIGHT';
    pathwayLabel = 'Indicative Primary Right';
    canonicalUseName = primaryMatch.useName;
    applicationType = null;
    statutoryCitation = citation;
    summary = `${rules.code} (${rules.name}) lists ${primaryMatch.useName} as a primary right under ${citation}, subject to approved building plans, DMS Table 13 parking (${parking.effectiveBayRequirement} bays), fire safety, and applicable business or liquor licensing.`;
    conditions = [
      `Primary right under ${citation} for ${primaryMatch.useName}`,
      parking.citation,
      'Traffic impact, liquor/business licensing, and fire compliance apply',
      'Verify title deed restrictive conditions and sectional title conduct rules before lease execution',
    ];
  } else if (additionalMatch) {
    const citation = sanitizeCitation(additionalMatch.sectionReference || 'CoCT DMS 2015');
    pathway = 'ADDITIONAL_USE';
    pathwayLabel = 'Indicative Additional Use Right';
    canonicalUseName = additionalMatch.useName;
    applicationType = null;
    statutoryCitation = citation;
    summary = `${rules.code} (${rules.name}) permits ${additionalMatch.useName} as an additional use right under ${citation}, subject to scale conditions, parking, and fire compliance.`;
    conditions = [
      `Additional use right under ${citation}`,
      parking.citation,
      'Traffic impact, liquor/business licensing, and fire compliance apply',
    ];
  } else if (consentMatch) {
    const citation = sanitizeCitation(consentMatch.sectionReference || 'CoCT MPBL Section 42(i)');
    pathway = 'CONSENT_REQUIRED';
    pathwayLabel = 'Section 42(i) Consent Use Required';
    canonicalUseName = consentMatch.useName;
    applicationType = sanitizeCitation(
      consentMatch.applicationType || 'Section 42(i) Consent Use'
    );
    statutoryCitation = citation;
    summary = `${rules.code} (${rules.name}) does not grant ${preset.shortLabel.toLowerCase()} as a primary right. Indicative pathway requires a formal Section 42(i) Consent Use application for ${consentMatch.useName} under ${citation} before trading.`;
    conditions = [
      `Formal Section 42(i) Consent Use approval required under ${citation}`,
      'Public participation and neighbouring property owner notification apply',
      parking.citation,
      'Traffic impact, liquor/business licensing, and fire compliance apply',
    ];
  } else {
    pathway = 'REZONING_REQUIRED';
    pathwayLabel = 'Section 42(a) Rezoning Required';
    canonicalUseName = preset.label;
    applicationType = 'Section 42(a) Rezoning Application';
    statutoryCitation = 'CoCT MPBL Section 42(a)';
    summary = `${rules.code} (${rules.name}) does not list ${preset.shortLabel.toLowerCase()} as a primary or consent use. Commercial operation typically requires a formal Section 42(a) Rezoning application (e.g. to Local Business, General Business, or Mixed Use).`;
    conditions = [
      `Commercial ${preset.shortLabel.toLowerCase()} use is not permitted as of right in ${rules.code}`,
      'Requires formal Section 42(a) Rezoning application and Municipal Planning Tribunal approval',
      parking.citation,
      'Confirm title deed restrictive conditions before committing to a commercial lease',
    ];
  }

  return {
    zoneCode: rules.code,
    zoneName: rules.name,
    zoneCategory: rules.category,
    usePreset: preset.id,
    presetLabel: preset.label,
    pathway,
    pathwayLabel,
    canonicalUseName,
    applicationType,
    statutoryCitation,
    summary,
    conditions,
    parking,
    compliancePrompts: buildCompliancePrompts(preset, parking),
    disclaimer: STATUTORY_DISCLAIMER,
    coctAttribution: 'City of Cape Town Open Data Portal',
    commercialClearanceApproved: COCT_COMMERCIAL_CLEARANCE_APPROVED,
    popiaWarrantyCleared: WD_STAT_01_NO_PI_CLEARED,
  };
}
