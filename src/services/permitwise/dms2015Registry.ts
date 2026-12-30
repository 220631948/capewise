/**
 * ============================================================
 * FILE: src/services/permitwise/dms2015Registry.ts
 * PURPOSE:
 *   Single authoritative City of Cape Town Development Management Scheme
 *   (DMS 2015) statutory zoning registry, area-tiered SR1 envelope resolver,
 *   zoning code normalizer, and land-use intent matching engine.
 *
 * RESPONSIBILITIES:
 *   - Provide one canonical TypeScript schedule for all 27 standard CoCT
 *     DMS 2015 base zones (SR1-2, GR1-6, GB1-7, MU1-3, GI1-2, LB1-2,
 *     OS1-3, CO1-2)
 *   - Provide one canonical area-tiered SR1 envelope resolver (Item 22)
 *   - Provide synchronous, zero-I/O, sub-millisecond rule lookups across
 *     server and client bundles
 *   - Export DMS_SCHEDULE_VERSION for audit traceability across Planning
 *     and PermitWise services
 *   - Map natural language intent queries to statutory land use terms
 *
 * ARCHITECTURE ROLE:
 *   Canonical source of truth re-exported by `dms2015RulesMatrix.ts` and
 *   consumed by DevelopmentRightsService, PlanningScreeningService,
 *   ConsolidationYieldService, DepartureDeltaService, OpportunityScoringService,
 *   PermitFeasibilityService, and DmsScheduleRepository.
 *
 * DEPENDENCIES:
 *   - Pure TypeScript, zero external runtime dependencies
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

export interface DmsSr1EnvelopeBand {
  minArea: number;
  maxArea: number;
  maxFloorSpaceSqm: number | ((area: number) => number);
  coveragePct: number;
  maxHeightM: number;
  streetSetbackM: number;
  commonSetbackM: number;
}

export interface DmsResolvedEnvelope {
  permissibleGfaSqm: number;
  floorFactor: number;
  coveragePct: number;
  coverageRatio: number;
  maxCoverageSqm: number;
  maxHeightMeters: number;
  streetSetbackM: number;
  commonSetbackM: number;
}

export const STATUTORY_DISCLAIMER =
  'indicative statutory intelligence based on CoCT DMS 2015. Does not constitute a formal municipal zoning certificate or town planning advice.';

export const DMS_SCHEDULE_VERSION = 'DMS-2015+2026-amendment@2026-10-26-provisional';

/**
 * Canonical CoCT DMS 2015 Item 22 area-tiered SR1 development envelope bands.
 * Shared across DevelopmentRightsService, PlanningScreeningService, and ConsolidationYieldService.
 */
export const SR1_ENVELOPE_BANDS: readonly DmsSr1EnvelopeBand[] = Object.freeze([
  {
    minArea: 0,
    maxArea: 200,
    maxFloorSpaceSqm: (a: number) => a * 1.0,
    coveragePct: 80,
    maxHeightM: 10.0,
    streetSetbackM: 1.0,
    commonSetbackM: 0.0,
  },
  {
    minArea: 200,
    maxArea: 350,
    maxFloorSpaceSqm: (a: number) => a * 1.0,
    coveragePct: 75,
    maxHeightM: 10.0,
    streetSetbackM: 1.5,
    commonSetbackM: 0.0,
  },
  {
    minArea: 350,
    maxArea: 500,
    maxFloorSpaceSqm: 350,
    coveragePct: 65,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 1.5,
  },
  {
    minArea: 500,
    maxArea: 650,
    maxFloorSpaceSqm: 450,
    coveragePct: 60,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 1.5,
  },
  {
    minArea: 650,
    maxArea: 1000,
    maxFloorSpaceSqm: 500,
    coveragePct: 50,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
  },
  {
    minArea: 1000,
    maxArea: 2000,
    maxFloorSpaceSqm: (a: number) => Math.min(a * 1.0, 1500),
    coveragePct: 50,
    maxHeightM: 10.0,
    streetSetbackM: 4.5,
    commonSetbackM: 3.0,
  },
  {
    minArea: 2000,
    maxArea: Number.POSITIVE_INFINITY,
    maxFloorSpaceSqm: 1500,
    coveragePct: 40,
    maxHeightM: 10.0,
    streetSetbackM: 6.0,
    commonSetbackM: 6.0,
  },
]);

