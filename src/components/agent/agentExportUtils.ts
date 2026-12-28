/**
 * ============================================================
 * FILE: src/components/agent/agentExportUtils.ts
 * PURPOSE:
 *   Client-side deliverable exporters and POPIA redaction helpers for
 *   UnifiedIntelligenceRail: Markdown briefs (.md), GeoJSON FeatureCollection
 *   bundles (.geojson), and cryptographically sealed PDF dossiers (.pdf)
 *   compiled via POST /api/permitwise/parcels/:sg26/dossier/compile and
 *   dynamically rendered with dossierPdfService (keeping pdf-lib lazy).
 *
 * RESPONSIBILITIES:
 *   - Recursively scrub POPIA-sensitive owner fields from all exported
 *     Markdown, GeoJSON, and PDF payloads.
 *   - Build structured Markdown due-diligence briefs with steps, assertions,
 *     sources, and final answer.
 *   - Build RFC 7946 GeoJSON FeatureCollections matching scratchpad features
 *     with provenance metadata.
 *   - Compile and render cryptographically sealed PDF dossiers when parcel
 *     context is available.
 *
 * ARCHITECTURE ROLE:
 *   Export utility consumed by UnifiedIntelligenceRail footer Export menu.
 *   Never statically imports pdf-lib so MapPage bundle size is unaffected.
 *
 * KEY ELEMENTS:
 *   - scrubExportPii
 *   - buildAgentMarkdownBrief
 *   - buildAgentGeoJsonBundle
 *   - exportSealedAgentDossierPdf
 *   - triggerBrowserDownload
 *
 * DEPENDENCIES:
 *   - geojson (Feature, FeatureCollection, MultiPolygon, Polygon)
 *   - @/agent-core/types (EvidenceItem, ToolResult, VisibleBounds)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - ./agentContextTypes (SelectedParcelContext)
 *   - dynamic import: @/services/dossierPdfService (buildDossierPdfFromPayload)
 *
 * DATA FLOW:
 *   Input: Completed agent run state, scratchpad features, parcel/spatial context.
 *   Output: Redacted Markdown string, GeoJSON FeatureCollection, or sealed PDF bytes.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for Markdown, GeoJSON, and sealed PDF export.
 * ============================================================
 */

import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { EvidenceItem, ToolResult, VisibleBounds } from '@/agent-core/types';
import type { FeasibilityDossierPayload } from '@/services/permitwise/FeasibilityDossierService';
import { resolveApiUrl } from '@/utils/apiConfig';
import type { SelectedParcelContext } from './agentContextTypes';

const POPIA_SENSITIVE_KEYS = new Set([
  'owner',
  'ownername',
  'ownertype',
  'ownershipcategory',
  'idnumber',
  'contactnotes',
  'privateannotations',
  'registeredowner',
  'owneremail',
  'ownerphone',
]);

const POPIA_INLINE_LINE_PATTERN =
  /^(\s*(?:[-*]\s*)?(?:registered\s+)?owner(?:\s+name|\s+email|\s+phone|\s+type)?|id\s*number)\s*:\s*.+$/gim;

/**
 * Recursively removes POPIA-sensitive owner and identity fields from any
 * export payload object or array.
 */
export function scrubExportPii<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.replace(POPIA_INLINE_LINE_PATTERN, '$1: [REDACTED]') as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubExportPii(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      const normalizedKey = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
      if (POPIA_SENSITIVE_KEYS.has(normalizedKey)) {
        continue;
      }
      out[key] = scrubExportPii(val);
    }
    return out as T;
  }
  return value;
}

export interface ExportableStep {
  stepId: string;
  toolName: string;
  rationale: string;
  status: string;
  durationMs?: number;
  error?: string;
  input?: Record<string, unknown>;
  result?: ToolResult;
}

export interface AgentBriefExportInput {
  query: string;
  steps: ExportableStep[];
  evidence: EvidenceItem[];
  finalAnswer: string | null;
  parcelContext?: SelectedParcelContext | null;
  center?: [number, number];
  visibleBounds?: VisibleBounds;
  activeLayers?: string[];
  aoiGeometry?: Polygon | MultiPolygon;
  generatedAt?: string;
}

/**
 * Generates a POPIA-redacted Markdown brief containing query, spatial context,
 * execution steps, captured evidence assertions/sources, and final answer.
 */
