/**
 * ============================================================
 * FILE: scripts/test-neighborhood-slice5.test.ts
 * PURPOSE:
 *   CI-discovered node:test suite verifying Slice 5: Agent-Core Integration
 *   for CapeWise Neighborhood Profile & Accessibility Intelligence.
 *
 * RESPONSIBILITIES:
 *   - Verify createNeighborhoodProfileTool instantiation, metadata, and registry wiring
 *   - Test Null-Island [0,0] and out-of-range coordinate rejection
 *   - Test offline execution with injected mock fetch (fixture fallback & API response)
 *   - Verify canonical categories, null route distances, category filtering, and evidence tiers
 *
 * ARCHITECTURE ROLE:
 *   Promoted from legacy `scripts/test-neighborhood-slice5.ts` into CI test discovery.
 *
 * KEY ELEMENTS:
 *   - createNeighborhoodProfileTool, createDefaultRegistry, findTool
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../src/agent-core/tools/neighborhoodProfile
 *   - ../src/agent-core/tools/registry
 *
 * DATA FLOW:
 *   Input: Cape Town CBD coordinates, injected mock fetch & clock deps
 *   Output: TAP test results via node:test
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Slice 5 verification.
 *   - 2026-12-28: Promoted to `scripts/test-neighborhood-slice5.test.ts` using
 *     node:test + node:assert/strict with injected offline mock fetch.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createNeighborhoodProfileTool } from '../src/agent-core/tools/neighborhoodProfile';
import { createDefaultRegistry, findTool } from '../src/agent-core/tools/registry';
import type { AgentEngineDeps, AgentToolContext } from '../src/agent-core/types';
import type { PlaceRecord } from '../src/types/neighborhood';

function makeOfflineDeps(fetchImpl?: typeof fetch): AgentEngineDeps {
  return {
    fetch:
      fetchImpl ??
      (async () => {
        throw new Error('offline-test-fallback');
      }),
    now: () => new Date('2026-09-13T12:00:00.000Z'),
    newId: () => 'test-id-123',
  };
}

const mockContext: AgentToolContext = {
  userId: 'test-user',
  tenantId: 'tenant-test',
  sessionId: 'session-123',
  traceId: 'trace-abc-123',
  budgetRemainingCent: 500,
};

describe('Agent-Core Slice 5: neighborhood_profile Tool', () => {
  it('1. exposes expected metadata and is registered in createDefaultRegistry', () => {
    const deps = makeOfflineDeps();
    const tool = createNeighborhoodProfileTool(deps);

    assert.equal(tool.name, 'neighborhood_profile');
    assert.equal(tool.costEstimateCent, 0);
    assert.equal(tool.tier, 'spatial');
    assert.ok(tool.egress.some((host) => host === 'places.googleapis.com'));

    const registry = createDefaultRegistry(deps);
    const found = findTool(registry, 'neighborhood_profile');
    assert.equal(found.name, 'neighborhood_profile');
  });

  it('2. rejects Null-Island [0, 0] and out-of-range coordinates', async () => {
    const tool = createNeighborhoodProfileTool(makeOfflineDeps());

    await assert.rejects(
      () => Promise.resolve(tool.handler({ center: [0, 0], radiusMeters: 1500 }, mockContext)),
      /Null-Island/,
    );
    await assert.rejects(
      () => Promise.resolve(tool.handler({ center: [200, 100], radiusMeters: 1500 }, mockContext)),
      /out of range/,
    );
  });

  it('3. computes proximity output, route semantics, and Tier-0/Tier-1 evidence via offline fixture fallback', async () => {
    const tool = createNeighborhoodProfileTool(makeOfflineDeps());
    const cbdCenter: [number, number] = [18.4241, -33.9249];

    const result = await tool.handler(
      { center: cbdCenter, radiusMeters: 1500, parcelId: 'ERF_1420_CBD' },
      mockContext,
    );

    assert.equal(result.content.length, 2);
    assert.equal(result.content[0].type, 'json');
    assert.equal(result.content[1].type, 'text');

    const data = (result.content[0] as { type: 'json'; data: Record<string, unknown> }).data;
    assert.equal(data.parcelId, 'ERF_1420_CBD');
    assert.equal(data.radiusMeters, 1500);

    const categories = data.categories as Array<{ category: string; count: number }>;
    const nearestIndicators = data.nearestIndicators as Array<{
      category: string;
      routeDistanceMeters: number | null;
      routeUnavailableReason?: string;
    }>;
    assert.equal(categories.length, 9);
    assert.equal(nearestIndicators.length, 9);

    for (const ind of nearestIndicators) {
      assert.equal(ind.routeDistanceMeters, null);
      assert.equal(ind.routeUnavailableReason, 'routes_api_unconfigured');
    }

    assert.ok(result.evidence.length > 0);
    assert.ok(result.evidence.some((e) => e.tier === 0));
    assert.ok(result.evidence.some((e) => e.tier === 1));
    for (const ev of result.evidence) {
      assert.equal(ev.toolName, 'neighborhood_profile');
      assert.ok(ev.assertions.length > 0);
    }
  });

  it('4. respects category filtering and injected fetch responses offline', async () => {
    const cbdCenter: [number, number] = [18.4241, -33.9249];
    const fixtureTool = createNeighborhoodProfileTool(makeOfflineDeps());

    const filteredResult = await fixtureTool.handler(
      { center: cbdCenter, radiusMeters: 800, categories: ['education', 'healthcare'] },
      mockContext,
    );
    const filteredData = (filteredResult.content[0] as { type: 'json'; data: Record<string, unknown> }).data;
    assert.equal(filteredData.radiusMeters, 800);
    const filteredCategories = filteredData.categories as Array<{ category: string; count: number }>;
    const nonTargetWithPlaces = filteredCategories.filter(
      (c) => !['education', 'healthcare'].includes(c.category) && c.count > 0,
    );
    assert.equal(nonTargetWithPlaces.length, 0);

    const mockedPlace: PlaceRecord = {
      id: 'places/mock-clinic',
      name: 'Mock City Clinic',
      category: 'healthcare',
      primaryType: 'hospital',
      location: [18.4250, -33.9252],
      straightLineDistanceMeters: 120,
      routeDistanceMeters: null,
      routeDurationMinutes: null,
      routeUnavailableReason: 'routes_api_unconfigured',
      source: 'google-places',
      tier: 'provider',
      fetchedAt: '2026-09-13T12:00:00.000Z',
    };

    const injectedTool = createNeighborhoodProfileTool(
      makeOfflineDeps(async () => new Response(JSON.stringify({ places: [mockedPlace], provider: 'google-places' }), { status: 200 })),
    );
    const apiResult = await injectedTool.handler(
      { center: cbdCenter, radiusMeters: 1500, parcelId: 'ERF_MOCK' },
      mockContext,
    );
    const apiData = (apiResult.content[0] as { type: 'json'; data: Record<string, unknown> }).data;
    assert.equal(apiData.provider, 'google-places');
    assert.equal(apiData.totalAmenitiesCount, 1);
  });
});
