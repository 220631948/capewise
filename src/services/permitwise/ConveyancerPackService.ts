/**
 * ============================================================
 * FILE: src/services/permitwise/ConveyancerPackService.ts
 * PURPOSE:
 *   Builds POPIA-safe Conveyancer's Certificate Packs summarizing parcel
 *   identity, DMS 2015 subdivision feasibility, recorded Deed of Transfer
 *   T-numbers, registered servitudes, MPBL s42(g) restrictive clauses,
 *   MPBL s137 clearance milestones, and statutory blocker reconciliation.
 *
 * RESPONSIBILITIES:
 *   - Enforce POPIA separable identity: strip and redact any natural-person
 *     owner names from exported packs and canonical digests
 *   - Validate optional EPSG:4326 [longitude, latitude] coordinates (reject [0,0])
 *   - Reconcile automated StatutoryHardBlockerService advisories with manual
 *     title-deed searches so conveyancers can distinguish unscreened layers
 *     from manually verified deeds
 *   - Format packs as structured JSON or printable Markdown with safe-harbor
 *     statutory disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Browser-safe and Node-testable export service consumed by
 *   ConveyancingRegisterPanel.tsx and unit tests.
 *
 * KEY ELEMENTS:
 *   - buildConveyancerCertificatePack(input)
 *   - formatConveyancerPackAsMarkdown(pack)
 *   - buildConveyancerPackExport(input, format)
 *
 * DEPENDENCIES:
 *   - @/types/conveyancing
 *   - @/types/subdivisionYield
 *   - @/utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: ConveyancerPackInput (parcel identity + optional subdivision + register + blocker verdict)
 *   Output: POPIA-scrubbed ConveyancerCertificatePack + downloadable JSON/Markdown string
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for subdivision yield and conveyancing workspace.
 * ============================================================
 */

import {
  createEmptyConveyancingRegister,
  summarizeConveyancingClearance,
  type ConveyancingRegister,
  type ConveyancingClearanceSummary,
} from '@/types/conveyancing';
import type { SubdivisionYieldResult } from '@/types/subdivisionYield';
import { isValidLngLat, NULL_ISLAND_EPSILON_EXACT } from '@/utils/coordinateGuards';

export const POPIA_REDACTED_OWNER_TOKEN = 'REDACTED_UNDER_POPIA_SEPARABLE_IDENTITY';

export const CONVEYANCER_PACK_DISCLAIMERS: string[] = [
  'Indicative statutory intelligence only. This pack does not constitute a formal City of Cape Town zoning certificate, Surveyor-General diagram approval, Deeds Office printout, or SACPLAN / conveyancer legal sign-off.',
  'POPIA Separable Identity: Natural-person registered owner names and personal identity numbers are excluded from this export to preserve privacy compliance (POPIA s14 / s24).',
  'Automated GIS screening cannot detect unmapped servitudes or private title-deed covenants. All title-deed T-numbers, servitudes, and MPBL s42(g) conditions require verification against the Cape Town Deeds Registry.',
];

export interface ConveyancerPackParcelInput {
  parcelId?: string;
  erfNumber: string;
  sg26Code?: string;
  suburb: string;
  municipality?: string;
  areaSqm?: number;
  zoningCode?: string | null;
  coordinates?: [number, number];
  /**
   * Optional raw owner name fields that may arrive from upstream parcel records.
   * These are ALWAYS stripped and redacted during pack assembly under POPIA.
   */
  registeredOwner?: string | null;
  ownerName?: string | null;
  naturalPersonIdentity?: string | null;
}

export interface AutomatedBlockerSummaryInput {
  verdict?: string;
  approvalPathway?: string;
  hasUnverifiedCoreLayers?: boolean;
  advisoryDisclaimer?: string;
}

export interface ConveyancerPackInput {
  parcel: ConveyancerPackParcelInput;
  register?: ConveyancingRegister | null;
  subdivisionResult?: SubdivisionYieldResult | null;
  automatedBlocker?: AutomatedBlockerSummaryInput | null;
  projectTitle?: string;
  generatedAt?: string;
}