export function buildAgentMarkdownBrief(input: AgentBriefExportInput): string {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const lines: string[] = [];

  lines.push('# CapeWise Spatial Due-Diligence Brief');
  lines.push('');
  lines.push(`- **Generated:** ${generatedAt}`);
  lines.push(`- **Query:** ${scrubExportPii(input.query)}`);

  if (input.parcelContext?.erfNo || input.parcelContext?.suburb || input.parcelContext?.sg26Code) {
    const parcelParts = [
      input.parcelContext.erfNo ? `ERF ${input.parcelContext.erfNo}` : null,
      input.parcelContext.suburb || null,
      input.parcelContext.sg26Code ? `SG26 ${input.parcelContext.sg26Code}` : null,
    ].filter(Boolean);
    lines.push(`- **Parcel Context:** ${scrubExportPii(parcelParts.join(' · '))}`);
  }

  const effectiveCenter = input.parcelContext?.center ?? input.center;
  if (effectiveCenter) {
    lines.push(
      `- **Coordinates (EPSG:4326):** ${effectiveCenter[0].toFixed(6)}, ${effectiveCenter[1].toFixed(6)}`
    );
  }
  if (input.activeLayers && input.activeLayers.length > 0) {
    lines.push(`- **Active Map Layers:** ${input.activeLayers.join(', ')}`);
  }
  if (input.aoiGeometry) {
    lines.push(`- **Area of Interest:** Drawn ${input.aoiGeometry.type} attached`);
  }
  if (input.visibleBounds) {
    lines.push(
      `- **Visible Bounds:** SW [${input.visibleBounds[0][0].toFixed(4)}, ${input.visibleBounds[0][1].toFixed(4)}] to NE [${input.visibleBounds[1][0].toFixed(4)}, ${input.visibleBounds[1][1].toFixed(4)}]`
    );
  }

  lines.push('');
  lines.push('## Synthesized Spatial Insight');
  lines.push('');
  lines.push(
    input.finalAnswer
      ? scrubExportPii(input.finalAnswer)
      : 'No synthesized answer recorded for this run.'
  );

  lines.push('');
  lines.push(`## Execution Steps (${input.steps.length})`);
  lines.push('');
  if (input.steps.length === 0) {
    lines.push('_No execution steps recorded._');
  } else {
    for (const step of input.steps) {
      const durationLabel =
        step.durationMs !== undefined ? ` (${step.durationMs}ms)` : '';
      lines.push(
        `- **Step ${step.stepId} — \`${step.toolName}\`** [${step.status}]${durationLabel}: ${scrubExportPii(step.rationale)}`
      );
      if (step.input && Object.keys(step.input).length > 0) {
        const safeInput = scrubExportPii(step.input);
        lines.push(`  - Parameters: \`${JSON.stringify(safeInput)}\``);
      }
      if (step.error) {
        lines.push(`  - Error: ${scrubExportPii(step.error)}`);
      }
    }
  }

  lines.push('');
  lines.push(`## Captured Evidence & Citations (${input.evidence.length})`);
  lines.push('');
  if (input.evidence.length === 0) {
    lines.push('_No verifiable evidence items captured._');
  } else {
    for (const item of input.evidence) {
      const sourceLink = item.sourceUrl ? ` ([Source](${item.sourceUrl}))` : '';
      lines.push(
        `### ${item.toolName} — Tier ${item.tier} (${item.confidence} confidence)`
      );
      lines.push(`- **Source:** ${scrubExportPii(item.source)}${sourceLink}`);
      lines.push(`- **Captured:** ${item.capturedAt}`);
      for (const assertion of item.assertions) {
        lines.push(`- ${scrubExportPii(assertion)}`);
      }
      lines.push('');
    }
  }

  lines.push('---');
  lines.push(
    '_Advisory: Indicative spatial intelligence generated by CapeWise. Private owner fields are redacted in accordance with POPIA. Verify all statutory rights against official municipal certificates._'
  );
  lines.push('');

  return lines.join('\n');
}

/**
 * Generates a POPIA-redacted GeoJSON FeatureCollection matching scratchpad
 * features with provenance properties attached to every feature.
 */
