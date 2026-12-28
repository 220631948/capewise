/**
 * ============================================================
 * FILE: src/agent-core/__tests__/llmPlannerGovernance.test.ts
 * PURPOSE:
 *   Unit tests verifying LLM planner governance: maxOutputTokens enforcement,
 *   usageMetadata metering into both BudgetGovernor and GovernanceAdapter,
 *   and fallback to planSync when budget or tenant quota is denied.
 *
 * RESPONSIBILITIES:
 *   - Verify planWithLlm passes maxOutputTokens in config.
 *   - Verify response.usageMetadata is metered into both BudgetGovernor and
 *     GovernanceAdapter in integer ZAR cents.
 *   - Verify planHybrid falls back to planSync when BudgetGovernor or
 *     GovernanceAdapter denies planning, without calling Gemini.
 *   - Verify failed Gemini calls roll back local BudgetGovernor reservations.
 *
 * ARCHITECTURE ROLE:
 *   CI-discoverable unit test for src/agent-core/planner/llmPlanner.ts and
 *   hybridPlanner.ts.
 *
 * KEY ELEMENTS:
 *   - Injected generateContent stub capturing config and returning usageMetadata
 *   - Local BudgetGovernor + GovernanceAdapter assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../planner/llmPlanner, ../planner/hybridPlanner
 *   - ../governor/BudgetGovernor, ../governor/governancePolicy
 *
 * DATA FLOW:
 *   Input: RunRequest + BudgetGovernor + GovernanceAdapter + stubbed generateContent
 *   Output: Verified plan, token/cent deductions, and fallback behavior
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified tenant quota and governance gateway.
 *
 * AI AGENT NOTES:
 *   - Runs fully offline via tsx --test.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BudgetGovernor, MAX_STEPS } from '../governor/BudgetGovernor';
import { createLocalGovernanceAdapter, GOVERNANCE_DEFAULTS } from '../governor/governancePolicy';
import { planWithLlm } from '../planner/llmPlanner';
import { planHybrid } from '../planner/hybridPlanner';
import type { GovernanceAdapter, GovernanceUsageRecord } from '../types';

const validLlmPlanJson = JSON.stringify({
  intent: 'zoning_at_point',
  query: 'find eco-friendly infill sites near transit',
  steps: [
    {
      stepId: '1',
      toolName: 'cct_zoning',
      rationale: 'Inspect zoning at target point',
      input: { lngLat: [18.4241, -33.9249] },
    },
    {
      stepId: '2',
      toolName: 'evidence_compile',
      rationale: 'Compile evidence',
      input: { items: [], notes: 'done' },
    },
  ],
});

describe('planWithLlm governance and metering', () => {
  it('enforces maxOutputTokens and meters usageMetadata into both BudgetGovernor and GovernanceAdapter', async () => {
    const governor = new BudgetGovernor(200, MAX_STEPS);
    const recorded: GovernanceUsageRecord[] = [];
    const localAdapter = createLocalGovernanceAdapter({ dailySpendLimitCent: 500 });
    const spyAdapter: GovernanceAdapter = {
      checkQuota: (req) => localAdapter.checkQuota(req),
      recordUsage: async (rec) => {
        recorded.push(rec);
        return localAdapter.recordUsage(rec);
      },
      getRemainingBudgetCent: (t) => localAdapter.getRemainingBudgetCent!(t),
    };

    let capturedConfig: Record<string, unknown> | undefined;
    const plan = await planWithLlm(
      {
        query: 'find eco-friendly infill sites near transit',
        center: [18.4241, -33.9249],
      },
      'stub-key',
      undefined,
      {
        governor,
        governance: spyAdapter,
        tenantId: 'tenant-plan-1',
        traceId: 'trace-plan-1',
        generateContent: async (params) => {
          capturedConfig = params.config;
          return {
            text: validLlmPlanJson,
            usageMetadata: {
              promptTokenCount: 1200,
              candidatesTokenCount: 800,
              totalTokenCount: 2000,
            },
          };
        },
      }
    );

    assert.ok(plan, 'expected validated LLM plan');
    assert.equal(plan.steps.length, 2);
    assert.equal(
      capturedConfig?.maxOutputTokens,
      GOVERNANCE_DEFAULTS.llmPlannerMaxOutputTokens
    );

    // 2000 tokens * 2 cents / 1k tokens = 4 cents
    assert.equal(governor.getSpentCents(), 4);
    assert.equal(governor.getRemainingCents(), 196);
    assert.equal(governor.getStepCount(), 0, 'planning must not consume a tool execution step');

    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].operation, 'llm_plan');
    assert.equal(recorded[0].actualCostCent, 4);
    assert.equal(recorded[0].totalTokens, 2000);
    assert.equal(await spyAdapter.getRemainingBudgetCent!('tenant-plan-1'), 496);
  });

  it('falls back to planSync when GovernanceAdapter denies planning and rolls back local reservation', async () => {
    const governor = new BudgetGovernor(200, MAX_STEPS);
    let llmInvoked = false;

    const deniedAdapter: GovernanceAdapter = {
      checkQuota: async () => ({
        allowed: false,
        status: 'exceeded',
        remainingCent: 0,
        limitCent: 200,
        usedCent: 200,
        code: 'TENANT_QUOTA_EXCEEDED',
        reason: 'Daily spend cap reached',
      }),
      recordUsage: async () => ({ recorded: true }),
    };

    const plan = await planHybrid(
      {
        query: 'find eco-friendly infill sites near transit',
        center: [18.4241, -33.9249],
      },
      'stub-key',
      undefined,
      {
        governor,
        governance: deniedAdapter,
        tenantId: 'tenant-denied',
        generateContent: async () => {
          llmInvoked = true;
          return { text: validLlmPlanJson };
        },
      }
    );

    assert.equal(llmInvoked, false, 'Gemini must not be called when quota is denied');
    assert.equal(governor.getRemainingCents(), 200, 'local reservation must be rolled back');
    assert.equal(governor.getSpentCents(), 0);
    assert.equal(plan.intent, 'unknown', 'planHybrid should fall back to deterministic planSync');
  });

  it('falls back to planSync when run BudgetGovernor lacks funds for planning', async () => {
    const governor = new BudgetGovernor(5, MAX_STEPS); // less than 15-cent planner estimate
    let llmInvoked = false;

    const plan = await planHybrid(
      {
        query: 'find eco-friendly infill sites near transit',
        center: [18.4241, -33.9249],
      },
      'stub-key',
      undefined,
      {
        governor,
        generateContent: async () => {
          llmInvoked = true;
          return { text: validLlmPlanJson };
        },
      }
    );

    assert.equal(llmInvoked, false);
    assert.equal(governor.getRemainingCents(), 5);
    assert.equal(plan.intent, 'unknown');
  });

  it('rolls back local reservation and skips durable recording if Gemini throws', async () => {
    const governor = new BudgetGovernor(200, MAX_STEPS);
    let recordedCalls = 0;
    const adapter: GovernanceAdapter = {
      checkQuota: async () => ({ allowed: true, status: 'ok', remainingCent: 500 }),
      recordUsage: async () => {
        recordedCalls += 1;
        return { recorded: true };
      },
    };

    const result = await planWithLlm(
      { query: 'find eco-friendly infill sites near transit' },
      'stub-key',
      undefined,
      {
        governor,
        governance: adapter,
        generateContent: async () => {
          throw new Error('Upstream 503');
        },
      }
    );

    assert.equal(result, null);
    assert.equal(governor.getRemainingCents(), 200);
    assert.equal(governor.getSpentCents(), 0);
    assert.equal(recordedCalls, 0);
  });
});
