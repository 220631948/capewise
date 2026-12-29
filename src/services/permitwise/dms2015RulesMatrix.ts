/**
 * ============================================================
 * FILE: src/services/permitwise/dms2015RulesMatrix.ts
 * PURPOSE:
 *   Statutory City of Cape Town Development Management Scheme (DMS 2015)
 *   land use permitting rules schedule, intent-to-statutory matching engine,
 *   and base zoning classification definitions.
 *
 * RESPONSIBILITIES:
 *   - Provide hermetic, fully typed definitions of CoCT DMS 2015 zoning schemes
 *   - Catalog Primary Permitted Rights, Additional Use Rights, and Consent Uses
 *   - Map natural language search queries to statutory planning use terms
 *   - Deliver sub-millisecond evaluation with zero external runtime dependencies
 *   - Provide robust fallback for undetermined or legacy zoning designations
 *
 * ARCHITECTURE ROLE:
 *   Core domain rules engine for the PermitWise module (FEAT-PERM-001 / PBI-026).
 *   Consumed by PermitFeasibilityService, Express API endpoints, and Planning UI.
 *
 * KEY ELEMENTS:
 *   - DMS_2015_RULES_MATRIX (immutable schedule)
 *   - getDmsZoningRules() (normalizer & schedule resolver)
 *   - matchLandUseIntent() (natural language intent query engine)
 *   - matchHospitalityIntents() (STR / transient lodging multi-use intent matcher)
 *   - DmsZoneRules, DmsUseEntry, LandUseIntentMatch (interfaces)
 *
 * DEPENDENCIES:
 *   - Pure TypeScript, zero external packages
 *
 * DATA FLOW:
 *   Input: Zoning code string (e.g. "SR1", "GB1") and/or search query ("daycare", "airbnb")
 *   Output: Statutory rights matrix and regulatory determination match
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Expanded matrix to cover LB1, LB2, GR3, GR5, GR6, GB2, GB3, GB5, GB6,
 *     and MU3 transient lodging rights; added STR synonyms (airbnb, short-term rental,
 *     holiday let, serviced apartment, self-catering) and matchHospitalityIntents().
 *   - 2026-10-14: Created for PBI-026 / FEAT-PERM-001 PermitWise Permitting Engine.
 *
 * AI AGENT NOTES:
 *   - All statutory notices must explicitly state that findings are indicative
 *     and derived from DMS 2015, not formal municipal zoning certificates.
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
  | 'occupants';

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

export interface DmsZoneRules {
  code: string;
  name: string;
  category: DmsZoneCategory;
  primaryUses: DmsUseEntry[];
  additionalUses: DmsUseEntry[];
  consentUses: DmsUseEntry[];
  prohibitedUses?: string[];
  statutoryNotice: string;
  maxFloorFactor?: number;
  maxCoveragePct?: number;
  maxHeightM?: number;
  streetSetbackM?: number;
  commonSetbackM?: number;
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

export const STATUTORY_DISCLAIMER =
  'indicative statutory intelligence based on CoCT DMS 2015. Does not constitute a formal municipal zoning certificate or town planning advice.';

export const DMS_SCHEDULE_VERSION = 'DMS-2015+2026-amendment@2026-10-26-provisional';

/**
 * Standard DMS 2015 Rules Matrix covering major Cape Town zoning categories.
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
        sectionReference: 'CoCT MPBL Item 21(b) / MPBL §35',
        conditions: [
          'MPBL §35',
          'Maximum floor space ceiling 120m²',
          'Architectural harmony with main dwelling house',
        ],
        scaleConditions: [
          {
            metric: 'floor_area_sqm',
            max: 120,
            policyNote: 'Maximum floor space ceiling 120m²',
            citation: 'CoCT MPBL Item 21(b) / MPBL §35',
          },
        ],
        description: 'Secondary self-contained residential unit ("granny flat").',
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
    maxFloorFactor: 1.0,
    maxCoveragePct: 50,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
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
    maxFloorFactor: 1.0,
    maxCoveragePct: 80,
    maxHeightM: 8.0,
  },

  GR1: {
    code: 'GR1',
    name: 'General Residential 1: Group Housing',
    category: 'RESIDENTIAL',
    primaryUses: [
      { useName: 'Group housing', sectionReference: 'CoCT MPBL Item 34(a)' },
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
    maxFloorFactor: 0.75,
    maxCoveragePct: 50,
    maxHeightM: 8.5,
  },

  GR2: {
    code: 'GR2',
    name: 'General Residential 2: Flats & Group Housing',
    category: 'RESIDENTIAL',
    primaryUses: [
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 39(a)' },
      { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 39(a)' },
      { useName: 'Second dwelling', sectionReference: 'CoCT MPBL Item 39(a)' },
      { useName: 'Group housing', sectionReference: 'CoCT MPBL Item 39(a)' },
      { useName: 'Private road', sectionReference: 'CoCT MPBL Item 39(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 39(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 39(b)' },
      {
        useName: 'Bed and breakfast establishment',
        sectionReference: 'CoCT MPBL Item 39(b)',
        conditions: ['Maximum 3 guest bedrooms', 'Operator must reside on property'],
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 3,
            policyNote: 'Maximum 3 guest bedrooms and maximum 6 paying guests',
            citation: 'CoCT MPBL Item 39(b)',
          },
        ],
        description: 'Transient overnight lodging with breakfast for paying guests.',
      },
    ],
    consentUses: [
      {
        useName: 'Place of instruction',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 39(c)',
      },
      {
        useName: 'Place of worship',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 39(c)',
      },
      {
        useName: 'Institution',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 39(c)',
      },
      {
        useName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 39(c)',
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 6,
            policyNote: 'Guest house commercial accommodation up to 6 guest rooms under municipal practice.',
            citation: 'CoCT MPBL Item 39(c)',
          },
        ],
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.0,
    maxCoveragePct: 60,
    maxHeightM: 15.0,
  },

  GR3: {
    code: 'GR3',
    name: 'General Residential 3: Medium Density Flats',
    category: 'RESIDENTIAL',
    primaryUses: [
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 40(a)' },
      { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 40(a)' },
      { useName: 'Second dwelling', sectionReference: 'CoCT MPBL Item 40(a)' },
      { useName: 'Group housing', sectionReference: 'CoCT MPBL Item 40(a)' },
      { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 40(a)' },
      { useName: 'Private road', sectionReference: 'CoCT MPBL Item 40(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 40(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 40(b)' },
      {
        useName: 'Bed and breakfast establishment',
        sectionReference: 'CoCT MPBL Item 40(b)',
        conditions: ['Maximum 3 guest bedrooms', 'Operator must reside on property'],
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 3,
            policyNote: 'Maximum 3 guest bedrooms and maximum 6 paying guests',
            citation: 'CoCT MPBL Item 40(b)',
          },
        ],
        description: 'Transient overnight lodging with breakfast for paying guests.',
      },
    ],
    consentUses: [
      {
        useName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 40(c)',
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 6,
            policyNote: 'Commercial guest accommodation up to 6 guest rooms.',
            citation: 'CoCT MPBL Item 40(c)',
          },
        ],
      },
      {
        useName: 'Hotel',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 40(c)',
        description: 'Transient commercial hotel accommodation subject to municipal consent.',
      },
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
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.0,
    maxCoveragePct: 60,
    maxHeightM: 15.0,
  },

  GR4: {
    code: 'GR4',
    name: 'General Residential 4: High Density Flats',
    category: 'RESIDENTIAL',
    primaryUses: [
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Group housing', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Private road', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 41(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 41(b)' },
      {
        useName: 'Bed and breakfast establishment',
        sectionReference: 'CoCT MPBL Item 41(b)',
        conditions: ['Maximum 3 guest bedrooms', 'Operator must reside on property'],
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 3,
            policyNote: 'Maximum 3 guest bedrooms and maximum 6 paying guests',
            citation: 'CoCT MPBL Item 41(b)',
          },
        ],
        description: 'Transient overnight lodging with breakfast for paying guests.',
      },
    ],
    consentUses: [
      {
        useName: 'Place of instruction',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
      },
      {
        useName: 'Place of worship',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
      },
      {
        useName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 6,
            policyNote: 'Commercial guest accommodation up to 6 guest rooms.',
            citation: 'CoCT MPBL Item 41(c)',
          },
        ],
      },
      {
        useName: 'Hotel',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
      },
      {
        useName: 'Institution',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.5,
    maxCoveragePct: 60,
    maxHeightM: 24.0,
  },

  GR5: {
    code: 'GR5',
    name: 'General Residential 5: High-Rise Flats',
    category: 'RESIDENTIAL',
    primaryUses: [
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Group housing', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Private road', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 41(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 41(b)' },
      {
        useName: 'Bed and breakfast establishment',
        sectionReference: 'CoCT MPBL Item 41(b)',
        conditions: ['Maximum 3 guest bedrooms', 'Operator must reside on property'],
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 3,
            policyNote: 'Maximum 3 guest bedrooms and maximum 6 paying guests',
            citation: 'CoCT MPBL Item 41(b)',
          },
        ],
      },
    ],
    consentUses: [
      {
        useName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 6,
            policyNote: 'Commercial guest accommodation up to 6 guest rooms.',
            citation: 'CoCT MPBL Item 41(c)',
          },
        ],
      },
      {
        useName: 'Hotel',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
      },
      {
        useName: 'Institution',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
      },
      {
        useName: 'Place of instruction',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 2.0,
    maxCoveragePct: 60,
    maxHeightM: 25.0,
  },

  GR6: {
    code: 'GR6',
    name: 'General Residential 6: Maximum Density Flats',
    category: 'RESIDENTIAL',
    primaryUses: [
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Group housing', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Private road', sectionReference: 'CoCT MPBL Item 41(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 41(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 41(b)' },
      {
        useName: 'Bed and breakfast establishment',
        sectionReference: 'CoCT MPBL Item 41(b)',
        conditions: ['Maximum 3 guest bedrooms', 'Operator must reside on property'],
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 3,
            policyNote: 'Maximum 3 guest bedrooms and maximum 6 paying guests',
            citation: 'CoCT MPBL Item 41(b)',
          },
        ],
      },
    ],
    consentUses: [
      {
        useName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 6,
            policyNote: 'Commercial guest accommodation up to 6 guest rooms.',
            citation: 'CoCT MPBL Item 41(c)',
          },
        ],
      },
      {
        useName: 'Hotel',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
      },
      {
        useName: 'Institution',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
      },
      {
        useName: 'Place of instruction',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 41(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 2.5,
    maxCoveragePct: 60,
    maxHeightM: 35.0,
  },

  LB1: {
    code: 'LB1',
    name: 'Local Business 1: Intermediate Business',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Office', sectionReference: 'CoCT MPBL Item 50(a)' },
      { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 50(a)' },
      { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 50(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 50(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 50(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 50(b)' },
      {
        useName: 'Bed and breakfast establishment',
        sectionReference: 'CoCT MPBL Item 50(b)',
        conditions: ['Maximum 3 guest bedrooms', 'Operator must reside on property'],
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 3,
            policyNote: 'Maximum 3 guest bedrooms and maximum 6 paying guests',
            citation: 'CoCT MPBL Item 50(b)',
          },
        ],
        description: 'Transient overnight lodging with breakfast for paying guests.',
      },
    ],
    consentUses: [
      {
        useName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 50(c)',
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 6,
            policyNote: 'Commercial guest accommodation up to 6 guest rooms.',
            citation: 'CoCT MPBL Item 50(c)',
          },
        ],
      },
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
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.0,
    maxCoveragePct: 75,
    maxHeightM: 10.0,
  },

  LB2: {
    code: 'LB2',
    name: 'Local Business 2: Local Business',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Shop', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Office', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Second dwelling', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 55(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 55(b)' },
      {
        useName: 'Bed and breakfast establishment',
        sectionReference: 'CoCT MPBL Item 55(b)',
        conditions: ['Maximum 3 guest bedrooms', 'Operator must reside on property'],
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 3,
            policyNote: 'Maximum 3 guest bedrooms and maximum 6 paying guests',
            citation: 'CoCT MPBL Item 55(b)',
          },
        ],
        description: 'Transient overnight lodging with breakfast for paying guests.',
      },
    ],
    consentUses: [
      {
        useName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 55(c)',
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 6,
            policyNote: 'Commercial guest accommodation up to 6 guest rooms.',
            citation: 'CoCT MPBL Item 55(c)',
          },
        ],
      },
      {
        useName: 'Restaurant',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 55(c)',
      },
      {
        useName: 'Place of instruction',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 55(c)',
      },
      {
        useName: 'Place of assembly',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 55(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.0,
    maxCoveragePct: 75,
    maxHeightM: 12.0,
  },

  GB1: {
    code: 'GB1',
    name: 'General Business 1: Local Commercial',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Second dwelling', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Guest house', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 55(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 55(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 55(b)' },
    ],
    consentUses: [
      {
        useName: 'Adult entertainment',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 55(c)',
      },
      {
        useName: 'Service station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 55(c)',
      },
      {
        useName: 'Motor repair garage',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 55(c)',
      },
      {
        useName: 'Rooftop base telecommunication station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 55(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.5,
    maxCoveragePct: 100,
    maxHeightM: 15.0,
  },

  GB2: {
    code: 'GB2',
    name: 'General Business 2: Commercial Spine',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Boarding house', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Guest house', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 60(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 60(b)' },
    ],
    consentUses: [
      {
        useName: 'Service station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
      {
        useName: 'Motor repair garage',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
      {
        useName: 'Adult entertainment',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 2.0,
    maxCoveragePct: 100,
    maxHeightM: 15.0,
  },

  GB3: {
    code: 'GB3',
    name: 'General Business 3: Commercial Hub',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Guest house', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 60(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 60(b)' },
    ],
    consentUses: [
      {
        useName: 'Service station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
      {
        useName: 'Motor repair garage',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
      {
        useName: 'Adult entertainment',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 3.0,
    maxCoveragePct: 100,
    maxHeightM: 25.0,
  },

  GB4: {
    code: 'GB4',
    name: 'General Business 4: General Commercial',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 58(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 58(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 58(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 58(a)' },
      { useName: 'Guest house', sectionReference: 'CoCT MPBL Item 58(a)' },
      { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 58(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 58(a)' },
      { useName: 'Supermarket', sectionReference: 'CoCT MPBL Item 58(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 58(b)' },
    ],
    consentUses: [
      {
        useName: 'Service station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 58(c)',
      },
      {
        useName: 'Motor repair garage',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 58(c)',
      },
      {
        useName: 'Adult entertainment',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 58(c)',
      },
      {
        useName: 'Transport use',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 58(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 2.0,
    maxCoveragePct: 100,
    maxHeightM: 25.0,
  },

  GB5: {
    code: 'GB5',
    name: 'General Business 5: High-Density Node',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Guest house', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Conference facility', sectionReference: 'CoCT MPBL Item 60(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 60(b)' },
    ],
    consentUses: [
      {
        useName: 'Helipad',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
      {
        useName: 'Transport use',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
      {
        useName: 'Adult entertainment',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 5.0,
    maxCoveragePct: 100,
    maxHeightM: 38.0,
  },

  GB6: {
    code: 'GB6',
    name: 'General Business 6: Central Core Corridor',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Guest house', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 60(a)' },
      { useName: 'Conference facility', sectionReference: 'CoCT MPBL Item 60(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 60(b)' },
    ],
    consentUses: [
      {
        useName: 'Helipad',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
      {
        useName: 'Transport use',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
      {
        useName: 'Adult entertainment',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 60(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 6.0,
    maxCoveragePct: 100,
    maxHeightM: 45.0,
  },

  GB7: {
    code: 'GB7',
    name: 'General Business 7: Central Business District',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 61(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 61(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 61(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 61(a)' },
      { useName: 'Guest house', sectionReference: 'CoCT MPBL Item 61(a)' },
      { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 61(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 61(a)' },
      { useName: 'Conference facility', sectionReference: 'CoCT MPBL Item 61(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 61(b)' },
    ],
    consentUses: [
      {
        useName: 'Helipad',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 61(c)',
      },
      {
        useName: 'Transport use',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 61(c)',
      },
      {
        useName: 'Adult entertainment',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 61(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 12.0,
    maxCoveragePct: 100,
    maxHeightM: 60.0,
  },

  MU1: {
    code: 'MU1',
    name: 'Mixed Use 1: Suburban Mixed Activity',
    category: 'MIXED_USE',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 67(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 67(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 67(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 67(a)' },
      { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 67(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 67(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 67(b)' },
    ],
    consentUses: [
      {
        useName: 'Service station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 67(c)',
      },
      {
        useName: 'Place of assembly',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 67(c)',
      },
      {
        useName: 'Rooftop base telecommunication station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 67(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.5,
    maxCoveragePct: 75,
    maxHeightM: 15.0,
  },

  MU2: {
    code: 'MU2',
    name: 'Mixed Use 2: Urban Mixed Corridor',
    category: 'MIXED_USE',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 70(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 70(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 70(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 70(a)' },
      { useName: 'Guest house', sectionReference: 'CoCT MPBL Item 70(a)' },
      { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 70(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 70(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 70(b)' },
    ],
    consentUses: [
      {
        useName: 'Service station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 70(c)',
      },
      {
        useName: 'Motor repair garage',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 70(c)',
      },
      {
        useName: 'Transport use',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 70(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 4.0,
    maxCoveragePct: 100,
    maxHeightM: 25.0,
  },

  MU3: {
    code: 'MU3',
    name: 'Mixed Use 3: Major Metropolitan Spine',
    category: 'MIXED_USE',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 63(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 63(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 63(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 63(a)' },
      { useName: 'Guest house', sectionReference: 'CoCT MPBL Item 63(a)' },
      { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 63(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 63(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 63(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 63(b)' },
    ],
    consentUses: [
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
        useName: 'Helipad',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 63(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 4.0,
    maxCoveragePct: 75,
    maxHeightM: 38.0,
  },

  GI1: {
    code: 'GI1',
    name: 'General Industrial 1: General Industry',
    category: 'INDUSTRIAL',
    primaryUses: [
      { useName: 'Industry', sectionReference: 'CoCT MPBL Item 78(a)' },
      { useName: 'Warehouse', sectionReference: 'CoCT MPBL Item 78(a)' },
      { useName: 'Service station', sectionReference: 'CoCT MPBL Item 78(a)' },
      { useName: 'Motor repair garage', sectionReference: 'CoCT MPBL Item 78(a)' },
      { useName: 'Factory shop', sectionReference: 'CoCT MPBL Item 78(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 78(a)' },
    ],
    additionalUses: [
      { useName: "Caretaker's quarters", sectionReference: 'CoCT MPBL Item 78(b)' },
    ],
    consentUses: [
      {
        useName: 'Scrap yard',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 78(c)',
      },
      {
        useName: 'Abattoir',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 78(c)',
      },
      {
        useName: 'Noxious industry',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 78(c)',
      },
      {
        useName: 'Place of worship',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 78(c)',
      },
      {
        useName: 'Rooftop base telecommunication station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 78(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.5,
    maxCoveragePct: 75,
    maxHeightM: 18.0,
  },

  GI2: {
    code: 'GI2',
    name: 'General Industrial 2: Heavy Industry',
    category: 'INDUSTRIAL',
    primaryUses: [
      { useName: 'Industry', sectionReference: 'CoCT MPBL Item 81(a)' },
      { useName: 'Warehouse', sectionReference: 'CoCT MPBL Item 81(a)' },
      { useName: 'Factory shop', sectionReference: 'CoCT MPBL Item 81(a)' },
      { useName: 'Service station', sectionReference: 'CoCT MPBL Item 81(a)' },
      { useName: 'Motor repair garage', sectionReference: 'CoCT MPBL Item 81(a)' },
    ],
    additionalUses: [
      { useName: "Caretaker's quarters", sectionReference: 'CoCT MPBL Item 81(b)' },
    ],
    consentUses: [
      {
        useName: 'Noxious industry',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 81(c)',
      },
      {
        useName: 'Scrap yard',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 81(c)',
      },
      {
        useName: 'Abattoir',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 81(c)',
      },
      {
        useName: 'Refuse site',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 81(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 2.0,
    maxCoveragePct: 75,
    maxHeightM: 25.0,
  },
};

/**
 * Resolves statutory DMS 2015 zoning rules with normalized zoning code lookup.
 */
