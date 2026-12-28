/**
 * ============================================================
 * FILE: src/agent-core/tools/__tests__/parcelLookup.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for parcel_lookup in src/agent-core/tools/parcelLookup.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify missing deps.parcelLookup fails loudly
 *   - Verify missing erfNo and lngLat fails validation
 *   - Verify hit by erfNo and hit by lngLat emit Tier-1 cct-open-data evidence
 *   - Verify miss returns explanatory text with empty evidence array
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered offline unit test suite for parcel_lookup agent tool.
 *
 * KEY ELEMENTS:
 *   - createParcelLookupTool
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../parcelLookup, ../../types
 *
 * DATA FLOW:
 *   Input: Mocked AgentEngineDeps.parcelLookup callbacks
 *   Output: ToolResult and EvidenceItem assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created offline unit tests for parcel_lookup.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentEngineDeps, AgentToolContext } from '../../types';
import { createParcelLookupTool } from '../parcelLookup';

const CTX: AgentToolContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  sessionId: 'sess-1',
  traceId: 'trace-parcel-001',
  budgetRemainingCent: 100,
};

function makeDeps(parcelLookup?: AgentEngineDeps['parcelLookup']): AgentEngineDeps {
  return {
    fetch: async () => new Response('{}'),
    now: () => new Date('2026-12-28T00:00:00.000Z'),
    newId: () => 'id-1',
    parcelLookup,
  };
}

describe('parcel_lookup tool', () => {
  it('declares expected metadata and egress hosts', () => {
    const tool = createParcelLookupTool(makeDeps());
    assert.equal(tool.name, 'parcel_lookup');
    assert.equal(tool.tier, 'spatial');
    assert.equal(tool.costEstimateCent, 0);
    assert.deepEqual(tool.egress, ['services6.arcgis.com', 'esapqa.capetown.gov.za']);
  });

  it('throws when deps.parcelLookup is not wired or when both erfNo and lngLat are missing', async () => {
    const unwired = createParcelLookupTool(makeDeps());
    await assert.rejects(
      () => Promise.resolve(unwired.handler({ erfNo: '1420' }, CTX)),
      /parcel_lookup is not wired/,
    );

    const wired = createParcelLookupTool(makeDeps(async () => null));
    await assert.rejects(
      () => Promise.resolve(wired.handler({}, CTX)),
      /provide erfNo or lngLat/,
    );
  });

  it('returns parcel JSON and Tier-1 cct-open-data evidence on erfNo and lngLat hits', async () => {
    const mockFeature = {
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [18.4241, -33.9249] },
      properties: { PRTY_NMBR: '1420', ZONING: 'GB7' },
    };
    const calls: Array<{ erfNo?: string; lngLat?: [number, number] }> = [];
    const tool = createParcelLookupTool(
      makeDeps(async (q) => {
        calls.push(q);
        return mockFeature;
      }),
    );

    const erfRes = await tool.handler({ erfNo: '1420' }, CTX);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].erfNo, '1420');
    assert.deepEqual((erfRes.content[0] as { type: 'json'; data: unknown }).data, mockFeature);
    assert.equal(erfRes.evidence.length, 1);
    assert.equal(erfRes.evidence[0].tier, 1);
    assert.equal(erfRes.evidence[0].source, 'cct-open-data');
    assert.equal(erfRes.evidence[0].id, 'trace-parcel-001:parcel-lookup');
    assert.match(erfRes.evidence[0].assertions[0], /erf 1420/);

    const ptRes = await tool.handler({ lngLat: [18.4241, -33.9249] }, CTX);
    assert.equal(ptRes.evidence[0].tier, 1);
    assert.match(ptRes.evidence[0].assertions[0], /point lookup/);
  });

  it('returns explanatory text and empty evidence array on miss', async () => {
    const tool = createParcelLookupTool(makeDeps(async () => null));

    const erfMiss = await tool.handler({ erfNo: '999999' }, CTX);
    assert.equal(erfMiss.evidence.length, 0);
    assert.match((erfMiss.content[0] as { type: 'text'; text: string }).text, /No parcel found for erf 999999/);

    const ptMiss = await tool.handler({ lngLat: [18.4241, -33.9249] }, CTX);
    assert.equal(ptMiss.evidence.length, 0);
    assert.match((ptMiss.content[0] as { type: 'text'; text: string }).text, /No parcel found for point/);
  });
});
