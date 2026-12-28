/**
 * ============================================================
 * FILE: src/agent-core/__tests__/governancePolicy.test.ts
 * PURPOSE:
 *   Unit tests verifying the centralized governance policy catalog across all
 *   19 registered agent tools and all 6 MCP tools, plus framework-isolation
 *   invariants for src/agent-core/.
 *
 * RESPONSIBILITIES:
 *   - Verify every registered agent tool has an explicit policy entry.
 *   - Verify every external or LLM-backed agent tool has a non-zero integer
 *     ZAR cent costEstimateCent and positive timeoutMs.
 *   - Verify every MCP tool has a non-zero integer costEstimateCent, positive
 *     timeoutMs, and bounded maxFanOut.
 *   - Verify src/agent-core/ remains free of Firebase and Express imports.
 *
 * ARCHITECTURE ROLE:
 *   CI-discoverable unit test pinning the governance policy catalog contract.
 *
 * KEY ELEMENTS:
 *   - Policy completeness assertions against REGISTERED_TOOL_NAMES
 *   - External/LLM non-zero cost assertions
 *   - MCP tool policy assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../tools/registry
 *   - ../governor/governancePolicy
 *
 * DATA FLOW:
 *   Input: Registered tools and static policy catalog
 *   Output: Passing assertions on cost weights, timeouts, and import hygiene
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified tenant quota and governance gateway.
 *
 * AI AGENT NOTES:
 *   - Runs fully offline via tsx --test.
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createDefaultRegistry, REGISTERED_TOOL_NAMES } from '../tools/registry';
import {
  AGENT_TOOL_POLICIES,
  GOVERNANCE_DEFAULTS,
  MCP_TOOL_POLICIES,
  getAgentToolPolicy,
  meterLlmUsageCent,
  type McpToolName,
} from '../governor/governancePolicy';

const stubDeps = {
  fetch: (async () => new Response('{}')) as unknown as typeof fetch,
  now: () => new Date('2026-12-28T00:00:00Z'),
  newId: () => 'policy-test-id',
};

describe('centralized governance policy catalog', () => {
  it('covers all 19 registered agent tools and assigns non-zero cost + timeout to every external or LLM-backed tool', () => {
    const registry = createDefaultRegistry(stubDeps);
    assert.equal(registry.length, REGISTERED_TOOL_NAMES.size);
    assert.equal(registry.length, 19);

    for (const tool of registry) {
      const policy = AGENT_TOOL_POLICIES[tool.name];
      assert.ok(policy, `Missing governance policy for registered tool "${tool.name}"`);
      assert.equal(
        tool.costEstimateCent,
        policy.costEstimateCent,
        `Registry tool "${tool.name}" costEstimateCent must match centralized policy`
      );
      assert.ok(
        Number.isInteger(policy.costEstimateCent) && policy.costEstimateCent >= 0,
        `Tool "${tool.name}" costEstimateCent must be a non-negative integer`
      );
      assert.ok(
        Number.isInteger(policy.timeoutMs) && policy.timeoutMs > 0,
        `Tool "${tool.name}" must define a positive timeoutMs`
      );

      const isExternalOrLlm = tool.egress.length > 0 || policy.external || policy.llmBacked;
      if (isExternalOrLlm) {
        assert.ok(
          policy.costEstimateCent > 0,
          `External/LLM tool "${tool.name}" must have non-zero costEstimateCent`
        );
      }
    }
  });

  it('covers all 6 MCP tools with non-zero integer cost, timeout bound, and bounded fan-out', () => {
    const expectedMcpTools: McpToolName[] = [
      'search_parcels',
      'get_property_dossier',
      'compute_zoning_envelope',
      'calculate_municipal_rates',
      'query_overpass_transit',
      'get_satellite_ndvi',
    ];

    assert.equal(Object.keys(MCP_TOOL_POLICIES).length, expectedMcpTools.length);

    for (const name of expectedMcpTools) {
      const policy = MCP_TOOL_POLICIES[name];
      assert.ok(policy, `Missing MCP policy for "${name}"`);
      assert.ok(
        Number.isInteger(policy.costEstimateCent) && policy.costEstimateCent > 0,
        `MCP tool "${name}" must have non-zero integer costEstimateCent`
      );
      assert.ok(
        Number.isInteger(policy.timeoutMs) && policy.timeoutMs > 0,
        `MCP tool "${name}" must have positive timeoutMs`
      );
      assert.ok(
        Number.isInteger(policy.maxFanOut) && policy.maxFanOut >= 1,
        `MCP tool "${name}" must have bounded maxFanOut >= 1`
      );
    }

    assert.ok(
      MCP_TOOL_POLICIES.get_property_dossier.maxFanOut <= GOVERNANCE_DEFAULTS.mcpDossierMaxFanOut
    );
  });

  it('meters LLM token usage into integer ZAR cents without float drift', () => {
    const metered = meterLlmUsageCent({
      promptTokenCount: 950,
      candidatesTokenCount: 550,
      totalTokenCount: 1500,
    });
    assert.equal(Number.isInteger(metered.costCent), true);
    assert.ok(metered.costCent >= 1);
    assert.equal(metered.totalTokens, 1500);

    const fallback = meterLlmUsageCent(undefined, 15);
    assert.equal(fallback.costCent, 15);
    assert.equal(fallback.totalTokens, 0);

    const fallbackPolicy = getAgentToolPolicy('unknown_future_tool');
    assert.ok(fallbackPolicy.costEstimateCent > 0);
    assert.ok(fallbackPolicy.timeoutMs > 0);
  });

  it('keeps src/agent-core/ free of firebase and express imports', () => {
    const agentCoreDir = path.resolve(process.cwd(), 'src/agent-core');
    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === '__tests__') continue;
          files.push(...walk(full));
        } else if (entry.name.endsWith('.ts')) {
          files.push(full);
        }
      }
      return files;
    };

    for (const file of walk(agentCoreDir)) {
      const src = fs.readFileSync(file, 'utf8');
      assert.doesNotMatch(
        src,
        /from\s+['"](?:firebase|firebase-admin|express)(?:\/|['"])/,
        `${file} must not import firebase or express`
      );
    }
  });
});
