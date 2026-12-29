/**
 * ============================================================
 * FILE: src/services/planning/nhraSection38Evaluator.ts
 * PURPOSE:
 *   Pure-TypeScript statutory trigger evaluator for Section 38(1)(a)-(d) of
 *   the National Heritage Resources Act (NHRA, Act 25 of 1999) and dynamic
 *   derivation of required heritage approvals for Cape Town parcels.
 *
 * RESPONSIBILITIES:
 *   - Evaluate all statutory NHRA Section 38(1)(a)-(d) Notice of Intent to
 *     Develop (NID) criteria:
 *       (a) Linear development exceeding 300 m in length
 *       (b) Construction of a bridge or similar structure exceeding 50 m
 *       (c)(i) Development changing the character of a site exceeding 5,000 m²
 *       (c)(ii) Consolidation or subdivision of 3 or more existing erven
 *       (c)(iii) Rezoning of a site exceeding 10,000 m² in extent
 *       (d) Scheduled category of development affecting heritage resources
 *   - Dynamically derive required statutory approvals combining HPOZ status,
 *     individual-erf CoCT grading (Grade I-IIIC), NHRA Section 34, and every
 *     triggered Section 38(1)(a)-(d) criterion.
 *   - Never label any parcel as heritage-clear.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS domain module consumed by HeritagePage.tsx, PDF export
 *   builders, and unit tests.
 * ============================================================
 */

import type { HeritageStatusResult } from './hpozLiveAdapter';

export interface NhraSection38Input {
  /** Parcel or development site extent in square meters */
  siteExtentM2?: number | null;
  /** Linear development length (road, wall, powerline, pipeline, canal) in meters */
  linearDevelopmentMeters?: number | null;
  /** Bridge or similar structure length in meters */
  bridgeLengthMeters?: number | null;
  /** Number of existing erven being consolidated or subdivided */
  ervenCount?: number | null;
  /** Whether the proposed project involves rezoning */
  isRezoning?: boolean;
  /** Optional explicit rezoning site extent in m² (defaults to siteExtentM2 when isRezoning is true) */
  rezoningExtentM2?: number | null;
  /** Optional flag for Section 38(1)(d) other scheduled heritage-affecting development */
  involvesScheduledHeritageActivity?: boolean;
}

export type NhraSection38Clause =
  | '38(1)(a)'
  | '38(1)(b)'
  | '38(1)(c)(i)'
  | '38(1)(c)(ii)'
  | '38(1)(c)(iii)'
  | '38(1)(d)';

export interface NhraSection38TriggerItem {
  clause: NhraSection38Clause;
  label: string;
  triggered: boolean;
  threshold: string;
  observedValue: string;
  requiredAction: string;
}

export interface NhraSection38Evaluation {
  nidRequired: boolean;
  triggeredClauses: NhraSection38TriggerItem[];
  allCriteria: NhraSection38TriggerItem[];
  summary: string;
}

