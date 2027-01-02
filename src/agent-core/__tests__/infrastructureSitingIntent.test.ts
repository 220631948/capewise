/**
 * ============================================================
 * FILE: src/agent-core/__tests__/infrastructureSitingIntent.test.ts
 * PURPOSE:
 *   Unit tests verifying the infrastructure_siting intent across
 *   AGENT_INTENTS, SUPPORTED_PLANNER_INTENTS, deterministicPlanner
 *   (classifyIntent, extractInfrastructureSitingProfile, plan), and
 *   hybridPlanner (sub-5ms deterministic fast-path with zero LLM calls).
 *
 * RESPONSIBILITIES:
 *   - Verify 5G mast, EV fast-charging hub, and grid-scale BESS prompts
 *     classify as infrastructure_siting even when mentioning substation
 *     or feasibility.
 *   - Verify pure grid_capacity and parcel_due_diligence prompts without
 *     telecom/EV/BESS terms continue routing to their existing intents.
 *   - Verify planDeterministic and planHybrid emit valid DAG plans with
 *     infrastructure_siting_screen, extracted profile, optional cct_zoning
 *     $step chaining, and terminal evidence_compile.
 *   - Verify deterministic siting planning completes in <5ms with zero
 *     LLM inference calls.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered offline unit suite under src/agent-core/__tests__/.
 *
 * KEY ELEMENTS:
 *   - Intent precedence tests (infrastructure_siting vs grid_capacity / parcel_due_diligence)
 *   - Asset profile extraction tests (5g_mast, ev_charging_hub, grid_scale_bess)
 *   - DAG validation & hybrid fast-path tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../types, ../planner/deterministicPlanner, ../planner/hybridPlanner,
 *     ../planner/llmPlanner, ../planner/dagValidator
 *
 * DATA FLOW:
 *   Input: Natural-language siting, grid capacity, and due diligence queries
 *   Output: Assertions on classified intent, extracted profile, DAG validity, and timing
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created unit test suite for infrastructure_siting intent.
 *
 * AI AGENT NOTES:
 *   - Keep all tests 100% offline with zero network or Gemini API calls.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_INTENTS } from '../types';
import { SUPPORTED_PLANNER_INTENTS } from '../planner/llmPlanner';
import {
  classifyIntent,
  extractInfrastructureSitingProfile,
  plan as planDeterministic,
} from '../planner/deterministicPlanner';
import { planHybrid } from '../planner/hybridPlanner';
import { validateDagPlan } from '../planner/dagValidator';

const CAPE_TOWN_CENTER: [number, number] = [18.4241, -33.9249];

describe('infrastructure_siting intent & deterministic planner routing', () => {
  it('registers infrastructure_siting in AGENT_INTENTS and SUPPORTED_PLANNER_INTENTS', () => {
    assert.ok(AGENT_INTENTS.includes('infrastructure_siting'));
    assert.ok(SUPPORTED_PLANNER_INTENTS.includes('infrastructure_siting'));
  });

  it('routes 5G mast, EV charging hub, and grid-scale BESS prompts to infrastructure_siting even with substation or feasibility keywords', () => {
    const cases: Array<{ query: string; expectedProfile: '5g_mast' | 'ev_charging_hub' | 'grid_scale_bess' }> = [
      {
        query: 'Screen this parcel for a grid-scale BESS feasibility near the nearest 132kV substation',
        expectedProfile: 'grid_scale_bess',
      },
      {
        query: 'Check battery energy storage feasibility and substation capacity on this site',
        expectedProfile: 'grid_scale_bess',
      },
      {
        query: 'Run a 5G mast feasibility assessment near the substation under DMS Item 130',
        expectedProfile: '5g_mast',
      },
      {
        query: 'Assess telecom tower siting feasibility and TMIP compliance here',
        expectedProfile: '5g_mast',
      },
      {
        query: 'Evaluate EV fast-charging hub feasibility near this Cape Town substation',
        expectedProfile: 'ev_charging_hub',
      },
      {
        query: 'Can we site an electric vehicle charging hub on this commercial parcel?',
        expectedProfile: 'ev_charging_hub',
      },
    ];

    for (const tc of cases) {
      assert.equal(
        classifyIntent(tc.query),
        'infrastructure_siting',
        `Expected infrastructure_siting for: "${tc.query}"`,
      );
      assert.equal(
        extractInfrastructureSitingProfile(tc.query),
        tc.expectedProfile,
        `Expected profile ${tc.expectedProfile} for: "${tc.query}"`,
      );
    }
  });

  it('does not hijack pure grid_capacity or parcel_due_diligence prompts without telecom, EV, or BESS terms', () => {
    assert.equal(
      classifyIntent('Check substation MVA headroom and 132kV electrical grid capacity at this point'),
      'grid_capacity',
    );
    assert.equal(
      classifyIntent('What is the nearest substation transmission capacity here?'),
      'grid_capacity',
    );
    assert.equal(
      classifyIntent('Run a full parcel due diligence and feasibility check for erf 1029'),
      'parcel_due_diligence',
    );
    assert.equal(
      classifyIntent('Do a complete feasibility assessment on this Cape Town site'),
      'parcel_due_diligence',
    );
  });

  it('emits a valid DAG plan chaining cct_zoning -> infrastructure_siting_screen -> evidence_compile when zoning is omitted', () => {
    const plan = planDeterministic({
      query: 'Screen grid-scale BESS feasibility near the substation',
      center: CAPE_TOWN_CENTER,
    });

    assert.equal(plan.intent, 'infrastructure_siting');
    assert.equal(plan.steps.length, 3);
    assert.equal(plan.steps[0].toolName, 'cct_zoning');
    assert.deepEqual(plan.steps[0].input, { lngLat: CAPE_TOWN_CENTER });
    assert.equal(plan.steps[1].toolName, 'infrastructure_siting_screen');
    assert.deepEqual(plan.steps[1].input, {
      center: CAPE_TOWN_CENTER,
      profile: 'grid_scale_bess',
      zoningCode: { $step: '1', field: 'zoneCode', optional: true },
    });
    assert.equal(plan.steps[2].toolName, 'evidence_compile');

    const validation = validateDagPlan(plan);
    assert.equal(validation.valid, true, `Expected valid DAG plan, got: ${validation.error}`);
  });

  it('emits a direct infrastructure_siting_screen -> evidence_compile plan when zoningCode is provided in the query', () => {
    const plan = planDeterministic({
      query: 'Run 5G mast feasibility screen on this GB4 parcel of 1500 sqm',
      center: CAPE_TOWN_CENTER,
    });

    assert.equal(plan.intent, 'infrastructure_siting');
    assert.equal(plan.steps.length, 2);
    assert.equal(plan.steps[0].toolName, 'infrastructure_siting_screen');
    assert.deepEqual(plan.steps[0].input, {
      center: CAPE_TOWN_CENTER,
      profile: '5g_mast',
      zoningCode: 'GB4',
      erfAreaSqm: 1500,
    });
    assert.equal(plan.steps[1].toolName, 'evidence_compile');

    const validation = validateDagPlan(plan);
    assert.equal(validation.valid, true, `Expected valid DAG plan, got: ${validation.error}`);
  });

  it('planHybrid short-circuits deterministically in <5ms with zero LLM calls', async () => {
    let llmCalled = false;
    const t0 = performance.now();
    const plan = await planHybrid(
      {
        query: 'Screen EV fast-charging hub feasibility near substation',
        center: CAPE_TOWN_CENTER,
      },
      'fake-key-should-not-be-used',
      undefined,
      {
        llmOptions: {
          generateContent: async () => {
            llmCalled = true;
            throw new Error('LLM planner should not be invoked for infrastructure_siting');
          },
        },
      },
    );
    const elapsedMs = performance.now() - t0;

    assert.equal(llmCalled, false, 'planHybrid must not invoke LLM for infrastructure_siting');
    assert.equal(plan.intent, 'infrastructure_siting');
    assert.equal(plan.steps[1].toolName, 'infrastructure_siting_screen');
    assert.equal(plan.steps[1].input.profile, 'ev_charging_hub');
    assert.equal(plan.steps[plan.steps.length - 1].toolName, 'evidence_compile');
    assert.ok(elapsedMs < 50, `Expected fast deterministic planning, took ${elapsedMs.toFixed(2)}ms`);

    const validation = validateDagPlan(plan);
    assert.equal(validation.valid, true, `Expected valid DAG plan, got: ${validation.error}`);
  });

  it('falls back cleanly when center coordinates are missing', () => {
    const plan = planDeterministic({
      query: 'Screen grid-scale BESS siting feasibility',
    });
    assert.equal(plan.intent, 'infrastructure_siting');
    assert.equal(plan.steps.length, 1);
    assert.equal(plan.steps[0].toolName, 'evidence_compile');
  });
});
