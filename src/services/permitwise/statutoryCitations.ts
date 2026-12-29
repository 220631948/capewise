/**
 * ============================================================
 * FILE: src/services/permitwise/statutoryCitations.ts
 * PURPOSE:
 *   Canonical, pure-TypeScript statutory citation registry for City of
 *   Cape Town Municipal Planning By-Law (MPBL 2015), Development
 *   Management Scheme (DMS 2015 Schedule 3), and SPLUMA references.
 *
 * RESPONSIBILITIES:
 *   - Provide a single typed source of truth for all MPBL, DMS, and SPLUMA citations
 *   - Eliminate hardcoded or drift-prone statutory references across PermitWise
 *     and site-assembly services
 *   - Remain pure TypeScript with zero Node-only dependencies so both server
 *     routes and browser bundles consume identical legal references
 *
 * ARCHITECTURE ROLE:
 *   Shared statutory citation registry consumed by DmsScheduleRepository,
 *   dms2015RulesMatrix, ConsolidationYieldService, DepartureDeltaService,
 *   siteAssemblyService, and zoningLookup.
 *
 * KEY ELEMENTS:
 *   - StatutoryCitationKey (union type)
 *   - CanonicalStatutoryCitation (interface)
 *   - STATUTORY_CITATIONS (frozen canonical lookup map)
 *   - getStatutoryCitation()
 *
 * DEPENDENCIES:
 *   - Pure TypeScript, zero external packages
 * ============================================================
 */

export type StatutoryCitationKey =
  | 'DEVELOPMENT_CHARGES'
  | 'SPLUMA_SECTION_49'
  | 'MPBL_SECTION_66'
  | 'MPBL_SECTION_37'
  | 'MPBL_SECTION_42_A'
  | 'MPBL_SECTION_42_B'
  | 'MPBL_SECTION_42_F'
  | 'MPBL_SECTION_42_I'
  | 'DMS_ITEM_21_A'
  | 'DMS_ITEM_21_B'
  | 'DMS_ITEM_21_C'
  | 'DMS_ITEM_22';

export interface CanonicalStatutoryCitation {
  readonly key: StatutoryCitationKey;
  readonly code: string;
  readonly shortRef: string;
  readonly fullRef: string;
  readonly dmsItemRef?: string;
  readonly statute: string;
  readonly subject: string;
}

