/**
 * ============================================================
 * FILE: scripts/test-neighborhood-slice5.ts
 * PURPOSE:
 *   Automated test suite verifying Slice 5: Agent-Core Integration
 *   for CapeWise Neighborhood Profile & Accessibility Intelligence.
 *
 * RESPONSIBILITIES:
 *   - Verify createNeighborhoodProfileTool instantiation and schema
 *   - Test Null-Island [0,0] coordinate rejection
 *   - Test out-of-range coordinate rejection
 *   - Test execution with CBD coordinates and 1500m radius
 *   - Verify presence of canonical categories in output JSON
 *   - Verify route distance is strictly null with 'routes_api_unconfigured'
 *   - Verify structured evidence items emission (Tier 0 and Tier 1 provider)
 *   - Verify tool registry registration in createDefaultRegistry
 *
 * ARCHITECTURE ROLE:
 *   Verification gate for Slice 5 before committing.
 *   Run via `npx tsx scripts/test-neighborhood-slice5.ts`.
 *
 * KEY ELEMENTS:
 *   - runSlice5Tests runner
 *
 * DEPENDENCIES:
 *   - src/agent-core/tools/neighborhoodProfile
 *   - src/agent-core/tools/registry
 *
 * DATA FLOW:
 *   Input: Test coordinates, mock deps
 *   Output: Terminal assertion reports, exits with code 0 on all pass
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Slice 5 verification.
 * ============================================================
 */

import { createNeighborhoodProfileTool } from '../src/agent-core/tools/neighborhoodProfile';
import { createDefaultRegistry, findTool } from '../src/agent-core/tools/registry';
import type { AgentEngineDeps, AgentToolContext } from '../src/agent-core/types';

let totalTests = 0;
let passedTests = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✓ [PASS] ${testName}`);
  } else {
    console.error(`  ✗ [FAIL] ${testName}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
  }
}

async function runSlice5Tests() {
  console.log('====================================================');
  console.log('CAPEWISE AGENT-CORE SLICE 5: NEIGHBORHOOD TOOL TESTS');
  console.log('====================================================');

  const mockDeps: AgentEngineDeps = {
    fetch: globalThis.fetch,
    now: () => new Date('2026-09-13T12:00:00.000Z'),
    newId: () => 'test-id-123',
  };

  const mockContext: AgentToolContext = {
    userId: 'test-user',
    tenantId: 'tenant-test',
    sessionId: 'session-123',
    traceId: 'trace-abc-123',
    budgetRemainingCent: 500,
  };

  const tool = createNeighborhoodProfileTool(mockDeps);

  // 1. Tool Metadata & Registration
  console.log('\n--- 1. Tool Metadata & Schema ---');
  assert(tool.name === 'neighborhood_profile', 'Tool name is neighborhood_profile');
  assert(tool.costEstimateCent === 0, 'Tool cost estimate is 0 cents');
  assert(tool.tier === 'spatial', 'Tool tier is spatial');
  assert(tool.egress.includes('places.googleapis.com'), 'Declares places.googleapis.com egress');

  const registry = createDefaultRegistry(mockDeps);
  const found = findTool(registry, 'neighborhood_profile');
  assert(
    found !== undefined && found.name === 'neighborhood_profile',
    'Tool is registered in default registry'
  );

  // 2. Spatial Coordinate Guardrails
  console.log('\n--- 2. Coordinate Guardrails ---');
  let threwNullIsland = false;
  try {
    await tool.handler({ center: [0, 0], radiusMeters: 1500 }, mockContext);
  } catch (err: any) {
    threwNullIsland = err.message.includes('Null-Island');
  }
  assert(threwNullIsland, 'Rejects Null-Island [0, 0] coordinates');

  let threwOutOfBounds = false;
  try {
    await tool.handler({ center: [200, 100], radiusMeters: 1500 }, mockContext);
  } catch (err: any) {
    threwOutOfBounds = err.message.includes('out of range');
  }
  assert(threwOutOfBounds, 'Rejects out-of-range coordinates');

  // 3. Execution with Real CBD Coordinates
  console.log('\n--- 3. Tool Execution & Proximity Output ---');
  const cbdCenter: [number, number] = [18.4241, -33.9249]; // Cape Town City Hall
  const result = await tool.handler(
    { center: cbdCenter, radiusMeters: 1500, parcelId: 'ERF_1420_CBD' },
    mockContext
  );

  assert(result.content.length === 2, 'Result contains 2 content items (json + text)');
  assert(result.content[0].type === 'json', 'First content item is json');
  assert(result.content[1].type === 'text', 'Second content item is text');

  const data = (result.content[0] as any).data;
  assert(data.parcelId === 'ERF_1420_CBD', 'Payload carries correct parcelId');
  assert(data.radiusMeters === 1500, 'Payload carries 1500m radius');
  assert(
    Array.isArray(data.categories) && data.categories.length === 9,
    'Returns all 9 canonical categories'
  );
  assert(
    Array.isArray(data.nearestIndicators) && data.nearestIndicators.length === 9,
    'Returns 9 nearest indicators'
  );

  // Verify non-composite indicators & route semantics
  for (const ind of data.nearestIndicators) {
    assert(
      ind.routeDistanceMeters === null,
      `Indicator ${ind.category} has null routeDistanceMeters`
    );
    assert(
      ind.routeUnavailableReason === 'routes_api_unconfigured',
      `Indicator ${ind.category} has routes_api_unconfigured reason`
    );
  }

  // 4. Evidence Integrity
  console.log('\n--- 4. Structured Evidence Items ---');
  assert(result.evidence.length > 0, 'Emits non-empty evidence items array');
  const tier0 = result.evidence.filter((e) => e.tier === 0);
  const tier1 = result.evidence.filter((e) => e.tier === 1);
  assert(tier0.length > 0, 'Emits Tier 0 evidence for computed straight-line distances');
  assert(tier1.length > 0, 'Emits Tier 1 evidence for provider POIs');

  for (const ev of result.evidence) {
    assert(
      ev.toolName === 'neighborhood_profile',
      `Evidence item ${ev.id} tags neighborhood_profile`
    );
    assert(ev.assertions.length > 0, `Evidence item ${ev.id} carries assertions`);
  }

  // 5. Category-filtered Execution
  console.log('\n--- 5. Category Filtering ---');
  const filteredResult = await tool.handler(
    { center: cbdCenter, radiusMeters: 800, categories: ['education', 'healthcare'] },
    mockContext
  );
  const filteredData = (filteredResult.content[0] as any).data;
  assert(filteredData.radiusMeters === 800, 'Supports 800m radius');
  const nonTargetWithPlaces = filteredData.categories.filter(
    (c: any) => !['education', 'healthcare'].includes(c.category) && c.count > 0
  );
  assert(nonTargetWithPlaces.length === 0, 'Respects category filter selection');

  console.log('====================================================');
  console.log(`SLICE 5 TEST SUMMARY: ${passedTests} / ${totalTests} assertions passed`);
  console.log('====================================================');

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runSlice5Tests().catch((err) => {
  console.error('Unhandled error in Slice 5 test runner:', err);
  process.exit(1);
});