function toPositiveFinite(val: number | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

/**
 * Evaluates all statutory NHRA Section 38(1)(a)-(d) triggers for a proposed
 * Cape Town development or adaptive reuse project.
 */
export function evaluateNhraSection38(input: NhraSection38Input): NhraSection38Evaluation {
  const siteExtentM2 = toPositiveFinite(input.siteExtentM2);
  const linearMeters = toPositiveFinite(input.linearDevelopmentMeters);
  const bridgeMeters = toPositiveFinite(input.bridgeLengthMeters);
  const ervenCount = toPositiveFinite(input.ervenCount);
  const explicitRezoningM2 = toPositiveFinite(input.rezoningExtentM2);
  const effectiveRezoningM2 =
    explicitRezoningM2 !== null
      ? explicitRezoningM2
      : input.isRezoning && siteExtentM2 !== null
        ? siteExtentM2
        : null;

  const linearTriggered = linearMeters !== null && linearMeters > 300;
  const bridgeTriggered = bridgeMeters !== null && bridgeMeters > 50;
  const extentTriggered = siteExtentM2 !== null && siteExtentM2 > 5000;
  const consolidationTriggered = ervenCount !== null && ervenCount >= 3;
  const rezoningTriggered =
    Boolean(input.isRezoning || explicitRezoningM2 !== null) &&
    effectiveRezoningM2 !== null &&
    effectiveRezoningM2 > 10000;
  const categoryDTriggered = Boolean(input.involvesScheduledHeritageActivity);

  const allCriteria: NhraSection38TriggerItem[] = [
    {
      clause: '38(1)(a)',
      label: 'Linear development exceeding 300 m',
      triggered: linearTriggered,
      threshold: '> 300 m',
      observedValue: linearMeters !== null ? `${linearMeters.toLocaleString()} m` : 'Not specified',
      requiredAction:
        'Submit Notice of Intent to Develop (NID) to Heritage Western Cape under NHRA Section 38(1)(a) for linear development exceeding 300 m',
    },
    {
      clause: '38(1)(b)',
      label: 'Bridge or similar structure exceeding 50 m',
      triggered: bridgeTriggered,
      threshold: '> 50 m',
      observedValue: bridgeMeters !== null ? `${bridgeMeters.toLocaleString()} m` : 'Not specified',
      requiredAction:
        'Submit Notice of Intent to Develop (NID) to Heritage Western Cape under NHRA Section 38(1)(b) for bridge or similar structure exceeding 50 m',
    },
    {
      clause: '38(1)(c)(i)',
      label: 'Site extent exceeding 5,000 m²',
      triggered: extentTriggered,
      threshold: '> 5,000 m²',
      observedValue: siteExtentM2 !== null ? `${siteExtentM2.toLocaleString()} m²` : 'Extent unavailable',
      requiredAction:
        'Submit Notice of Intent to Develop (NID) to Heritage Western Cape under NHRA Section 38(1)(c)(i) for development changing the character of a site exceeding 5,000 m²',
    },
    {
      clause: '38(1)(c)(ii)',
      label: 'Consolidation or subdivision of 3 or more erven',
      triggered: consolidationTriggered,
      threshold: '>= 3 erven',
      observedValue: ervenCount !== null ? `${Math.floor(ervenCount)} erven` : 'Not specified',
      requiredAction:
        'Submit Notice of Intent to Develop (NID) to Heritage Western Cape under NHRA Section 38(1)(c)(ii) for consolidation or subdivision of 3 or more erven',
    },
    {
      clause: '38(1)(c)(iii)',
      label: 'Rezoning of a site exceeding 10,000 m²',
      triggered: rezoningTriggered,
      threshold: '> 10,000 m² (rezoning)',
      observedValue:
        input.isRezoning || explicitRezoningM2 !== null
          ? effectiveRezoningM2 !== null
            ? `Rezoning (${effectiveRezoningM2.toLocaleString()} m²)`
            : 'Rezoning (extent unavailable)'
          : 'No rezoning specified',
      requiredAction:
        'Submit Notice of Intent to Develop (NID) to Heritage Western Cape under NHRA Section 38(1)(c)(iii) for rezoning of a site exceeding 10,000 m²',
    },
    {
      clause: '38(1)(d)',
      label: 'Scheduled heritage-affecting development category',
      triggered: categoryDTriggered,
      threshold: 'Scheduled category',
      observedValue: categoryDTriggered ? 'Declared in project scope' : 'Not declared',
      requiredAction:
        'Submit Notice of Intent to Develop (NID) to Heritage Western Cape under NHRA Section 38(1)(d) for scheduled heritage-affecting development',
    },
  ];

  const triggeredClauses = allCriteria.filter((item) => item.triggered);
  const nidRequired = triggeredClauses.length > 0;

  const summary = nidRequired
    ? `HWC Notice of Intent to Develop (NID) required — ${triggeredClauses.length} NHRA Section 38(1) trigger${triggeredClauses.length === 1 ? '' : 's'} matched (${triggeredClauses.map((c) => c.clause).join(', ')}).`
    : 'No NHRA Section 38(1)(a)-(d) triggers exceeded based on current site and scope inputs. Confirm final engineering and subdivision scope prior to lodgement.';

  return {
    nidRequired,
    triggeredClauses,
    allCriteria,
    summary,
  };
}

/**
 * Dynamically derives all required statutory heritage approvals from HPOZ verdict,
 * individual-erf CoCT grading (DATA-031), NHRA Section 34 age status, and every
 * triggered NHRA Section 38(1)(a)-(d) criterion.
 */
export function deriveRequiredHeritageApprovals(
  assessment: HeritageStatusResult,
  section38: NhraSection38Evaluation
): string[] {
  const approvals: string[] = [];

  if (assessment.verdict === 'INSIDE_MAPPED_HPOZ') {
    approvals.push('City of Cape Town Environmental & Heritage Management (E&HM) HPOZ consent under MPBL');
    approvals.push('Heritage Western Cape (HWC) consultation / permit review for heritage precinct works');
  } else if (assessment.verdict === 'WITHIN_50M_BUFFER') {
    approvals.push('Visual impact advisory review for works within 50m of a promulgated HPOZ boundary');
  }

  const erfGrading = assessment.erfGrading;
  if (erfGrading?.status === 'MATCHED' && erfGrading.grade) {
    if (erfGrading.grade === 'Grade I') {
      approvals.push('South African Heritage Resources Agency (SAHRA) Grade I National Heritage Site permit');
    } else if (erfGrading.grade === 'Grade II') {
      approvals.push('Heritage Western Cape (HWC) Grade II Provincial Heritage Site permit (NHRA Section 27)');
    } else {
      approvals.push(
        `City of Cape Town E&HM & HWC consultation for individually graded ${erfGrading.grade} heritage resource`
      );
    }
  } else if (erfGrading?.status === 'UNAVAILABLE') {
    approvals.push(
      'Verify individual-erf CoCT Heritage Inventory Grading (live grading layer unavailable during screening)'
    );
  }

  if (assessment.section34.section34Triggered) {
    approvals.push('Heritage Western Cape (HWC) Section 34 Alteration / Demolition Permit (structure >= 60 years)');
  } else if (assessment.section34.source === 'unverified') {
    approvals.push('Verify structure construction date prior to alteration or demolition (NHRA Section 34 applies province-wide)');
  }

  for (const trigger of section38.triggeredClauses) {
    approvals.push(trigger.requiredAction);
  }

  if (approvals.length === 0) {
    approvals.push('Standard National Building Regulations (NBR) submission — confirm structure age under NHRA Section 34');
  }

  return approvals;
}
