/**
 * ============================================================
 * FILE: src/services/permitwise/consentPrerequisiteChecklist.ts
 * PURPOSE:
 *   Curated statutory submission checklists for municipal land use
 *   applications under City of Cape Town Municipal Planning By-Law (MPBL 2015).
 *   Serves verified checklist requirements for Consent Use (s42(i)),
 *   Rezoning (s42(a)), Regulation Departures (s42(b)), Subdivision (s42(d)),
 *   and Restrictive Title-Deed Condition Removal (s42(g)).
 *
 * RESPONSIBILITIES:
 *   - Catalog standard municipal submission checklist items
 *   - Maintain immutable provenance metadata (Gate G-0.3 / RES-022)
 *   - Provide mapped checklist payloads keyed by application verdict
 *
 * ARCHITECTURE ROLE:
 *   Domain checklist repository for PBI-038 / FEAT-PERM-001 and subdivision
 *   conveyancing workflows.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added SUBDIVISION_CHECKLIST (MPBL s42(d)) and
 *     RESTRICTIVE_CONDITION_REMOVAL_CHECKLIST (MPBL s42(g)) and extended
 *     getChecklistForVerdict to resolve both verdicts.
 * ============================================================
 */

import { DMS_SCHEDULE_VERSION } from './dms2015RulesMatrix';

export interface StatutoryCitation {
  citation: string;
  sourceRef: string;
  statutoryVersion: string;
  retrievedAt: string;
}

export interface ChecklistItem {
  id: string;
  label: string;
  description: string;
  required: boolean;
  citation: StatutoryCitation | null;
  guidanceNote?: string;
}

export interface ChecklistProvenance {
  status: 'CURATED_UNVERIFIED' | 'LEGAL_VERIFIED';
  version: string;
  statutoryBasis: string;
  legalReviewStatus: string;
  reviewedAt: string | null;
  reviewer: string | null;
  advisoryNotice: string;
}

export const CHECKLIST_PROVENANCE: ChecklistProvenance = {
  status: 'CURATED_UNVERIFIED',
  version: '1.0.0',
  statutoryBasis: 'CoCT MPBL 2015 s42 & City Standard Application Protocols',
  legalReviewStatus: 'PENDING_SACPLAN_COUNSEL_REVIEW',
  reviewedAt: null,
  reviewer: null,
  advisoryNotice:
    'Indicative checklist for screening purposes only. Does not replace formal pre-application consultation under MPBL Section 70.',
};

function createCitation(citation: string, sourceRef: string): StatutoryCitation {
  return {
    citation,
    sourceRef,
    statutoryVersion: DMS_SCHEDULE_VERSION,
    retrievedAt: new Date().toISOString(),
  };
}

export const CONSENT_USE_CHECKLIST: ChecklistItem[] = [
  {
    id: 'CHK-CONS-01',
    label: 'Formal Land Use Application Form (LUM01)',
    description: 'Completed and signed application form specified under MPBL Section 42(i).',
    required: true,
    citation: createCitation('Section 42(i) Consent Use Application', 'CoCT MPBL 2015 s42(i)'),
    guidanceNote: 'Must be signed by registered owner or authorized agent.',
  },
  {
    id: 'CHK-CONS-02',
    label: 'Town Planning Motivation Report',
    description: 'Contextual motivation addressing MPBL Section 99 adjudication criteria (desirability, traffic, infrastructure, heritage).',
    required: true,
    citation: createCitation('MPBL Section 99 Adjudication Criteria', 'CoCT MPBL 2015 s99'),
    guidanceNote: 'Address compatibility with adjacent land uses and general area character.',
  },
  {
    id: 'CHK-CONS-03',
    label: 'Site Development Plan (SDP)',
    description: 'Architectural layout showing parking bays, access driveways, building envelopes, landscaping, and refuse areas.',
    required: true,
    citation: createCitation('Site Development Plan Submission', 'CoCT MPBL Schedule 3 Condition Clause'),
  },
  {
    id: 'CHK-CONS-04',
    label: 'Title Deed & Conveyancer Certificate',
    description: 'Copy of current Deed of Transfer and conveyancer certificate confirming no restrictive title deed conditions conflict with the proposed consent.',
    required: true,
    citation: createCitation('Title Deed Compliance', 'CoCT MPBL 2015 s42(g)-(h), s47-48, s71(1)(d)-(e)'),
  },
  {
    id: 'CHK-CONS-05',
    label: 'Services Capacity Confirmation',
    description: 'Preliminary confirmation of water, sewer, and electrical supply capacity.',
    required: true,
    citation: createCitation('Engineering Services Clearance', 'CoCT MPBL 2015 s65'),
  },
  {
    id: 'CHK-CONS-06',
    label: 'Registered Power of Attorney',
    description: 'Signed owner authorisation if applicant is not the registered owner.',
    required: true,
    citation: null,
    guidanceNote: 'Procedural mandate: required whenever applicant is a representative or professional consultant.',
  },
];

