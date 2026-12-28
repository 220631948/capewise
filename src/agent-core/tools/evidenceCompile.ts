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
  AgentStepResult,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
  VerificationReport,
} from '../types';
import { verifyRunEvidence } from '../evidenceGuardian';

export interface EvidenceCompileInput {
  items?: EvidenceItem[];
  stepResults?: AgentStepResult[];
  collectedEvidence?: EvidenceItem[];
  mode?: 'verify-run';
  notes?: string;
}

export interface EvidenceCompileOutput {
  count: number;
  items: EvidenceItem[];
  verification: VerificationReport;
  notes?: string;
}

export const evidenceCompileTool: CapeWiseTool<EvidenceCompileInput> = {
  name: 'evidence_compile',
  description:
    'Run the EvidenceGuardian verification pipeline over prior step outputs, claims, and collected evidence.',
  inputSchema: {
    type: 'object',
    properties: {
      mode: { type: 'string', enum: ['verify-run'] },
      items: { type: 'array' },
      notes: { type: 'string' },
    },
    required: [],
  },
  tier: 'evidence',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input, _ctx: AgentToolContext): ToolResult => {
    const verification = verifyRunEvidence({
      stepResults: Array.isArray(input.stepResults) ? input.stepResults : [],
      collectedEvidence: Array.isArray(input.collectedEvidence)
        ? input.collectedEvidence
        : [],
      extraEvidence: Array.isArray(input.items) ? input.items : [],
    });

    const output: EvidenceCompileOutput = {
      count: verification.verifiedEvidence.length,
      items: verification.verifiedEvidence,
      verification,
      notes: input.notes,
    };

    return {
      content: [{ type: 'json', data: output }],
      evidence: verification.verifiedEvidence,
      annotations: {
        verificationReport: verification,
      },
    };
  },
};