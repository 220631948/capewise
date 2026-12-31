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
 *   - 2026-12-30: Set requiresAuth: false because evidence_compile performs
 *     pure in-memory deduplication with zero cost and zero egress, allowing
 *     unbound public agent plans to converge.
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
  requiresAuth: false,
  egress: [],
  handler: (input, _ctx: AgentToolContext): ToolResult => {
    const seen = new Set<string>();
    const merged: EvidenceItem[] = [];
    for (const item of input.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    const output: EvidenceCompileOutput = {
      count: merged.length,
      items: merged,
      notes: input.notes,
    };
    // Only claim a count when something was actually compiled. The planner
    // reaches this tool with an empty items array (it cannot know what earlier
    // steps will collect), so an unconditional "Compiled 0 evidence items" line
    // contradicted the Sources line that answerFromSteps derives from the real
    // collected evidence.
    return {
      content: [
        { type: 'json', data: output },
        ...(merged.length > 0
          ? [{ type: 'text' as const, text: `Compiled ${merged.length} evidence items` }]
          : []),
      ],
      evidence: merged,
    };
  },
};