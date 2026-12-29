/**
 * ============================================================
 * FILE: src/services/planning/heritageScreeningRules.ts
 * PURPOSE:
 *   Pure-TypeScript domain rules for NHRA Section 38(1)(a)-(d) Notice of
 *   Intent to Develop (NID) trigger evaluation, structured Heritage Western
 *   Cape (HWC) and City of Cape Town (E&HM) approval checklists, and
 *   CoCT ODP_SPLIT_3 HPOZ metadata extraction.
 *
 * RESPONSIBILITIES:
 *   - Evaluate all NHRA Section 38(1)(a)-(d) project-scope triggers
 *     (linear developments >300 m, bridges >50 m, consolidation/subdivision
 *     of 3+ erven, rezoning >10,000 m², and site extent >5,000 m²).
 *   - Emit structured HWC NID, NHRA Section 34, and MPBL HPOZ approval
 *     checklist items tied to triggered statutory clauses.
 *   - Derive backward-compatible string summaries for `requiredApprovals`.
 *   - Extract non-empty live ODP_SPLIT_3 HPOZ metadata attributes for UI,
 *     PDF exports, and agent tool summaries.
 *
 * ARCHITECTURE ROLE:
 *   Pure domain helper consumed by HeritagePage.tsx and unit tests.
 *   Free of React, Express, Firebase, and browser DOM dependencies.
 *
 * KEY ELEMENTS:
 *   - NhraSection38ScopeInput, NhraSection38Evaluation
 *   - StatutoryApprovalChecklistItem
 *   - evaluateNhraSection38(), deriveStatutoryApprovalChecklist()
 *   - deriveRequiredApprovals(), buildHpozMetadataEntries()
 *
 * DEPENDENCIES:
 *   - ./hpozLiveAdapter (HeritageStatusResult type)
 *
 * DATA FLOW:
 *   Input:  HeritageStatusResult, parcel extentM2, optional NhraSection38ScopeInput
 *   Output: NhraSection38Evaluation, StatutoryApprovalChecklistItem[], string[]
 * ============================================================
 */

import type { HeritageStatusResult } from './hpozLiveAdapter';

export interface NhraSection38ScopeInput {
  linearDevelopmentOver300m: boolean;
  bridgeOver50m: boolean;
  consolidationOrSubdivision3PlusErven: boolean;
  rezoningOver10000m2: boolean;
  siteExtentOver5000m2: boolean;
}

export type NhraSection38TriggerKey = keyof NhraSection38ScopeInput;

export interface NhraSection38TriggerDetail {
  triggerId: NhraSection38TriggerKey;
  clause: string;
  label: string;
  reason: string;
}

export interface NhraSection38Evaluation {
  triggered: boolean;
  triggeredClauses: NhraSection38TriggerDetail[];
  summary: string;
}

export interface StatutoryApprovalChecklistItem {
  id: string;
  clause: string;
  authority: string;
  title: string;
  guidance: string;
  requiredDocuments: string[];
  severity: 'mandatory' | 'conditional' | 'advisory';
}

export interface HpozMetadataEntry {
  key:
    | 'managementLevel'
    | 'statementOfSignificance'
    | 'specialProvisions'
    | 'planNumber'
    | 'fileNumber';
  label: string;
  value: string;
}

export const DEFAULT_SECTION38_SCOPE: NhraSection38ScopeInput = {
  linearDevelopmentOver300m: false,
  bridgeOver50m: false,
  consolidationOrSubdivision3PlusErven: false,
  rezoningOver10000m2: false,
  siteExtentOver5000m2: false,
};

export interface Section38ScopeOptionMeta {
  triggerId: NhraSection38TriggerKey;
  clause: string;
  label: string;
  description: string;
}