export interface ConveyancerCertificatePack {
  packId: string;
  schemaVersion: '1.0.0';
  generatedAt: string;
  projectTitle?: string;
  popiaRedactionApplied: true;
  redactedFields: string[];
  parcelIdentity: {
    parcelId?: string;
    erfNumber: string;
    sg26Code: string;
    suburb: string;
    municipality: string;
    areaSqm: number | null;
    zoningCode: string;
    coordinates?: [number, number];
    registeredOwner: typeof POPIA_REDACTED_OWNER_TOKEN;
  };
  clearanceSummary: ConveyancingClearanceSummary;
  statutoryBlockerReconciliation: {
    automatedGisVerdict: string;
    automatedLayersUnverified: boolean;
    manualDeedSearchCompleted: boolean;
    reconciliationGuidance: string;
  };
  subdivisionSummary: {
    evaluated: boolean;
    status?: string;
    targetPortions?: number;
    maxCompliantPortions?: number;
    minErfSizeSqm?: number | null;
    panhandleWidthBandM?: string | null;
    warningCount: number;
    warnings: Array<{ code: string; severity: string; title: string; detail: string }>;
    requiredApplications: Array<{ code: string; label: string }>;
  };
  conveyancingRegister: {
    deedSearchCompleted: boolean;
    deedSearchDate?: string;
    titleDeeds: ConveyancingRegister['titleDeeds'];
    servitudes: ConveyancingRegister['servitudes'];
    restrictiveClauses: ConveyancingRegister['restrictiveClauses'];
    s137Milestones: ConveyancingRegister['s137Milestones'];
  };
  statutoryDisclaimers: string[];
}

function sanitizeFreeText(text: string | undefined, ownerTokens: string[]): string | undefined {
  if (!text) return text;
  let cleaned = text;
  for (const token of ownerTokens) {
    const trimmed = token.trim();
    if (trimmed.length >= 3) {
      const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      cleaned = cleaned.replace(new RegExp(escaped, 'gi'), POPIA_REDACTED_OWNER_TOKEN);
    }
  }
  return cleaned;
}

