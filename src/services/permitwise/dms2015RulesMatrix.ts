/**
 * ============================================================
 * FILE: src/services/permitwise/dms2015RulesMatrix.ts
 * PURPOSE:
 *   Single canonical City of Cape Town Development Management Scheme
 *   (MPBL Schedule 3: DMS 2015, as amended by the 2019 Third Dwelling
 *   Amendment and the 2025 Small-Scale Rental Units Amendment effective
 *   2025-10-01) rules schedule, bulk parameter repository, and
 *   intent-to-statutory matching engine.
 *
 * RESPONSIBILITIES:
 *   - Provide hermetic, pure TypeScript definitions of all 23 canonical CoCT
 *     MPBL Schedule 3 base zones (SR1/R1, SR2/R2, GR1-GR6, GB1-GB7, MU1-MU3,
 *     GI1, GI2, LB1, CO1, OS1)
 *   - Reconcile statutory floor factor, coverage, height, setback, and SR1
 *     Item 22 erf-size tier parameters into one source of truth
 *   - Maintain accurate CoCT MPBL Schedule 3 DMS item citations (Items 21, 22,
 *     25A, 26, 27, 34, 35, 40, 41, 50, 51, 53, 59, 60, 63, 64, 67, 68, 98,
 *     99, 104, 105) with gazette source and effective-date metadata
 *   - Catalog Primary Permitted Rights, Additional Use Rights (including 2019
 *     Third Dwelling and 2025 Small-Scale Rental Units), and Consent Uses
 *   - Normalize spatial aliases (R1 -> SR1, R2 -> SR2) and map natural
 *     language queries to canonical statutory planning use terms
 *
 * ARCHITECTURE ROLE:
 *   Canonical domain rules engine consumed via DmsScheduleRepository by
 *   PermitFeasibilityService, ConsentPrerequisiteService,
 *   OpportunityScoringService, ZoningEnvelopeMassingService, zoningLookup,
 *   and DevelopmentRightsService.
 *
 * KEY ELEMENTS:
 *   - DMS_2015_RULES_MATRIX (canonical immutable schedule for 23 base zones)
 *   - DMS_SCHEDULE_VERSION, DMS_AMENDMENT_EFFECTIVE_DATE
 *   - normalizeDmsZoneCode(), getDmsZoningRules(), resolveSr1ErfSizeTier()
 *   - resolveStatutoryUseName(), matchLandUseIntent()
 *   - DmsZoneRules, DmsStatutoryMetadata, DmsSr1ErfSizeTier, DmsUseEntry,
 *     LandUseIntentMatch (interfaces)
 *
 * DEPENDENCIES:
 *   - Pure TypeScript, zero external packages, zero network/DB calls
 *
 * DATA FLOW:
 *   Input: Zoning code string (e.g. "SR1", "R1", "GB4") and/or search query
 *   Output: Canonical statutory rights matrix, bulk parameters, and intent match
 *
 * CHANGE NOTES:
 *   - 2026-10-14: Created for PBI-026 / FEAT-PERM-001 PermitWise Permitting Engine.
 *   - 2026-12-28: Consolidated all 23 CoCT MPBL Schedule 3 base zones, reconciled
 *     gazetted DMS bulk parameters and item citations, added 2019 third dwelling
 *     (Item 25A) and 2025 Small-Scale Rental Units (effective 2025-10-01) rules,
 *     and added R1/R2 alias normalization.
 *
 * AI AGENT NOTES:
 *   - All statutory notices must explicitly state that findings are advisory
 *     decision-support derived from CoCT MPBL Schedule 3 (DMS), not certified
 *     municipal zoning certificates or planning approvals.
 *   - Never emit section-symbol governance markers in user-facing or serialized
 *     output; use "Item N(a)" / "Section 42(i)" phrasing.
 * ============================================================
 */

export type DmsZoneCategory =
  | 'RESIDENTIAL'
  | 'COMMERCIAL'
  | 'MIXED_USE'
  | 'INDUSTRIAL'
  | 'COMMUNITY'
  | 'OPEN_SPACE'
  | 'AGRICULTURAL'
  | 'OTHER';

export type DmsScaleMetric =
  | 'guest_rooms'
  | 'bedrooms'
  | 'floor_area_sqm'
  | 'children'
  | 'occupants'
  | 'dwelling_units';

export interface DmsScaleCondition {
  metric: DmsScaleMetric;
  max?: number;
  min?: number;
  policyNote?: string;
  citation?: string;
}

export interface DmsUseEntry {
  useName: string;
  category?: string;
  conditions?: string[];
  scaleConditions?: DmsScaleCondition[];
  applicationType?: string;
  sectionReference?: string;
  description?: string;
}

export interface DmsStatutoryMetadata {
  gazetteSource: string;
  effectiveDate: string;
  lastAmendmentDate: string;
  useRightsItem: string;
  developmentRulesItem: string;
  aliases?: string[];
  advisoryBoundary: string;
}

export interface DmsSr1ErfSizeTier {
  label: string;
  minAreaExclusiveSqm: number;
  maxAreaInclusiveSqm: number | null;
  floorFactor: number;
  maxFloorSpaceM2: number | null;
  maxHeightWallPlateM: number;
  maxHeightRoofM: number;
  streetSetbackM: number;
  commonSetbackM: number;
  rearSetbackM: number;
  commonBoundaryRule: string;
}

export interface DmsSetbackDescriptions {
  street: string;
  commonBoundary: string;
  rear: string;
}

export interface DmsZoneRules {
  code: string;
  name: string;
  category: DmsZoneCategory;
  primaryUses: DmsUseEntry[];
  additionalUses: DmsUseEntry[];
  consentUses: DmsUseEntry[];
  prohibitedUses?: string[];
  statutoryNotice: string;
  statutoryMetadata: DmsStatutoryMetadata;
  maxFloorFactor: number;
  maxFloorSpaceCapM2: number | null;
  maxCoveragePct: number;
  hasFixedCoverageCap: boolean;
  coverageDescription: string;
  maxHeightM: number;
  maxHeightRoofM: number;
  streetSetbackM: number;
  commonSetbackM: number;
  rearSetbackM: number;
  setbackDescriptions: DmsSetbackDescriptions;
  typicalStoreyHeightM: number;
  restrictionsSummary: string[];
  developmentOpportunityScore: number;
  erfSizeTiers?: readonly DmsSr1ErfSizeTier[];
  parkingRules?: {
    standardRatio?: number;
    pt1Ratio?: number;
    pt2Ratio?: number;
  };
}

export type RegulatoryStatus =
  | 'PRIMARY_RIGHT'
  | 'ADDITIONAL_USE'
  | 'CONSENT_REQUIRED'
  | 'REZONING_REQUIRED';

export interface LandUseIntentMatch {
  query: string;
  statutoryUseName: string;
  regulatoryStatus: RegulatoryStatus;
  applicationType?: string;
  conditions?: string[];
  policyReference: string;
  explanation: string;
}

export const DMS_GAZETTE_SOURCE =
  'City of Cape Town Municipal Planning By-Law, 2015 (Schedule 3: DMS) as amended (2019 Third Dwelling Amendment; 2025 MPBL Amendment effective 2025-10-01)';

export const DMS_BASE_EFFECTIVE_DATE = '2015-07-01';
export const DMS_AMENDMENT_EFFECTIVE_DATE = '2025-10-01';
export const DMS_SCHEDULE_VERSION = 'DMS-2015+2019+2025-amendment@2025-10-01';

const ADVISORY_BOUNDARY_NOTICE =
  'Advisory decision-support only based on CoCT MPBL Schedule 3 (DMS 2015 as amended through 2025-10-01). Does not constitute a certified municipal zoning certificate, planning approval, or formal town planning advice.';

const STATUTORY_DISCLAIMER =
  'Indicative advisory statutory intelligence based on CoCT DMS 2015 (as amended 2019 and 2025-10-01). Does not constitute a formal municipal zoning certificate or town planning approval.';