export const NHRA_SECTION38_SCOPE_OPTIONS: readonly Section38ScopeOptionMeta[] = [
  {
    triggerId: 'linearDevelopmentOver300m',
    clause: 'NHRA §38(1)(a)',
    label: 'Linear development > 300 m',
    description: 'Road, wall, powerline, pipeline, canal, or similar linear work exceeding 300 m in length.',
  },
  {
    triggerId: 'bridgeOver50m',
    clause: 'NHRA §38(1)(b)',
    label: 'Bridge or structure > 50 m',
    description: 'Construction of a bridge or similar spanning structure exceeding 50 m in length.',
  },
  {
    triggerId: 'consolidationOrSubdivision3PlusErven',
    clause: 'NHRA §38(1)(c)(ii)-(iii)',
    label: 'Consolidation / subdivision of 3+ erven',
    description: 'Development involving three or more existing erven, or subdivision/consolidation of 3+ erven.',
  },
  {
    triggerId: 'rezoningOver10000m2',
    clause: 'NHRA §38(1)(d)',
    label: 'Rezoning > 10,000 m²',
    description: 'Rezoning of a site exceeding 10,000 m² in extent.',
  },
  {
    triggerId: 'siteExtentOver5000m2',
    clause: 'NHRA §38(1)(c)(i)',
    label: 'Site extent > 5,000 m²',
    description: 'Development changing the character of a site exceeding 5,000 m² (auto-checked from cadastre).',
  },
] as const;

export function evaluateNhraSection38(
  extentM2: number | null,
  scope?: Partial<NhraSection38ScopeInput> | null
): NhraSection38Evaluation {
  const safeScope: NhraSection38ScopeInput = {
    ...DEFAULT_SECTION38_SCOPE,
    ...(scope ?? {}),
  };

  const triggeredClauses: NhraSection38TriggerDetail[] = [];

  if (safeScope.linearDevelopmentOver300m) {
    triggeredClauses.push({
      triggerId: 'linearDevelopmentOver300m',
      clause: 'NHRA §38(1)(a)',
      label: 'Linear development > 300 m',
      reason: 'Project scope includes a road, wall, pipeline, powerline, canal, or linear work exceeding 300 m.',
    });
  }

  if (safeScope.bridgeOver50m) {
    triggeredClauses.push({
      triggerId: 'bridgeOver50m',
      clause: 'NHRA §38(1)(b)',
      label: 'Bridge or structure > 50 m',
      reason: 'Project scope includes construction of a bridge or similar structure exceeding 50 m in length.',
    });
  }

  const cadastreExceeds5000 = extentM2 !== null && Number.isFinite(extentM2) && extentM2 > 5000;
  if (cadastreExceeds5000 || safeScope.siteExtentOver5000m2) {
    triggeredClauses.push({
      triggerId: 'siteExtentOver5000m2',
      clause: 'NHRA §38(1)(c)(i)',
      label: 'Site extent > 5,000 m²',
      reason: cadastreExceeds5000
        ? `Cadastral site extent (${Math.round(extentM2).toLocaleString()} m²) exceeds the 5,000 m² NHRA threshold.`
        : 'Project scope changes the character of a development site exceeding 5,000 m².',
    });
  }

  if (safeScope.consolidationOrSubdivision3PlusErven) {
    triggeredClauses.push({
      triggerId: 'consolidationOrSubdivision3PlusErven',
      clause: 'NHRA §38(1)(c)(ii)-(iii)',
      label: 'Consolidation / subdivision of 3+ erven',
      reason: 'Project scope consolidates or subdivides 3 or more erven.',
    });
  }

  if (safeScope.rezoningOver10000m2) {
    triggeredClauses.push({
      triggerId: 'rezoningOver10000m2',
      clause: 'NHRA §38(1)(d)',
      label: 'Rezoning > 10,000 m²',
      reason: 'Project scope involves rezoning a site exceeding 10,000 m² in extent.',
    });
  }

  const triggered = triggeredClauses.length > 0;
  const summary = triggered
    ? `NID required under ${triggeredClauses.map((c) => c.clause).join(', ')} (${triggeredClauses.length} trigger${triggeredClauses.length === 1 ? '' : 's'} active).`
    : extentM2 !== null && Number.isFinite(extentM2)
      ? `No Section 38(1)(a)-(d) trigger active (cadastre extent ${Math.round(extentM2).toLocaleString()} m² <= 5,000 m²).`
      : 'No Section 38(1)(a)-(d) project-scope trigger selected (cadastral extent unavailable).';

  return {
    triggered,
    triggeredClauses,
    summary,
  };
}

