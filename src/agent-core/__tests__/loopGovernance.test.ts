/**
 * ============================================================
 * FILE: src/agent-core/__tests__/loopGovernance.test.ts
 * PURPOSE:
 *   Unit tests for AgentEngine loop governance: rollback on step failure,
 *   strict step_start/step_complete pairing on budget rejection, per-step
 *   AbortSignal.timeout propagation, and stacSentinelNdvi deps.fetch + abort
 *   handling.
 *
 * RESPONSIBILITIES:
 *   - Verify governor.rollback() restores reserved cents when a step throws
 *     and skips durable GovernanceAdapter.recordUsage for the failed step.
 *   - Verify strict step_start and step_complete event pairing when a step is
 *     rejected due to run budget exhaustion or tenant quota denial.
 *   - Verify per-step AbortSignal is passed to tool handlers.
 *   - Verify createStacSentinelNdviTool uses injected deps.fetch and
 *     propagates ctx.signal, rethrowing AbortError instead of swallowing it.
 *
 * ARCHITECTURE ROLE:
 *   CI-discoverable unit test suite for src/agent-core/loop.ts and
 *   src/agent-core/tools/stacSentinelNdvi.ts.
 *
 * KEY ELEMENTS:
 *   - Rollback on error test
 *   - Paired step_start / step_complete on budget rejection test
 *   - stacSentinelNdvi deps.fetch + AbortSignal test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../loop, ../tools/stacSentinelNdvi, ../types
 *
 * DATA FLOW:
 *   Input: Stubbed CapeWiseTool registry, RunRequest, AgentToolContext
 *   Output: Verified AgentRunResult, AgentStreamEvent sequence, and fetch calls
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
import { AgentEngine } from '../loop';
import { createStacSentinelNdviTool } from '../tools/stacSentinelNdvi';
import type {
  AgentEngineDeps,
  AgentStreamEvent,
  CapeWiseTool,
  GovernanceAdapter,
  GovernanceUsageRecord,
} from '../types';

function makeDeps(governance?: GovernanceAdapter): AgentEngineDeps {
  return {
    fetch: (async () => new Response('{}')) as unknown as typeof fetch,
    now: () => new Date('2026-12-28T00:00:00Z'),
    newId: () => 'loop-gov-id',
    governance,
  };
}

describe('AgentEngine loop governance', () => {
  it('rolls back reserved cents on step failure and skips durable billing for the failed step', async () => {
    const recorded: GovernanceUsageRecord[] = [];
    const governance: GovernanceAdapter = {
      checkQuota: async () => ({ allowed: true, status: 'ok', remainingCent: 500 }),
      recordUsage: async (rec) => {
        recorded.push(rec);
        return { recorded: true };
      },
    };

    const failingZoningTool: CapeWiseTool = {
      name: 'cct_zoning',
      description: 'Failing zoning stub',
      inputSchema: { type: 'object', properties: {} },
      tier: 'planning',
      costEstimateCent: 25,
      requiresAuth: true,
      egress: ['services6.arcgis.com'],
      handler: async () => {
        throw new Error('Upstream ArcGIS 503');
      },
    };

    const engine = new AgentEngine([failingZoningTool], makeDeps(governance));
    const events: AgentStreamEvent[] = [];

    const run = await engine.run(
      { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-rollback',
        budgetRemainingCent: 100,
      },
      (ev) => {
        events.push(ev);
      }
    );

    assert.equal(run.totalCostCent, 0, 'failed step must roll back reserved cents');
    assert.equal(recorded.length, 0, 'failed step must not record durable usage');
    assert.equal(run.stepResults[0].ok, false);
    assert.ok(run.badges.includes('partial'));

    const starts = events.filter((e) => e.type === 'step_start');
    const completes = events.filter((e) => e.type === 'step_complete');
    assert.equal(starts.length, completes.length);
  });

  it('emits paired step_start and step_complete before breaking on budget rejection', async () => {
    let handlerCalled = false;
    const expensiveZoningTool: CapeWiseTool = {
      name: 'cct_zoning',
      description: 'Expensive zoning stub',
      inputSchema: { type: 'object', properties: {} },
      tier: 'planning',
      costEstimateCent: 150,
      requiresAuth: true,
      egress: ['services6.arcgis.com'],
      handler: async () => {
        handlerCalled = true;
        return { content: [{ type: 'text', text: 'SR1' }], evidence: [] };
      },
    };

    const engine = new AgentEngine([expensiveZoningTool], makeDeps());
    const events: AgentStreamEvent[] = [];

    const run = await engine.run(
      { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-budget-reject',
        budgetRemainingCent: 50,
      },
      (ev) => {
        events.push(ev);
      }
    );

    assert.equal(handlerCalled, false, 'tool handler must not execute on budget rejection');
    assert.ok(run.badges.includes('budget-limited'));
    assert.equal(run.stepResults.length, 1);
    assert.equal(run.stepResults[0].ok, false);
    assert.match(run.stepResults[0].error ?? '', /Insufficient budget/i);

    const starts = events.filter((e) => e.type === 'step_start');
    const completes = events.filter((e) => e.type === 'step_complete');
    assert.equal(starts.length, 1);
    assert.equal(completes.length, 1, 'step_complete must be emitted before breaking on budget rejection');
    assert.equal(completes[0].type === 'step_complete' ? completes[0].ok : null, false);
  });

  it('passes an active AbortSignal to every tool handler', async () => {
    let receivedSignal: AbortSignal | undefined;
    const zoningTool: CapeWiseTool = {
      name: 'cct_zoning',
      description: 'Signal check stub',
      inputSchema: { type: 'object', properties: {} },
      tier: 'planning',
      costEstimateCent: 5,
      requiresAuth: true,
      egress: ['services6.arcgis.com'],
      handler: async (_input, ctx) => {
        receivedSignal = ctx.signal;
        return { content: [{ type: 'text', text: 'SR1' }], evidence: [] };
      },
    };

    const compileTool: CapeWiseTool = {
      name: 'evidence_compile',
      description: 'Compile stub',
      inputSchema: { type: 'object', properties: {} },
      tier: 'evidence',
      costEstimateCent: 0,
      requiresAuth: false,
      egress: [],
      handler: async () => ({ content: [{ type: 'text', text: 'Compiled' }], evidence: [] }),
    };

    const engine = new AgentEngine([zoningTool, compileTool], makeDeps());
    const run = await engine.run(
      { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-signal',
        budgetRemainingCent: 100,
      }
    );

    assert.equal(run.converged, true);
    assert.ok(receivedSignal instanceof AbortSignal, 'step handler must receive per-step AbortSignal');
    assert.equal(receivedSignal.aborted, false);
  });

  it('stacSentinelNdvi uses injected deps.fetch and propagates ctx.signal on abort', async () => {
    let fetchCalled = false;
    let passedSignal: AbortSignal | undefined;

    const mockFetch = (async (_url: unknown, init?: RequestInit) => {
      fetchCalled = true;
      passedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    const tool = createStacSentinelNdviTool({ fetch: mockFetch });
    const controller = new AbortController();

    const promise = tool.handler(
      { bbox: [18.4, -33.95, 18.45, -33.9] },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-stac',
        budgetRemainingCent: 100,
        signal: controller.signal,
      }
    );

    setTimeout(() => controller.abort(), 15);

    await assert.rejects(Promise.resolve(promise), (err: unknown) => {
      return err instanceof Error && err.name === 'AbortError';
    });
    assert.equal(fetchCalled, true, 'must call injected deps.fetch');
    assert.equal(passedSignal, controller.signal, 'must propagate ctx.signal to deps.fetch');
  });
});