export function buildAgentGeoJsonBundle(input: {
  scratchpadFeatures: FeatureCollection;
  query: string;
  evidence: EvidenceItem[];
  parcelContext?: SelectedParcelContext | null;
  exportedAt?: string;
}): FeatureCollection {
  const exportedAt = input.exportedAt ?? new Date().toISOString();
  const sources = [...new Set(input.evidence.map((e) => e.source).filter(Boolean))];

  const features: Feature[] = input.scratchpadFeatures.features.map((feature) => {
    const cleanProps = scrubExportPii(
      feature.properties && typeof feature.properties === 'object'
        ? { ...(feature.properties as Record<string, unknown>) }
        : {}
    );
    return {
      ...feature,
      properties: {
        ...cleanProps,
        capewiseProvenance: {
          exportedAt,
          agentQuery: scrubExportPii(input.query),
          evidenceSources: sources,
          ...(input.parcelContext?.erfNo ? { erfNo: input.parcelContext.erfNo } : {}),
          ...(input.parcelContext?.suburb ? { suburb: input.parcelContext.suburb } : {}),
        },
      },
    };
  });

  return {
    type: 'FeatureCollection',
    features,
  };
}

export interface SealedPdfExportInput {
  parcelContext: SelectedParcelContext;
  center?: [number, number];
  query: string;
  finalAnswer: string | null;
  evidence: EvidenceItem[];
}

/**
 * Compiles a cryptographically sealed feasibility dossier on the server via
 * POST /api/permitwise/parcels/:sg26/dossier/compile and renders the A4 PDF
 * via dynamically imported dossierPdfService (keeping pdf-lib out of MapPage).
 */
export async function exportSealedAgentDossierPdf(
  input: SealedPdfExportInput
): Promise<{ bytes: Uint8Array; filename: string; shortCode: string }> {
  const { parcelContext, center, query, finalAnswer, evidence } = input;
  const effectiveCenter = parcelContext.center ?? center;
  const erfNo = (parcelContext.erfNo || '').trim();
  const sg26 = (parcelContext.sg26Code || (erfNo ? `ERF-${erfNo}` : '')).trim();

  if (!sg26) {
    throw new Error('Parcel context (ERF number or SG26 code) is required for a sealed PDF dossier.');
  }

  const scrubbedFeature = scrubExportPii({
    id: sg26,
    sg26Code: sg26,
    erfNumber: erfNo || sg26,
    suburb: parcelContext.suburb || 'Cape Town Metro',
    allotmentArea: parcelContext.suburb || 'Cape Town Metro',
    address: parcelContext.address,
    zoning: parcelContext.zoning || 'SR1',
    areaSqm: parcelContext.areaSqm,
    lastValuation: parcelContext.lastValuation,
    center: effectiveCenter
      ? { lng: effectiveCenter[0], lat: effectiveCenter[1] }
      : undefined,
  });

  const compileUrl = resolveApiUrl(
    `/api/permitwise/parcels/${encodeURIComponent(sg26)}/dossier/compile`
  );
  const resp = await fetch(compileUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      feature: scrubbedFeature,
      profile: 'TIER_1_FACTUAL',
    }),
  });

  const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
  if (!resp.ok || !body || typeof body !== 'object' || !('property' in body)) {
    const errMsg =
      (body && typeof body.error === 'string' && body.error.trim()) ||
      `Failed to compile sealed dossier (HTTP ${resp.status}).`;
    throw new Error(errMsg);
  }

  const compiledPayload = scrubExportPii(body as unknown as FeasibilityDossierPayload);
  const redactedNotes = scrubExportPii(
    [
      `Agent Query: ${query}`,
      finalAnswer ? `Findings: ${finalAnswer.slice(0, 800)}` : null,
      evidence.length > 0
        ? `Evidence Sources: ${[...new Set(evidence.map((e) => e.source))].join('; ')}`
        : null,
    ]
      .filter(Boolean)
      .join('\n')
  );

  const { buildDossierPdfFromPayload } = await import('@/services/dossierPdfService');
  const bytes = await buildDossierPdfFromPayload(compiledPayload, {
    notes: redactedNotes,
  });

  const safeSlug = sg26.replace(/[^a-zA-Z0-9_-]/g, '_');
  const shortCode = compiledPayload.legalAndProvenance?.shortCode || 'SEALED';
  return {
    bytes,
    filename: `CapeWise_Dossier_${safeSlug}_${shortCode}.pdf`,
    shortCode,
  };
}

/**
 * Triggers a browser file download from a Blob without leaking object URLs.
 */
export function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