export const REZONING_CHECKLIST: ChecklistItem[] = [
  {
    id: 'CHK-REZ-01',
    label: 'Rezoning Application Form (LUM01)',
    description: 'Formal petition under MPBL Section 42(a) for rezoning of land.',
    required: true,
    citation: createCitation('Section 42(a) Rezoning Application', 'CoCT MPBL 2015 s42(a)'),
  },
  {
    id: 'CHK-REZ-02',
    label: 'Comprehensive Planning Motivation Memorandum',
    description: 'Detailed policy alignment with Municipal Spatial Development Framework (MSDF) and District SDF.',
    required: true,
    citation: createCitation('Planning Policy Alignment', 'CoCT MPBL 2015 s99 / MSDF 2023'),
  },
  {
    id: 'CHK-REZ-03',
    label: 'Traffic Impact Assessment (TIA) / Statement (TIS)',
    description: 'Professional transport engineering study evaluating trip generation and intersection capacity.',
    required: true,
    citation: createCitation('Transport Assessment', 'CoCT MPBL 2015 s99(2)'),
  },
  {
    id: 'CHK-REZ-04',
    label: 'Engineering Services Report',
    description: 'Civil engineering capacity calculations for bulk municipal reticulation and stormwater attenuation.',
    required: true,
    citation: createCitation('Civil Infrastructure Services', 'CoCT MPBL 2015 s65-66'),
  },
  {
    id: 'CHK-REZ-05',
    label: 'Public Participation Plan',
    description: 'Registered mail notification list, on-site notice board specifications, and provincial gazette advert draft.',
    required: true,
    citation: createCitation('Public Participation Protocol', 'CoCT MPBL 2015 s79-82'),
  },
];

export const DEPARTURE_CHECKLIST: ChecklistItem[] = [
  {
    id: 'CHK-DEP-01',
    label: 'Regulation Departure Form (LUM01)',
    description: 'Specific application under MPBL Section 42(b) for departure from development parameters.',
    required: true,
    citation: createCitation('Section 42(b) Permanent Departure Application', 'CoCT MPBL 2015 s42(b)'),
  },
  {
    id: 'CHK-DEP-02',
    label: 'Focused Condition Motivation',
    description: 'Concise motivation addressing why statutory use-condition ceiling cannot be met and demonstrating lack of adverse neighbor impact.',
    required: true,
    citation: createCitation('Departure Assessment Criteria', 'CoCT MPBL 2015 s99(3)'),
  },
  {
    id: 'CHK-DEP-03',
    label: 'Mitigation Plan',
    description: 'Operational management plan (e.g. guest noise management protocol, parking marshaling).',
    required: true,
    citation: createCitation('Mitigation Measures', 'CoCT MPBL 2015 s99(2)'),
  },
];

