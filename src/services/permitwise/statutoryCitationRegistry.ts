/**
 * ============================================================
 * FILE: src/services/permitwise/statutoryCitationRegistry.ts
 * PURPOSE:
 *   Canonical, primary-source-verified statutory citation registry for
 *   PermitWise services (hard blockers, consent prerequisites, departures,
 *   opportunity scoring, and feasibility dossiers).
 *
 * RESPONSIBILITIES:
 *   - Provide a single typed source of truth for South African planning,
 *     heritage, environmental, coastal, water, stormwater, and road citations
 *   - Link each citation entry to the active statutory scheme version in
 *     `./statutoryVersions`
 *   - Expose typed lookup and formatting helpers so PermitWise services do
 *     not duplicate or drift raw statutory section strings
 *   - Supply the allowlisted MPBL section numbers verified by
 *     `scripts/qa/verify-statutory-citations.mjs`
 *
 * ARCHITECTURE ROLE:
 *   Shared statutory citation domain registry consumed by PermitWise services
 *   and statically validated by `npm run citations:statutory`.
 *
 * DEPENDENCIES:
 *   - ./statutoryVersions (StatutorySchemeVersion, getCurrentSchemeVersion, getStatutorySchemeVersion)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to centralize verified primary-source citations and
 *     remediate defective blocker and checklist statutory citations.
 * ============================================================
 */

import {
  getCurrentSchemeVersion,
  getStatutorySchemeVersion,
  type StatutorySchemeVersion,
} from './statutoryVersions';

export type StatutoryCitationKey =
  | 'NHRA_SECTION_27'
  | 'NHRA_SECTION_34'
  | 'NEM_ICMA_COASTAL_HAZARD'
  | 'COASTAL_CPZ_100M_EIA'
  | 'COCT_STORMWATER_100YR_FLOOD'
  | 'ROAD_RESERVE_WIDENING'
  | 'SEWER_CAPACITY_MORATORIUM'
  | 'NEM_PAA_PROTECTED_AREA'
  | 'STEEP_SLOPE_GEOTECHNICAL'
  | 'MPBL_SECTION_35_BASE_RIGHTS'
  | 'MPBL_SECTION_38_NON_CONFORMING_USE'
  | 'MPBL_SECTION_42_GENERAL'
  | 'MPBL_SECTION_42_A_REZONING'
  | 'MPBL_SECTION_42_B_DEPARTURE'
  | 'MPBL_SECTION_42_I_CONSENT_USE'
  | 'MPBL_SECTION_65_SERVICES'
  | 'MPBL_SECTIONS_65_66_INFRASTRUCTURE'
  | 'MPBL_SECTION_70_PRE_APP'
  | 'MPBL_TITLE_DEED_CONVEYANCER'
  | 'MPBL_SECTIONS_79_82_PUBLIC_PARTICIPATION'
  | 'MPBL_SECTION_99_ADJUDICATION'
  | 'MPBL_SECTION_99_2_CRITERIA'
  | 'MPBL_SECTION_99_3_DEPARTURE'
  | 'MPBL_SECTION_99_MSDF'
  | 'DMS_SCHEDULE_3_SDP'
  | 'DMS_ITEM_21_B_SR1_ADDITIONAL_USES'
  | 'DMS_ITEM_22_SR1_DEVELOPMENT_RULES'
  | 'DMS_ITEM_26_A_SR2_PRIMARY_USES'
  | 'DMS_ITEM_53_SECOND_DWELLING'
  | 'DMS_ITEM_54_THIRD_DWELLING'
  | 'DMS_ITEM_137_PARKING'
  | 'COCT_DC_POLICY';

export interface StatutoryCitationEntry {
  readonly key: StatutoryCitationKey;
  readonly statuteName: string;
  readonly sectionRef: string;
  readonly fullCitation: string;
  readonly noticePrefix: string;
  readonly checklistLabel: string;
  readonly sourceRef: string;
  readonly verificationNote: string;
  readonly schemeVersionId: string;
  /** Verified main-body MPBL section numbers (valid range: 1..142) referenced by this entry. */
  readonly mpblSections: readonly number[];
}

