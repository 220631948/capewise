/**
 * ============================================================
 * FILE: src/types/heritageSubmission.ts
 * PURPOSE:
 *   Canonical domain types and default statutory checklists for Heritage
 *   Western Cape (HWC) Notice of Intent to Develop (NID, NHRA Section 38)
 *   and Section 34 Alteration / Demolition Permit submissions, including
 *   registered conservation-body 30-day consultation tracking.
 *
 * RESPONSIBILITIES:
 *   - Define HwcSubmissionType ('nid' | 'section_34'), HwcChecklistItem,
 *     ConservationBodyConsultation, and HwcSubmissionRecord.
 *   - Provide deterministic default statutory checklist builders and 30-day
 *     statutory comment deadline calculation.
 *   - Keep all ID fields explicitly typed as string | null (no undefined).
 *
 * ARCHITECTURE ROLE:
 *   Shared contract imported by src/server/routes/heritageSubmissionsRoutes.ts,
 *   src/services/heritageSubmissionClient.ts, HwcSubmissionPanel.tsx, and
 *   HeritagePage.tsx.
 * ============================================================
 */

export type HwcSubmissionType = 'nid' | 'section_34';

export type HwcSubmissionStatus =
  | 'draft'
  | 'in_review'
  | 'ready_for_hwc'
  | 'submitted_offline';

export type ConservationConsultationStatus =
  | 'pending'
  | 'comment_received'
  | 'no_objection'
  | 'objection'
  | 'lapsed';

export interface HwcChecklistItem {
  id: string;
  label: string;
  statutoryRef: string;
  required: boolean;
  completed: boolean;
  notes: string;
  updatedAt: string | null;
}

export interface ConservationBodyConsultation {
  id: string;
  bodyName: string;
  contactEmail: string;
  noticeDate: string;
  commentDeadlineDate: string;
  responseStatus: ConservationConsultationStatus;
  responseSummary: string;
}

export interface HwcSubmissionRecord {
  id: string;
  projectId: string;
  ownerUid: string;
  tenantId: string | null;
  erfNumber: string;
  parcelId: string;
  suburb: string;
  submissionType: HwcSubmissionType;
  status: HwcSubmissionStatus;
  version: number;
  title: string;
  checklist: HwcChecklistItem[];
  consultations: ConservationBodyConsultation[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface SaveHwcSubmissionInput {
  submissionId: string | null;
  erfNumber: string;
  parcelId: string;
  suburb: string;
  submissionType: HwcSubmissionType;
  status: HwcSubmissionStatus;
  title: string;
  checklist: HwcChecklistItem[];
  consultations: ConservationBodyConsultation[];
  notes: string;
}

/**
 * Computes the 30-day statutory public/conservation-body comment deadline
 * (YYYY-MM-DD) from an ISO notice date string.
 */
export function computeThirtyDayCommentDeadline(noticeDate: string): string {
  const trimmed = noticeDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return '';
  }
  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }
  parsed.setUTCDate(parsed.getUTCDate() + 30);
  return parsed.toISOString().slice(0, 10);
}

/**
 * Returns the canonical default HWC checklist for either a Section 38 NID
 * or a Section 34 Alteration / Demolition permit package.
 */
export function createDefaultHwcChecklist(type: HwcSubmissionType): HwcChecklistItem[] {
  if (type === 'nid') {
    return [
      {
        id: 'nid-form',
        label: 'Completed HWC Notice of Intent to Develop (NID) Application Form',
        statutoryRef: 'NHRA Section 38(1)',
        required: true,
        completed: false,
        notes: '',
        updatedAt: null,
      },
      {
        id: 'nid-sg-locality',
        label: 'SG Diagram, Locality Map & Aerial Context (EPSG:4326 verified)',
        statutoryRef: 'HWC NID Guidelines',
        required: true,
        completed: false,
        notes: '',
        updatedAt: null,
      },
      {
        id: 'nid-photos',
        label: 'Dated Site & Streetscape Photographs (all elevations & surrounding fabric)',
        statutoryRef: 'HWC NID Guidelines',
        required: true,
        completed: false,
        notes: '',
        updatedAt: null,
      },
      {
        id: 'nid-heritage-indicators',
        label: 'Preliminary Heritage Indicators & Statement of Significance Summary',
        statutoryRef: 'NHRA Section 38(2)',
        required: true,
        completed: false,
        notes: '',
        updatedAt: null,
      },
      {
        id: 'nid-owner-consent',
        label: 'Registered Owner Consent / Power of Attorney & Title Deed Copy',
        statutoryRef: 'HWC Submission Checklist',
        required: true,
        completed: false,
        notes: '',
        updatedAt: null,
      },
      {
        id: 'nid-fee-proof',
        label: 'Proof of HWC Statutory Application Fee Payment',
        statutoryRef: 'HWC Tariff Schedule',
        required: true,
        completed: false,
        notes: '',
        updatedAt: null,
      },
    ];
  }

  return [
    {
      id: 's34-form',
      label: 'Completed HWC Section 34 Alteration / Demolition Permit Form',
      statutoryRef: 'NHRA Section 34(1)',
      required: true,
      completed: false,
      notes: '',
      updatedAt: null,
    },
    {
      id: 's34-measured-drawings',
      label: 'Measured Architectural Drawings (Existing vs Proposed Adaptive Reuse)',
      statutoryRef: 'HWC Section 34 Checklist',
      required: true,
      completed: false,
      notes: '',
      updatedAt: null,
    },
    {
      id: 's34-historical-record',
      label: 'Historical Background, Archival Plans & Dated Photographic Record (>=60 yrs)',
      statutoryRef: 'NHRA Section 34(1)',
      required: true,
      completed: false,
      notes: '',
      updatedAt: null,
    },
    {
      id: 's34-conservation-body',
      label: 'Registered Conservation-Body Consultation Proof (30-day comment period)',
      statutoryRef: 'NHRA Section 25(1)(i)',
      required: true,
      completed: false,
      notes: '',
      updatedAt: null,
    },
    {
      id: 's34-coct-ehm',
      label: 'City of Cape Town Environmental & Heritage Management (E&HM) Comment',
      statutoryRef: 'CoCT MPBL HPOZ',
      required: true,
      completed: false,
      notes: '',
      updatedAt: null,
    },
    {
      id: 's34-structural-report',
      label: 'Structural Engineer Condition & Adaptive Reuse Feasibility Report',
      statutoryRef: 'HWC Permit Support',
      required: false,
      completed: false,
      notes: '',
      updatedAt: null,
    },
  ];
}
