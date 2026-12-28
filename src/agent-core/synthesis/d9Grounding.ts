/**
 * ============================================================
 * FILE: src/agent-core/synthesis/d9Grounding.ts
 * PURPOSE:
 *   D9 evidence grounding validator and deterministic prose synthesizer
 *   for CapeWise agent-core. Enforces that no unverified numeric
 *   valuations, zoning codes, areas, or coordinates are asserted without
 *   Tier-0 or Tier-1 evidence, and appends canonical source attribution
 *   and municipal advisory notices.
 * ============================================================
 */

import type {
  AgentBadge,
  AgentStepResult,
  EvidenceItem,
} from '../types';

export const CANONICAL_MUNICIPAL_ADVISORY =
  'Advisory: AI-generated insights are indicative and advisory. Always verify against official municipal certificates.';

export const D9_UNVERIFIED_SOURCE_NOTICE =
  'Sources: none. No tier-0 (computed) or tier-1 (open data) evidence was produced for this answer, so treat every figure above as unverified and confirm it against the municipal source.';

// Patterns detecting factual claims prohibited by D9 when no Tier-0/1 evidence exists.
const UNGROUNDED_VALUATION_PATTERN =
  /(?:(?<![A-Za-z])R\s?\d[\d,.\s]{0,16}(?:\s?(?:k|m|b|million|billion|thousand))?\b|\bZAR\s?\d[\d,.\s]{0,16}\b)/i;
const UNGROUNDED_ZONING_PATTERN =
  /\b(?:SR[12]|GR[1-6]|GB[1-7]|MU[1-3]|CO[12]|GI[12]|TR[12]|OS[12]|LB[12]|AG1?)\b/;
const UNGROUNDED_AREA_PATTERN =
  /\b\d[\d,.]{0,12}\s?(?:m2|m²|sqm|sq\.?\s?m|ha|hectares?)\b/i;
const UNGROUNDED_COORD_PATTERN =
  /(?:\[\s*-?\d{1,3}\.\d{2,}\s*,\s*-?\d{1,3}\.\d{2,}\s*\]|-?3[34]\.\d{2,}\s*[,;\s]+\s*18\.\d{2,}|18\.\d{2,}\s*[,;\s]+\s*-?3[34]\.\d{2,})/;

export interface D9GroundingResult {
  ok: boolean;
  reason?: string;
}

export function getGroundedEvidence(evidence: EvidenceItem[]): EvidenceItem[] {
  return evidence.filter((item) => item.tier === 0 || item.tier === 1);
}

/**
 * Verifies that a synthesized LLM response obeys D9 evidence rules:
 * - Without Tier-0 or Tier-1 evidence, rejects assertions of numeric
 *   valuations, zoning codes, areas, or coordinates.
 * - With Tier-0 or Tier-1 evidence, ensures non-empty text.
 */
export function verifyD9Grounding(
  text: string,
  evidence: EvidenceItem[]
): D9GroundingResult {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'Synthesized text is empty' };
  }

  const grounded = getGroundedEvidence(evidence);
  if (grounded.length === 0) {
    if (UNGROUNDED_VALUATION_PATTERN.test(trimmed)) {
      return {
        ok: false,
        reason: 'D9 violation: asserted numeric valuation without Tier-0/1 evidence',
      };
    }
    if (UNGROUNDED_ZONING_PATTERN.test(trimmed)) {
      return {
        ok: false,
        reason: 'D9 violation: asserted zoning code without Tier-0/1 evidence',
      };
    }
    if (UNGROUNDED_AREA_PATTERN.test(trimmed)) {
      return {
        ok: false,
        reason: 'D9 violation: asserted land area without Tier-0/1 evidence',
      };
    }
    if (UNGROUNDED_COORD_PATTERN.test(trimmed)) {
      return {
        ok: false,
        reason: 'D9 violation: asserted coordinates without Tier-0/1 evidence',
      };
    }
  }

  return { ok: true };
}