export function buildConveyancerCertificatePack(
  input: ConveyancerPackInput
): ConveyancerCertificatePack {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const safeRegister = input.register ?? createEmptyConveyancingRegister({
    parcelId: input.parcel.parcelId,
    erfNumber: input.parcel.erfNumber,
    sg26Code: input.parcel.sg26Code,
  });

  const redactedFields: string[] = ['registeredOwner', 'ownerName', 'naturalPersonIdentity'];
  const ownerTokens = [
    input.parcel.registeredOwner ?? '',
    input.parcel.ownerName ?? '',
    input.parcel.naturalPersonIdentity ?? '',
  ].filter((t) => t.trim().length > 0);

  const coords = input.parcel.coordinates;
  const validCoords =
    Array.isArray(coords) &&
    coords.length === 2 &&
    isValidLngLat(coords[0], coords[1], NULL_ISLAND_EPSILON_EXACT)
      ? coords
      : undefined;

  const clearanceSummary = summarizeConveyancingClearance(safeRegister);
  const automatedVerdict = input.automatedBlocker?.verdict ?? 'INSUFFICIENT_EVIDENCE';
  const automatedLayersUnverified =
    input.automatedBlocker?.hasUnverifiedCoreLayers ??
    automatedVerdict === 'INSUFFICIENT_EVIDENCE';

  const reconciliationGuidance = clearanceSummary.deedSearchCompleted
    ? automatedLayersUnverified
      ? 'Manual Deeds Office title-deed search is recorded in this register, whereas automated municipal GIS layers remain unscreened. Retain specialist spatial verification alongside cleared deeds.'
      : 'Both automated GIS screening and manual title-deed search have been logged. Final clearance remains subject to municipal and Deeds Office sign-off.'
    : 'Manual title-deed search is still pending. Automated GIS screening cannot detect unmapped servitudes or private title-deed covenants.';

  const sanitizedDeeds = (safeRegister.titleDeeds ?? []).map((deed) => ({
    ...deed,
    notes: sanitizeFreeText(deed.notes, ownerTokens),
  }));

  const sanitizedServitudes = (safeRegister.servitudes ?? []).map((srv) => ({
    ...srv,
    description: sanitizeFreeText(srv.description, ownerTokens) ?? srv.description,
    notes: sanitizeFreeText(srv.notes, ownerTokens),
  }));

  const sanitizedClauses = (safeRegister.restrictiveClauses ?? []).map((clause) => ({
    ...clause,
    summary: sanitizeFreeText(clause.summary, ownerTokens) ?? clause.summary,
    notes: sanitizeFreeText(clause.notes, ownerTokens),
  }));

  const sanitizedMilestones = (safeRegister.s137Milestones ?? []).map((m) => ({
    ...m,
    notes: sanitizeFreeText(m.notes, ownerTokens),
  }));

  const sub = input.subdivisionResult;
  const erfClean = (input.parcel.erfNumber || 'UNKNOWN').replace(/[^A-Za-z0-9_-]/g, '');
  const stamp = generatedAt.slice(0, 10).replace(/-/g, '');

  return {
    packId: `CCP-${erfClean}-${stamp}`,
    schemaVersion: '1.0.0',
    generatedAt,
    projectTitle: input.projectTitle,
    popiaRedactionApplied: true,
    redactedFields,
    parcelIdentity: {
      parcelId: input.parcel.parcelId,
      erfNumber: input.parcel.erfNumber || 'Unknown',
      sg26Code: input.parcel.sg26Code || safeRegister.sg26Code || 'UNSPECIFIED',
      suburb: input.parcel.suburb || 'Cape Town',
      municipality: input.parcel.municipality || 'City of Cape Town',
      areaSqm:
        typeof input.parcel.areaSqm === 'number' && Number.isFinite(input.parcel.areaSqm)
          ? input.parcel.areaSqm
          : null,
      zoningCode: (input.parcel.zoningCode || 'UNVERIFIED').trim().toUpperCase(),
      coordinates: validCoords,
      registeredOwner: POPIA_REDACTED_OWNER_TOKEN,
    },
    clearanceSummary,
    statutoryBlockerReconciliation: {
      automatedGisVerdict: automatedVerdict,
      automatedLayersUnverified,
      manualDeedSearchCompleted: clearanceSummary.deedSearchCompleted,
      reconciliationGuidance,
    },
    subdivisionSummary: sub
      ? {
          evaluated: true,
          status: sub.status,
          targetPortions: sub.targetPortions,
          maxCompliantPortions: sub.maxCompliantPortions,
          minErfSizeSqm: sub.appliedRules.minErfSizeSqm,
          panhandleWidthBandM:
            sub.appliedRules.panhandleMinWidthM !== null &&
            sub.appliedRules.panhandleMaxWidthM !== null
              ? `${sub.appliedRules.panhandleMinWidthM}-${sub.appliedRules.panhandleMaxWidthM} m`
              : null,
          warningCount: sub.warnings.length,
          warnings: sub.warnings.map((w) => ({
            code: w.code,
            severity: w.severity,
            title: w.title,
            detail: w.detail,
          })),
          requiredApplications: sub.requiredApplications.map((a) => ({
            code: a.code,
            label: a.label,
          })),
        }
      : {
          evaluated: false,
          warningCount: 0,
          warnings: [],
          requiredApplications: [],
        },
    conveyancingRegister: {
      deedSearchCompleted: safeRegister.deedSearchCompleted,
      deedSearchDate: safeRegister.deedSearchDate,
      titleDeeds: sanitizedDeeds,
      servitudes: sanitizedServitudes,
      restrictiveClauses: sanitizedClauses,
      s137Milestones: sanitizedMilestones,
    },
    statutoryDisclaimers: [...CONVEYANCER_PACK_DISCLAIMERS],
  };
}

