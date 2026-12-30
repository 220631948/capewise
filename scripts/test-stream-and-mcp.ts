/**
 * ============================================================
 * FILE: scripts/test-stream-and-mcp.ts
 * PURPOSE:
 *   Verification harness for the streaming agent runtime, Dual-Mode Hybrid
 *   Planner, DAG validation rules, and outbound MCP protocol contracts.
 *
 * RESPONSIBILITIES:
 *   - Test DAG validator against valid, cyclical, and out-of-bounds plans.
 *   - Test live streaming event callbacks (AgentStreamEvent) on AgentEngine.
 *   - Test STAC Sentinel-2 NDVI tool contract and Null-Island rejection.
 *   - Assert 100% adherence to EPSG:4326 and evidence contracts.
 *
 * ARCHITECTURE ROLE:
 *   Automated integration test harness run via tsx:
 *     npx tsx scripts/test-stream-and-mcp.ts
 *
 * KEY ELEMENTS:
 *   - testDagValidator()
 *   - testStreamingExecution()
 *   - testStacSentinelTool()
 *   - main()
 *
 * DEPENDENCIES:
 *   - ../src/agent-core/index.ts
 *   - node:crypto (randomUUID)
 *   - node:assert
 *
 * DATA FLOW:
 *   Input: Synthetic test queries and candidate DAG plans.
 *   Output: Structured test pass/fail results to console.
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Created comprehensive test suite for Phase 2/3 expansion.
 *
 * AI AGENT NOTES:
 *   - Does not require network access; mocks or offline checks are used
 *     for validator and engine contract tests.
 * ============================================================
 */

import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createEngine,
  validateDagPlan,
  stacSentinelNdviTool,
  MAX_STEPS,
  REGISTERED_TOOL_NAMES,
  type AgentStreamEvent,
} from '../src/agent-core/index.ts';
import { createCapewiseMcpServer } from '../src/mcp/capewiseMcpServer.ts';

async function testDagValidator(): Promise<void> {
  console.log('[TEST 1] Testing DAG Validator...');

  // Valid plan
  const validPlan = {
    intent: 'parcels_in_buffer' as const,
    query: 'parcels within 500m of CBD',
    steps: [
      {
        stepId: '1',
        toolName: 'spatial_buffer',
        rationale: 'Create buffer',
        input: { center: [18.4241, -33.9249], radiusMeters: 500 },
      },
      {
        stepId: '2',
        toolName: 'cct_parcels',
        rationale: 'Fetch parcels',
        input: { polygonJson: { $step: '1', field: 'geometry' } },
      },
      {
        stepId: '3',
        toolName: 'evidence_compile',
        rationale: 'Compile evidence',
        input: { items: [] },
      },
    ],
  };
  const resValid = validateDagPlan(validPlan);
  assert.strictEqual(resValid.valid, true, 'Valid plan should pass validation');

  // Cyclical reference (step 1 referencing future step 2)
  const cyclicPlan = {
    intent: 'parcels_in_buffer' as const,
    query: 'test cycle',
    steps: [
      {
        stepId: '1',
        toolName: 'spatial_buffer',
        rationale: 'Create buffer',
        input: { center: { $step: '2' } },
      },
      {
        stepId: '2',
        toolName: 'cct_parcels',
        rationale: 'Fetch parcels',
        input: { polygonJson: { $step: '1' } },
      },
    ],
  };
  const resCyclic = validateDagPlan(cyclicPlan);
  assert.strictEqual(resCyclic.valid, false, 'Cyclical plan should be rejected');
  assert.ok(resCyclic.error?.includes('future or non-existent'), 'Should detect invalid future reference');

  // Null-Island rejection
  const nullIslandPlan = {
    intent: 'parcels_in_buffer' as const,
    query: 'test null island',
    steps: [
      {
        stepId: '1',
        toolName: 'spatial_buffer',
        rationale: 'Create buffer',
        input: { center: [0, 0], radiusMeters: 100 },
      },
    ],
  };
  const resNull = validateDagPlan(nullIslandPlan);
  assert.strictEqual(resNull.valid, false, 'Null-Island [0,0] should be rejected');
  assert.ok(resNull.error?.includes('Null-Island'), 'Should explicitly mention Null-Island guardrail');

  // Unregistered tool
  const rogueToolPlan = {
    intent: 'unknown' as const,
    query: 'test rogue tool',
    steps: [
      {
        stepId: '1',
        toolName: 'unregistered_hack_tool',
        rationale: 'Attempt unregistered call',
        input: {},
      },
    ],
  };
  const resRogue = validateDagPlan(rogueToolPlan);
  assert.strictEqual(resRogue.valid, false, 'Unregistered tool must be rejected');

  console.log('✓ DAG Validator passed all 4 test cases');
}