function createMetadata(
  useRightsItem: string,
  developmentRulesItem: string,
  aliases?: string[]
): DmsStatutoryMetadata {
  return {
    gazetteSource: DMS_GAZETTE_SOURCE,
    effectiveDate: DMS_BASE_EFFECTIVE_DATE,
    lastAmendmentDate: DMS_AMENDMENT_EFFECTIVE_DATE,
    useRightsItem,
    developmentRulesItem,
    ...(aliases ? { aliases } : {}),
    advisoryBoundary: ADVISORY_BOUNDARY_NOTICE,
  };
}

/**
 * Gazetted CoCT MPBL Schedule 3 DMS Item 22 erf-size development rule tiers for SR1 (R1).
 * DMS Item 22 imposes no fixed coverage cap on SR1; coverage is governed by building lines and floor space.
 */
export const SR1_ITEM_22_ERF_SIZE_TIERS: readonly DmsSr1ErfSizeTier[] = Object.freeze([
  {
    label: 'Up to 200 m²',
    minAreaExclusiveSqm: 0,
    maxAreaInclusiveSqm: 200,
    floorFactor: 1.0,
    maxFloorSpaceM2: null,
    maxHeightWallPlateM: 8.0,
    maxHeightRoofM: 10.0,
    streetSetbackM: 1.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    commonBoundaryRule: '0.0m for first 12m (or 60% linear distance), 3.0m thereafter (DMS Item 22)',
  },
  {
    label: '> 200 m² up to 350 m²',
    minAreaExclusiveSqm: 200,
    maxAreaInclusiveSqm: 350,
    floorFactor: 1.0,
    maxFloorSpaceM2: null,
    maxHeightWallPlateM: 8.0,
    maxHeightRoofM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    commonBoundaryRule: '0.0m for first 12m (or 60% linear distance), 3.0m thereafter (DMS Item 22)',
  },
  {
    label: '> 350 m² up to 650 m²',
    minAreaExclusiveSqm: 350,
    maxAreaInclusiveSqm: 650,
    floorFactor: 1.0,
    maxFloorSpaceM2: null,
    maxHeightWallPlateM: 8.0,
    maxHeightRoofM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    commonBoundaryRule: '0.0m for first 12m (or 60% linear distance), 3.0m thereafter (DMS Item 22)',
  },
  {
    label: '> 650 m² up to 1 000 m²',
    minAreaExclusiveSqm: 650,
    maxAreaInclusiveSqm: 1000,
    floorFactor: 1.0,
    maxFloorSpaceM2: 1500,
    maxHeightWallPlateM: 9.0,
    maxHeightRoofM: 11.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
    commonBoundaryRule: '3.0m common boundary building line (0.0m for first 12m / 60% rule per DMS Item 22)',
  },
  {
    label: '> 1 000 m² up to 2 000 m²',
    minAreaExclusiveSqm: 1000,
    maxAreaInclusiveSqm: 2000,
    floorFactor: 1.0,
    maxFloorSpaceM2: 1500,
    maxHeightWallPlateM: 9.0,
    maxHeightRoofM: 11.0,
    streetSetbackM: 4.5,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
    commonBoundaryRule: '3.0m common boundary building line (DMS Item 22)',
  },
  {
    label: '> 2 000 m²',
    minAreaExclusiveSqm: 2000,
    maxAreaInclusiveSqm: null,
    floorFactor: 1.0,
    maxFloorSpaceM2: 1500,
    maxHeightWallPlateM: 9.0,
    maxHeightRoofM: 11.0,
    streetSetbackM: 6.0,
    commonSetbackM: 6.0,
    rearSetbackM: 6.0,
    commonBoundaryRule: '6.0m common boundary building line (DMS Item 22)',
  },
]);

/**
 * Resolves the applicable CoCT DMS Item 22 erf-size tier for an SR1 (R1) erf area.
 */
export function resolveSr1ErfSizeTier(erfAreaSqm: number): DmsSr1ErfSizeTier {
  const safeArea = Number.isFinite(erfAreaSqm) && erfAreaSqm > 0 ? erfAreaSqm : 650;
  for (const tier of SR1_ITEM_22_ERF_SIZE_TIERS) {
    if (
      safeArea > tier.minAreaExclusiveSqm &&
      (tier.maxAreaInclusiveSqm === null || safeArea <= tier.maxAreaInclusiveSqm)
    ) {
      return tier;
    }
  }
  return SR1_ITEM_22_ERF_SIZE_TIERS[SR1_ITEM_22_ERF_SIZE_TIERS.length - 1];
}

// Shared use schedules for multi-subzone DMS chapters (GR2-GR6, GB1-GB7, MU1-MU3, GI1-GI2)