export function deriveStatutoryApprovalChecklist(
  assessment: HeritageStatusResult,
  section38: NhraSection38Evaluation
): StatutoryApprovalChecklistItem[] {
  const items: StatutoryApprovalChecklistItem[] = [];

  if (assessment.verdict === 'INSIDE_MAPPED_HPOZ') {
    const hpozContextParts: string[] = [];
    if (assessment.managementLevel) {
      hpozContextParts.push(`Management level: ${assessment.managementLevel}.`);
    }
    if (assessment.specialProvisions) {
      hpozContextParts.push(`Special provisions apply: ${assessment.specialProvisions}`);
    }

    items.push({
      id: 'coct-ehm-hpoz-consent',
      clause: 'MPBL Item 162 (HPOZ)',
      authority: 'City of Cape Town Environmental & Heritage Management (E&HM)',
      title: 'City of Cape Town Environmental & Heritage Management (E&HM) HPOZ consent under MPBL',
      guidance:
        hpozContextParts.length > 0
          ? `Parcel falls inside ${assessment.zoneName || 'a promulgated HPOZ'}. ${hpozContextParts.join(' ')}`
          : `Parcel falls inside ${assessment.zoneName || 'a promulgated HPOZ'}. Obtain E&HM heritage consent before submitting building plans or land-use departures.`,
      requiredDocuments: [
        'CoCT MPBL HPOZ application / heritage motivation',
        'Contextual streetscape photographs and site plan',
        'Measured architectural drawings showing external alterations',
      ],
      severity: 'mandatory',
    });

    items.push({
      id: 'hwc-precinct-consultation',
      clause: 'NHRA §31 / HPOZ Precinct',
      authority: 'Heritage Western Cape (HWC)',
      title: 'Heritage Western Cape (HWC) consultation / permit review for heritage precinct works',
      guidance:
        'Confirm whether proposed works within the heritage area require concurrent HWC comment or formal permit clearance alongside municipal approval.',
      requiredDocuments: [
        'Locality plan and Surveyor-General (SG) diagram',
        'Brief heritage statement addressing precinct significance',
      ],
      severity: 'conditional',
    });
  } else if (assessment.verdict === 'WITHIN_50M_BUFFER') {
    items.push({
      id: 'hpoz-50m-visual-advisory',
      clause: 'MPBL HPOZ Interface (50 m)',
      authority: 'City of Cape Town E&HM (Advisory)',
      title: 'Visual impact advisory review for works within 50m of a promulgated HPOZ boundary',
      guidance: `Parcel lies ${assessment.distanceMeters >= 0 ? `${assessment.distanceMeters} m` : 'within 50 m'} from ${assessment.zoneName || 'a mapped HPOZ'}. Assess scale, interface, and streetscape compatibility prior to submission.`,
      requiredDocuments: [
        'Streetscape elevation and contextual photographs showing HPOZ interface',
      ],
      severity: 'advisory',
    });
  }

  if (assessment.section34.section34Triggered) {
    items.push({
      id: 'hwc-section34-permit',
      clause: 'NHRA §34(1)',
      authority: 'Heritage Western Cape (HWC)',
      title: 'Heritage Western Cape (HWC) Section 34 Alteration / Demolition Permit (structure >= 60 years)',
      guidance:
        'No person may alter or demolish any structure or part of a structure older than 60 years without a formal HWC Section 34 permit.',
      requiredDocuments: [
        'Completed HWC Section 34 Application Form',
        'Measured existing and proposed architectural drawings',
        'Annotated interior, exterior, and streetscape photographs',
        'Historical / archival building records and owner power of attorney',
      ],
      severity: 'mandatory',
    });
  } else if (assessment.section34.source === 'unverified') {
    items.push({
      id: 'hwc-section34-age-verification',
      clause: 'NHRA §34(1)',
      authority: 'Heritage Western Cape (HWC)',
      title: 'Verify structure construction date prior to alteration or demolition (NHRA Section 34 applies province-wide)',
      guidance:
        'Construction date is unverified. Confirm original building plan approval date from City archives or aerial photography before any demolition or alteration; if >= 60 years, a full HWC Section 34 permit is mandatory.',
      requiredDocuments: [
        'Original CoCT approved building plan / archival date verification',
        'Site photographs confirming existing fabric age',
      ],
      severity: 'conditional',
    });
  }

  if (section38.triggered) {
    const clauseList = section38.triggeredClauses.map((c) => c.clause).join(', ');
    const labelList = section38.triggeredClauses.map((c) => c.label).join('; ');
    items.push({
      id: 'hwc-section38-nid',
      clause: clauseList,
      authority: 'Heritage Western Cape (HWC)',
      title: `Notice of Intent to Develop (NID) to Heritage Western Cape under ${clauseList} (${labelList})`,
      guidance:
        'Submit a formal Section 38(1) Notice of Intent to Develop to HWC at the earliest stage of development planning. HWC will advise within 14 days whether a Heritage Impact Assessment (HIA) is required.',
      requiredDocuments: [
        'Completed HWC Section 38(1) Notice of Intent to Develop (NID) Form',
        '1:50,000 locality map, aerial imagery, and Surveyor-General (SG) diagram',
        'Concise development proposal describing footprint, extent, and triggered activities',
        'High-resolution site and surrounding context photographs',
      ],
      severity: 'mandatory',
    });
  }

  if (items.length === 0) {
    items.push({
      id: 'nbr-standard-submission',
      clause: 'NBR / NHRA §34',
      authority: 'City of Cape Town Building Development Management',
      title: 'Standard National Building Regulations (NBR) submission — confirm structure age under NHRA Section 34',
      guidance:
        'No mapped HPOZ or Section 38 trigger is currently active, but no parcel is heritage-clear. Confirm structure age before alteration or demolition.',
      requiredDocuments: [
        'Standard NBR building plan submission pack',
        'Confirmation of structure age (< 60 years) if alterations are proposed',
      ],
      severity: 'advisory',
    });
  }

  return items;
}

