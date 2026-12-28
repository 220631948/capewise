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
 *   - 2026-12-28: Added canonical JSON serialization and deterministic SHA-256
 *     digest calculation per EvidenceItem and across the compiled block.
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
  blockDigest: string;
  shortCode: string;
  notes?: string;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Produces a deterministic canonical JSON representation of an EvidenceItem,
 * omitting any pre-existing `sha256` field so re-compilation is idempotent.
 */
export function canonicalizeEvidenceItem(item: EvidenceItem): string {
  const { sha256: _existing, ...unsigned } = item;
  return JSON.stringify(canonicalizeValue(unsigned));
}

/**
 * Computes a 64-character lowercase hex SHA-256 digest for a single EvidenceItem.
 */
export function computeEvidenceItemDigest(item: EvidenceItem): string {
  const canonicalJson = canonicalizeEvidenceItem(item);
  return crypto.createHash('sha256').update(canonicalJson).digest('hex').toLowerCase();
}

/**
 * Computes a 64-character lowercase hex SHA-256 digest over a compiled block
 * of evidence items and optional compilation notes.
 */
export function computeEvidenceBlockDigest(
  items: EvidenceItem[],
  notes?: string
): string {
  const payload = canonicalizeValue({
    items: items.map((item) => ({
      id: item.id,
      sha256: item.sha256 ?? computeEvidenceItemDigest(item),
    })),
    ...(notes !== undefined ? { notes } : {}),
  });
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex')
    .toLowerCase();
}

export function deriveEvidenceShortCode(fullHexDigest: string): string {
  const clean = fullHexDigest.toLowerCase().replace(/[^a-f0-9]/g, '');
  return `CW-${clean.slice(0, 8).toUpperCase()}`;
}

export const evidenceCompileTool: CapeWiseTool<EvidenceCompileInput> = {
  name: 'evidence_compile',
  description:
    'Collect, de-duplicate, canonicalize, and SHA-256 digest evidence items from previous steps into the run evidence block.',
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
    const incoming = Array.isArray(input?.items) ? input.items : [];
    const seen = new Set<string>();
    const merged: EvidenceItem[] = [];
    for (const item of incoming) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string') {
        continue;
      }
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const sha256 = computeEvidenceItemDigest(item);
      merged.push({
        ...item,
        sha256,
      });
    }
    const blockDigest = computeEvidenceBlockDigest(merged, input?.notes);
    const shortCode = deriveEvidenceShortCode(blockDigest);
    const output: EvidenceCompileOutput = {
      count: merged.length,
      items: merged,
      blockDigest,
      shortCode,
      ...(input?.notes !== undefined ? { notes: input.notes } : {}),
    };
    return {
      content: [
        { type: 'json', data: output },
        ...(merged.length > 0
          ? [{ type: 'text' as const, text: `Compiled ${merged.length} evidence items` }]
          : []),
      ],
      evidence: merged,
      annotations: {
        blockDigest,
        shortCode,
      },
    };
  },
};