export interface ChecklistStatutoryCitation {
  citation: string;
  sourceRef: string;
  statutoryVersion: string;
  retrievedAt: string;
}

const ACTIVE_SCHEME_VERSION_ID = getCurrentSchemeVersion().versionId;

export const STATUTORY_CITATION_REGISTRY: Readonly<Record<StatutoryCitationKey, StatutoryCitationEntry>> = Object.freeze({
  NHRA_SECTION_27: {
    key: 'NHRA_SECTION_27',
    statuteName: 'National Heritage Resources Act (Act 25 of 1999)',
    sectionRef: 'NHRA §27',
    fullCitation: 'National Heritage Resources Act (Act 25 of 1999) NHRA §27',
    noticePrefix: 'NHRA §27',
    checklistLabel: 'National / Provincial Heritage Site Consent',
    sourceRef: 'National Heritage Resources Act (Act 25 of 1999) NHRA §27',
    verificationNote:
      'Primary source: NHRA Act 25 of 1999 Section 27 governs declared National and Provincial Heritage Sites (Grade 1 and Grade 2).',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  NHRA_SECTION_34: {
    key: 'NHRA_SECTION_34',
    statuteName: 'National Heritage Resources Act (Act 25 of 1999)',
    sectionRef: 'NHRA §34',
    fullCitation: 'National Heritage Resources Act (Act 25 of 1999) NHRA §34',
    noticePrefix: 'NHRA §34',
    checklistLabel: 'Heritage Structure 60-Year Permit',
    sourceRef: 'National Heritage Resources Act (Act 25 of 1999) NHRA §34',
    verificationNote:
      'Primary source: NHRA Act 25 of 1999 Section 34 requires a provincial heritage authority permit prior to altering or demolishing any structure older than 60 years.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  NEM_ICMA_COASTAL_HAZARD: {
    key: 'NEM_ICMA_COASTAL_HAZARD',
    statuteName: 'National Environmental Management: Integrated Coastal Management Act 24 of 2008 & CoCT Coastal By-Law',
    sectionRef: 'NEM:ICMA',
    fullCitation:
      'National Environmental Management: Integrated Coastal Management Act 24 of 2008 & CoCT Coastal By-Law',
    noticePrefix: 'NEM:ICMA',
    checklistLabel: 'Coastal Hazard Setback Compliance',
    sourceRef:
      'National Environmental Management: Integrated Coastal Management Act 24 of 2008 & CoCT Coastal By-Law',
    verificationNote:
      'Primary source: NEM:ICMA (Act 24 of 2008) coastal management lines and City of Cape Town Coastal By-Law restrict permanent development seaward of the coastal hazard setback line.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  COASTAL_CPZ_100M_EIA: {
    key: 'COASTAL_CPZ_100M_EIA',
    statuteName:
      'NEM:ICMA (Act 24 of 2008), NEMA (Act 107 of 1998) & 2014 EIA Regulations (GN R983)',
    sectionRef:
      'NEM:ICMA (Act 24 of 2008) Section 17; NEMA (Act 107 of 1998) Section 24(2); 2014 EIA Regulations (GN R983, Listing Notice 1, Activities 17, 18, and 19A)',
    fullCitation:
      'NEM:ICMA (Act 24 of 2008) Section 17; NEMA (Act 107 of 1998) Section 24(2); 2014 EIA Regulations (GN R983, Listing Notice 1, Activities 17, 18, and 19A)',
    noticePrefix:
      'NEM:ICMA Section 17 / NEMA Section 24(2) & 2014 EIA Regulations (GN R983, Listing Notice 1, Activities 17, 18, and 19A)',
    checklistLabel: '100m Coastal Protection Zone EIA / Basic Assessment',
    sourceRef:
      'NEM:ICMA (Act 24 of 2008) Section 17; NEMA (Act 107 of 1998) Section 24(2); 2014 EIA Regulations (GN R983, Listing Notice 1, Activities 17, 18, and 19A)',
    verificationNote:
      'Primary source: NEM:ICMA Section 17 defines the purpose of the Coastal Protection Zone, while 100m High-Water Mark EIA / Basic Assessment triggers arise under NEMA Section 24(2) and 2014 EIA Regulations (GN R983, Listing Notice 1, Activities 17, 18, and 19A).',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  COCT_STORMWATER_100YR_FLOOD: {
    key: 'COCT_STORMWATER_100YR_FLOOD',
    statuteName: 'City of Cape Town Stormwater Management By-Law (2020 Amendment)',
    sectionRef: 'CoCT Stormwater Management By-Law',
    fullCitation: 'City of Cape Town Stormwater Management By-Law (2020 Amendment)',
    noticePrefix: 'CoCT Stormwater By-Law',
    checklistLabel: '1:100 Year Stormwater Floodline Compliance',
    sourceRef: 'City of Cape Town Stormwater Management By-Law (2020 Amendment)',
    verificationNote:
      'Primary source: City of Cape Town Stormwater Management By-Law (2020 Amendment) governs development restrictions within the 1:100 year flood hazard corridor.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  ROAD_RESERVE_WIDENING: {
    key: 'ROAD_RESERVE_WIDENING',
    statuteName:
      'Constitution of the Republic of South Africa, 1996; Roads Ordinance 19 of 1976; CoCT MPBL 2015',
    sectionRef:
      'Constitution Section 25(2)-(3); Roads Ordinance 19 of 1976; MPBL Sections 49, 50, and 66',
    fullCitation:
      'Constitution Section 25(2)-(3), Roads Ordinance 19 of 1976, and MPBL Sections 49, 50, and 66',
    noticePrefix:
      'Constitution Section 25(2)-(3) / Roads Ordinance 19 of 1976 / MPBL Sections 49, 50, and 66',
    checklistLabel: 'Road Reserve Widening & Proportional Cession Review',
    sourceRef:
      'Constitution Section 25(2)-(3); Roads Ordinance 19 of 1976; MPBL Sections 49, 50, and 66',
    verificationNote:
      'Primary source: Compulsory acquisition for road widening requires just and equitable compensation under Constitution Section 25(2)-(3) and Roads Ordinance 19 of 1976; cession without compensation applies only as a proportional development condition under MPBL Sections 49, 50, and 66.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [49, 50, 66],
  },
  SEWER_CAPACITY_MORATORIUM: {
    key: 'SEWER_CAPACITY_MORATORIUM',
    statuteName: 'City of Cape Town Water By-Law & City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'MPBL Section 66, MPBL Section 99(2)(g), and City of Cape Town Water By-Law',
    fullCitation:
      'City of Cape Town Water By-Law; MPBL Section 66 & MPBL Section 99(2)(g)',
    noticePrefix: 'CoCT Water By-Law / MPBL Section 66 & Section 99(2)(g)',
    checklistLabel: 'Wastewater & Bulk Engineering Services Capacity Clearance',
    sourceRef: 'City of Cape Town Water By-Law; MPBL Section 66 & MPBL Section 99(2)(g)',
    verificationNote:
      'Primary source: Engineering service capacity conditions and adjudication criteria fall under MPBL Section 66 and Section 99(2)(g) alongside the City of Cape Town Water By-Law.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [66, 99],
  },
  NEM_PAA_PROTECTED_AREA: {
    key: 'NEM_PAA_PROTECTED_AREA',
    statuteName: 'National Environmental Management: Protected Areas Act 57 of 2003',
    sectionRef: 'NEM:PAA',
    fullCitation: 'National Environmental Management: Protected Areas Act 57 of 2003',
    noticePrefix: 'NEM:PAA',
    checklistLabel: 'Protected Area Statutory Prohibition',
    sourceRef: 'National Environmental Management: Protected Areas Act 57 of 2003',
    verificationNote:
      'Primary source: National Environmental Management: Protected Areas Act 57 of 2003 restricts urban development inside gazetted protected areas and mountain catchments.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  STEEP_SLOPE_GEOTECHNICAL: {
    key: 'STEEP_SLOPE_GEOTECHNICAL',
    statuteName:
      'CoCT MPBL Schedule 3 (Development Management Scheme) & National Building Regulations and Building Standards Act 103 of 1977',
    sectionRef:
      'CoCT MPBL Schedule 3 (DMS) Item 126 & National Building Regulations and Building Standards Act 103 of 1977 (SANS 10400-H)',
    fullCitation:
      'CoCT MPBL Schedule 3 (DMS) Item 126 & National Building Regulations and Building Standards Act 103 of 1977 (SANS 10400-H)',
    noticePrefix:
      'CoCT MPBL Schedule 3 (DMS) Item 126 / National Building Regulations and Building Standards Act 103 of 1977 (SANS 10400-H)',
    checklistLabel: 'Steep Slope Earthworks & Geotechnical Engineering Investigation',
    sourceRef:
      'CoCT MPBL Schedule 3 (DMS) Item 126; National Building Regulations and Building Standards Act 103 of 1977 (SANS 10400-H)',
    verificationNote:
      'Primary source: DMS Item 126 regulates earth banks, retaining structures, and slope modifications; foundation geotechnical engineering falls under the National Building Regulations and Building Standards Act 103 of 1977 (SANS 10400-H). Main MPBL has 142 sections.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  MPBL_SECTION_35_BASE_RIGHTS: {
    key: 'MPBL_SECTION_35_BASE_RIGHTS',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'MPBL §35',
    fullCitation: 'City of Cape Town Municipal Planning By-Law (2015) MPBL §35',
    noticePrefix: 'MPBL §35',
    checklistLabel: 'Development Management Scheme Zoning Rights',
    sourceRef: 'CoCT MPBL 2015 s35',
    verificationNote:
      'Primary source: MPBL Section 35 gives legal force to the Development Management Scheme (Schedule 3) zoning rights.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [35],
  },
  MPBL_SECTION_38_NON_CONFORMING_USE: {
    key: 'MPBL_SECTION_38_NON_CONFORMING_USE',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'MPBL Section 38',
    fullCitation: 'City of Cape Town Municipal Planning By-Law (2015) Section 38',
    noticePrefix: 'MPBL Section 38',
    checklistLabel: 'Non-Conforming Use Protections',
    sourceRef: 'CoCT MPBL 2015 Section 38',
    verificationNote:
      'Primary source: MPBL Section 38 governs existing lawful non-conforming uses (not title deed / conveyancer compliance, which falls under MPBL Sections 42(g)-(h), 47-48, and 71(1)(d)-(e)).',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [38],
  },
  MPBL_SECTION_42_GENERAL: {
    key: 'MPBL_SECTION_42_GENERAL',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'CoCT MPBL 2015 s42',
    fullCitation: 'CoCT MPBL 2015 s42',
    noticePrefix: 'MPBL Section 42',
    checklistLabel: 'Land Use Application Categories',
    sourceRef: 'CoCT MPBL 2015 s42',
    verificationNote:
      'Primary source: MPBL Section 42 enumerates land use application types submitted to the City of Cape Town.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [42],
  },
  MPBL_SECTION_42_A_REZONING: {
    key: 'MPBL_SECTION_42_A_REZONING',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'CoCT MPBL 2015 s42(a)',
    fullCitation: 'City of Cape Town Municipal Planning By-Law MPBL Section 42(a)',
    noticePrefix: 'MPBL Section 42(a)',
    checklistLabel: 'Section 42(a) Rezoning Application',
    sourceRef: 'CoCT MPBL 2015 s42(a)',
    verificationNote:
      'Primary source: MPBL Section 42(a) governs rezoning of land.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [42],
  },
  MPBL_SECTION_42_B_DEPARTURE: {
    key: 'MPBL_SECTION_42_B_DEPARTURE',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'CoCT MPBL 2015 s42(b)',
    fullCitation: 'City of Cape Town Municipal Planning By-Law MPBL §42(b)',
    noticePrefix: 'MPBL Section 42(b)',
    checklistLabel: 'Section 42(b) Permanent Departure Application',
    sourceRef: 'CoCT MPBL 2015 s42(b)',
    verificationNote:
      'Primary source: MPBL Section 42(b) governs permanent departures from development management scheme parameters.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [42],
  },
  MPBL_SECTION_42_I_CONSENT_USE: {
    key: 'MPBL_SECTION_42_I_CONSENT_USE',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'CoCT MPBL 2015 s42(i)',
    fullCitation: 'City of Cape Town Municipal Planning By-Law MPBL Section 42(i)',
    noticePrefix: 'MPBL Section 42(i)',
    checklistLabel: 'Section 42(i) Consent Use Application',
    sourceRef: 'CoCT MPBL 2015 s42(i)',
    verificationNote:
      'Primary source: MPBL Section 42(i) governs consent, approval, or permission required in terms of the development management scheme.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [42],
  },
  MPBL_SECTION_65_SERVICES: {
    key: 'MPBL_SECTION_65_SERVICES',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'CoCT MPBL 2015 s65',
    fullCitation: 'CoCT MPBL 2015 s65',
    noticePrefix: 'MPBL Section 65',
    checklistLabel: 'Engineering Services Clearance',
    sourceRef: 'CoCT MPBL 2015 s65',
    verificationNote:
      'Primary source: MPBL Section 65 governs internal and external engineering services obligations.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [65],
  },
  MPBL_SECTIONS_65_66_INFRASTRUCTURE: {
    key: 'MPBL_SECTIONS_65_66_INFRASTRUCTURE',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'CoCT MPBL 2015 s65-66',
    fullCitation: 'CoCT MPBL 2015 s65-66',
    noticePrefix: 'MPBL Sections 65-66',
    checklistLabel: 'Civil Infrastructure Services',
    sourceRef: 'CoCT MPBL 2015 s65-66',
    verificationNote:
      'Primary source: MPBL Sections 65 and 66 govern engineering services and development charges / service capacity.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [65, 66],
  },
  MPBL_SECTION_70_PRE_APP: {
    key: 'MPBL_SECTION_70_PRE_APP',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'MPBL Section 70',
    fullCitation: 'City of Cape Town Municipal Planning By-Law (2015) Section 70',
    noticePrefix: 'MPBL Section 70',
    checklistLabel: 'Pre-Application Consultation',
    sourceRef: 'CoCT MPBL 2015 Section 70',
    verificationNote:
      'Primary source: MPBL Section 70 governs formal pre-application consultation with the City of Cape Town.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [70],
  },
  MPBL_TITLE_DEED_CONVEYANCER: {
    key: 'MPBL_TITLE_DEED_CONVEYANCER',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'MPBL Sections 42(g)-(h), 47-48, and 71(1)(d)-(e)',
    fullCitation: 'CoCT MPBL 2015 Sections 42(g)-(h), 47-48, and 71(1)(d)-(e)',
    noticePrefix: 'MPBL Sections 42(g)-(h), 47-48, and 71(1)(d)-(e)',
    checklistLabel: 'Title Deed & Conveyancer Certificate Compliance',
    sourceRef: 'CoCT MPBL 2015 Sections 42(g)-(h), 47-48, and 71(1)(d)-(e)',
    verificationNote:
      'Primary source: MPBL Sections 42(g)-(h) and 47-48 govern restrictive title deed conditions and their removal/amendment; Section 71(1)(d)-(e) requires title deed and conveyancer certificate submission with land use applications.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [42, 47, 48, 71],
  },
  MPBL_SECTIONS_79_82_PUBLIC_PARTICIPATION: {
    key: 'MPBL_SECTIONS_79_82_PUBLIC_PARTICIPATION',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'CoCT MPBL 2015 s79-82',
    fullCitation: 'CoCT MPBL 2015 s79-82',
    noticePrefix: 'MPBL Sections 79-82',
    checklistLabel: 'Public Participation Protocol',
    sourceRef: 'CoCT MPBL 2015 s79-82',
    verificationNote:
      'Primary source: MPBL Sections 79 to 82 govern public notice, registered mail, site notices, and media advertisements.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [79, 80, 81, 82],
  },
  MPBL_SECTION_99_ADJUDICATION: {
    key: 'MPBL_SECTION_99_ADJUDICATION',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'CoCT MPBL 2015 s99',
    fullCitation: 'CoCT MPBL 2015 s99',
    noticePrefix: 'MPBL Section 99',
    checklistLabel: 'MPBL Section 99 Adjudication Criteria',
    sourceRef: 'CoCT MPBL 2015 s99',
    verificationNote:
      'Primary source: MPBL Section 99 sets out criteria for deciding land use applications.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [99],
  },
  MPBL_SECTION_99_2_CRITERIA: {
    key: 'MPBL_SECTION_99_2_CRITERIA',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'CoCT MPBL 2015 s99(2)',
    fullCitation: 'CoCT MPBL 2015 s99(2)',
    noticePrefix: 'MPBL Section 99(2)',
    checklistLabel: 'MPBL Section 99(2) Assessment Criteria',
    sourceRef: 'CoCT MPBL 2015 s99(2)',
    verificationNote:
      'Primary source: MPBL Section 99(2) specifies mandatory considerations including traffic, services, and impact mitigation.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [99],
  },
  MPBL_SECTION_99_3_DEPARTURE: {
    key: 'MPBL_SECTION_99_3_DEPARTURE',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: 'CoCT MPBL 2015 s99(3)',
    fullCitation: 'CoCT MPBL 2015 s99(3)',
    noticePrefix: 'MPBL Section 99(3)',
    checklistLabel: 'Departure Assessment Criteria',
    sourceRef: 'CoCT MPBL 2015 s99(3)',
    verificationNote:
      'Primary source: MPBL Section 99(3) specifies desirability criteria for assessing departures and land use applications.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [99],
  },
  MPBL_SECTION_99_MSDF: {
    key: 'MPBL_SECTION_99_MSDF',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015) & MSDF 2023',
    sectionRef: 'CoCT MPBL 2015 s99 / MSDF 2023',
    fullCitation: 'CoCT MPBL 2015 s99 / MSDF 2023',
    noticePrefix: 'MPBL Section 99 / MSDF 2023',
    checklistLabel: 'Planning Policy Alignment',
    sourceRef: 'CoCT MPBL 2015 s99 / MSDF 2023',
    verificationNote:
      'Primary source: MPBL Section 99 requires consistency with the Municipal Spatial Development Framework (MSDF 2023).',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [99],
  },
  DMS_SCHEDULE_3_SDP: {
    key: 'DMS_SCHEDULE_3_SDP',
    statuteName: 'City of Cape Town Municipal Planning By-Law Schedule 3 (DMS)',
    sectionRef: 'CoCT MPBL Schedule 3 Condition Clause',
    fullCitation: 'CoCT MPBL Schedule 3 Condition Clause',
    noticePrefix: 'CoCT MPBL Schedule 3 (DMS)',
    checklistLabel: 'Site Development Plan Submission',
    sourceRef: 'CoCT MPBL Schedule 3 Condition Clause',
    verificationNote:
      'Primary source: Development Management Scheme (Schedule 3 to MPBL) Site Development Plan provisions.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  DMS_ITEM_21_B_SR1_ADDITIONAL_USES: {
    key: 'DMS_ITEM_21_B_SR1_ADDITIONAL_USES',
    statuteName: 'City of Cape Town Municipal Planning By-Law Schedule 3 (DMS)',
    sectionRef: 'CoCT DMS Item 21(b)',
    fullCitation: 'City of Cape Town Development Management Scheme (DMS 2015) Item 21(b)',
    noticePrefix: 'CoCT DMS Item 21(b)',
    checklistLabel: 'SR1 Additional Use Rights (Second & Third Dwelling)',
    sourceRef: 'CoCT DMS Item 21(b)',
    verificationNote:
      'Primary source: CoCT DMS Item 21(b) grants second dwelling and third dwelling as additional use rights in Single Residential 1 (SR1).',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  DMS_ITEM_22_SR1_DEVELOPMENT_RULES: {
    key: 'DMS_ITEM_22_SR1_DEVELOPMENT_RULES',
    statuteName: 'City of Cape Town Municipal Planning By-Law Schedule 3 (DMS)',
    sectionRef: 'CoCT DMS Item 22',
    fullCitation: 'City of Cape Town Development Management Scheme (DMS 2015) Item 22',
    noticePrefix: 'CoCT DMS Item 22',
    checklistLabel: 'SR1 Floor Space, Height & Building Line Rules',
    sourceRef: 'CoCT DMS Item 22',
    verificationNote:
      'Primary source: CoCT DMS Item 22 prescribes SR1 floor factor / maximum floor space, height limits, and building lines with no statutory site-coverage percentage cap.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  DMS_ITEM_26_A_SR2_PRIMARY_USES: {
    key: 'DMS_ITEM_26_A_SR2_PRIMARY_USES',
    statuteName: 'City of Cape Town Municipal Planning By-Law Schedule 3 (DMS)',
    sectionRef: 'CoCT DMS Item 26(a)',
    fullCitation: 'City of Cape Town Development Management Scheme (DMS 2015) Item 26(a)',
    noticePrefix: 'CoCT DMS Item 26(a)',
    checklistLabel: 'SR2 Primary Use Rights (Second Dwelling)',
    sourceRef: 'CoCT DMS Item 26(a)',
    verificationNote:
      'Primary source: CoCT DMS Item 26(a) grants second dwelling as a primary right in Single Residential 2 (SR2).',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  DMS_ITEM_53_SECOND_DWELLING: {
    key: 'DMS_ITEM_53_SECOND_DWELLING',
    statuteName: 'City of Cape Town Municipal Planning By-Law Schedule 3 (DMS)',
    sectionRef: 'CoCT DMS Item 53',
    fullCitation: 'City of Cape Town Development Management Scheme (DMS 2015, as amended 2019) Item 53',
    noticePrefix: 'CoCT DMS Item 53',
    checklistLabel: 'Second Dwelling Development Rules (Item 53)',
    sourceRef: 'CoCT DMS Item 53',
    verificationNote:
      'Primary source: CoCT DMS Item 53(a) limits second dwelling floor space so it does not exceed the main dwelling house; Item 53(b) limits a free-standing second dwelling to 6.0m to top of roof.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  DMS_ITEM_54_THIRD_DWELLING: {
    key: 'DMS_ITEM_54_THIRD_DWELLING',
    statuteName: 'City of Cape Town Municipal Planning By-Law Schedule 3 (DMS)',
    sectionRef: 'CoCT DMS Item 54',
    fullCitation: 'City of Cape Town Development Management Scheme (DMS 2015, 2019 Amendment) Item 54',
    noticePrefix: 'CoCT DMS Item 54',
    checklistLabel: 'Third Dwelling Development Rules (Item 54)',
    sourceRef: 'CoCT DMS Item 54',
    verificationNote:
      'Primary source: CoCT DMS Item 54 (2019 MPBL Amendment) governs third dwelling floor space, height, services, and parking requirements.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  DMS_ITEM_137_PARKING: {
    key: 'DMS_ITEM_137_PARKING',
    statuteName: 'City of Cape Town Municipal Planning By-Law Schedule 3 (DMS)',
    sectionRef: 'MPBL item 137 / DMS Table 13',
    fullCitation: 'CoCT MPBL Schedule 3 (DMS) Item 137 / Table 13',
    noticePrefix: 'MPBL item 137 / DMS Table 13',
    checklistLabel: 'Off-Street Parking Requirements',
    sourceRef: 'CoCT MPBL Schedule 3 (DMS) Item 137 / Table 13',
    verificationNote:
      'Primary source: DMS Item 137 and Table 13 prescribe use-specific off-street parking ratios across Standard, PT1, and PT2 areas (including 2 bays for SR1 >350m² main dwelling + 1 bay for second dwelling in Standard areas).',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  COCT_DC_POLICY: {
    key: 'COCT_DC_POLICY',
    statuteName: 'City of Cape Town Development Charges Policy for Engineering Services',
    sectionRef: 'CoCT Development Charges Policy',
    fullCitation: 'City of Cape Town Development Charges Policy for Engineering Services (MPBL Section 66)',
    noticePrefix: 'CoCT Development Charges Policy',
    checklistLabel: 'Development Charges Policy & SSRU Exemption Advisory',
    sourceRef: 'CoCT Development Charges Policy',
    verificationNote:
      'Primary source: Municipal bulk engineering Development Charges and Small-Scale Rental Unit (SSRU) exemptions are governed by the City of Cape Town Development Charges Policy (implemented under MPBL Section 66), not DMS Item 139.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [66],
  },
});

/**
 * Retrieve a canonical, primary-source-verified statutory citation entry by typed key.
 */
export function getStatutoryCitation(key: StatutoryCitationKey): StatutoryCitationEntry {
  return STATUTORY_CITATION_REGISTRY[key];
}

/**
 * Resolve the linked StatutorySchemeVersion metadata for a citation entry.
 */
export function getCitationSchemeVersion(key: StatutoryCitationKey): StatutorySchemeVersion {
  const entry = STATUTORY_CITATION_REGISTRY[key];
  return getStatutorySchemeVersion(entry.schemeVersionId) ?? getCurrentSchemeVersion();
}

/**
 * Format a statutory notice string prefixed with the verified entry's noticePrefix.
 */
export function formatStatutoryNotice(key: StatutoryCitationKey, detail: string): string {
  const entry = STATUTORY_CITATION_REGISTRY[key];
  return `${entry.noticePrefix}: ${detail}`;
}

/**
 * Build a ChecklistStatutoryCitation payload from a verified registry key.
 */
export function buildChecklistCitation(
  key: StatutoryCitationKey,
  statutoryVersion: string,
  labelOverride?: string
): ChecklistStatutoryCitation {
  const entry = STATUTORY_CITATION_REGISTRY[key];
  return {
    citation: labelOverride ?? entry.checklistLabel,
    sourceRef: entry.sourceRef,
    statutoryVersion,
    retrievedAt: new Date().toISOString(),
  };
}

/**
 * List all registered statutory citation entries.
 */
export function listStatutoryCitations(): StatutoryCitationEntry[] {
  return Object.values(STATUTORY_CITATION_REGISTRY);
}

/**
 * Return the set of all allowlisted main-body MPBL section numbers (1..142) registered
 * in STATUTORY_CITATION_REGISTRY.
 */
export function getAllowedMpblSections(): ReadonlySet<number> {
  const allowed = new Set<number>();
  for (const entry of Object.values(STATUTORY_CITATION_REGISTRY)) {
    for (const sec of entry.mpblSections) {
      allowed.add(sec);
    }
  }
  return allowed;
}