export function formatConveyancerPackAsMarkdown(pack: ConveyancerCertificatePack): string {
  const lines: string[] = [
    `# Conveyancer's Certificate Pack — ERF ${pack.parcelIdentity.erfNumber}`,
    '',
    `- **Pack ID**: ${pack.packId}`,
    `- **Generated**: ${pack.generatedAt}`,
    `- **POPIA Redaction**: Applied (Natural-person owner identity excluded)`,
    ...(pack.projectTitle ? [`- **Project**: ${pack.projectTitle}`] : []),
    '',
    '## 1. Parcel Identity',
    `- **ERF Number**: ${pack.parcelIdentity.erfNumber}`,
    `- **SG26 Code**: ${pack.parcelIdentity.sg26Code}`,
    `- **Suburb / Municipality**: ${pack.parcelIdentity.suburb}, ${pack.parcelIdentity.municipality}`,
    `- **Zoning Code**: ${pack.parcelIdentity.zoningCode}`,
    `- **Extent**: ${pack.parcelIdentity.areaSqm !== null ? `${pack.parcelIdentity.areaSqm} m²` : 'Unspecified'}`,
    `- **Registered Owner**: ${pack.parcelIdentity.registeredOwner}`,
    '',
    '## 2. Statutory Blocker & Conveyancing Reconciliation',
    `- **Automated GIS Screening Verdict**: ${pack.statutoryBlockerReconciliation.automatedGisVerdict}`,
    `- **Manual Title-Deed Search Completed**: ${pack.statutoryBlockerReconciliation.manualDeedSearchCompleted ? 'Yes' : 'No'}`,
    `- **Register Clearance Status**: ${pack.clearanceSummary.overallStatus}`,
    `- **Guidance**: ${pack.statutoryBlockerReconciliation.reconciliationGuidance}`,
    '',
    '## 3. DMS 2015 Subdivision Summary',
  ];

  if (pack.subdivisionSummary.evaluated) {
    lines.push(
      `- **Eligibility Status**: ${pack.subdivisionSummary.status}`,
      `- **Target Portions**: ${pack.subdivisionSummary.targetPortions} (Max indicative compliant: ${pack.subdivisionSummary.maxCompliantPortions})`,
      `- **Applied Minimum Erf Size**: ${pack.subdivisionSummary.minErfSizeSqm !== null && pack.subdivisionSummary.minErfSizeSqm !== undefined ? `${pack.subdivisionSummary.minErfSizeSqm} m²` : 'Unverified (Fail-Closed)'}`,
      `- **Panhandle Width Band**: ${pack.subdivisionSummary.panhandleWidthBandM ?? 'Unverified'}`
    );
    if (pack.subdivisionSummary.warnings.length > 0) {
      lines.push('', '### Warnings');
      for (const w of pack.subdivisionSummary.warnings) {
        lines.push(`- **[${w.severity.toUpperCase()}] ${w.title}**: ${w.detail}`);
      }
    }
  } else {
    lines.push('- No subdivision simulation attached to this export.');
  }

  lines.push('', '## 4. Title Deeds Recorded');
  if (pack.conveyancingRegister.titleDeeds.length === 0) {
    lines.push('- No Deed of Transfer T-numbers recorded yet.');
  } else {
    for (const deed of pack.conveyancingRegister.titleDeeds) {
      lines.push(
        `- **${deed.deedNumber}** | SG26: ${deed.sg26Code || 'N/A'} | Diagram: ${deed.sgDiagramRef || 'N/A'} | Status: **${deed.verificationStatus}**`
      );
    }
  }

  lines.push('', '## 5. Registered Servitudes');
  if (pack.conveyancingRegister.servitudes.length === 0) {
    lines.push('- No servitudes recorded.');
  } else {
    for (const srv of pack.conveyancingRegister.servitudes) {
      lines.push(
        `- **${srv.deedReference}** (${srv.servitudeType}) — Beneficiary: ${srv.beneficiary} | Status: **${srv.clearanceStatus}** — ${srv.description}`
      );
    }
  }

  lines.push('', '## 6. MPBL s42(g) Restrictive Title-Deed Clauses');
  if (pack.conveyancingRegister.restrictiveClauses.length === 0) {
    lines.push('- No restrictive title-deed clauses recorded.');
  } else {
    for (const clause of pack.conveyancingRegister.restrictiveClauses) {
      lines.push(
        `- **${clause.clauseReference}** | Subdivision Ban: ${clause.imposesSubdivisionBan ? 'Yes' : 'No'} | MPBL s42(g) Required: ${clause.requiresMpblS42gRemoval ? 'Yes' : 'No'} | Status: **${clause.clearanceStatus}** — ${clause.summary}`
      );
    }
  }

  lines.push('', '## 7. MPBL s137 Subdivision Clearance Milestones');
  for (const m of pack.conveyancingRegister.s137Milestones) {
    lines.push(
      `- **${m.label}** (${m.statutoryRef}) — Status: **${m.status}**${m.referenceNumber ? ` | Ref: ${m.referenceNumber}` : ''}`
    );
  }

  lines.push('', '## 8. Statutory Disclaimers & Safe Harbor');
  for (const d of pack.statutoryDisclaimers) {
    lines.push(`- ${d}`);
  }

  return lines.join('\n');
}

export function buildConveyancerPackExport(
  input: ConveyancerPackInput,
  format: 'json' | 'markdown'
): { pack: ConveyancerCertificatePack; filename: string; content: string; mimeType: string } {
  const pack = buildConveyancerCertificatePack(input);
  const safeBase = pack.packId.toLowerCase();

  if (format === 'markdown') {
    return {
      pack,
      filename: `${safeBase}.md`,
      content: formatConveyancerPackAsMarkdown(pack),
      mimeType: 'text/markdown;charset=utf-8',
    };
  }

  return {
    pack,
    filename: `${safeBase}.json`,
    content: JSON.stringify(pack, null, 2),
    mimeType: 'application/json;charset=utf-8',
  };
}
