/**
 * ============================================================
 * FILE: src/services/planning/heritageDisclaimer.ts
 * PURPOSE:
 *   Lightweight, zero-GIS-dependency canonical statutory heritage disclaimer
 *   and required statutory approval derivation shared across public and
 *   authenticated heritage screening surfaces and Express API routes.
 *
 * RESPONSIBILITIES:
 *   - Export HERITAGE_STATUTORY_DISCLAIMER safe-harbor notice
 *   - Export deriveHeritageRequiredApprovals() for HPOZ, Section 34, and Section 38
 *
 * ARCHITECTURE ROLE:
 *   Pure domain constants/helpers shared by HeritagePage.tsx,
 *   PublicHeritageScreenerPage.tsx, and src/server/routes/publicHeritageRoute.ts.
 *   Must remain free of Turf.js and browser DOM imports to keep public bundles lean.
 *
 * KEY ELEMENTS:
 *   - HERITAGE_STATUTORY_DISCLAIMER
 *   - deriveHeritageRequiredApprovals
 *
 * DEPENDENCIES:
 *   - type-only import of HeritageStatusResult from ./hpozLiveAdapter
 *
 * DATA FLOW:
 *   Input: HeritageStatusResult and section38Trigger boolean
 *   Output: Ordered list of statutory approval strings
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from src/pages/app/HeritagePage.tsx so public
 *     /heritage and server API routes share one canonical statutory disclaimer
 *     without importing Turf.js or authenticated workspace modules.
 *
 * AI AGENT NOTES:
 *   - Never label any parcel as heritage-clear.
 *   - Spell out statutory sections (Section 34, Section 38) without governance markers.
 * ============================================================
 */

import type { HeritageStatusResult } from './hpozLiveAdapter';

export const HERITAGE_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: Heritage screenings are non-authoritative indicators compiled from published City of Cape Town HPOZ GIS layers. Outside a mapped HPOZ does NOT mean a parcel is heritage-clear — alteration, demolition, or development affecting any structure older than 60 years requires formal permit application to Heritage Western Cape (HWC) under Section 34 of the NHRA (Act 25 of 1999). Work within an HPOZ requires City of Cape Town Environmental & Heritage Management (E&HM) approval.';

export function deriveHeritageRequiredApprovals(
  assessment: HeritageStatusResult,
  section38Trigger: boolean,
  hasGrade1Or2FatalBlocker: boolean = false
): string[] {
  const approvals: string[] = [];

  if (hasGrade1Or2FatalBlocker) {
    approvals.push(
      'SAHRA / Heritage Western Cape (HWC) formal heritage permit under NHRA Section 27 (declared Grade 1 or Grade 2 heritage resource)'
    );
  }

  if (assessment.verdict === 'INSIDE_MAPPED_HPOZ') {
    approvals.push('City of Cape Town Environmental & Heritage Management (E&HM) HPOZ consent under MPBL');
    approvals.push('Heritage Western Cape (HWC) consultation / permit review for heritage precinct works');
  } else if (assessment.verdict === 'WITHIN_50M_BUFFER') {
    approvals.push('Visual impact advisory review for works within 50m of a promulgated HPOZ boundary');
  }

  if (assessment.section34.section34Triggered) {
    approvals.push('Heritage Western Cape (HWC) Section 34 Alteration / Demolition Permit (structure >= 60 years)');
  } else if (assessment.section34.source === 'unverified') {
    approvals.push('Verify structure construction date prior to alteration or demolition (NHRA Section 34 applies province-wide)');
  }

  if (section38Trigger) {
    approvals.push('Notice of Intent to Develop (NID) to Heritage Western Cape under NHRA Section 38 (>5,000 m² site extent)');
  }

  if (approvals.length === 0) {
    approvals.push('Standard National Building Regulations (NBR) submission — confirm structure age under NHRA Section 34');
  }

  return approvals;
}
