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
  verifiedCount: number;
  tierCounts: {
    tier0: number;
    tier1: number;
    tier2: number;
  };
  items: EvidenceItem[];
  notes?: string;
}

export const evidenceCompileTool: CapeWiseTool<EvidenceCompileInput> = {
  name: 'evidence_compile',
  description:
    'Collect and de-duplicate evidence items from previous steps into the run evidence block.',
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
    const tierCounts = { tier0: 0, tier1: 0, tier2: 0 };
    const rawItems = Array.isArray(input.items) ? input.items : [];
    for (const item of rawItems) {
      if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
      if (item.tier === 0) tierCounts.tier0 += 1;
      else if (item.tier === 1) tierCounts.tier1 += 1;
      else if (item.tier === 2) tierCounts.tier2 += 1;
    }
    const output: EvidenceCompileOutput = {
      count: merged.length,
      verifiedCount: tierCounts.tier0 + tierCounts.tier1,
      tierCounts,
      items: merged,
      notes: input.notes,
    };
    return {
      content: [
        { type: 'json', data: output },
        ...(merged.length > 0
          ? [
              {
                type: 'text' as const,
                text: `Compiled ${merged.length} evidence items (tier 0: ${tierCounts.tier0}, tier 1: ${tierCounts.tier1}, tier 2: ${tierCounts.tier2})`,
              },
            ]
          : []),
      ],
      evidence: merged,
    };
  },
};