const GR2_TO_GR6_PRIMARY_USES: DmsUseEntry[] = [
  { useName: 'Flats', sectionReference: 'CoCT MPBL Item 40(a)', description: 'Block of flats / apartments governed by DMS Item 41.' },
  { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 40(a)' },
  { useName: 'Second dwelling', sectionReference: 'CoCT MPBL Item 40(a)' },
  { useName: 'Group housing', sectionReference: 'CoCT MPBL Item 40(a)' },
  { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 40(a)' },
  { useName: 'Private road', sectionReference: 'CoCT MPBL Item 40(a)' },
  { useName: 'Open space', sectionReference: 'CoCT MPBL Item 40(a)' },
];

const GR2_TO_GR6_ADDITIONAL_USES: DmsUseEntry[] = [
  { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 40(b)' },
  { useName: 'Bed and breakfast establishment', sectionReference: 'CoCT MPBL Item 40(b)' },
  { useName: 'Home child care', sectionReference: 'CoCT MPBL Item 40(b)' },
];

const GR2_TO_GR6_CONSENT_USES: DmsUseEntry[] = [
  {
    useName: 'Place of instruction',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 40(c)',
  },
  {
    useName: 'Place of worship',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 40(c)',
  },
  {
    useName: 'Institution',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 40(c)',
  },
  {
    useName: 'Guest house',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 40(c)',
  },
  {
    useName: 'Hotel',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 40(c)',
  },
  {
    useName: 'Rooftop base telecommunication station',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 40(c)',
  },
];

const GB_PRIMARY_USES: DmsUseEntry[] = [
  { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 59(a)', description: 'Offices, retail, and commercial operations under DMS Item 59/60.' },
  { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 59(a)' },
  { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 59(a)' },
  { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 59(a)' },
  { useName: 'Second dwelling', sectionReference: 'CoCT MPBL Item 59(a)' },
  { useName: 'Flats', sectionReference: 'CoCT MPBL Item 59(a)' },
  { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 59(a)' },
  { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 59(a)' },
  { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 59(a)' },
  { useName: 'Open space', sectionReference: 'CoCT MPBL Item 59(a)' },
];

const GB_ADDITIONAL_USES: DmsUseEntry[] = [
  { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 59(b)' },
  { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 59(b)' },
];

const GB_CONSENT_USES: DmsUseEntry[] = [
  {
    useName: 'Adult entertainment',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 59(c)',
  },
  {
    useName: 'Service station',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 59(c)',
  },
  {
    useName: 'Motor repair garage',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 59(c)',
  },
  {
    useName: 'Transport use',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 59(c)',
  },
  {
    useName: 'Helipad',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 59(c)',
  },
  {
    useName: 'Rooftop base telecommunication station',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 59(c)',
  },
];

const MU_PRIMARY_USES: DmsUseEntry[] = [
  { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 63(a)', description: 'Mixed commercial and office premises under DMS Item 63/64.' },
  { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 63(a)' },
  { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 63(a)' },
  { useName: 'Flats', sectionReference: 'CoCT MPBL Item 63(a)' },
  { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 63(a)' },
  { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 63(a)' },
  { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 63(a)' },
  { useName: 'Open space', sectionReference: 'CoCT MPBL Item 63(a)' },
];

const MU_ADDITIONAL_USES: DmsUseEntry[] = [
  { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 63(b)' },
  { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 63(b)' },
];

const MU_CONSENT_USES: DmsUseEntry[] = [
  {
    useName: 'Service station',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 63(c)',
  },
  {
    useName: 'Motor repair garage',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 63(c)',
  },
  {
    useName: 'Transport use',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 63(c)',
  },
  {
    useName: 'Rooftop base telecommunication station',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 63(c)',
  },
];

const GI_PRIMARY_USES: DmsUseEntry[] = [
  { useName: 'Industry', sectionReference: 'CoCT MPBL Item 67(a)', description: 'General industrial manufacturing and processing under DMS Item 67/68.' },
  { useName: 'Factory', sectionReference: 'CoCT MPBL Item 67(a)' },
  { useName: 'Warehouse', sectionReference: 'CoCT MPBL Item 67(a)' },
  { useName: 'Service station', sectionReference: 'CoCT MPBL Item 67(a)' },
  { useName: 'Motor repair garage', sectionReference: 'CoCT MPBL Item 67(a)' },
  { useName: 'Factory shop', sectionReference: 'CoCT MPBL Item 67(a)' },
  { useName: 'Open space', sectionReference: 'CoCT MPBL Item 67(a)' },
];

const GI_ADDITIONAL_USES: DmsUseEntry[] = [
  { useName: "Caretaker's quarters", sectionReference: 'CoCT MPBL Item 67(b)' },
];

const GI_CONSENT_USES: DmsUseEntry[] = [
  {
    useName: 'Scrap yard',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 67(c)',
  },
  {
    useName: 'Abattoir',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 67(c)',
  },
  {
    useName: 'Noxious industry',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 67(c)',
  },
  {
    useName: 'Place of worship',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 67(c)',
  },
  {
    useName: 'Refuse site',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 67(c)',
  },
  {
    useName: 'Rooftop base telecommunication station',
    applicationType: 'Section 42(i) Consent Use',
    sectionReference: 'CoCT MPBL Item 67(c)',
  },
];

/**
 * Canonical DMS Rules Matrix covering all 23 CoCT MPBL Schedule 3 base zones.
 */
export const DMS_2015_RULES_MATRIX: Record<string, DmsZoneRules> = {
  SR1: {
    code: 'SR1',
    name: 'Single Residential 1: Conventional Housing',
    category: 'RESIDENTIAL',
    primaryUses: [
      {
        useName: 'Dwelling house',
        sectionReference: 'CoCT MPBL Item 21(a)',
        description: 'Single standalone dwelling unit for domestic habitation.',
      },
      {
        useName: 'Private road',
        sectionReference: 'CoCT MPBL Item 21(a)',
        description: 'Private vehicular and pedestrian access servitude.',
      },
      {
        useName: 'Home occupation',
        sectionReference: 'CoCT MPBL Item 21(a)',
        description: 'Professional home practice or craft subject to floor space limitations.',
      },
      {
        useName: 'Open space',
        sectionReference: 'CoCT MPBL Item 21(a)',
        description: 'Private garden, recreational or landscaped area.',
      },
    ],
    additionalUses: [
      {
        useName: 'Second dwelling',
        sectionReference: 'CoCT MPBL Item 21(b) / DMS Item 53',
        conditions: [
          'Governed by CoCT MPBL Schedule 3 DMS Item 21(b) and Item 53',
          'Total floor space of second dwelling may not exceed main dwelling house without Council approval (DMS Item 53)',
          'Combined floor space must remain within DMS Item 22 floor factor and 1 500 m² maximum ceiling',
          'Architectural harmony with main dwelling house and off-street parking per DMS Item 137',
        ],
        description: 'Secondary self-contained residential unit ("granny flat") permitted as an additional use right under DMS Item 21(b) and Item 53.',
      },
      {
        useName: 'Third dwelling',
        sectionReference: 'CoCT MPBL Item 21(b) / DMS Item 25A (2019 MPBL Amendment)',
        conditions: [
          'Governed by CoCT MPBL Schedule 3 DMS Item 21(b) and Item 25A (2019 MPBL Amendment)',
          'Combined floor space of all dwellings must comply with DMS Item 22 floor factor and 1 500 m² ceiling',
          'Municipal engineering services capacity confirmation and architectural compatibility required',
          'Off-street parking required per DMS Item 137 (1 bay standard/PT1; 0 bays in PT2)',
        ],
        description: 'Third residential dwelling unit permitted as an additional use right on SR1 (R1) erven under the 2019 MPBL Amendment (DMS Item 25A).',
      },
      {
        useName: 'Small-scale rental units',
        sectionReference: 'CoCT MPBL Item 21(b) (2025 MPBL Amendment effective 2025-10-01)',
        conditions: [
          'Governed by CoCT 2025 MPBL Amendment (effective 2025-10-01) Small-Scale Rental Units (SSRU) provisions',
          'Up to 8 small-scale rental units (including main dwelling) subject to erf extent, building lines, and municipal services capacity',
          'Advisory decision-support only; verify overlay zones and engineering services availability',
        ],
        scaleConditions: [
          {
            metric: 'dwelling_units',
            max: 8,
            policyNote: 'Up to 8 small-scale rental units permitted under the 2025 MPBL Amendment (effective 2025-10-01); exceeding 8 units requires departure or rezoning.',
            citation: 'CoCT MPBL Item 21(b) (2025 MPBL Amendment effective 2025-10-01)',
          },
        ],
        description: 'Small-Scale Rental Units (SSRU) permitted as an additional use right on SR1 (R1) erven under the 2025 MPBL Amendment effective 2025-10-01.',
      },
      {
        useName: 'Bed and breakfast establishment',
        sectionReference: 'CoCT MPBL Item 21(b)',
        conditions: ['Maximum 3 guest bedrooms', 'Operator must reside on property'],
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 3,
            policyNote: 'Maximum 3 guest bedrooms and maximum 6 paying guests',
            citation: 'CoCT MPBL Item 21(b)',
          },
        ],
        description: 'Transient overnight lodging with breakfast for paying guests.',
      },
      {
        useName: 'Home child care',
        sectionReference: 'CoCT MPBL Item 21(b)',
        conditions: ['Maximum 6 children', 'Must not cause public nuisance'],
        scaleConditions: [
          {
            metric: 'children',
            max: 6,
            policyNote: 'Maximum 6 children',
            citation: 'CoCT MPBL Item 21(b)',
          },
        ],
        description: 'Daytime child care within main dwelling.',
      },
    ],
    consentUses: [
      {
        useName: 'Place of instruction',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 21(c)',
        description: 'Crèche, nursery school, preschool, or instructional facility.',
      },
      {
        useName: 'Place of worship',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 21(c)',
        description: 'Church, mosque, temple, synagogue, or religious gathering hall.',
      },
      {
        useName: 'House shop',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 21(c)',
        description: 'Small retail operation conducted from a portion of the dwelling.',
      },
      {
        useName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 21(c)',
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 6,
            policyNote: 'Maximum 6 guest rooms under municipal guest house practice; operations exceeding 6 rooms require rezoning or departure.',
            citation: 'CoCT MPBL Item 21(c)',
          },
        ],
        description: 'Commercial guest accommodation exceeding 3 guest rooms (up to 6).',
      },
      {
        useName: 'Institution',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 21(c)',
        description: 'Charitable or welfare facility, frail care, or community sanctuary.',
      },
      {
        useName: 'Rooftop base telecommunication station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 21(c)',
        description: 'Cellular antennae and mast equipment.',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 21',
      'CoCT MPBL Schedule 3 DMS Item 22 (with Item 53 second dwelling, Item 25A third dwelling, and 2025-10-01 SSRU amendment)',
      ['R1']
    ),
    maxFloorFactor: 1.0,
    maxFloorSpaceCapM2: 1500,
    maxCoveragePct: 100,
    hasFixedCoverageCap: false,
    coverageDescription: '100% (No fixed DMS Item 22 coverage cap; governed by building lines and floor space)',
    maxHeightM: 10.0,
    maxHeightRoofM: 11.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
    setbackDescriptions: {
      street: '3.5m (1.0m <=200m²; 4.5m >1000m²; 6.0m >2000m²; garages 5.0m)',
      commonBoundary: '3.0m (0.0m for first 12m / 60% linear distance on erven <=650m²; 6.0m >2000m²)',
      rear: '3.0m (0.0m on erven <=650m² per 60% rule; 6.0m >2000m²)',
    },
    typicalStoreyHeightM: 3.3,
    restrictionsSummary: [
      'Second dwelling (DMS Item 21(b) / Item 53), third dwelling (DMS Item 25A, 2019 Amendment), and Small-Scale Rental Units (2025 MPBL Amendment effective 2025-10-01) permitted as additional use rights subject to conditions',
      'No fixed DMS Item 22 coverage cap; footprint is governed by erf-size building lines and 1 500 m² maximum floor space ceiling',
      'Alias R1 (2025-10-01 MPBL rename) maps directly to canonical SR1 rules; advisory decision-support only',
    ],
    developmentOpportunityScore: 72,
    erfSizeTiers: SR1_ITEM_22_ERF_SIZE_TIERS,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  SR2: {
    code: 'SR2',
    name: 'Single Residential 2: Incremental Housing',
    category: 'RESIDENTIAL',
    primaryUses: [
      { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 26(a)' },
      { useName: 'Shelter', sectionReference: 'CoCT MPBL Item 26(a)' },
      { useName: 'Second dwelling', sectionReference: 'CoCT MPBL Item 26(a)' },
      { useName: 'Private road', sectionReference: 'CoCT MPBL Item 26(a)' },
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 26(a)' },
    ],
    additionalUses: [
      {
        useName: 'Third dwelling',
        sectionReference: 'CoCT MPBL Item 26(b) / DMS Item 25A (2019 MPBL Amendment)',
        conditions: [
          'Governed by CoCT MPBL Schedule 3 DMS Item 26(b) and Item 25A (2019 MPBL Amendment)',
          'Must comply with DMS Item 27 floor factor (1.0) and building lines',
        ],
      },
      {
        useName: 'Small-scale rental units',
        sectionReference: 'CoCT MPBL Item 26(b) (2025 MPBL Amendment effective 2025-10-01)',
        conditions: [
          'Governed by CoCT 2025 MPBL Amendment (effective 2025-10-01) Small-Scale Rental Units (SSRU) provisions',
          'Up to 8 small-scale rental units subject to erf extent, building lines, and municipal services capacity',
        ],
        scaleConditions: [
          {
            metric: 'dwelling_units',
            max: 8,
            policyNote: 'Up to 8 small-scale rental units permitted under the 2025 MPBL Amendment (effective 2025-10-01).',
            citation: 'CoCT MPBL Item 26(b) (2025 MPBL Amendment effective 2025-10-01)',
          },
        ],
      },
      { useName: 'House shop', sectionReference: 'CoCT MPBL Item 26(b)' },
      { useName: 'Home child care', sectionReference: 'CoCT MPBL Item 26(b)' },
    ],
    consentUses: [
      {
        useName: 'Place of instruction',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 26(c)',
      },
      {
        useName: 'Place of worship',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 26(c)',
      },
      {
        useName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 26(c)',
      },
      {
        useName: 'Institution',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 26(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 26',
      'CoCT MPBL Schedule 3 DMS Item 27 (with Item 25A third dwelling and 2025-10-01 SSRU amendment)',
      ['R2']
    ),
    maxFloorFactor: 1.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: false,
    coverageDescription: '100% (No fixed DMS Item 27 coverage cap; governed by building lines)',
    maxHeightM: 8.0,
    maxHeightRoofM: 10.0,
    streetSetbackM: 1.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '1.0m (DMS Item 27)',
      commonBoundary: '0.0m (1.0m adjacent to non-SR2 property per DMS Item 27)',
      rear: '0.0m (1.0m adjacent to non-SR2 property)',
    },
    typicalStoreyHeightM: 3.2,
    restrictionsSummary: [
      'Incremental housing zone (DMS Item 26/27) with zero-line common boundary permissions',
      'Permits second dwelling, third dwelling (2019 Amendment), and Small-Scale Rental Units (2025-10-01 Amendment)',
      'Alias R2 (2025-10-01 MPBL rename) maps directly to canonical SR2 rules; advisory decision-support only',
    ],
    developmentOpportunityScore: 74,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  GR1: {
    code: 'GR1',
    name: 'General Residential 1: Group Housing',
    category: 'RESIDENTIAL',
    primaryUses: [
      { useName: 'Group housing', sectionReference: 'CoCT MPBL Item 34(a)' },
      { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 34(a)' },
      { useName: 'Private road', sectionReference: 'CoCT MPBL Item 34(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 34(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 34(b)' },
    ],
    consentUses: [
      {
        useName: 'Place of instruction',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 34(c)',
      },
      {
        useName: 'Place of worship',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 34(c)',
      },
      {
        useName: 'Flats',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 34(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 34',
      'CoCT MPBL Schedule 3 DMS Item 35'
    ),
    maxFloorFactor: 0.75,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 50,
    hasFixedCoverageCap: false,
    coverageDescription: '50% indicative (DMS Item 35 governs via 35 dwelling units/ha density and 50m² open space/unit)',
    maxHeightM: 8.0,
    maxHeightRoofM: 10.0,
    streetSetbackM: 3.0,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
    setbackDescriptions: {
      street: '3.0m perimeter building line (DMS Item 35)',
      commonBoundary: '3.0m perimeter building line (DMS Item 35)',
      rear: '3.0m perimeter building line (DMS Item 35)',
    },
    typicalStoreyHeightM: 3.3,
    restrictionsSummary: [
      'Group housing density capped at 35 dwelling units per hectare under DMS Item 35',
      'Mandatory communal open space provision of 50m² per dwelling unit',
      '3.0m perimeter building line along external boundaries',
    ],
    developmentOpportunityScore: 75,
  },

  GR2: {
    code: 'GR2',
    name: 'General Residential 2: Low-Density Flats',
    category: 'RESIDENTIAL',
    primaryUses: GR2_TO_GR6_PRIMARY_USES,
    additionalUses: GR2_TO_GR6_ADDITIONAL_USES,
    consentUses: GR2_TO_GR6_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 40',
      'CoCT MPBL Schedule 3 DMS Item 41'
    ),
    maxFloorFactor: 1.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 60,
    hasFixedCoverageCap: true,
    coverageDescription: '60% (DMS Item 41)',
    maxHeightM: 15.0,
    maxHeightRoofM: 15.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    rearSetbackM: 4.5,
    setbackDescriptions: {
      street: '4.5m (DMS Item 41)',
      commonBoundary: '4.5m or 0.6H (min 4.5m; DMS Item 41)',
      rear: '4.5m or 0.6H (DMS Item 41)',
    },
    typicalStoreyHeightM: 3.3,
    restrictionsSummary: [
      'DMS Item 41: Floor factor 1.0, coverage 60%, maximum height 15.0m',
      '4.5m street and common boundary building lines (or 0.6H)',
      'Off-street parking governed by DMS Item 137 (Standard / PT1 / PT2)',
    ],
    developmentOpportunityScore: 82,
  },

  GR3: {
    code: 'GR3',
    name: 'General Residential 3: Medium-Density Flats',
    category: 'RESIDENTIAL',
    primaryUses: GR2_TO_GR6_PRIMARY_USES,
    additionalUses: GR2_TO_GR6_ADDITIONAL_USES,
    consentUses: GR2_TO_GR6_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 40',
      'CoCT MPBL Schedule 3 DMS Item 41'
    ),
    maxFloorFactor: 1.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 60,
    hasFixedCoverageCap: true,
    coverageDescription: '60% (DMS Item 41)',
    maxHeightM: 20.0,
    maxHeightRoofM: 20.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    rearSetbackM: 4.5,
    setbackDescriptions: {
      street: '4.5m (DMS Item 41)',
      commonBoundary: '4.5m or 0.6H (min 4.5m; DMS Item 41)',
      rear: '4.5m or 0.6H (DMS Item 41)',
    },
    typicalStoreyHeightM: 3.3,
    restrictionsSummary: [
      'DMS Item 41: Floor factor 1.0, coverage 60%, maximum height 20.0m',
      '4.5m street and common boundary building lines (or 0.6H)',
      'Off-street parking governed by DMS Item 137 (Standard / PT1 / PT2)',
    ],
    developmentOpportunityScore: 84,
  },

  GR4: {
    code: 'GR4',
    name: 'General Residential 4: High-Density Flats',
    category: 'RESIDENTIAL',
    primaryUses: GR2_TO_GR6_PRIMARY_USES,
    additionalUses: GR2_TO_GR6_ADDITIONAL_USES,
    consentUses: GR2_TO_GR6_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 40',
      'CoCT MPBL Schedule 3 DMS Item 41'
    ),
    maxFloorFactor: 1.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 60,
    hasFixedCoverageCap: true,
    coverageDescription: '60% (DMS Item 41)',
    maxHeightM: 24.0,
    maxHeightRoofM: 24.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    rearSetbackM: 4.5,
    setbackDescriptions: {
      street: '4.5m (DMS Item 41)',
      commonBoundary: '4.5m or 0.6H (min 4.5m; DMS Item 41)',
      rear: '4.5m or 0.6H (DMS Item 41)',
    },
    typicalStoreyHeightM: 3.4,
    restrictionsSummary: [
      'DMS Item 41: Floor factor 1.5, coverage 60%, maximum height 24.0m',
      '4.5m street and common boundary building lines (or 0.6H)',
      'Refuse room and visitor parking subject to DMS Item 41 and Item 137',
    ],
    developmentOpportunityScore: 88,
  },

  GR5: {
    code: 'GR5',
    name: 'General Residential 5: High-Rise Flats',
    category: 'RESIDENTIAL',
    primaryUses: GR2_TO_GR6_PRIMARY_USES,
    additionalUses: GR2_TO_GR6_ADDITIONAL_USES,
    consentUses: GR2_TO_GR6_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 40',
      'CoCT MPBL Schedule 3 DMS Item 41'
    ),
    maxFloorFactor: 2.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 60,
    hasFixedCoverageCap: true,
    coverageDescription: '60% (DMS Item 41)',
    maxHeightM: 35.0,
    maxHeightRoofM: 35.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    rearSetbackM: 4.5,
    setbackDescriptions: {
      street: '4.5m (DMS Item 41)',
      commonBoundary: '4.5m or 0.6H (min 4.5m; DMS Item 41)',
      rear: '4.5m or 0.6H (DMS Item 41)',
    },
    typicalStoreyHeightM: 3.4,
    restrictionsSummary: [
      'DMS Item 41: Floor factor 2.5, coverage 60%, maximum height 35.0m',
      '4.5m street and common boundary building lines (or 0.6H)',
      'High-rise residential bulk subject to municipal services and overlay verification',
    ],
    developmentOpportunityScore: 91,
  },

  GR6: {
    code: 'GR6',
    name: 'General Residential 6: Maximum Density Flats',
    category: 'RESIDENTIAL',
    primaryUses: GR2_TO_GR6_PRIMARY_USES,
    additionalUses: GR2_TO_GR6_ADDITIONAL_USES,
    consentUses: GR2_TO_GR6_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 40',
      'CoCT MPBL Schedule 3 DMS Item 41'
    ),
    maxFloorFactor: 5.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 60,
    hasFixedCoverageCap: true,
    coverageDescription: '60% (DMS Item 41)',
    maxHeightM: 50.0,
    maxHeightRoofM: 50.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    rearSetbackM: 4.5,
    setbackDescriptions: {
      street: '4.5m (DMS Item 41)',
      commonBoundary: '4.5m or 0.6H (min 4.5m; DMS Item 41)',
      rear: '4.5m or 0.6H (DMS Item 41)',
    },
    typicalStoreyHeightM: 3.4,
    restrictionsSummary: [
      'DMS Item 41: Floor factor 5.0, coverage 60%, maximum height 50.0m',
      '4.5m street and common boundary building lines (or 0.6H)',
      'Maximum general residential bulk subject to municipal services and overlay verification',
    ],
    developmentOpportunityScore: 94,
  },

  GB1: {
    code: 'GB1',
    name: 'General Business 1: Local Commercial',
    category: 'COMMERCIAL',
    primaryUses: GB_PRIMARY_USES,
    additionalUses: GB_ADDITIONAL_USES,
    consentUses: GB_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 59',
      'CoCT MPBL Schedule 3 DMS Item 60'
    ),
    maxFloorFactor: 1.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: true,
    coverageDescription: '100% (DMS Item 60)',
    maxHeightM: 15.0,
    maxHeightRoofM: 15.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '0.0m up to 10.0m height, 4.5m above 10.0m (DMS Item 60)',
      commonBoundary: '0.0m up to 10.0m height (DMS Item 60)',
      rear: '0.0m up to 10.0m height (DMS Item 60)',
    },
    typicalStoreyHeightM: 3.5,
    restrictionsSummary: [
      'DMS Item 59 & 60: Floor factor 1.5, coverage 100%, maximum height 15.0m',
      'Zero-line street and common boundary building lines up to 10.0m height',
      'Residential flats permitted on upper levels as of right under DMS Item 59(a)',
    ],
    developmentOpportunityScore: 86,
  },

  GB2: {
    code: 'GB2',
    name: 'General Business 2: Commercial Spine',
    category: 'COMMERCIAL',
    primaryUses: GB_PRIMARY_USES,
    additionalUses: GB_ADDITIONAL_USES,
    consentUses: GB_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 59',
      'CoCT MPBL Schedule 3 DMS Item 60'
    ),
    maxFloorFactor: 2.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: true,
    coverageDescription: '100% (DMS Item 60)',
    maxHeightM: 15.0,
    maxHeightRoofM: 15.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '0.0m up to 10.0m height, 4.5m above 10.0m (DMS Item 60)',
      commonBoundary: '0.0m up to 10.0m height (DMS Item 60)',
      rear: '0.0m up to 10.0m height (DMS Item 60)',
    },
    typicalStoreyHeightM: 3.5,
    restrictionsSummary: [
      'DMS Item 59 & 60: Floor factor 2.0, coverage 100%, maximum height 15.0m',
      'Zero-line street and common boundary building lines up to 10.0m height',
      'Commercial and mixed-use primary rights under DMS Item 59(a)',
    ],
    developmentOpportunityScore: 88,
  },

  GB3: {
    code: 'GB3',
    name: 'General Business 3: Commercial Hub',
    category: 'COMMERCIAL',
    primaryUses: GB_PRIMARY_USES,
    additionalUses: GB_ADDITIONAL_USES,
    consentUses: GB_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 59',
      'CoCT MPBL Schedule 3 DMS Item 60'
    ),
    maxFloorFactor: 2.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: true,
    coverageDescription: '100% (DMS Item 60)',
    maxHeightM: 25.0,
    maxHeightRoofM: 25.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '0.0m up to 10.0m height, 4.5m above 10.0m (DMS Item 60)',
      commonBoundary: '0.0m up to 10.0m height (DMS Item 60)',
      rear: '0.0m up to 10.0m height (DMS Item 60)',
    },
    typicalStoreyHeightM: 3.5,
    restrictionsSummary: [
      'DMS Item 59 & 60: Floor factor 2.0, coverage 100%, maximum height 25.0m',
      'Zero-line street and common boundary building lines up to 10.0m height',
      'Basement parking excluded from floor space under DMS Item 60',
    ],
    developmentOpportunityScore: 90,
  },

  GB4: {
    code: 'GB4',
    name: 'General Business 4: General Commercial',
    category: 'COMMERCIAL',
    primaryUses: GB_PRIMARY_USES,
    additionalUses: GB_ADDITIONAL_USES,
    consentUses: GB_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 59',
      'CoCT MPBL Schedule 3 DMS Item 60'
    ),
    maxFloorFactor: 3.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: true,
    coverageDescription: '100% (DMS Item 60)',
    maxHeightM: 25.0,
    maxHeightRoofM: 25.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '0.0m up to 10.0m height, 4.5m above 10.0m (DMS Item 60)',
      commonBoundary: '0.0m up to 10.0m height (DMS Item 60)',
      rear: '0.0m up to 10.0m height (DMS Item 60)',
    },
    typicalStoreyHeightM: 3.5,
    restrictionsSummary: [
      'DMS Item 59 & 60: Floor factor 3.0, coverage 100%, maximum height 25.0m',
      'Zero-line street and common boundary building lines up to 10.0m height',
      'Permits offices, retail, hotels, and flats under DMS Item 59(a)',
    ],
    developmentOpportunityScore: 92,
  },

  GB5: {
    code: 'GB5',
    name: 'General Business 5: High-Density Node',
    category: 'COMMERCIAL',
    primaryUses: GB_PRIMARY_USES,
    additionalUses: GB_ADDITIONAL_USES,
    consentUses: GB_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 59',
      'CoCT MPBL Schedule 3 DMS Item 60'
    ),
    maxFloorFactor: 4.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: true,
    coverageDescription: '100% (DMS Item 60)',
    maxHeightM: 25.0,
    maxHeightRoofM: 25.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '0.0m up to 10.0m height, 4.5m above 10.0m (DMS Item 60)',
      commonBoundary: '0.0m up to 10.0m height (DMS Item 60)',
      rear: '0.0m up to 10.0m height (DMS Item 60)',
    },
    typicalStoreyHeightM: 3.5,
    restrictionsSummary: [
      'DMS Item 59 & 60: Floor factor 4.0, coverage 100%, maximum height 25.0m',
      'Zero-line street and common boundary building lines up to 10.0m height',
      'High-intensity commercial and mixed-use node under DMS Item 59/60',
    ],
    developmentOpportunityScore: 94,
  },

  GB6: {
    code: 'GB6',
    name: 'General Business 6: Central Core Corridor',
    category: 'COMMERCIAL',
    primaryUses: GB_PRIMARY_USES,
    additionalUses: GB_ADDITIONAL_USES,
    consentUses: GB_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 59',
      'CoCT MPBL Schedule 3 DMS Item 60'
    ),
    maxFloorFactor: 6.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: true,
    coverageDescription: '100% (DMS Item 60)',
    maxHeightM: 38.0,
    maxHeightRoofM: 38.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '0.0m up to 25.0m height, (H-25)/2 above 25.0m (DMS Item 60)',
      commonBoundary: '0.0m up to 25.0m height (DMS Item 60)',
      rear: '0.0m up to 25.0m height (DMS Item 60)',
    },
    typicalStoreyHeightM: 3.5,
    restrictionsSummary: [
      'DMS Item 59 & 60: Floor factor 6.0, coverage 100%, maximum height 38.0m',
      'Zero-line street and common boundary building lines up to 25.0m height',
      'Central corridor high-density commercial and residential bulk',
    ],
    developmentOpportunityScore: 96,
  },

  GB7: {
    code: 'GB7',
    name: 'General Business 7: Central Business District',
    category: 'COMMERCIAL',
    primaryUses: GB_PRIMARY_USES,
    additionalUses: GB_ADDITIONAL_USES,
    consentUses: GB_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 59',
      'CoCT MPBL Schedule 3 DMS Item 60'
    ),
    maxFloorFactor: 12.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: true,
    coverageDescription: '100% (DMS Item 60)',
    maxHeightM: 60.0,
    maxHeightRoofM: 60.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '0.0m up to 38.0m height, (H-38)/2 above 38.0m (DMS Item 60)',
      commonBoundary: '0.0m up to 38.0m height (DMS Item 60)',
      rear: '0.0m up to 38.0m height (DMS Item 60)',
    },
    typicalStoreyHeightM: 3.5,
    restrictionsSummary: [
      'DMS Item 59 & 60: Floor factor 12.0, coverage 100%, maximum height 60.0m',
      'Zero-line street and common boundary building lines up to 38.0m height',
      'Metropolitan CBD core bulk subject to overlay and urban design review',
    ],
    developmentOpportunityScore: 98,
  },

  MU1: {
    code: 'MU1',
    name: 'Mixed Use 1: Suburban Mixed Activity',
    category: 'MIXED_USE',
    primaryUses: MU_PRIMARY_USES,
    additionalUses: MU_ADDITIONAL_USES,
    consentUses: MU_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 63',
      'CoCT MPBL Schedule 3 DMS Item 64'
    ),
    maxFloorFactor: 1.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: true,
    coverageDescription: '100% (DMS Item 64)',
    maxHeightM: 15.0,
    maxHeightRoofM: 15.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '0.0m up to 10.0m height, 4.5m above 10.0m (DMS Item 64)',
      commonBoundary: '0.0m up to 10.0m height (DMS Item 64)',
      rear: '0.0m up to 10.0m height (DMS Item 64)',
    },
    typicalStoreyHeightM: 3.4,
    restrictionsSummary: [
      'DMS Item 63 & 64: Floor factor 1.5, coverage 100%, maximum height 15.0m',
      'Zero-line street and common boundary building lines up to 10.0m height',
      'Combines employment, retail, and residential uses along activity spines',
    ],
    developmentOpportunityScore: 87,
  },

  MU2: {
    code: 'MU2',
    name: 'Mixed Use 2: Urban Mixed Corridor',
    category: 'MIXED_USE',
    primaryUses: MU_PRIMARY_USES,
    additionalUses: MU_ADDITIONAL_USES,
    consentUses: MU_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 63',
      'CoCT MPBL Schedule 3 DMS Item 64'
    ),
    maxFloorFactor: 4.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: true,
    coverageDescription: '100% (DMS Item 64)',
    maxHeightM: 25.0,
    maxHeightRoofM: 25.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '0.0m up to 10.0m height, 4.5m above 10.0m (DMS Item 64)',
      commonBoundary: '0.0m up to 10.0m height (DMS Item 64)',
      rear: '0.0m up to 10.0m height (DMS Item 64)',
    },
    typicalStoreyHeightM: 3.4,
    restrictionsSummary: [
      'DMS Item 63 & 64: Floor factor 4.0, coverage 100%, maximum height 25.0m',
      'Zero-line street and common boundary building lines up to 10.0m height',
      'High-intensity mixed-use corridor bulk under DMS Item 64',
    ],
    developmentOpportunityScore: 93,
  },

  MU3: {
    code: 'MU3',
    name: 'Mixed Use 3: Major Metropolitan Spine',
    category: 'MIXED_USE',
    primaryUses: MU_PRIMARY_USES,
    additionalUses: MU_ADDITIONAL_USES,
    consentUses: MU_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 63',
      'CoCT MPBL Schedule 3 DMS Item 64'
    ),
    maxFloorFactor: 6.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 100,
    hasFixedCoverageCap: true,
    coverageDescription: '100% (DMS Item 64)',
    maxHeightM: 38.0,
    maxHeightRoofM: 38.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    setbackDescriptions: {
      street: '0.0m up to 25.0m height, (H-25)/2 above 25.0m (DMS Item 64)',
      commonBoundary: '0.0m up to 25.0m height (DMS Item 64)',
      rear: '0.0m up to 25.0m height (DMS Item 64)',
    },
    typicalStoreyHeightM: 3.4,
    restrictionsSummary: [
      'DMS Item 63 & 64: Floor factor 6.0, coverage 100%, maximum height 38.0m',
      'Zero-line street and common boundary building lines up to 25.0m height',
      'Major metropolitan mixed-use spine bulk under DMS Item 64',
    ],
    developmentOpportunityScore: 95,
  },

  GI1: {
    code: 'GI1',
    name: 'General Industrial 1: General Industry',
    category: 'INDUSTRIAL',
    primaryUses: GI_PRIMARY_USES,
    additionalUses: GI_ADDITIONAL_USES,
    consentUses: GI_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 67',
      'CoCT MPBL Schedule 3 DMS Item 68'
    ),
    maxFloorFactor: 1.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 75,
    hasFixedCoverageCap: true,
    coverageDescription: '75% (DMS Item 68)',
    maxHeightM: 18.0,
    maxHeightRoofM: 18.0,
    streetSetbackM: 5.0,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
    setbackDescriptions: {
      street: '5.0m (DMS Item 68)',
      commonBoundary: '3.0m (DMS Item 68)',
      rear: '3.0m (DMS Item 68)',
    },
    typicalStoreyHeightM: 4.5,
    restrictionsSummary: [
      'DMS Item 67 & 68: Floor factor 1.5, coverage 75%, maximum height 18.0m',
      '5.0m street building line and 3.0m common boundary building line',
      'Subject to environmental emissions and hazardous substance controls',
    ],
    developmentOpportunityScore: 84,
  },

  GI2: {
    code: 'GI2',
    name: 'General Industrial 2: Heavy Industry',
    category: 'INDUSTRIAL',
    primaryUses: GI_PRIMARY_USES,
    additionalUses: GI_ADDITIONAL_USES,
    consentUses: GI_CONSENT_USES,
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 67',
      'CoCT MPBL Schedule 3 DMS Item 68'
    ),
    maxFloorFactor: 2.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 75,
    hasFixedCoverageCap: true,
    coverageDescription: '75% (DMS Item 68)',
    maxHeightM: 25.0,
    maxHeightRoofM: 25.0,
    streetSetbackM: 5.0,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
    setbackDescriptions: {
      street: '5.0m (DMS Item 68)',
      commonBoundary: '3.0m (DMS Item 68)',
      rear: '3.0m (DMS Item 68)',
    },
    typicalStoreyHeightM: 4.5,
    restrictionsSummary: [
      'DMS Item 67 & 68: Floor factor 2.0, coverage 75% (18.0m non-manufacturing; no fixed cap for manufacturing plant, 25.0m envelope reference)',
      '5.0m street building line and 3.0m common boundary building line',
      'Heavy industrial and processing uses subject to environmental authorisation',
    ],
    developmentOpportunityScore: 85,
  },

  LB1: {
    code: 'LB1',
    name: 'Local Business 1: Intermediate Business',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Office', sectionReference: 'CoCT MPBL Item 50(a)' },
      { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 50(a)' },
      { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 50(a)' },
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 50(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 50(a)' },
    ],
    additionalUses: [
      { useName: 'Second dwelling', sectionReference: 'CoCT MPBL Item 50(b)' },
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 50(b)' },
    ],
    consentUses: [
      {
        useName: 'Business premises',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 50(c)',
      },
      {
        useName: 'Restaurant',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 50(c)',
      },
      {
        useName: 'Place of instruction',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 50(c)',
      },
      {
        useName: 'Service station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 50(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 50',
      'CoCT MPBL Schedule 3 DMS Item 51'
    ),
    maxFloorFactor: 1.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 75,
    hasFixedCoverageCap: true,
    coverageDescription: '75% (DMS Item 51)',
    maxHeightM: 10.0,
    maxHeightRoofM: 12.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
    setbackDescriptions: {
      street: '3.5m (DMS Item 51)',
      commonBoundary: '3.0m (DMS Item 51)',
      rear: '3.0m (DMS Item 51)',
    },
    typicalStoreyHeightM: 3.3,
    restrictionsSummary: [
      'DMS Item 50 & 51: Floor factor 1.0, coverage 75%, height 10.0m wall plate / 12.0m roof',
      'Low-intensity office and intermediate business zone buffering residential areas',
      '3.5m street and 3.0m common boundary building lines',
    ],
    developmentOpportunityScore: 78,
  },

  CO1: {
    code: 'CO1',
    name: 'Community Zone 1: Local',
    category: 'COMMUNITY',
    primaryUses: [
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 104(a)' },
      { useName: 'Place of worship', sectionReference: 'CoCT MPBL Item 104(a)' },
      { useName: 'Clinic', sectionReference: 'CoCT MPBL Item 104(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 104(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 104(b)' },
    ],
    consentUses: [
      {
        useName: 'Institution',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 104(c)',
      },
      {
        useName: 'Place of assembly',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 104(c)',
      },
      {
        useName: 'Rooftop base telecommunication station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 104(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 104',
      'CoCT MPBL Schedule 3 DMS Item 105'
    ),
    maxFloorFactor: 0.8,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 60,
    hasFixedCoverageCap: true,
    coverageDescription: '60% (DMS Item 105)',
    maxHeightM: 12.0,
    maxHeightRoofM: 12.0,
    streetSetbackM: 5.0,
    commonSetbackM: 5.0,
    rearSetbackM: 5.0,
    setbackDescriptions: {
      street: '5.0m (DMS Item 105)',
      commonBoundary: '5.0m (DMS Item 105)',
      rear: '5.0m (DMS Item 105)',
    },
    typicalStoreyHeightM: 3.5,
    restrictionsSummary: [
      'DMS Item 104 & 105: Floor factor 0.8, coverage 60%, maximum height 12.0m',
      '5.0m street and common boundary building lines',
      'Dedicated civic, educational, healthcare, and community facility zoning',
    ],
    developmentOpportunityScore: 60,
  },

  OS1: {
    code: 'OS1',
    name: 'Open Space 1: Environmental Conservation',
    category: 'OPEN_SPACE',
    primaryUses: [
      { useName: 'Environmental conservation use', sectionReference: 'CoCT MPBL Item 98(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 98(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 98(b)' },
    ],
    consentUses: [
      {
        useName: 'Environmental facilities',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 98(c)',
      },
      {
        useName: 'Harvesting of natural resources',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 98(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 98',
      'CoCT MPBL Schedule 3 DMS Item 99'
    ),
    maxFloorFactor: 0.05,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 5,
    hasFixedCoverageCap: false,
    coverageDescription: '5% indicative (DMS Item 99 development rules determined by site development plan)',
    maxHeightM: 8.0,
    maxHeightRoofM: 8.0,
    streetSetbackM: 5.0,
    commonSetbackM: 5.0,
    rearSetbackM: 5.0,
    setbackDescriptions: {
      street: '5.0m (Site Development Plan per DMS Item 99)',
      commonBoundary: '5.0m (Site Development Plan per DMS Item 99)',
      rear: '5.0m (Site Development Plan per DMS Item 99)',
    },
    typicalStoreyHeightM: 3.5,
    restrictionsSummary: [
      'Strict statutory environmental preservation zone (DMS Item 98 & 99)',
      'Development parameters determined by approved Site Development Plan',
      'All alterations subject to environmental management clearance',
    ],
    developmentOpportunityScore: 20,
  },
};

const CANONICAL_ZONE_CODES_LONGEST_FIRST = Object.keys(DMS_2015_RULES_MATRIX).sort(
  (a, b) => b.length - a.length
);

const ZONE_TOKEN_REGEXES: ReadonlyArray<readonly [string, RegExp]> = CANONICAL_ZONE_CODES_LONGEST_FIRST.map(
  (key) => [key, new RegExp(`(^|[^A-Z0-9])${key}([^A-Z0-9]|$)`, 'i')] as const
);

/**
 * Normalizes a raw zoning code or alias (including 2025-10-01 R1 -> SR1, R2 -> SR2)
 * to a canonical DMS_2015_RULES_MATRIX key, or returns null if unrecognized.
 */
export function normalizeDmsZoneCode(code?: string | null): string | null {
  if (!code || typeof code !== 'string') {
    return null;
  }

  const clean = code.trim().toUpperCase();
  if (!clean) {
    return null;
  }

  // 1. Direct exact alias normalization (2025 MPBL Amendment effective 2025-10-01: SR1/SR2 -> R1/R2)
  if (clean === 'R1') return 'SR1';
  if (clean === 'R2') return 'SR2';

  // 2. Direct exact canonical key
  if (Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, clean)) {
    return clean;
  }

  // 3. Exact token match for canonical keys (e.g. "GB4 - General Commercial", "SR1 (Single Residential)")
  for (const [key, regex] of ZONE_TOKEN_REGEXES) {
    if (regex.test(clean)) {
      return key;
    }
  }

  // 4. Token match for R1 / R2 aliases in descriptive strings (e.g. "R1: Conventional Housing")
  if (/(^|[^A-Z0-9])R1([^A-Z0-9]|$)/.test(clean)) return 'SR1';
  if (/(^|[^A-Z0-9])R2([^A-Z0-9]|$)/.test(clean)) return 'SR2';

  // 5. Prefix match (longest canonical key first, e.g. "SR2-Commercial")
  for (const key of CANONICAL_ZONE_CODES_LONGEST_FIRST) {
    if (clean.startsWith(key)) {
      return key;
    }
  }

  return null;
}

/**
 * Resolves statutory DMS zoning rules with normalized zoning code and R1/R2 alias lookup.
 */
export function getDmsZoningRules(code: string): DmsZoneRules {
  if (!code || typeof code !== 'string') {
    return createFallbackRules('UNKNOWN');
  }

  const cleanCode = code.trim().toUpperCase();
  const normalized = normalizeDmsZoneCode(cleanCode);
  if (normalized && DMS_2015_RULES_MATRIX[normalized]) {
    return DMS_2015_RULES_MATRIX[normalized];
  }

  return createFallbackRules(cleanCode);
}

function createFallbackRules(code: string): DmsZoneRules {
  return {
    code: code || 'UNKNOWN',
    name: `Zoning Zone (${code || 'Unspecified'})`,
    category: 'OTHER',
    primaryUses: [
      {
        useName: 'Existing Lawful Use',
        sectionReference: 'CoCT MPBL Item 14',
        description: 'Existing lawful use rights established prior to DMS 2015.',
      },
    ],
    additionalUses: [],
    consentUses: [],
    statutoryNotice:
      'Advisory indicative statutory intelligence based on CoCT DMS 2015. Unrecognized or undetermined zoning code; consult municipal zoning scheme map.',
    statutoryMetadata: createMetadata(
      'CoCT MPBL Schedule 3 DMS Item 14',
      'Unrecognized zone — consult official municipal zoning extract'
    ),
    maxFloorFactor: 0,
    maxFloorSpaceCapM2: null,
    maxCoveragePct: 0,
    hasFixedCoverageCap: false,
    coverageDescription: 'Unverified — consult municipal zoning extract',
    maxHeightM: 0,
    maxHeightRoofM: 0,
    streetSetbackM: 0,
    commonSetbackM: 0,
    rearSetbackM: 0,
    setbackDescriptions: {
      street: 'Unverified',
      commonBoundary: 'Unverified',
      rear: 'Unverified',
    },
    typicalStoreyHeightM: 3.3,
    restrictionsSummary: [
      'Unrecognized zoning designation; consult official City of Cape Town zoning extract.',
    ],
    developmentOpportunityScore: 0,
  };
}

/**
 * Natural language intent synonyms mapping to standard statutory use terms.
 * Ordered so more specific residential intents (Second dwelling, Third dwelling,
 * Small-scale rental units) precede generic Dwelling house keywords.
 */
const INTENT_MAPPINGS: Array<{
  keywords: string[];
  statutoryUseName: string;
}> = [
  {
    keywords: [
      'daycare',
      'day care',
      'crèche',
      'creche',
      'nursery',
      'preschool',
      'pre-school',
      'kindergarten',
      'school',
      'college',
      'instruction',
      'training centre',
    ],
    statutoryUseName: 'Place of instruction',
  },
  {
    keywords: [
      'third dwelling',
      '3rd dwelling',
      'three dwellings',
      'triple dwelling',
      'third unit',
    ],
    statutoryUseName: 'Third dwelling',
  },
  {
    keywords: [
      'small-scale rental',
      'small scale rental',
      'small-scale rental units',
      'small scale rental units',
      'ssru',
      'micro-unit',
      'micro unit',
      'micro-units',
      'micro flats',
      'backyard rental',
    ],
    statutoryUseName: 'Small-scale rental units',
  },
  {
    keywords: [
      'granny flat',
      'second dwelling',
      'secondary dwelling',
      'cottage',
      'flatlet',
      'garden cottage',
    ],
    statutoryUseName: 'Second dwelling',
  },
  {
    keywords: [
      'restaurant',
      'cafe',
      'café',
      'coffee shop',
      'eatery',
      'diner',
      'bistro',
      'takeaway',
    ],
    statutoryUseName: 'Restaurant',
  },
  {
    keywords: [
      'warehouse',
      'storage',
      'distribution',
      'depot',
      'logistics centre',
    ],
    statutoryUseName: 'Warehouse',
  },
  {
    keywords: [
      'guest house',
      'guesthouse',
      'boutique hotel',
      'lodge',
    ],
    statutoryUseName: 'Guest house',
  },
  {
    keywords: [
      'bed and breakfast',
      'b&b',
      'bnb',
    ],
    statutoryUseName: 'Bed and breakfast establishment',
  },
  {
    keywords: [
      'church',
      'mosque',
      'temple',
      'synagogue',
      'worship',
      'religious',
      'chapel',
    ],
    statutoryUseName: 'Place of worship',
  },
  {
    keywords: [
      'office',
      'business',
      'consulting rooms',
      'coworking',
      'agency',
      'studio',
    ],
    statutoryUseName: 'Business premises',
  },
  {
    keywords: [
      'dwelling house',
      'house',
      'home',
      'single family',
      'residence',
    ],
    statutoryUseName: 'Dwelling house',
  },
  {
    keywords: [
      'flats',
      'apartment',
      'apartments',
      'apartment block',
      'sectional title',
    ],
    statutoryUseName: 'Flats',
  },
  {
    keywords: [
      'industry',
      'factory',
      'manufacturing',
      'workshop',
      'industrial',
    ],
    statutoryUseName: 'Industry',
  },
  {
    keywords: [
      'house shop',
      'spaza',
      'tuck shop',
      'kiosk',
    ],
    statutoryUseName: 'House shop',
  },
];

/**
 * Resolves a natural language query or statutory use name to its canonical statutory use name.
 */
export function resolveStatutoryUseName(query: string): string | null {
  if (!query || typeof query !== 'string') {
    return null;
  }
  const queryLower = query.trim().toLowerCase();
  if (!queryLower) {
    return null;
  }

  // 1. Direct canonical use name match across matrix
  for (const zoneRules of Object.values(DMS_2015_RULES_MATRIX)) {
    for (const use of [
      ...zoneRules.primaryUses,
      ...zoneRules.additionalUses,
      ...zoneRules.consentUses,
    ]) {
      if (use.useName.toLowerCase() === queryLower) {
        return use.useName;
      }
    }
  }

  // 2. Keyword alias match from INTENT_MAPPINGS
  const matchedMapping = INTENT_MAPPINGS.find((m) =>
    m.keywords.some((kw) => queryLower.includes(kw) || kw.includes(queryLower))
  );

  return matchedMapping ? matchedMapping.statutoryUseName : null;
}

/**
 * Matches a user intent search string to statutory DMS rights for a given zone (including R1/R2 aliases).
 */
export function matchLandUseIntent(
  intentQuery: string,
  zoneCode: string
): LandUseIntentMatch | null {
  if (!intentQuery || typeof intentQuery !== 'string') {
    return null;
  }

  const statutoryName = resolveStatutoryUseName(intentQuery);
  if (!statutoryName) {
    return null;
  }

  const rules = getDmsZoningRules(zoneCode);

  // Check 1: Primary Permitted Right
  const primaryMatch = rules.primaryUses.find(
    (u) => u.useName.toLowerCase() === statutoryName.toLowerCase()
  );
  if (primaryMatch) {
    return {
      query: intentQuery,
      statutoryUseName: statutoryName,
      regulatoryStatus: 'PRIMARY_RIGHT',
      policyReference: primaryMatch.sectionReference || rules.statutoryMetadata.useRightsItem,
      explanation: `Advisory: Permitted as of right under ${rules.code} (${rules.name}) without municipal land use approval.`,
    };
  }

  // Check 2: Additional Use Right
  const additionalMatch = rules.additionalUses.find(
    (u) => u.useName.toLowerCase() === statutoryName.toLowerCase()
  );
  if (additionalMatch) {
    return {
      query: intentQuery,
      statutoryUseName: statutoryName,
      regulatoryStatus: 'ADDITIONAL_USE',
      conditions: additionalMatch.conditions || [],
      policyReference: additionalMatch.sectionReference || rules.statutoryMetadata.useRightsItem,
      explanation: `Advisory: Permitted as an additional statutory right under ${rules.code} subject to compliance conditions.`,
    };
  }

  // Check 3: Consent Use Right
  const consentMatch = rules.consentUses.find(
    (u) => u.useName.toLowerCase() === statutoryName.toLowerCase()
  );
  if (consentMatch) {
    return {
      query: intentQuery,
      statutoryUseName: statutoryName,
      regulatoryStatus: 'CONSENT_REQUIRED',
      applicationType: consentMatch.applicationType || 'Section 42(i) Consent Use',
      policyReference: consentMatch.sectionReference || 'CoCT MPBL Section 42(i)',
      explanation: `Advisory: Requires formal municipal consent application under CoCT MPBL Section 42(i).`,
    };
  }

  // Check 4: Prohibited / Rezoning Required
  return {
    query: intentQuery,
    statutoryUseName: statutoryName,
    regulatoryStatus: 'REZONING_REQUIRED',
    applicationType: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT MPBL Section 42(a)',
    explanation: `Advisory: Not listed as a primary, additional, or consent use under ${rules.code}. Requires formal rezoning application under CoCT MPBL Section 42(a).`,
  };
}