export const STATUTORY_CITATIONS: Readonly<Record<StatutoryCitationKey, CanonicalStatutoryCitation>> = Object.freeze({
  SPLUMA_SECTION_49: Object.freeze({
    key: 'SPLUMA_SECTION_49',
    code: 'SPLUMA-s49',
    shortRef: 'SPLUMA Section 49',
    fullRef: 'Spatial Planning and Land Use Management Act 16 of 2013 (SPLUMA) Section 49',
    statute: 'SPLUMA (Act 16 of 2013)',
    subject: 'Provision of engineering services and external development contributions',
  }),
  MPBL_SECTION_66: Object.freeze({
    key: 'MPBL_SECTION_66',
    code: 'MPBL-s66',
    shortRef: 'CoCT MPBL Section 66',
    fullRef: 'City of Cape Town Municipal Planning By-Law Section 66',
    statute: 'City of Cape Town Municipal Planning By-Law (2015)',
    subject: 'Conditions of approval relating to Development Charges and engineering services',
  }),
  DEVELOPMENT_CHARGES: Object.freeze({
    key: 'DEVELOPMENT_CHARGES',
    code: 'DC-SPLUMA-s49-MPBL-s66',
    shortRef: 'SPLUMA Section 49 & CoCT MPBL Section 66',
    fullRef: 'SPLUMA Section 49, CoCT MPBL Section 66 & CoCT Development Charges Policy',
    statute: 'SPLUMA (Act 16 of 2013) & City of Cape Town Municipal Planning By-Law (2015)',
    subject: 'Development Charges for external municipal engineering services',
  }),
  MPBL_SECTION_37: Object.freeze({
    key: 'MPBL_SECTION_37',
    code: 'MPBL-s37',
    shortRef: 'CoCT MPBL Section 37',
    fullRef: 'City of Cape Town Municipal Planning By-Law Section 37',
    statute: 'City of Cape Town Municipal Planning By-Law (2015)',
    subject: 'Non-conforming uses and preservation of existing lawful rights',
  }),
  MPBL_SECTION_42_A: Object.freeze({
    key: 'MPBL_SECTION_42_A',
    code: 'MPBL-s42(a)',
    shortRef: 'CoCT MPBL Section 42(a)',
    fullRef: 'City of Cape Town Municipal Planning By-Law Section 42(a)',
    statute: 'City of Cape Town Municipal Planning By-Law (2015)',
    subject: 'Rezoning of land',
  }),
  MPBL_SECTION_42_B: Object.freeze({
    key: 'MPBL_SECTION_42_B',
    code: 'MPBL-s42(b)',
    shortRef: 'CoCT MPBL Section 42(b)',
    fullRef: 'City of Cape Town Municipal Planning By-Law Section 42(b)',
    statute: 'City of Cape Town Municipal Planning By-Law (2015)',
    subject: 'Permanent departure from development rules',
  }),
  MPBL_SECTION_42_F: Object.freeze({
    key: 'MPBL_SECTION_42_F',
    code: 'MPBL-s42(f)',
    shortRef: 'CoCT MPBL Section 42(f)',
    fullRef: 'City of Cape Town Municipal Planning By-Law Section 42(f)',
    statute: 'City of Cape Town Municipal Planning By-Law (2015)',
    subject: 'Consolidation of land units',
  }),
  MPBL_SECTION_42_I: Object.freeze({
    key: 'MPBL_SECTION_42_I',
    code: 'MPBL-s42(i)',
    shortRef: 'CoCT MPBL Section 42(i)',
    fullRef: 'City of Cape Town Municipal Planning By-Law Section 42(i)',
    statute: 'City of Cape Town Municipal Planning By-Law (2015)',
    subject: 'Consent use in terms of the Development Management Scheme',
  }),
  DMS_ITEM_21_A: Object.freeze({
    key: 'DMS_ITEM_21_A',
    code: 'DMS-Item-21(a)',
    shortRef: 'CoCT DMS Item 21(a)',
    fullRef: 'CoCT MPBL Schedule 3 (DMS 2015) Item 21(a)',
    dmsItemRef: 'CoCT MPBL Item 21(a)',
    statute: 'CoCT Development Management Scheme (Schedule 3 to MPBL 2015)',
    subject: 'SR1 primary use rights (dwelling house, private road, home occupation, open space)',
  }),
  DMS_ITEM_21_B: Object.freeze({
    key: 'DMS_ITEM_21_B',
    code: 'DMS-Item-21(b)',
    shortRef: 'CoCT DMS Item 21(b)',
    fullRef: 'CoCT MPBL Schedule 3 (DMS 2015) Item 21(b)',
    dmsItemRef: 'CoCT MPBL Item 21(b)',
    statute: 'CoCT Development Management Scheme (Schedule 3 to MPBL 2015)',
    subject: 'SR1 additional use rights including second and third dwellings',
  }),
  DMS_ITEM_21_C: Object.freeze({
    key: 'DMS_ITEM_21_C',
    code: 'DMS-Item-21(c)',
    shortRef: 'CoCT DMS Item 21(c)',
    fullRef: 'CoCT MPBL Schedule 3 (DMS 2015) Item 21(c)',
    dmsItemRef: 'CoCT MPBL Item 21(c)',
    statute: 'CoCT Development Management Scheme (Schedule 3 to MPBL 2015)',
    subject: 'SR1 consent uses',
  }),
  DMS_ITEM_22: Object.freeze({
    key: 'DMS_ITEM_22',
    code: 'DMS-Item-22',
    shortRef: 'CoCT DMS Item 22',
    fullRef: 'CoCT MPBL Schedule 3 (DMS 2015) Item 22',
    dmsItemRef: 'CoCT MPBL Item 22',
    statute: 'CoCT Development Management Scheme (Schedule 3 to MPBL 2015)',
    subject: 'SR1 development rules: area-banded floor factor, floor space, height, building lines, and unbounded coverage',
  }),
});

export function getStatutoryCitation(key: StatutoryCitationKey): CanonicalStatutoryCitation {
  return STATUTORY_CITATIONS[key];
}
