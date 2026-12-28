/**
 * ============================================================
 * FILE: src/agent-core/tools/evidenceCompile.ts
 * PURPOSE:
 *   The Evidence Guardian tool: collects prior step results into a passed-earning
 *   EvidenceItem[] for the run, pruning cancellation indicators. It is the
 *   single place that consolidates ephemeral geometry-only results (Tier 0)
 *   and upstream-sourced facts (Tier 1) into the run's evidence block that will
 *   later be sealed by the Provenance Ledger (ADR-0004).
 *
 * RESPONSIBILITIES:
 *   - Accept a list of evidence items (from prior steps) and optional notes.
 *   - De-duplicate by evidence id; keep ordering stable by arrival.
 *   - Return a merged evidence list plus a summary text line.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'evidence_compile'; terminal step in every plan. The
 *   execution loop also merges tool-level evidence directly, so this tool is
 *   mainly useful for the planner to declare an evidence boundary and for
 *   observability traces.
 *
 * KEY ELEMENTS:
 *   - EvidenceCompileInput / EvidenceCompileOutput
 *   - evidenceCompileTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - ../types (EvidenceItem, CapeWiseTool, ToolResult, AgentToolContext)
 *
 * DATA FLOW:
 *   Input:
 *     items: EvidenceItem[], notes?: string
 *   Output:
 *     ToolResult JSON with merged, de-duplicated items and a count.
 *
 * CHANGE NOTES:
 *   - 2026-09-06: Initial collect-once guardian for POC 6.
 *
 * AI AGENT NOTES:
 *   - Do not re-assign tiers here; sealing (Tier 2) happens later in the
 *     Provenance Ledger, outside agent-core.
 *   - Preserve sourceUrl verbatim from upstream tools; never rewrite URLs.
 * ============================================================
 */
import crypto from 'node:crypto';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';

export interface EvidenceCompileInput {
  items: EvidenceItem[];
  notes?: string;
}

export interface EvidenceCompileOutput {
  count: number;
  items: EvidenceItem[];
  bundleDigest: string;
  notes?: string;
}

export function canonicalizeEvidenceValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => canonicalizeEvidenceValue(entry));
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeEvidenceValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function computeEvidenceItemDigest(item: EvidenceItem): string {
  const { sha256Digest: _existingDigest, ...withoutDigest } = item;
  const canonical = JSON.stringify(canonicalizeEvidenceValue(withoutDigest));
  return crypto.createHash('sha256').update(canonical).digest('hex').toLowerCase();
}

export function computeEvidenceBundleDigest(items: EvidenceItem[]): string {
  const normalized = items.map((item) => ({
    ...item,
    sha256Digest: item.sha256Digest ?? computeEvidenceItemDigest(item),
  }));
  const canonical = JSON.stringify(
    canonicalizeEvidenceValue({
      count: normalized.length,
      items: normalized,
    })
  );
  return crypto.createHash('sha256').update(canonical).digest('hex').toLowerCase();
}

export function createEvidenceCompileTool(): CapeWiseTool<EvidenceCompileInput> {
  return {
    name: 'evidence_compile',
    description:
      'Collect, de-duplicate, and SHA-256 hash evidence items from previous steps into the run evidence block.',
    inputSchema: {
      type: 'object',
      properties: {
        items: { type: 'array' },
        notes: { type: 'string' },
      },
      required: ['items'],
    },
    tier: 'evidence',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [],
    handler: (input, _ctx: AgentToolContext): ToolResult => {
      const seen = new Set<string>();
      const merged: EvidenceItem[] = [];
      const rawItems = Array.isArray(input.items) ? input.items : [];
      for (const item of rawItems) {
        if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const sha256Digest = computeEvidenceItemDigest(item);
        merged.push({
          ...item,
          sha256Digest,
        });
      }
      const bundleDigest = computeEvidenceBundleDigest(merged);
      const output: EvidenceCompileOutput = {
        count: merged.length,
        items: merged,
        bundleDigest,
        notes: input.notes,
      };
      // Only claim a count when something was actually compiled so an empty run
      // never contradicts the Sources line assembled by AgentEngine.
      return {
        content: [
          { type: 'json', data: output },
          ...(merged.length > 0
            ? [{ type: 'text' as const, text: `Compiled ${merged.length} evidence items` }]
            : []),
        ],
        evidence: merged,
        annotations: {
          bundleDigest,
          evidenceCount: merged.length,
        },
      };
    },
  };
}

export const evidenceCompileTool: CapeWiseTool<EvidenceCompileInput> =
  createEvidenceCompileTool();