export function getDmsZoningRules(code: string): DmsZoneRules {
  if (!code || typeof code !== 'string') {
    return createFallbackRules('UNKNOWN');
  }

  // Normalize code: uppercase, trim, exact match first then longest-prefix token match
  const cleanCode = code.trim().toUpperCase();
  if (Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, cleanCode)) {
    return DMS_2015_RULES_MATRIX[cleanCode];
  }

  const sortedKeys = Object.keys(DMS_2015_RULES_MATRIX).sort((a, b) => b.length - a.length);
  const matchKey = sortedKeys.find(
    (key) =>
      cleanCode.startsWith(`${key} `) ||
      cleanCode.startsWith(`${key}:`) ||
      cleanCode.startsWith(`${key}-`) ||
      cleanCode.startsWith(`${key}(`) ||
      new RegExp(`(^|[^A-Z0-9])${key}([^A-Z0-9]|$)`).test(cleanCode)
  );

  if (matchKey && DMS_2015_RULES_MATRIX[matchKey]) {
    return DMS_2015_RULES_MATRIX[matchKey];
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
      'indicative statutory intelligence based on CoCT DMS 2015. Unrecognized or undetermined zoning code; consult municipal zoning scheme map.',
  };
}

/**
 * Natural language intent synonyms mapping to standard statutory use terms.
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
      'lodge',
      'holiday let',
      'holiday letting',
      'holiday rental',
      'vacation rental',
      'self-catering',
      'self catering',
      'short-term rental',
      'short term rental',
      'transient lodging',
      'airbnb',
      'str',
    ],
    statutoryUseName: 'Guest house',
  },
  {
    keywords: [
      'hotel',
      'boutique hotel',
      'serviced apartment',
      'serviced apartments',
      'apart-hotel',
      'aparthotel',
      'transient accommodation',
    ],
    statutoryUseName: 'Hotel',
  },
  {
    keywords: [
      'bed and breakfast',
      'b&b',
      'bnb',
      'owner-occupied str',
      'hosted airbnb',
      'airbnb',
      'short-term rental',
      'short term rental',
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

  // 2a. Exact keyword alias match from INTENT_MAPPINGS
  const exactMapping = INTENT_MAPPINGS.find((m) => m.keywords.includes(queryLower));
  if (exactMapping) {
    return exactMapping.statutoryUseName;
  }

  // 2b. Partial / word-boundary keyword alias match from INTENT_MAPPINGS
  const matchedMapping = INTENT_MAPPINGS.find((m) =>
    m.keywords.some((kw) => {
      if (kw.length <= 3) {
        const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const boundaryRe = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`);
        return boundaryRe.test(queryLower);
      }
      return queryLower.includes(kw) || (queryLower.length >= 4 && kw.includes(queryLower));
    })
  );

  return matchedMapping ? matchedMapping.statutoryUseName : null;
}

/**
 * Matches a user intent search string to statutory DMS 2015 rights for a given zone.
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
      policyReference: primaryMatch.sectionReference || 'DMS 2015 Part 2',
      explanation: `Permitted as of right under ${rules.code} (${rules.name}) without municipal land use approval.`,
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
      policyReference: additionalMatch.sectionReference || 'DMS 2015 Part 2',
      explanation: `Permitted as an additional statutory right under ${rules.code} subject to compliance conditions.`,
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
      policyReference: consentMatch.sectionReference || 'CoCT MPBL §42(i)',
      explanation: `Requires formal municipal consent application under CoCT MPBL Section 42(i).`,
    };
  }

  // Check 4: Prohibited / Rezoning Required
  return {
    query: intentQuery,
    statutoryUseName: statutoryName,
    regulatoryStatus: 'REZONING_REQUIRED',
    applicationType: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT MPBL §42(a)',
    explanation: `Prohibited as of right or consent under ${rules.code}. Requires formal rezoning application under CoCT MPBL §42(a).`,
  };
}

export const STR_HOSPITALITY_KEYWORDS: readonly string[] = [
  'airbnb',
  'short-term rental',
  'short term rental',
  'holiday let',
  'serviced apartment',
  'serviced apartments',
  'self-catering',
  'self catering',
  'bed and breakfast',
  'b&b',
  'bnb',
  'guest house',
  'guesthouse',
  'hotel',
  'boutique hotel',
  'transient accommodation',
];

export const HOSPITALITY_STATUTORY_USES: readonly string[] = [
  'Bed and breakfast establishment',
  'Guest house',
  'Hotel',
];

/**
 * Checks whether a natural-language query targets short-term rental or transient
 * hospitality uses and resolves all matching DMS 2015 hospitality categories for the zone.
 */
export function isStrHospitalityQuery(query: string): boolean {
  if (!query || typeof query !== 'string') return false;
  const normalized = query.trim().toLowerCase();
  if (!normalized) return false;
  return STR_HOSPITALITY_KEYWORDS.some(
    (kw) => normalized.includes(kw) || kw.includes(normalized)
  );
}

/**
 * Resolves a short-term rental or hospitality search query across all three
 * CoCT DMS 2015 transient lodging categories (Bed and breakfast establishment,
 * Guest house, and Hotel) for the given base zone.
 */
export function matchHospitalityIntents(
  intentQuery: string,
  zoneCode: string
): LandUseIntentMatch[] {
  if (!isStrHospitalityQuery(intentQuery)) {
    return [];
  }
  const matches: LandUseIntentMatch[] = [];
  for (const useName of HOSPITALITY_STATUTORY_USES) {
    const match = matchLandUseIntent(useName, zoneCode);
    if (match) {
      matches.push({
        ...match,
        query: intentQuery,
      });
    }
  }
  return matches;
}