function summarizeJsonPayload(toolName: string, data: unknown): string | null {
  if (data === null || data === undefined) return null;
  if (typeof data !== 'object') {
    return `${toolName}: ${String(data)}`;
  }

  const record = data as Record<string, unknown>;

  if (Array.isArray(record.features)) {
    const count = record.features.length;
    return `${toolName}: returned ${count} geospatial ${count === 1 ? 'feature' : 'features'}.`;
  }

  if (typeof record.type === 'string' && record.type === 'Feature' && record.geometry) {
    const geomType =
      typeof (record.geometry as Record<string, unknown>).type === 'string'
        ? String((record.geometry as Record<string, unknown>).type)
        : 'geometry';
    return `${toolName}: produced ${geomType} feature.`;
  }

  const summaryParts: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (
      value === null ||
      value === undefined ||
      key === 'geometry' ||
      key === 'features' ||
      key === 'items'
    ) {
      continue;
    }
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      const rendered = String(value).trim();
      if (rendered.length > 0 && rendered.length <= 120) {
        summaryParts.push(`${key}=${rendered}`);
      }
    }
    if (summaryParts.length >= 5) break;
  }

  if (summaryParts.length === 0) return null;
  return `${toolName}: ${summaryParts.join(', ')}.`;
}

export function formatEvidenceFooter(
  body: string,
  evidence: EvidenceItem[],
  badges: AgentBadge[]
): string {
  const grounded = getGroundedEvidence(evidence);
  const uniqueBadges = [...new Set(badges)];
  const badgeSuffix =
    uniqueBadges.length > 0 ? ` [${uniqueBadges.join(', ')}]` : '';

  const trimmedBody = body.trim();
  const bodyWithBadges =
    badgeSuffix && !trimmedBody.endsWith(badgeSuffix)
      ? `${trimmedBody}${badgeSuffix}`
      : trimmedBody;

  const sourceLine =
    grounded.length > 0
      ? `\n\nSources (${grounded.length}): ` +
        [
          ...new Set(
            grounded.map((e) => `${e.source} [tier ${e.tier}, id: ${e.id}]`)
          ),
        ].join('; ')
      : `\n\n${D9_UNVERIFIED_SOURCE_NOTICE}`;

  const composed = `${bodyWithBadges}${sourceLine}`;
  return composed.includes('AI-generated insights are indicative and advisory')
    ? composed
    : `${composed}\n\n${CANONICAL_MUNICIPAL_ADVISORY}`;
}

/**
 * Deterministic prose composition used when Gemini is unavailable or fails
 * D9 grounding validation. Consumes both text and scrubbed JSON step outputs.
 */
export function composeDeterministicSummary(
  steps: AgentStepResult[],
  evidence: EvidenceItem[],
  badges: AgentBadge[]
): string {
  const successes = steps.filter((s) => s.ok);
  const grounded = getGroundedEvidence(evidence);

  if (successes.length === 0) {
    const base = `I could not complete the request with the available tools.${
      badges.includes('general-knowledge')
        ? ' This is general knowledge, not city data.'
        : ''
    }`;
    return formatEvidenceFooter(base, evidence, badges);
  }

  const lines: string[] = [];

  for (const step of successes) {
    const textEntries = (step.result?.content ?? []).filter(
      (c): c is { type: 'text'; text: string } =>
        c.type === 'text' && c.text.trim().length > 0
    );

    if (textEntries.length > 0) {
      lines.push(textEntries[0].text);
      continue;
    }

    if (step.toolName === 'evidence_compile') {
      continue;
    }

    const jsonEntry = step.result?.content.find(
      (c): c is { type: 'json'; data: unknown } => c.type === 'json'
    );
    if (jsonEntry) {
      const summarized = summarizeJsonPayload(step.toolName, jsonEntry.data);
      if (summarized) {
        lines.push(summarized);
      }
    }
  }

  const body =
    lines.length > 0
      ? lines.join('\n')
      : grounded.length > 0
        ? `Completed ${successes.length} ${successes.length === 1 ? 'step' : 'steps'} backed by ${grounded.length} verified evidence ${grounded.length === 1 ? 'record' : 'records'}.`
        : 'No verified municipal records were returned for this query; no unverified numeric figures are stated.';

  return formatEvidenceFooter(body, evidence, badges);
}