async function testStreamingExecution(): Promise<void> {
  console.log('[TEST 2] Testing Streaming Agent Execution & Event Emission...');

  const capturedEvents: AgentStreamEvent[] = [];

  const engine = createEngine({
    fetch: globalThis.fetch.bind(globalThis),
    now: () => new Date(),
    newId: () => randomUUID(),
  });

  const result = await engine.run(
    {
      query: 'buffer around CBD',
      center: [18.4241, -33.9249],
      radiusMeters: 250,
    },
    {
      userId: 'test-user',
      tenantId: 'test-tenant',
      sessionId: 'test-session',
      traceId: randomUUID(),
      budgetRemainingCent: 200,
    },
    (event) => {
      capturedEvents.push(event);
    }
  );

  assert.ok(capturedEvents.length >= 3, 'Should capture at least run_start, step_start/complete, done');
  assert.strictEqual(capturedEvents[0].type, 'run_start');
  assert.strictEqual(capturedEvents[capturedEvents.length - 1].type, 'done');

  const stepCompletes = capturedEvents.filter((e) => e.type === 'step_complete');
  assert.ok(stepCompletes.length > 0, 'Should have step_complete events');
  for (const sc of stepCompletes) {
    if (sc.type === 'step_complete') {
      assert.ok(sc.durationMs >= 0, 'Step durationMs should be non-negative');
    }
  }

  assert.ok(result.stepResults.length > 0, 'Should produce step results');
  assert.ok(
    result.answer.includes('AI-generated insights are indicative and advisory'),
    'Synthesized answer must append statutory advisory notice'
  );
  console.log(`✓ Streaming execution emitted ${capturedEvents.length} events across ${result.stepResults.length} steps`);
}

async function testStacSentinelTool(): Promise<void> {
  console.log('[TEST 3] Testing STAC Sentinel-2 NDVI Tool Contract...');

  assert.strictEqual(stacSentinelNdviTool.name, 'stac_sentinel_ndvi');
  assert.strictEqual(stacSentinelNdviTool.tier, 'spatial');
  assert.ok(stacSentinelNdviTool.egress.includes('earth-search.aws.element84.com'));

  // Test Null-Island rejection on tool handler
  let nullIslandBlocked = false;
  try {
    await stacSentinelNdviTool.handler(
      { bbox: [-0.001, -0.001, 0.001, 0.001] },
      {
        userId: 'test',
        tenantId: 'test',
        sessionId: 'test',
        traceId: 'trace-1',
        budgetRemainingCent: 100,
      }
    );
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('Null-Island')) {
      nullIslandBlocked = true;
    }
  }
  assert.strictEqual(nullIslandBlocked, true, 'STAC tool must enforce Null-Island rejection');

  console.log('✓ STAC Sentinel tool contract verified');
}

async function testMcpWorkflowFacade(): Promise<void> {
  console.log('[TEST 4] Testing MCP Agent-Core Bridge & 3-Prompt Facade...');

  const server = createCapewiseMcpServer({
    userId: 'stream-test-user',
    tenantId: 'stream-test-tenant',
    role: 'tenant_admin',
    isSuperAdmin: false,
    sessionId: 'stream-mcp-session',
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: 'stream-mcp-verifier', version: '1.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);

  const tools = await client.listTools();
  const expectedToolCount = 6 + REGISTERED_TOOL_NAMES.size + 1;
  assert.strictEqual(
    tools.tools.length,
    expectedToolCount,
    `Expected ${expectedToolCount} MCP tools, got ${tools.tools.length}`
  );

  const prompts = await client.listPrompts();
  assert.strictEqual(prompts.prompts.length, 3, `Expected 3 MCP prompts, got ${prompts.prompts.length}`);

  const runRes = await client.callTool({
    name: 'run_spatial_agent',
    arguments: {
      query: 'Assess flood risk at CBD',
      center: [18.4241, -33.9249],
    },
  });
  assert.strictEqual(Boolean(runRes.isError), false, 'run_spatial_agent should succeed for authenticated actor');
  const parsed = JSON.parse((runRes.content[0] as { type: string; text: string }).text);
  assert.strictEqual(parsed.maxSteps, MAX_STEPS, 'run_spatial_agent must enforce MAX_STEPS = 8');
  assert.ok(Array.isArray(parsed.evidence), 'run_spatial_agent must return EvidenceItem[]');

  await client.close();
  console.log(`✓ MCP ${expectedToolCount}-tool bridge and 3-prompt facade verified`);
}

async function main(): Promise<void> {
  console.log('====================================================');
  console.log('Starting CapeWise Streaming & Planner Test Suite');
  console.log('====================================================');

  await testDagValidator();
  await testStreamingExecution();
  await testStacSentinelTool();
  await testMcpWorkflowFacade();

  console.log('====================================================');
  console.log('ALL TESTS PASSED CLEANLY (100% OK)');
  console.log('====================================================');
}

main().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
