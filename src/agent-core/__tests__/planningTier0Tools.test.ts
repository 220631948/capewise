/**
 * ============================================================
 * FILE: src/agent-core/__tests__/planningTier0Tools.test.ts
 * PURPOSE:
 *   Unit and AgentEngine integration tests for the three zero-egress
 *   Tier-0 planning engine adapters:
 *   - coct_development_charges
 *   - permitwise_prescreen
 *   - parcel_potential_score
 *
 * RESPONSIBILITIES:
 *   - Verify bidirectional registry drift guards pass with all 3 new tools.
 *   - Verify deterministic calculations, zoning inference, Null-Island [0,0]
 *     rejection, and preservation of statutory advisory disclaimers.
 *   - Verify AgentEngine.run routes natural-language queries through
 *     deterministicPlanner to each tool and returns Tier-0 EvidenceItem[].
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for agent-core Tier-0 planning engines.
 *
 * KEY ELEMENTS:
 *   - coct_development_charges unit & AgentEngine tests
 *   - permitwise_prescreen unit & AgentEngine tests
 *   - parcel_potential_score unit & AgentEngine tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../index.ts
 *
 * DATA FLOW:
 *   Input: Natural-language RunRequest and direct tool inputs.
 *   Output: Assertions verifying ToolResult payloads, disclaimers, and Tier-0 evidence.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for Tier-0 planning engine adapters.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentEngine,
  REGISTERED_TOOL_NAMES,
  createDefaultRegistry,
  findTool,
  type AgentEngineDeps,
  type AgentToolContext,
} from '../index.ts';

function makeDeps(): AgentEngineDeps {
  return {
    fetch: (async () => {
      throw new Error('Zero-egress Tier-0 tools must not invoke fetch');
    }) as unknown as typeof fetch,
    now: () => new Date('2026-12-30T00:00:00.000Z'),
    newId: () => 'tier0-test-id',
  };
}

const AUTH_CTX: AgentToolContext = {
  userId: 'planner-1',
  tenantId: 'tenant-coct',
  sessionId: 'sess-1',
  traceId: 'trace-tier0-1',
  budgetRemainingCent: 500,
};

describe('Tier-0 planning engine agent-core tools', () => {
  it('registers all three Tier-0 tools in REGISTERED_TOOL_NAMES and createDefaultRegistry', () => {
    const registry = createDefaultRegistry(makeDeps());
    for (const name of [
      'coct_development_charges',
      'permitwise_prescreen',
      'parcel_potential_score',
    ]) {
      assert.ok(REGISTERED_TOOL_NAMES.has(name), `${name} must be in REGISTERED_TOOL_NAMES`);
      const tool = findTool(registry, name);
      assert.equal(tool.costEstimateCent, 0);
      assert.deepEqual(tool.egress, []);
      assert.equal(tool.tier, 'planning');
      assert.equal(tool.requiresAuth, true);
    }
  });

  it('coct_development_charges infers land-use from zoning, applies exemptions, and preserves MPBL Item 139 disclaimer', async () => {
    const registry = createDefaultRegistry(makeDeps());
    const tool = findTool(registry, 'coct_development_charges');

    const res = await tool.handler(
      {
        zoningCode: 'GR2',
        baselineUnits: 2,
        proposedUnits: 12,
        ssruOrAffordableExemption: false,
      },
      AUTH_CTX
    );

    const jsonPart = res.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as {
      kind: string;
      landUseCategory: string;
      landUseSource: string;
      estimate: {
        netAdditionalUnits: number;
        netPayableZar: number;
        netPayableInclVatZar: number;
        items: unknown[];
      };
      disclaimer: string;
    };

    assert.equal(data.kind, 'coct_development_charges');
    assert.equal(data.landUseCategory, 'general_residential');
    assert.equal(data.landUseSource, 'zoning_inferred');
    assert.equal(data.estimate.netAdditionalUnits, 10);
    assert.equal(data.estimate.items.length, 6);
    assert.ok(data.estimate.netPayableZar > 0);
    assert.ok(data.estimate.netPayableInclVatZar > data.estimate.netPayableZar);
    assert.match(data.disclaimer, /MPBL Item 139/i);
    assert.match(data.disclaimer, /Advisory estimate only/i);
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].tier, 0);
    assert.equal(res.evidence[0].toolName, 'coct_development_charges');
  });

  it('permitwise_prescreen runs orchestrator + DMS 2015 screening, preserves disclaimers, and rejects Null Island [0,0]', async () => {
    const registry = createDefaultRegistry(makeDeps());
    const tool = findTool(registry, 'permitwise_prescreen');

    const res = await tool.handler(
      {
        erfNumber: '1029',
        suburb: 'CLAREMONT',
        zoningCode: 'GR2',
        areaSqm: 800,
        center: [18.465, -33.98],
        proposedLandUse: 'Residential Flats',
        proposedUnits: 10,
        estimatedFloorAreaM2: 750,
        proposedHeightM: 12,
        proposedParkingBays: 12,
      },
      AUTH_CTX
    );

    const jsonPart = res.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as {
      kind: string;
      hardBlockerAssessment: { verdict: string; advisoryDisclaimer: string };
      dmsScreeningAssessment: { overallStatus: string; ruleEvaluations: unknown[]; advisoryDisclaimer: string };
      disclaimers: string[];
    };

    assert.equal(data.kind, 'permitwise_prescreen');
    assert.ok(data.hardBlockerAssessment.verdict);
    assert.ok(data.dmsScreeningAssessment.ruleEvaluations.length > 0);
    assert.ok(data.disclaimers.length >= 1);
    assert.match(data.dmsScreeningAssessment.advisoryDisclaimer, /does not constitute formal municipal approval/i);
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].tier, 0);
    assert.equal(res.evidence[0].toolName, 'permitwise_prescreen');

    await assert.rejects(
      async () =>
        tool.handler(
          {
            erfNumber: '1029',
            center: [0, 0],
          },
          AUTH_CTX
        ),
      /Null[- ]Island|coordinate/i
    );
  });

  it('parcel_potential_score evaluates composite 0-100 score and rejects Null Island [0,0]', async () => {
    const registry = createDefaultRegistry(makeDeps());
    const tool = findTool(registry, 'parcel_potential_score');

    const res = await tool.handler(
      {
        erfNumber: '1042',
        suburb: 'CLAREMONT',
        zoningCode: 'GB1',
        areaSqm: 1200,
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );

    const jsonPart = res.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as {
      kind: string;
      profile: { developmentPotentialScore: number; currentZoning: string; maxPermissibleFloorAreaM2: number };
      advisoryDisclaimer: string;
    };

    assert.equal(data.kind, 'parcel_potential_score');
    assert.ok(data.profile.developmentPotentialScore >= 0 && data.profile.developmentPotentialScore <= 100);
    assert.equal(data.profile.currentZoning, 'GB1');
    assert.equal(data.profile.maxPermissibleFloorAreaM2, 3000);
    assert.match(data.advisoryDisclaimer, /Advisory/i);
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].tier, 0);
    assert.equal(res.evidence[0].toolName, 'parcel_potential_score');

    await assert.rejects(
      async () =>
        tool.handler(
          {
            erfNumber: '1042',
            center: [0, 0],
          },
          AUTH_CTX
        ),
      /Null[- ]Island|coordinate/i
    );
  });

  it('AgentEngine.run routes natural-language queries for development charges, PermitWise, and parcel potential to Tier-0 tools', async () => {
    const deps = makeDeps();
    const engine = new AgentEngine(createDefaultRegistry(deps), deps);

    const dcRun = await engine.run(
      { query: 'Estimate CoCT development charges for 12 new apartments on GR2 zoning under MPBL Item 139' },
      AUTH_CTX
    );
    assert.equal(dcRun.plan.intent, 'development_charges_estimate');
    assert.equal(dcRun.stepResults[0].toolName, 'coct_development_charges');
    assert.equal(dcRun.stepResults[0].ok, true);
    assert.ok(dcRun.evidence.some((e) => e.toolName === 'coct_development_charges' && e.tier === 0));

    const pwRun = await engine.run(
      {
        query: 'Run PermitWise hard blockers pre-screen for Erf 1029 in Claremont GR2 with 600m2 floor area',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    assert.equal(pwRun.plan.intent, 'permitwise_prescreen');
    assert.equal(pwRun.stepResults[0].toolName, 'permitwise_prescreen');
    assert.equal(pwRun.stepResults[0].ok, true);
    assert.ok(pwRun.evidence.some((e) => e.toolName === 'permitwise_prescreen' && e.tier === 0));

    const potRun = await engine.run(
      {
        query: 'Score development potential for Erf 1042 in Claremont GB1 1200m2',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    assert.equal(potRun.plan.intent, 'parcel_potential_score');
    assert.equal(potRun.stepResults[0].toolName, 'parcel_potential_score');
    assert.equal(potRun.stepResults[0].ok, true);
    assert.ok(potRun.evidence.some((e) => e.toolName === 'parcel_potential_score' && e.tier === 0));
  });
});