export const SUBDIVISION_CHECKLIST: ChecklistItem[] = [
  {
    id: 'CHK-SUB-01',
    label: 'Subdivision Application Form (LUM01)',
    description: 'Completed and signed land use application under MPBL Section 42(d) for subdivision of land.',
    required: true,
    citation: createCitation('Section 42(d) Subdivision Application', 'CoCT MPBL 2015 s42(d)'),
    guidanceNote: 'Must be signed by the registered owner or authorised agent with Power of Attorney.',
  },
  {
    id: 'CHK-SUB-02',
    label: 'Draft Subdivision Plan & SG26 Layout',
    description: 'Scaled subdivision diagram prepared by a professional land surveyor showing proposed portion boundaries, areas, street frontages, panhandle widths, and existing structures.',
    required: true,
    citation: createCitation('Subdivision Layout & Survey Standards', 'CoCT MPBL 2015 s42(d) / Land Survey Act 8 of 1997'),
    guidanceNote: 'Verify panhandle access width (3m to 4m) and residual building-line setbacks from new internal boundaries.',
  },
  {
    id: 'CHK-SUB-03',
    label: 'Title Deed & Conveyancer Certificate',
    description: 'Certified copy of the current Deed of Transfer and Conveyancer Certificate confirming whether any title-deed conditions prohibit subdivision.',
    required: true,
    citation: createCitation('Title Deed & Conveyancer Verification', 'CoCT MPBL 2015 s38'),
    guidanceNote: 'If a restrictive clause prohibits subdivision, lodge a concurrent MPBL s42(g) removal application.',
  },
  {
    id: 'CHK-SUB-04',
    label: 'Town Planning Motivation Report (MPBL s99)',
    description: 'Contextual motivation addressing erf size compatibility, streetscape character, densification policy alignment, and impact on existing rights.',
    required: true,
    citation: createCitation('MPBL Section 99 Adjudication Criteria', 'CoCT MPBL 2015 s99'),
  },
  {
    id: 'CHK-SUB-05',
    label: 'Engineering Services & Access Clearance',
    description: 'Preliminary water, sewer, stormwater, electrical connection, and vehicular access clearance for each resulting portion.',
    required: true,
    citation: createCitation('Engineering Services & Access Requirements', 'CoCT MPBL 2015 s65 / DMS Item 140'),
  },
  {
    id: 'CHK-SUB-06',
    label: 'Surveyor-General Diagram & MPBL s137 Clearance Plan',
    description: 'Post-approval pathway for Surveyor-General diagram registration, rates clearance, Development Charges payment, and Section 137 transfer certificate.',
    required: true,
    citation: createCitation('Section 137 Subdivision Transfer Clearance', 'CoCT MPBL 2015 s137'),
  },
];

export const RESTRICTIVE_CONDITION_REMOVAL_CHECKLIST: ChecklistItem[] = [
  {
    id: 'CHK-REM-01',
    label: 'Removal / Amendment of Restrictive Title Conditions Form (LUM01)',
    description: 'Formal application under MPBL Section 42(g) to remove, suspend, or amend restrictive title-deed conditions.',
    required: true,
    citation: createCitation('Section 42(g) Removal of Restrictive Conditions', 'CoCT MPBL 2015 s42(g)'),
  },
  {
    id: 'CHK-REM-02',
    label: 'Certified Deed of Transfer & Conveyancer Certificate',
    description: 'Full Deed of Transfer (including pivot deed where applicable) and Conveyancer Certificate quoting the exact restrictive clauses verbatim.',
    required: true,
    citation: createCitation('Restrictive Condition Identification', 'CoCT MPBL 2015 s38 / s48'),
  },
  {
    id: 'CHK-REM-03',
    label: 'Statutory Motivation (MPBL s48(4) & LUPA s39(5))',
    description: 'Legal and town planning motivation addressing financial value, personal benefit of holders, social benefit, and public interest criteria.',
    required: true,
    citation: createCitation('Statutory Criteria for Removal of Restrictions', 'CoCT MPBL 2015 s48(4) / LUPA s39(5)'),
  },
  {
    id: 'CHK-REM-04',
    label: 'Bondholder Consent Letter',
    description: 'Written consent from any registered mortgage bondholder confirming no objection to amendment or removal of the title-deed condition.',
    required: true,
    citation: createCitation('Bondholder Consent Requirement', 'CoCT MPBL 2015 s48(1)'),
    guidanceNote: 'If the property is unbonded, confirm via Conveyancer Certificate.',
  },
  {
    id: 'CHK-REM-05',
    label: 'Public Participation & Affected Beneficiaries Notice',
    description: 'Notice plan for township beneficiaries, adjoining owners, provincial gazette advert, and on-site notice board.',
    required: true,
    citation: createCitation('Public Notification Protocol', 'CoCT MPBL 2015 s79-82'),
  },
];

export function getChecklistForVerdict(verdict: string): ChecklistItem[] | undefined {
  switch (verdict) {
    case 'CONSENT_REQUIRED':
      return CONSENT_USE_CHECKLIST;
    case 'REZONING_REQUIRED':
      return REZONING_CHECKLIST;
    case 'DEPARTURE_REQUIRED':
      return DEPARTURE_CHECKLIST;
    case 'SUBDIVISION_REQUIRED':
    case 'MPBL_S42_D':
      return SUBDIVISION_CHECKLIST;
    case 'RESTRICTIVE_CONDITION_REMOVAL_REQUIRED':
    case 'MPBL_S42_G':
      return RESTRICTIVE_CONDITION_REMOVAL_CHECKLIST;
    default:
      return undefined;
  }
}