function makeGrUses(itemNumber: number, includeFlatsPrimary: boolean, includeHotelConsent: boolean) {
  const primaryUses: DmsUseEntry[] = includeFlatsPrimary
    ? [
        { useName: 'Flats', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Dwelling house', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Second dwelling', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Group housing', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        ...(includeHotelConsent
          ? [{ useName: 'Boarding house', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` }]
          : []),
        { useName: 'Private road', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Open space', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
      ]
    : [
        { useName: 'Group housing', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Private road', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Open space', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
      ];

  const additionalUses: DmsUseEntry[] = [
    { useName: 'Home occupation', sectionReference: `CoCT MPBL Item ${itemNumber}(b)` },
    {
      useName: 'Bed and breakfast establishment',
      sectionReference: `CoCT MPBL Item ${itemNumber}(b)`,
      conditions: ['Maximum 3 guest bedrooms', 'Operator must reside on property'],
      scaleConditions: [
        {
          metric: 'guest_rooms',
          max: 3,
          policyNote: 'Maximum 3 guest bedrooms and maximum 6 paying guests',
          citation: `CoCT MPBL Item ${itemNumber}(b)`,
        },
      ],
      description: 'Transient overnight lodging with breakfast for paying guests.',
    },
  ];

  const consentUses: DmsUseEntry[] = [
    {
      useName: 'Place of instruction',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: `CoCT MPBL Item ${itemNumber}(c)`,
    },
    {
      useName: 'Place of worship',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: `CoCT MPBL Item ${itemNumber}(c)`,
    },
    {
      useName: 'Institution',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: `CoCT MPBL Item ${itemNumber}(c)`,
    },
    {
      useName: 'Guest house',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: `CoCT MPBL Item ${itemNumber}(c)`,
      scaleConditions: [
        {
          metric: 'guest_rooms',
          max: 6,
          policyNote: 'Commercial guest accommodation up to 6 guest rooms.',
          citation: `CoCT MPBL Item ${itemNumber}(c)`,
        },
      ],
    },
    ...(includeHotelConsent
      ? [
          {
            useName: 'Hotel',
            applicationType: 'Section 42(i) Consent Use',
            sectionReference: `CoCT MPBL Item ${itemNumber}(c)`,
          },
        ]
      : []),
  ];

  return { primaryUses, additionalUses, consentUses };
}

function makeGbUses(itemNumber: number, highOrder: boolean) {
  const primaryUses: DmsUseEntry[] = highOrder
    ? [
        { useName: 'Business premises', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Restaurant', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Place of instruction', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Flats', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Guest house', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Hotel', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Place of assembly', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Supermarket', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
      ]
    : [
        { useName: 'Business premises', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Restaurant', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Place of instruction', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Dwelling house', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Second dwelling', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Flats', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Boarding house', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Guest house', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Hotel', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Place of assembly', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
        { useName: 'Open space', sectionReference: `CoCT MPBL Item ${itemNumber}(a)` },
      ];

  const additionalUses: DmsUseEntry[] = highOrder
    ? [{ useName: 'Utility service', sectionReference: `CoCT MPBL Item ${itemNumber}(b)` }]
    : [{ useName: 'Home occupation', sectionReference: `CoCT MPBL Item ${itemNumber}(b)` }];

  const consentUses: DmsUseEntry[] = [
    {
      useName: 'Service station',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: `CoCT MPBL Item ${itemNumber}(c)`,
    },
    {
      useName: 'Motor repair garage',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: `CoCT MPBL Item ${itemNumber}(c)`,
    },
    {
      useName: 'Adult entertainment',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: `CoCT MPBL Item ${itemNumber}(c)`,
    },
    {
      useName: highOrder ? 'Transport use' : 'Rooftop base telecommunication station',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: `CoCT MPBL Item ${itemNumber}(c)`,
    },
  ];

  return { primaryUses, additionalUses, consentUses };
}

/**
 * Authoritative DMS 2015 Rules Matrix covering all 27 standard Cape Town zoning subzones:
 * SR1-2, GR1-6, GB1-7, MU1-3, GI1-2, LB1-2, OS1-3, CO1-2.
 */
export const DMS_2015_RULES_MATRIX: Record<string, DmsZoneRules> = {
  // ---------------------------------------------------------------------------
  // SINGLE RESIDENTIAL (SR1-SR2)
  // ---------------------------------------------------------------------------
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
            policyNote:
              'Maximum 6 guest rooms under municipal guest house practice; operations exceeding 6 rooms require rezoning or departure.',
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
    streetSetbackM: 1.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 0.5, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  // ---------------------------------------------------------------------------
  // GENERAL RESIDENTIAL (GR1-GR6) — DMS 2015 Items 34-41
  // ---------------------------------------------------------------------------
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
    maxHeightM: 10.0,
    streetSetbackM: 3.0,
    commonSetbackM: 3.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  GR2: {
    code: 'GR2',
    name: 'General Residential 2: Flats & Group Housing',
    category: 'RESIDENTIAL',
    ...makeGrUses(39, true, false),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.0,
    maxCoveragePct: 60,
    maxHeightM: 15.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  GR3: {
    code: 'GR3',
    name: 'General Residential 3: Medium Density Flats',
    category: 'RESIDENTIAL',
    ...makeGrUses(40, true, true),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.0,
    maxCoveragePct: 60,
    maxHeightM: 20.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  GR4: {
    code: 'GR4',
    name: 'General Residential 4: High Density Flats',
    category: 'RESIDENTIAL',
    ...makeGrUses(41, true, true),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.5,
    maxCoveragePct: 60,
    maxHeightM: 24.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  GR5: {
    code: 'GR5',
    name: 'General Residential 5: High Rise Flats',
    category: 'RESIDENTIAL',
    ...makeGrUses(41, true, true),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 2.5,
    maxCoveragePct: 60,
    maxHeightM: 35.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  GR6: {
    code: 'GR6',
    name: 'General Residential 6: Metropolitan High Rise Flats',
    category: 'RESIDENTIAL',
    ...makeGrUses(41, true, true),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 5.0,
    maxCoveragePct: 60,
    maxHeightM: 50.0,
    streetSetbackM: 4.5,
    commonSetbackM: 4.5,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  // ---------------------------------------------------------------------------
  // GENERAL BUSINESS (GB1-GB7) — DMS 2015 Items 55-61 (Item 60 Table)
  // ---------------------------------------------------------------------------
  GB1: {
    code: 'GB1',
    name: 'General Business 1: Local Commercial',
    category: 'COMMERCIAL',
    ...makeGbUses(55, false),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.5,
    maxCoveragePct: 100,
    maxHeightM: 15.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.5, pt1Ratio: 1.0, pt2Ratio: 0.0 },
  },

  GB2: {
    code: 'GB2',
    name: 'General Business 2: Local Business & Retail',
    category: 'COMMERCIAL',
    ...makeGbUses(56, false),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 2.0,
    maxCoveragePct: 100,
    maxHeightM: 15.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.5, pt1Ratio: 1.0, pt2Ratio: 0.0 },
  },

  GB3: {
    code: 'GB3',
    name: 'General Business 3: Intermediate Commercial',
    category: 'COMMERCIAL',
    ...makeGbUses(57, false),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 2.0,
    maxCoveragePct: 100,
    maxHeightM: 25.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.25, pt1Ratio: 0.75, pt2Ratio: 0.0 },
  },

  GB4: {
    code: 'GB4',
    name: 'General Business 4: General Commercial',
    category: 'COMMERCIAL',
    ...makeGbUses(58, true),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 3.0,
    maxCoveragePct: 100,
    maxHeightM: 25.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.25, pt1Ratio: 0.75, pt2Ratio: 0.0 },
  },

  GB5: {
    code: 'GB5',
    name: 'General Business 5: High Density Commercial',
    category: 'COMMERCIAL',
    ...makeGbUses(59, true),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 4.0,
    maxCoveragePct: 100,
    maxHeightM: 25.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  GB6: {
    code: 'GB6',
    name: 'General Business 6: Metropolitan Commercial Core',
    category: 'COMMERCIAL',
    ...makeGbUses(60, true),
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 6.0,
    maxCoveragePct: 100,
    maxHeightM: 38.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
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
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  // ---------------------------------------------------------------------------
  // MIXED USE (MU1-MU3) — DMS 2015 Items 63-64
  // ---------------------------------------------------------------------------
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
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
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
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  MU3: {
    code: 'MU3',
    name: 'Mixed Use 3: High Density Urban Core',
    category: 'MIXED_USE',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 64(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 64(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 64(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 64(a)' },
      { useName: 'Guest house', sectionReference: 'CoCT MPBL Item 64(a)' },
      { useName: 'Hotel', sectionReference: 'CoCT MPBL Item 64(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 64(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 64(b)' },
    ],
    consentUses: [
      {
        useName: 'Service station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 64(c)',
      },
      {
        useName: 'Motor repair garage',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 64(c)',
      },
      {
        useName: 'Transport use',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 64(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 6.0,
    maxCoveragePct: 100,
    maxHeightM: 38.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.25, pt1Ratio: 0.75, pt2Ratio: 0.0 },
  },

  // ---------------------------------------------------------------------------
  // GENERAL INDUSTRIAL (GI1-GI2) — DMS 2015 Items 75-81
  // ---------------------------------------------------------------------------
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
    streetSetbackM: 5.0,
    commonSetbackM: 3.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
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
    streetSetbackM: 5.0,
    commonSetbackM: 3.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  // ---------------------------------------------------------------------------
  // LOCAL BUSINESS (LB1-LB2) — DMS 2015 Items 50-54
  // ---------------------------------------------------------------------------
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
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 50(b)' },
      { useName: 'Second dwelling', sectionReference: 'CoCT MPBL Item 50(b)' },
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
      {
        useName: 'Flats',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 50(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.0,
    maxCoveragePct: 75,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  LB2: {
    code: 'LB2',
    name: 'Local Business 2: Local Business',
    category: 'COMMERCIAL',
    primaryUses: [
      { useName: 'Business premises', sectionReference: 'CoCT MPBL Item 53(a)' },
      { useName: 'Restaurant', sectionReference: 'CoCT MPBL Item 53(a)' },
      { useName: 'Dwelling house', sectionReference: 'CoCT MPBL Item 53(a)' },
      { useName: 'Second dwelling', sectionReference: 'CoCT MPBL Item 53(a)' },
      { useName: 'Flats', sectionReference: 'CoCT MPBL Item 53(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 53(a)' },
    ],
    additionalUses: [
      { useName: 'Home occupation', sectionReference: 'CoCT MPBL Item 53(b)' },
      {
        useName: 'Bed and breakfast establishment',
        sectionReference: 'CoCT MPBL Item 53(b)',
        conditions: ['Maximum 3 guest bedrooms', 'Operator must reside on property'],
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 3,
            policyNote: 'Maximum 3 guest bedrooms and maximum 6 paying guests',
            citation: 'CoCT MPBL Item 53(b)',
          },
        ],
        description: 'Transient overnight lodging with breakfast for paying guests.',
      },
    ],
    consentUses: [
      {
        useName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 53(c)',
        scaleConditions: [
          {
            metric: 'guest_rooms',
            max: 6,
            policyNote: 'Commercial guest accommodation up to 6 guest rooms.',
            citation: 'CoCT MPBL Item 53(c)',
          },
        ],
      },
      {
        useName: 'Service station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 53(c)',
      },
      {
        useName: 'Place of instruction',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 53(c)',
      },
      {
        useName: 'Place of assembly',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 53(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 1.0,
    maxCoveragePct: 75,
    maxHeightM: 12.0,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  // ---------------------------------------------------------------------------
  // OPEN SPACE (OS1-OS3) — DMS 2015 Items 98-103
  // ---------------------------------------------------------------------------
  OS1: {
    code: 'OS1',
    name: 'Open Space 1: Environmental Conservation',
    category: 'OPEN_SPACE',
    primaryUses: [
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 98(a)' },
      { useName: 'Environmental conservation use', sectionReference: 'CoCT MPBL Item 98(a)' },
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
        useName: 'Tourist facilities',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 98(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 0.05,
    maxCoveragePct: 5,
    maxHeightM: 6.0,
    streetSetbackM: 5.0,
    commonSetbackM: 5.0,
    parkingRules: { standardRatio: 0.0, pt1Ratio: 0.0, pt2Ratio: 0.0 },
  },

  OS2: {
    code: 'OS2',
    name: 'Open Space 2: Public Open Space',
    category: 'OPEN_SPACE',
    primaryUses: [
      { useName: 'Public open space', sectionReference: 'CoCT MPBL Item 100(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 100(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 100(b)' },
    ],
    consentUses: [
      {
        useName: 'Environmental facilities',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 100(c)',
      },
      {
        useName: 'Restaurant',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 100(c)',
      },
      {
        useName: 'Place of assembly',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 100(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 0.1,
    maxCoveragePct: 10,
    maxHeightM: 8.0,
    streetSetbackM: 5.0,
    commonSetbackM: 5.0,
    parkingRules: { standardRatio: 0.0, pt1Ratio: 0.0, pt2Ratio: 0.0 },
  },

  OS3: {
    code: 'OS3',
    name: 'Open Space 3: Special Open Space',
    category: 'OPEN_SPACE',
    primaryUses: [
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 102(a)' },
      { useName: 'Private open space', sectionReference: 'CoCT MPBL Item 102(a)' },
      { useName: 'Environmental conservation use', sectionReference: 'CoCT MPBL Item 102(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 102(b)' },
    ],
    consentUses: [
      {
        useName: 'Place of assembly',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 102(c)',
      },
      {
        useName: 'Restaurant',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 102(c)',
      },
      {
        useName: 'Tourist facilities',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 102(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 0.15,
    maxCoveragePct: 15,
    maxHeightM: 10.0,
    streetSetbackM: 5.0,
    commonSetbackM: 5.0,
    parkingRules: { standardRatio: 0.5, pt1Ratio: 0.25, pt2Ratio: 0.0 },
  },

  // ---------------------------------------------------------------------------
  // COMMUNITY (CO1-CO2) — DMS 2015 Items 46-49
  // ---------------------------------------------------------------------------
  CO1: {
    code: 'CO1',
    name: 'Community 1: Local',
    category: 'COMMUNITY',
    primaryUses: [
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 46(a)' },
      { useName: 'Place of worship', sectionReference: 'CoCT MPBL Item 46(a)' },
      { useName: 'Clinic', sectionReference: 'CoCT MPBL Item 46(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 46(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 46(b)' },
    ],
    consentUses: [
      {
        useName: 'Institution',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 46(c)',
      },
      {
        useName: 'Hospital',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 46(c)',
      },
      {
        useName: 'Place of assembly',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 46(c)',
      },
      {
        useName: 'Rooftop base telecommunication station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 46(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 0.8,
    maxCoveragePct: 60,
    maxHeightM: 12.0,
    streetSetbackM: 5.0,
    commonSetbackM: 5.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },

  CO2: {
    code: 'CO2',
    name: 'Community 2: Regional',
    category: 'COMMUNITY',
    primaryUses: [
      { useName: 'Institution', sectionReference: 'CoCT MPBL Item 48(a)' },
      { useName: 'Hospital', sectionReference: 'CoCT MPBL Item 48(a)' },
      { useName: 'Place of instruction', sectionReference: 'CoCT MPBL Item 48(a)' },
      { useName: 'Place of worship', sectionReference: 'CoCT MPBL Item 48(a)' },
      { useName: 'Place of assembly', sectionReference: 'CoCT MPBL Item 48(a)' },
      { useName: 'Clinic', sectionReference: 'CoCT MPBL Item 48(a)' },
      { useName: 'Open space', sectionReference: 'CoCT MPBL Item 48(a)' },
    ],
    additionalUses: [
      { useName: 'Utility service', sectionReference: 'CoCT MPBL Item 48(b)' },
    ],
    consentUses: [
      {
        useName: 'Boarding house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 48(c)',
      },
      {
        useName: 'Conference facility',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 48(c)',
      },
      {
        useName: 'Rooftop base telecommunication station',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: 'CoCT MPBL Item 48(c)',
      },
    ],
    statutoryNotice: STATUTORY_DISCLAIMER,
    maxFloorFactor: 2.0,
    maxCoveragePct: 60,
    maxHeightM: 18.0,
    streetSetbackM: 5.0,
    commonSetbackM: 5.0,
    parkingRules: { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 },
  },
};

const STANDARD_CODE_PATTERN =
  /\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3]|GI[12]|LB[12]|OS[1-3]|CO[12])\b/;

const NORMALIZE_ZONING_CACHE_LIMIT = 500;
const normalizeZoningCache = new Map<string, string>();

/**
 * Normalizes arbitrary zoning strings (including descriptive CoCT municipal names)
 * into authoritative DMS 2015 zoning codes.
 */
export function normalizeDmsZoningCode(
  zoningRaw: string,
  options?: { defaultToSr1?: boolean }
): string {
  const defaultToSr1 = options?.defaultToSr1 ?? false;
  if (!zoningRaw || typeof zoningRaw !== 'string') {
    return defaultToSr1 ? 'SR1' : 'UNKNOWN';
  }

  const cacheKey = `${defaultToSr1 ? '1' : '0'}:${zoningRaw}`;
  const cached = normalizeZoningCache.get(cacheKey);
  if (cached) return cached;

  const clean = zoningRaw.trim().toUpperCase();
  if (!clean) {
    return defaultToSr1 ? 'SR1' : 'UNKNOWN';
  }

  let result = clean;

  const codeMatch = clean.match(STANDARD_CODE_PATTERN);
  if (codeMatch) {
    result = codeMatch[1];
  } else if (
    clean.includes('SINGLE RESIDENTIAL 2') ||
    clean.includes('SR 2') ||
    clean.includes('SR-2') ||
    clean.includes('INCREMENTAL')
  ) {
    result = 'SR2';
  } else if (
    clean.includes('SINGLE RESIDENTIAL') ||
    clean.includes('SR 1') ||
    clean.includes('SR-1')
  ) {
    result = 'SR1';
  } else {
    let foundLoopMatch = false;
    for (let i = 1; i <= 7; i++) {
      if (
        clean.includes(`GENERAL BUSINESS ${i}`) ||
        clean.includes(`GB ${i}`) ||
        clean.includes(`GB-${i}`)
      ) {
        result = `GB${i}`;
        foundLoopMatch = true;
        break;
      }
    }
    if (!foundLoopMatch) {
      for (let i = 1; i <= 3; i++) {
        if (
          clean.includes(`MIXED USE ${i}`) ||
          clean.includes(`MU ${i}`) ||
          clean.includes(`MU-${i}`) ||
          clean.includes(`MIXED-USE ${i}`)
        ) {
          result = `MU${i}`;
          foundLoopMatch = true;
          break;
        }
      }
    }
    if (!foundLoopMatch) {
      for (let i = 1; i <= 6; i++) {
        if (
          clean.includes(`GENERAL RESIDENTIAL ${i}`) ||
          clean.includes(`GR ${i}`) ||
          clean.includes(`GR-${i}`)
        ) {
          result = `GR${i}`;
          foundLoopMatch = true;
          break;
        }
      }
    }
    if (!foundLoopMatch) {
      for (let i = 1; i <= 2; i++) {
        if (
          clean.includes(`LOCAL BUSINESS ${i}`) ||
          clean.includes(`LB ${i}`) ||
          clean.includes(`LB-${i}`)
        ) {
          result = `LB${i}`;
          foundLoopMatch = true;
          break;
        }
        if (
          clean.includes(`GENERAL INDUSTRIAL ${i}`) ||
          clean.includes(`GI ${i}`) ||
          clean.includes(`GI-${i}`)
        ) {
          result = `GI${i}`;
          foundLoopMatch = true;
          break;
        }
        if (
          clean.includes(`COMMUNITY ${i}`) ||
          clean.includes(`CO ${i}`) ||
          clean.includes(`CO-${i}`)
        ) {
          result = `CO${i}`;
          foundLoopMatch = true;
          break;
        }
      }
    }
    if (!foundLoopMatch) {
      for (let i = 1; i <= 3; i++) {
        if (
          clean.includes(`OPEN SPACE ${i}`) ||
          clean.includes(`OS ${i}`) ||
          clean.includes(`OS-${i}`)
        ) {
          result = `OS${i}`;
          foundLoopMatch = true;
          break;
        }
      }
    }

    if (!foundLoopMatch) {
      if (clean.includes('BUSINESS') || clean.includes('COMMERCIAL') || clean.includes('RETAIL')) {
        result = 'GB1';
      } else if (clean.includes('MIXED')) {
        result = 'MU1';
      } else if (clean.includes('INDUSTRIAL') || clean.includes('FACTORY')) {
        result = 'GI1';
      } else if (clean.includes('OPEN SPACE') || clean.includes('PARK') || clean.includes('CONSERVATION')) {
        result = 'OS1';
      } else if (clean.includes('COMMUNITY')) {
        result = 'CO1';
      } else if (clean.includes('RESIDENTIAL')) {
        result = 'SR1';
      }
    }
  }

  if (normalizeZoningCache.size >= NORMALIZE_ZONING_CACHE_LIMIT) {
    normalizeZoningCache.clear();
  }
  normalizeZoningCache.set(cacheKey, result);

  return result;
}

/**
 * Resolves the canonical area-tiered SR1 development envelope under DMS 2015 Item 22.
 */
export function resolveSr1Envelope(areaSqm: number): DmsResolvedEnvelope {
  const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 0;
  const band =
    safeArea === 0
      ? SR1_ENVELOPE_BANDS[0]
      : (SR1_ENVELOPE_BANDS.find((b) => safeArea > b.minArea && safeArea <= b.maxArea) ??
        SR1_ENVELOPE_BANDS[SR1_ENVELOPE_BANDS.length - 1]);

  if (safeArea === 0) {
    return {
      permissibleGfaSqm: 0,
      floorFactor: 1.0,
      coveragePct: band.coveragePct,
      coverageRatio: band.coveragePct / 100,
      maxCoverageSqm: 0,
      maxHeightMeters: band.maxHeightM,
      streetSetbackM: band.streetSetbackM,
      commonSetbackM: band.commonSetbackM,
    };
  }

  const permissibleGfaSqm =
    typeof band.maxFloorSpaceSqm === 'function'
      ? band.maxFloorSpaceSqm(safeArea)
      : band.maxFloorSpaceSqm;
  const maxCoverageSqm = Math.round(safeArea * (band.coveragePct / 100) * 100) / 100;
  const floorFactor = Math.round((permissibleGfaSqm / safeArea) * 100) / 100;

  return {
    permissibleGfaSqm: Math.round(permissibleGfaSqm * 100) / 100,
    floorFactor,
    coveragePct: band.coveragePct,
    coverageRatio: band.coveragePct / 100,
    maxCoverageSqm,
    maxHeightMeters: band.maxHeightM,
    streetSetbackM: band.streetSetbackM,
    commonSetbackM: band.commonSetbackM,
  };
}

/**
 * Resolves the full statutory development envelope for any DMS 2015 zoning code and parcel area.
 */
export function resolveZoneEnvelope(zoningCode: string, areaSqm: number): DmsResolvedEnvelope {
  const normZone = normalizeDmsZoningCode(zoningCode, { defaultToSr1: true });
  if (normZone === 'SR1') {
    return resolveSr1Envelope(areaSqm);
  }

  const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 0;
  const rules = getDmsZoningRules(normZone);
  const floorFactor = rules.maxFloorFactor ?? 1.0;
  const coveragePct = rules.maxCoveragePct ?? 50;
  const coverageRatio = coveragePct / 100;
  const permissibleGfaSqm = Math.round(safeArea * floorFactor * 100) / 100;
  const maxCoverageSqm = Math.round(safeArea * coverageRatio * 100) / 100;

  return {
    permissibleGfaSqm,
    floorFactor,
    coveragePct,
    coverageRatio,
    maxCoverageSqm,
    maxHeightMeters: rules.maxHeightM ?? 10.0,
    streetSetbackM: rules.streetSetbackM ?? 3.5,
    commonSetbackM: rules.commonSetbackM ?? 3.0,
  };
}

/**
 * Resolves statutory DMS 2015 zoning rules with normalized zoning code lookup.
 */
export function getDmsZoningRules(code: string): DmsZoneRules {
  if (!code || typeof code !== 'string') {
    return createFallbackRules('UNKNOWN');
  }

  const cleanCode = code.trim().toUpperCase();
  if (!cleanCode) {
    return createFallbackRules('UNKNOWN');
  }

  // Exact match first
  if (Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, cleanCode)) {
    return DMS_2015_RULES_MATRIX[cleanCode];
  }

  // Prefix / descriptive match on known standard zone codes
  const matchKey = Object.keys(DMS_2015_RULES_MATRIX).find(
    (key) => cleanCode === key || cleanCode.startsWith(`${key} `) || cleanCode.startsWith(`${key}:`) || cleanCode.startsWith(`${key}-`)
  );
  if (matchKey && DMS_2015_RULES_MATRIX[matchKey]) {
    return DMS_2015_RULES_MATRIX[matchKey];
  }

  const normalized = normalizeDmsZoningCode(cleanCode, { defaultToSr1: false });
  if (Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, normalized)) {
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
      'boutique hotel',
      'lodge',
      'holiday let',
      'holiday letting',
      'holiday rental',
      'vacation rental',
      'self-catering',
      'self catering',
      'airbnb',
      'short-term rental',
      'short term rental',
      'str',
    ],
    statutoryUseName: 'Guest house',
  },
  {
    keywords: [
      'bed and breakfast',
      'b&b',
      'bnb',
      'airbnb',
      'short-term rental',
      'short term rental',
    ],
    statutoryUseName: 'Bed and breakfast establishment',
  },
  {
    keywords: [
      'hotel',
      'aparthotel',
      'serviced apartment',
      'serviced apartments',
      'transient accommodation',
      'transient lodging',
    ],
    statutoryUseName: 'Hotel',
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