export function deriveRequiredApprovals(
  assessment: HeritageStatusResult,
  section38: boolean | NhraSection38Evaluation
): string[] {
  const evaluation: NhraSection38Evaluation =
    typeof section38 === 'boolean'
      ? {
          triggered: section38,
          triggeredClauses: section38
            ? [
                {
                  triggerId: 'siteExtentOver5000m2',
                  clause: 'NHRA §38(1)(c)(i)',
                  label: 'Site extent > 5,000 m²',
                  reason: 'Site extent exceeds 5,000 m².',
                },
              ]
            : [],
          summary: section38 ? 'NID required under NHRA §38(1)(c)(i).' : 'No Section 38 trigger active.',
        }
      : section38;

  return deriveStatutoryApprovalChecklist(assessment, evaluation).map((item) => item.title);
}

export function buildHpozMetadataEntries(assessment: HeritageStatusResult): HpozMetadataEntry[] {
  const candidates: Array<{
    key: HpozMetadataEntry['key'];
    label: string;
    value: string | null | undefined;
  }> = [
    { key: 'managementLevel', label: 'Management Level', value: assessment.managementLevel },
    {
      key: 'statementOfSignificance',
      label: 'Statement of Significance',
      value: assessment.statementOfSignificance,
    },
    { key: 'specialProvisions', label: 'Special Provisions', value: assessment.specialProvisions },
    { key: 'planNumber', label: 'Plan Number', value: assessment.planNumber },
    { key: 'fileNumber', label: 'File Number', value: assessment.fileNumber },
  ];

  const entries: HpozMetadataEntry[] = [];
  for (const item of candidates) {
    if (typeof item.value === 'string' && item.value.trim().length > 0) {
      entries.push({
        key: item.key,
        label: item.label,
        value: item.value.trim(),
      });
    }
  }
  return entries;
}
