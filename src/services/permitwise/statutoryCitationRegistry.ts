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
 *   - 2027-01-01: Added verified City of Cape Town Filming By-Law, Events By-Law,
 *     Western Cape Noise Control Regulations, and SANParks Table Mountain National
 *     Park co-permit entries for the film & events location permit screener.
 *   - 2026-12-28: Created to centralize verified primary-source citations and
 *     remediate defective blocker and checklist statutory citations.
 * ============================================================
 */

import {
  getCurrentSchemeVersion,
  getStatutorySchemeVersion,
  type StatutorySchemeVersion,
} from './statutoryVersions';
import {
  DMS_SECONDARY_DWELLING_CITATION,
  DMS_SECONDARY_DWELLING_FULL_CITATION,
  MPBL_SECTION_137_ZONING_CERTIFICATE_REF,
  OFFICIAL_ZONING_CERTIFICATE_LABEL,
} from '../statutoryCitationConstants';

export type StatutoryCitationKey =
  | 'NHRA_SECTION_27'
  | 'NHRA_SECTION_34'
  | 'NEM_ICMA_COASTAL_HAZARD'
  | 'COASTAL_CPZ_100M_EIA'
  | 'COCT_STORMWATER_50YR_FLOOD'
  | 'COCT_STORMWATER_100YR_FLOOD'
  | 'ROAD_RESERVE_WIDENING'
  | 'SEWER_CAPACITY_MORATORIUM'
  | 'NEM_PAA_PROTECTED_AREA'
  | 'STEEP_SLOPE_GEOTECHNICAL'
  | 'DMRE_EPC_SANS_1544'
  | 'SANS_10400_XA_ENERGY_USAGE'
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
  | 'MPBL_SECTION_137_ZONING_CERTIFICATE'
  | 'DMS_SCHEDULE_3_SDP'
  | 'DMS_ITEM_21B_53_SECONDARY_DWELLING'
  | 'DMS_ITEM_137_PARKING'
  | 'SANS_10400_T_FIRE_SAFETY'
  | 'CHILDRENS_ACT_PARTIAL_CARE'
  | 'MSA_SECTION_118_RATES_CLEARANCE'
  | 'COCT_WATER_BYLAW_SECTION_14_COC'
  | 'OHS_ELECTRICAL_COC'
  | 'OHS_GAS_COC'
  | 'OHS_ELECTRIC_FENCE_COC'
  | 'WESTERN_CAPE_BEETLE_COC'
  | 'WCLA_SECTION_34_1_A_PUBLIC_INTEREST'
  | 'WCLA_SECTION_34_1_E_PROTECTED_GROUPS'
  | 'WCLA_SECTION_34_1_E_I_RESIDENTS'
  | 'WCLA_SECTION_34_1_E_II_AGED_CARE'
  | 'WCLA_SECTION_34_1_E_III_SCHOOLS'
  | 'WCLA_SECTION_34_1_E_IV_REHABILITATION'
  | 'WCLA_SECTION_34_1_E_V_WORSHIP'
  | 'WCLA_SECTION_36_1_B_ZONING'
  | 'WCLA_SECTION_59_1_TRADING_HOURS'
  | 'WCLA_REGULATIONS_2011'
  | 'COCT_FILMING_BYLAW_2005'
  | 'COCT_EVENTS_BYLAW_2009'
  | 'WC_NOISE_CONTROL_REGS_2013'
  | 'SANPARKS_TMNP_CO_PERMIT';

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
  COCT_STORMWATER_50YR_FLOOD: {
    key: 'COCT_STORMWATER_50YR_FLOOD',
    statuteName:
      'City of Cape Town Management of Urban Stormwater Impacts Policy (Policy 21142) & Stormwater Management By-Law',
    sectionRef: 'CoCT Stormwater Policy 21142 Section 4',
    fullCitation:
      'City of Cape Town Management of Urban Stormwater Impacts Policy (Policy 21142) Section 4 & Stormwater Management By-Law',
    noticePrefix: 'CoCT Stormwater Policy 21142',
    checklistLabel: '1:50 Year Municipal Stormwater Floodline Compliance',
    sourceRef:
      'City of Cape Town Management of Urban Stormwater Impacts Policy (Policy 21142) Section 4',
    verificationNote:
      'Primary source: City of Cape Town Management of Urban Stormwater Impacts Policy (Policy 21142) and Stormwater Management By-Law govern municipal 1:50 year planning control floodlines and freeboard restrictions.',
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
  SANS_10400_T_FIRE_SAFETY: {
    key: 'SANS_10400_T_FIRE_SAFETY',
    statuteName:
      'National Building Regulations and Building Standards Act 103 of 1977 (SANS 10400-T) & City of Cape Town Community Fire Safety By-law',
    sectionRef:
      'SANS 10400-T (Fire Protection) & CoCT Community Fire Safety By-law',
    fullCitation:
      'National Building Regulations and Building Standards Act 103 of 1977 (SANS 10400-T) & City of Cape Town Community Fire Safety By-law',
    noticePrefix: 'SANS 10400-T / CoCT Community Fire Safety By-law',
    checklistLabel: 'Fire Protection (SANS 10400-T) & Municipal Fire-Safety Clearance',
    sourceRef:
      'National Building Regulations and Building Standards Act 103 of 1977 (SANS 10400-T); City of Cape Town Community Fire Safety By-law',
    verificationNote:
      'Primary source: SANS 10400-T governs fire protection, escape routes, and occupancy safety for institutional, educational, and healthcare premises; the City of Cape Town Community Fire Safety By-law requires a municipal Fire Safety Clearance / Population Certificate.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  CHILDRENS_ACT_PARTIAL_CARE: {
    key: 'CHILDRENS_ACT_PARTIAL_CARE',
    statuteName:
      'Children\'s Act 38 of 2005 & City of Cape Town Environmental Health By-law',
    sectionRef:
      'Children\'s Act 38 of 2005 (Partial Care & ECD Norms) & City Health Clearance',
    fullCitation:
      'Children\'s Act 38 of 2005 (Partial Care & ECD Space Norms) & City of Cape Town Environmental Health Clearance',
    noticePrefix: 'Children\'s Act 38 of 2005 / City Health Clearance',
    checklistLabel: 'Children\'s Act Partial Care Space Norms & City Health Certificate',
    sourceRef:
      'Children\'s Act 38 of 2005 (Partial Care Norms: 1.5 m2 indoor & 2.0 m2 outdoor per child); City of Cape Town City Health Environmental Health Clearance',
    verificationNote:
      'Primary source: Children\'s Act 38 of 2005 requires partial care and ECD facilities to meet minimum indoor (1.5 m2/child) and outdoor (2.0 m2/child) norms and hold a City Health Environmental Health Certificate prior to provincial registration.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  DMRE_EPC_SANS_1544: {
    key: 'DMRE_EPC_SANS_1544',
    statuteName:
      'National Energy Act 34 of 2008 & DMRE Regulations for the Mandatory Display and Submission of Energy Performance Certificates for Buildings (GN 700 of 2020, as amended)',
    sectionRef:
      'National Energy Act 34 of 2008; DMRE EPC Regulations (GN 700 of 2020, as amended); SANS 1544',
    fullCitation:
      'National Energy Act 34 of 2008, DMRE Regulations for the Mandatory Display and Submission of Energy Performance Certificates for Buildings (GN 700 of 2020, as amended), and SANS 1544',
    noticePrefix: 'DMRE EPC Regulations (GN 700 of 2020) / SANS 1544',
    checklistLabel: 'Mandatory Energy Performance Certificate (EPC) Display & SANEDI Submission',
    sourceRef:
      'National Energy Act 34 of 2008; DMRE EPC Regulations (GN 700 of 2020, as amended); SANS 1544',
    verificationNote:
      'Primary source: DMRE Regulations for the Mandatory Display and Submission of Energy Performance Certificates for Buildings (GN 700 of 2020, as amended) under the National Energy Act 34 of 2008 require organs of state occupying buildings with net floor area over 1,000 m2 and private owners of A1, A2, A3, and G1 occupancy buildings over 2,000 m2 to display an Energy Performance Certificate issued by a SANAS-accredited inspection body under SANS 1544.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  SANS_10400_XA_ENERGY_USAGE: {
    key: 'SANS_10400_XA_ENERGY_USAGE',
    statuteName:
      'National Building Regulations and Building Standards Act 103 of 1977 (Part XA: Energy Usage in Buildings)',
    sectionRef:
      'National Building Regulations and Building Standards Act 103 of 1977, Part XA (SANS 10400-XA)',
    fullCitation:
      'National Building Regulations and Building Standards Act 103 of 1977, Part XA — Energy Usage in Buildings (SANS 10400-XA)',
    noticePrefix:
      'National Building Regulations Act 103 of 1977, Part XA (SANS 10400-XA)',
    checklistLabel: 'SANS 10400-XA Energy Usage & Renewable Water-Heating / Solar Compliance',
    sourceRef:
      'National Building Regulations and Building Standards Act 103 of 1977, Part XA (SANS 10400-XA)',
    verificationNote:
      'Primary source: Part XA of the National Building Regulations under the National Building Regulations and Building Standards Act 103 of 1977 (deemed-to-satisfy standard SANS 10400-XA) governs building energy usage, climatic zone 4 (Cape Town) reference energy performance, and minimum renewable / non-resistance energy offsets.',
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
  MPBL_SECTION_137_ZONING_CERTIFICATE: {
    key: 'MPBL_SECTION_137_ZONING_CERTIFICATE',
    statuteName: 'City of Cape Town Municipal Planning By-Law (2015)',
    sectionRef: MPBL_SECTION_137_ZONING_CERTIFICATE_REF,
    fullCitation: `City of Cape Town Municipal Planning By-Law (2015) ${MPBL_SECTION_137_ZONING_CERTIFICATE_REF}`,
    noticePrefix: MPBL_SECTION_137_ZONING_CERTIFICATE_REF,
    checklistLabel: OFFICIAL_ZONING_CERTIFICATE_LABEL,
    sourceRef: `CoCT MPBL 2015 ${MPBL_SECTION_137_ZONING_CERTIFICATE_REF}`,
    verificationNote:
      'Primary source: MPBL Section 137 governs official municipal zoning certificates issued by the City of Cape Town (not Section 13, which governs MSDF amendments).',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [137],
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
  DMS_ITEM_21B_53_SECONDARY_DWELLING: {
    key: 'DMS_ITEM_21B_53_SECONDARY_DWELLING',
    statuteName: 'City of Cape Town Municipal Planning By-Law Schedule 3 (DMS)',
    sectionRef: DMS_SECONDARY_DWELLING_CITATION,
    fullCitation: DMS_SECONDARY_DWELLING_FULL_CITATION,
    noticePrefix: DMS_SECONDARY_DWELLING_CITATION,
    checklistLabel: 'Secondary Dwelling Development Rules',
    sourceRef: DMS_SECONDARY_DWELLING_FULL_CITATION,
    verificationNote:
      'Primary source: DMS Schedule 3 Item 21(b) (additional use rights in SR1) and Item 53 (second dwelling development rules) govern secondary dwellings.',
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
      'Primary source: DMS Item 137 and Table 13 prescribe use-specific off-street parking ratios across Standard, PT1, and PT2 areas.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  MSA_SECTION_118_RATES_CLEARANCE: {
    key: 'MSA_SECTION_118_RATES_CLEARANCE',
    statuteName: 'Local Government: Municipal Systems Act (Act 32 of 2000)',
    sectionRef: 'Municipal Systems Act Section 118',
    fullCitation:
      'Local Government: Municipal Systems Act (Act 32 of 2000) Section 118',
    noticePrefix: 'Municipal Systems Act Section 118',
    checklistLabel: 'Municipal Rates Clearance Certificate',
    sourceRef:
      'Local Government: Municipal Systems Act (Act 32 of 2000) Section 118',
    verificationNote:
      'Primary source: Local Government: Municipal Systems Act (Act 32 of 2000) Section 118 prohibits the Registrar of Deeds from registering a property transfer unless a municipal rates clearance certificate certifies that all municipal service fees, surcharges, and property rates due during the two years preceding application have been paid in full, alongside municipal advance collection periods.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  COCT_WATER_BYLAW_SECTION_14_COC: {
    key: 'COCT_WATER_BYLAW_SECTION_14_COC',
    statuteName: 'City of Cape Town Water By-law (2010, as amended)',
    sectionRef: 'City of Cape Town Water By-law Section 14',
    fullCitation:
      'City of Cape Town Water By-law (2010, as amended) Section 14',
    noticePrefix: 'City of Cape Town Water By-law Section 14',
    checklistLabel: 'Water Installation Certificate of Compliance',
    sourceRef:
      'City of Cape Town Water By-law (2010, as amended) Section 14',
    verificationNote:
      'Primary source: City of Cape Town Water By-law Section 14 requires the seller to submit a Certificate of Compliance from an accredited plumber confirming that the water installation conforms to national building regulations, the meter registers, there are no leaks, and no stormwater enters the sewer before transfer of ownership.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  OHS_ELECTRICAL_COC: {
    key: 'OHS_ELECTRICAL_COC',
    statuteName:
      'Occupational Health and Safety Act (Act 85 of 1993), Electrical Installation Regulations (2009)',
    sectionRef: 'Electrical Installation Regulations Regulation 7',
    fullCitation:
      'Occupational Health and Safety Act (Act 85 of 1993), Electrical Installation Regulations (2009) Regulation 7',
    noticePrefix: 'OHS Act Electrical Installation Regulations Regulation 7',
    checklistLabel: 'Electrical Certificate of Compliance',
    sourceRef:
      'Occupational Health and Safety Act (Act 85 of 1993), Electrical Installation Regulations (2009) Regulation 7',
    verificationNote:
      'Primary source: Electrical Installation Regulations (GN R242 of 2009) Regulation 7 under the Occupational Health and Safety Act (Act 85 of 1993) requires a valid Electrical Certificate of Compliance issued by a registered person on change of ownership (not older than two years and covering any subsequent alterations).',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  OHS_GAS_COC: {
    key: 'OHS_GAS_COC',
    statuteName:
      'Occupational Health and Safety Act (Act 85 of 1993), Pressure Equipment Regulations (2009)',
    sectionRef: 'Pressure Equipment Regulations Regulation 17',
    fullCitation:
      'Occupational Health and Safety Act (Act 85 of 1993), Pressure Equipment Regulations (2009) Regulation 17',
    noticePrefix: 'OHS Act Pressure Equipment Regulations Regulation 17',
    checklistLabel: 'Gas Installation Certificate of Conformity',
    sourceRef:
      'Occupational Health and Safety Act (Act 85 of 1993), Pressure Equipment Regulations (2009) Regulation 17',
    verificationNote:
      'Primary source: Pressure Equipment Regulations (GN R734 of 2009) Regulation 17 under the Occupational Health and Safety Act (Act 85 of 1993) requires a Certificate of Conformity issued by an authorised gas practitioner registered with SAQCC Gas whenever a permanent gas installation is present on change of ownership.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  OHS_ELECTRIC_FENCE_COC: {
    key: 'OHS_ELECTRIC_FENCE_COC',
    statuteName:
      'Occupational Health and Safety Act (Act 85 of 1993), Electrical Machinery Regulations (2011)',
    sectionRef: 'Electrical Machinery Regulations Regulation 12',
    fullCitation:
      'Occupational Health and Safety Act (Act 85 of 1993), Electrical Machinery Regulations (2011) Regulation 12',
    noticePrefix: 'OHS Act Electrical Machinery Regulations Regulation 12',
    checklistLabel: 'Electric Fence System Certificate of Compliance',
    sourceRef:
      'Occupational Health and Safety Act (Act 85 of 1993), Electrical Machinery Regulations (2011) Regulation 12',
    verificationNote:
      'Primary source: Electrical Machinery Regulations (GN R250 of 2011) Regulation 12 under the Occupational Health and Safety Act (Act 85 of 1993) requires an Electric Fence System Certificate of Compliance issued by a registered installer whenever an electrified security fence is installed on the property at transfer.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WESTERN_CAPE_BEETLE_COC: {
    key: 'WESTERN_CAPE_BEETLE_COC',
    statuteName:
      'Western Cape Conveyancing Practice (Standard Offer to Purchase Wood-Destroying Organism Clause)',
    sectionRef: 'Western Cape Standard Sale Agreement Beetle Clause',
    fullCitation:
      'Western Cape Conveyancing Practice — Standard Offer to Purchase Wood-Destroying Organism Inspection Clause',
    noticePrefix: 'Western Cape Transfer Practice (Beetle Inspection Clause)',
    checklistLabel: 'Beetle (Wood-Destroying Organism) Clearance Certificate',
    sourceRef:
      'Western Cape Conveyancing Practice — Standard Offer to Purchase Wood-Destroying Organism Inspection Clause',
    verificationNote:
      'Practice source: Not mandated by national statute, but standard in Western Cape Offers to Purchase and commonly required by mortgage lenders for accessible structural timber inspection by a SAPCA-registered inspector prior to transfer.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WCLA_SECTION_34_1_A_PUBLIC_INTEREST: {
    key: 'WCLA_SECTION_34_1_A_PUBLIC_INTEREST',
    statuteName: 'Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10 of 2010)',
    sectionRef: 'WCLA Section 34(1)(a)',
    fullCitation: 'Western Cape Liquor Act 4 of 2008 Section 34(1)(a)',
    noticePrefix: 'WCLA Section 34(1)(a)',
    checklistLabel: 'Public-Interest Licence Adjudication',
    sourceRef: 'Western Cape Liquor Act 4 of 2008 Section 34(1)(a)',
    verificationNote:
      'Primary source: Western Cape Liquor Act 4 of 2008 Section 34(1)(a), as renumbered by Western Cape Liquor Amendment Act 10 of 2010 s.30, requires the Liquor Licensing Tribunal to be satisfied that granting a licence is in the public interest.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WCLA_SECTION_34_1_E_PROTECTED_GROUPS: {
    key: 'WCLA_SECTION_34_1_E_PROTECTED_GROUPS',
    statuteName: 'Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10 of 2010)',
    sectionRef: 'WCLA Section 34(1)(e)',
    fullCitation: 'Western Cape Liquor Act 4 of 2008 Section 34(1)(e)',
    noticePrefix: 'WCLA Section 34(1)(e)',
    checklistLabel: 'Sensitive Institutions & Residential Area Prejudice Assessment',
    sourceRef: 'Western Cape Liquor Act 4 of 2008 Section 34(1)(e)',
    verificationNote:
      'Primary source: Western Cape Liquor Act 4 of 2008 Section 34(1)(e), as renumbered by Act 10 of 2010 s.30, mandates assessment of prejudice to five protected groups: (i) residents of a residential area, (ii) aged or frail institutions, (iii) educational institutions for learners under 18, (iv) drug or alcohol dependency institutions, and (v) religious institutions.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WCLA_SECTION_34_1_E_I_RESIDENTS: {
    key: 'WCLA_SECTION_34_1_E_I_RESIDENTS',
    statuteName: 'Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10 of 2010)',
    sectionRef: 'WCLA Section 34(1)(e)(i)',
    fullCitation: 'WCLA Section 34(1)(e)(i) — Residents of a residential area',
    noticePrefix: 'WCLA Section 34(1)(e)(i)',
    checklistLabel: 'Residents of a Residential Area Impact',
    sourceRef: 'Western Cape Liquor Act 4 of 2008 Section 34(1)(e)(i)',
    verificationNote:
      'Primary source: WCLA Act 4 of 2008 Section 34(1)(e)(i) protects residents of a residential area from prejudice caused by licensed premises.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WCLA_SECTION_34_1_E_II_AGED_CARE: {
    key: 'WCLA_SECTION_34_1_E_II_AGED_CARE',
    statuteName: 'Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10 of 2010)',
    sectionRef: 'WCLA Section 34(1)(e)(ii)',
    fullCitation: 'WCLA Section 34(1)(e)(ii) — Institution for the aged or frail',
    noticePrefix: 'WCLA Section 34(1)(e)(ii)',
    checklistLabel: 'Aged or Frail Care Institution Proximity',
    sourceRef: 'Western Cape Liquor Act 4 of 2008 Section 34(1)(e)(ii)',
    verificationNote:
      'Primary source: WCLA Act 4 of 2008 Section 34(1)(e)(ii) protects residents of an institution for the aged or frail.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WCLA_SECTION_34_1_E_III_SCHOOLS: {
    key: 'WCLA_SECTION_34_1_E_III_SCHOOLS',
    statuteName: 'Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10 of 2010)',
    sectionRef: 'WCLA Section 34(1)(e)(iii)',
    fullCitation: 'WCLA Section 34(1)(e)(iii) — Educational institution for learners under 18',
    noticePrefix: 'WCLA Section 34(1)(e)(iii)',
    checklistLabel: 'Educational Institution (Under 18) Proximity',
    sourceRef: 'Western Cape Liquor Act 4 of 2008 Section 34(1)(e)(iii)',
    verificationNote:
      'Primary source: WCLA Act 4 of 2008 Section 34(1)(e)(iii) protects learners of an educational institution who are under the age of 18 years.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WCLA_SECTION_34_1_E_IV_REHABILITATION: {
    key: 'WCLA_SECTION_34_1_E_IV_REHABILITATION',
    statuteName: 'Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10 of 2010)',
    sectionRef: 'WCLA Section 34(1)(e)(iv)',
    fullCitation: 'WCLA Section 34(1)(e)(iv) — Institution for drug or alcohol dependencies',
    noticePrefix: 'WCLA Section 34(1)(e)(iv)',
    checklistLabel: 'Drug or Alcohol Dependency Institution Proximity',
    sourceRef: 'Western Cape Liquor Act 4 of 2008 Section 34(1)(e)(iv)',
    verificationNote:
      'Primary source: WCLA Act 4 of 2008 Section 34(1)(e)(iv) protects patients of an institution for drug or alcohol related dependencies.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WCLA_SECTION_34_1_E_V_WORSHIP: {
    key: 'WCLA_SECTION_34_1_E_V_WORSHIP',
    statuteName: 'Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10 of 2010)',
    sectionRef: 'WCLA Section 34(1)(e)(v)',
    fullCitation: 'WCLA Section 34(1)(e)(v) — Religious institution',
    noticePrefix: 'WCLA Section 34(1)(e)(v)',
    checklistLabel: 'Religious Institution Proximity',
    sourceRef: 'Western Cape Liquor Act 4 of 2008 Section 34(1)(e)(v)',
    verificationNote:
      'Primary source: WCLA Act 4 of 2008 Section 34(1)(e)(v) protects congregants of a religious institution located in the vicinity of the proposed licensed premises.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WCLA_SECTION_36_1_B_ZONING: {
    key: 'WCLA_SECTION_36_1_B_ZONING',
    statuteName: 'Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10 of 2010)',
    sectionRef: 'WCLA Section 36(1)(b)',
    fullCitation: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)',
    noticePrefix: 'WCLA Section 36(1)(b)',
    checklistLabel: 'Municipal Zoning Certificate or Planning Application Proof',
    sourceRef: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)',
    verificationNote:
      'Primary source: Western Cape Liquor Amendment Act 10 of 2010 s.31 consolidated municipal zoning certificates and pending land-use planning application proof under Section 36(1)(b).',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WCLA_SECTION_59_1_TRADING_HOURS: {
    key: 'WCLA_SECTION_59_1_TRADING_HOURS',
    statuteName: 'Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10 of 2010 and Act 3 of 2015)',
    sectionRef: 'WCLA Section 59(1)',
    fullCitation: 'Western Cape Liquor Act 4 of 2008 Section 59(1)',
    noticePrefix: 'WCLA Section 59(1)',
    checklistLabel: 'Municipal Trading Days & Hours By-law Mandate',
    sourceRef: 'Western Cape Liquor Act 4 of 2008 Section 59(1)',
    verificationNote:
      'Primary source: Western Cape Liquor Amendment Act 10 of 2010 s.43 left Section 59(1) as the municipal by-law trading-hours mandate; Sections 59(3)-(4A) as amended by Act 3 of 2015 s.20 apply only where a municipality has not enacted a trading-hours by-law.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WCLA_REGULATIONS_2011: {
    key: 'WCLA_REGULATIONS_2011',
    statuteName: 'Western Cape Liquor Regulations, 2011 (Provincial Gazette 6941)',
    sectionRef: 'Western Cape Liquor Regulations, 2011',
    fullCitation: 'Western Cape Liquor Regulations, 2011 (Provincial Gazette 6941)',
    noticePrefix: 'Western Cape Liquor Regulations, 2011',
    checklistLabel: 'Designated Liquor Officer (DLO) Reporting & Application Regulations',
    sourceRef: 'Western Cape Liquor Regulations, 2011 (Provincial Gazette 6941)',
    verificationNote:
      'Primary source: Western Cape Liquor Regulations, 2011 (Provincial Gazette 6941) prescribe DLO proximity reporting, notice forms, and application procedures under the Western Cape Liquor Act 4 of 2008.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  COCT_FILMING_BYLAW_2005: {
    key: 'COCT_FILMING_BYLAW_2005',
    statuteName: 'City of Cape Town Filming By-Law (Provincial Gazette 6277, 24 June 2005)',
    sectionRef: 'CoCT Filming By-Law (PG 6277 of 2005)',
    fullCitation:
      'City of Cape Town Filming By-Law (Provincial Gazette 6277, 24 June 2005, as amended)',
    noticePrefix: 'CoCT Filming By-Law (2005)',
    checklistLabel: 'City of Cape Town Film Permit Office Authorisation',
    sourceRef:
      'City of Cape Town Filming By-Law (Provincial Gazette 6277, 24 June 2005, as amended)',
    verificationNote:
      'Primary source: City of Cape Town Filming By-Law (Provincial Gazette 6277, 24 June 2005, as amended) governs municipal film permits, shoot scale tiers (micro, small, medium, large), public-space filming, parking reservations, and road-closure coordination via the City of Cape Town Film Permit Office.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  COCT_EVENTS_BYLAW_2009: {
    key: 'COCT_EVENTS_BYLAW_2009',
    statuteName: 'City of Cape Town Events By-Law (Provincial Gazette 6630, 22 May 2009)',
    sectionRef: 'CoCT Events By-Law (PG 6630 of 2009)',
    fullCitation:
      'City of Cape Town Events By-Law (Provincial Gazette 6630, 22 May 2009, as amended)',
    noticePrefix: 'CoCT Events By-Law (2009)',
    checklistLabel: 'City of Cape Town Events Permit Office Approval & Safety Plan',
    sourceRef:
      'City of Cape Town Events By-Law (Provincial Gazette 6630, 22 May 2009, as amended)',
    verificationNote:
      'Primary source: City of Cape Town Events By-Law (Provincial Gazette 6630, 22 May 2009, as amended) governs municipal event permits, attendance-based event classifications, Event Safety Plans, and statutory lead times submitted to the City of Cape Town Events Permit Office.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  WC_NOISE_CONTROL_REGS_2013: {
    key: 'WC_NOISE_CONTROL_REGS_2013',
    statuteName:
      'Western Cape Noise Control Regulations, 2013 (PN 200/2013 under Environment Conservation Act 73 of 1989)',
    sectionRef: 'Western Cape Noise Control Regulations, 2013 (PN 200/2013)',
    fullCitation:
      'Western Cape Noise Control Regulations, 2013 (Provincial Notice 200 of 2013, under Environment Conservation Act 73 of 1989)',
    noticePrefix: 'Western Cape Noise Control Regulations (PN 200/2013)',
    checklistLabel: 'Municipal Noise Exemption for Amplified Sound, Generators & Night Operations',
    sourceRef:
      'Western Cape Noise Control Regulations, 2013 (Provincial Notice 200 of 2013, under Environment Conservation Act 73 of 1989)',
    verificationNote:
      'Primary source: Western Cape Noise Control Regulations, 2013 (PN 200/2013, Provincial Gazette 7141) regulate disturbing and nuisance noise levels and require a municipal noise exemption from City Health for amplified sound, generators, or night-time filming and events.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
  },
  SANPARKS_TMNP_CO_PERMIT: {
    key: 'SANPARKS_TMNP_CO_PERMIT',
    statuteName:
      'National Environmental Management: Protected Areas Act (Act 57 of 2003) & SANParks Table Mountain National Park Filming/Events Rules',
    sectionRef: 'NEM:PAA (Act 57 of 2003) & SANParks TMNP Permit Rules',
    fullCitation:
      'National Environmental Management: Protected Areas Act (Act 57 of 2003) & SANParks Table Mountain National Park Filming and Events Co-Permit Rules',
    noticePrefix: 'SANParks TMNP Co-Permit (NEM:PAA Act 57 of 2003)',
    checklistLabel: 'SANParks Table Mountain National Park Commercial Filming / Events Co-Permit',
    sourceRef:
      'National Environmental Management: Protected Areas Act (Act 57 of 2003) & SANParks Table Mountain National Park Filming and Events Co-Permit Rules',
    verificationNote:
      'Primary source: Commercial filming, drone operations, and organized events inside or abutting Table Mountain National Park or gazetted biodiversity conservation areas require a separate SANParks co-permit under the National Environmental Management: Protected Areas Act (Act 57 of 2003) in addition to City of Cape Town authorisation.',
    schemeVersionId: ACTIVE_SCHEME_VERSION_ID,
    mpblSections: [],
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
