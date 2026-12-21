/**
 * ============================================================
 * FILE: scripts/agentAnswerProvenance.test.ts
 * PURPOSE:
 *   Pins the two trust properties of the agent answer: every answer names the
 *   sources it rests on with their evidence tier, and a run with no tier-0 or
 *   tier-1 support says so instead of reading as authoritative (D9).
 *
 * RESPONSIBILITIES:
 *   - Tier-0/1 evidence produces a "Sources (...)" line with tiers
 *   - Tier-2-only evidence produces the unverified warning
 *   - The verification advisory is never dropped
 *
 * DEPENDENCIES:
 *   - @/agent-core/loop (AgentEngine)
 *   - @/agent-core/types (CapeWiseTool, AgentEngineDeps, EvidenceItem)
 *   - @/agent-core/tools/registry (createDefaultRegistry)
 *
 * CHANGE NOTES:
 *   - 2026-11-28: Created. The engine concatenated tool text and appended a
 *     generic advisory, so a figure with no municipal backing read exactly like
 *     one that had it — the D9 evidence rule was enforced nowhere in the answer.
 *     Stub tools carry the names the deterministic planner emits, so planning
 *     resolves offline and no tool handler touches the network.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AgentEngine } from '@/agent-core/loop';
import { createDefaultRegistry } from '@/agent-core/tools/registry';
import type { AgentEngineDeps, CapeWiseTool, EvidenceItem } from '@/agent-core/types';

const ctx = {
  userId: 'test',
  tenantId: 'test',
  sessionId: 'test',
  traceId: 'trace-fixed',
  budgetRemainingCent: 1000,
};

const deps: AgentEngineDeps = {
  fetch: (async () => new Response('{}')) as unknown as typeof fetch,
  now: () => new Date('2026-11-28T00:00:00Z'),
  newId: () => 'step-id',
};

function evidenceItem(overrides: Partial<EvidenceItem>): EvidenceItem {
  return {
    id: 'ev-1',
    source: 'computed',
    toolName: 'cct_zoning',
    capturedAt: '2026-11-28T00:00:00Z',
    geometryType: 'polygon',
    confidence: 'high',
    tier: 0,
    assertions: ['computed locally'],
    ...overrides,
  };
}

/**
 * A stub for one tool name. The deterministic planner emits cct_zoning for a
 * zoning question, so the stub runs offline and its text/evidence are exactly
 * what the answer assembler sees.
 */
function stub(name: string, text: string, evidence: EvidenceItem[]): CapeWiseTool {
  return {
    name,
    description: 'stub',
    inputSchema: { type: 'object', properties: {} },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [],
    handler: () => ({ content: [{ type: 'text', text }], evidence }),
  };
}

async function runWith(registry: CapeWiseTool[], query: string) {
  const engine = new AgentEngine(registry, deps);
  return engine.run({ query, center: [18.4, -33.9], radiusMeters: 800 }, ctx);
}

describe('agent answer provenance', () => {
  it('names its sources with tiers when tier-1 evidence backs the answer', async () => {
    const run = await runWith(
      [
        stub('cct_zoning', 'Zoning at point: SR1', [
          evidenceItem({ source: 'cct-open-data', tier: 1 }),
        ]),
      ],
      'what is the zoning at this point'
    );
    assert.match(run.answer, /Sources \(\d+\):/, run.answer);
    assert.match(run.answer, /tier 1/, run.answer);
    assert.match(run.answer, /Zoning at point: SR1/, run.answer);
  });

  it('states that nothing is verified when only tier-2 evidence exists', async () => {
    const run = await runWith(
      [
        stub('cct_zoning', 'AI estimate: R2,000,000', [
          evidenceItem({ source: 'gemini-area-summary', tier: 2 }),
        ]),
      ],
      'what is the zoning at this point'
    );
    assert.match(run.answer, /Sources: none/, run.answer);
    assert.match(run.answer, /unverified/, run.answer);
  });

  it('keeps the verification advisory on every answer', async () => {
    const run = await runWith(
      [
        stub('cct_zoning', 'Zoning at point: SR1', [
          evidenceItem({ source: 'cct-open-data', tier: 1 }),
        ]),
      ],
      'what is the zoning at this point'
    );
    assert.match(run.answer, /Always verify against official municipal certificates/, run.answer);
  });

  it('reports tier 0 alongside tier 1 when both are collected', async () => {
    const run = await runWith(
      [
        stub('cct_zoning', 'Zoning at point: SR1', [
          evidenceItem({ id: 'ev-1', source: 'cct-open-data', tier: 1 }),
          evidenceItem({ id: 'ev-2', source: 'computed', tier: 0 }),
        ]),
      ],
      'what is the zoning at this point'
    );
    assert.match(run.answer, /tier 0/, run.answer);
    assert.match(run.answer, /tier 1/, run.answer);
  });

  it('the real registry still exposes the tools the answer depends on', () => {
    const built = createDefaultRegistry(deps);
    for (const name of ['cct_zoning', 'cct_parcels', 'evidence_compile', 'parcel_lookup']) {
      assert.ok(
        built.some((t) => t.name === name),
        `${name} must be registered`
      );
    }
  });
});
