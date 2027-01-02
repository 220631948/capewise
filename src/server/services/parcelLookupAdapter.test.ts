/**
 * ============================================================
 * FILE: src/server/services/parcelLookupAdapter.test.ts
 * PURPOSE:
 *   Unit tests for the shared server-side parcelLookupAdapter verifying
 *   fail-closed coordinate validation, live-first cadastre resolution by
 *   lngLat and erfNo, recursive POPIA PII scrubbing, and Tier-1 cct-open-data
 *   evidence emission via createParcelLookupTool.
 *
 * RESPONSIBILITIES:
 *   - Verify invalid, out-of-bounds, and [0, 0] Null-Island coordinates
 *     throw before any upstream cadastre lookup is invoked.
 *   - Verify lngLat and erfNo lookups resolve through liveCadastreResolver
 *     and deeply scrub owner / personal identifier attributes (POPIA).
 *   - Verify createParcelLookupTool emits a Tier-1 cct-open-data evidence
 *     item when wired with createAgentParcelLookupAdapter.
 *   - Verify server.ts wires createAgentParcelLookupAdapter into both
 *     POST /api/agent/run and createAgentStreamHandlers.
 *
 * ARCHITECTURE ROLE:
 *   Offline unit test suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - Coordinate fail-closed guard tests
 *   - POPIA deep scrubbing tests for lngLat and erfNo lookups
 *   - createParcelLookupTool Tier-1 evidence integration test
 *   - server.ts wiring contract test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ./parcelLookupAdapter.ts
 *   - ../../agent-core/tools/parcelLookup.ts
 *
 * DATA FLOW:
 *   Input: Stubbed LiveCadastreResolverDeps + test coordinates / erfNo
 *   Output: Strict assertions on POPIA scrubbing, coordinate rejection, and evidence
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial unit test suite for shared parcelLookupAdapter.
 *
 * AI AGENT NOTES:
 *   - Keep all tests 100% offline with injected resolverDeps.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertValidParcelCoordinates,
  createAgentParcelLookupAdapter,
  scrubPayloadDeep,
} from './parcelLookupAdapter.ts';
import { createParcelLookupTool } from '../../agent-core/tools/parcelLookup.ts';
import type { AgentEngineDeps, AgentToolContext } from '../../agent-core/types.ts';

const TEST_CTX: AgentToolContext = {
  userId: 'user-parcel-test',
  tenantId: 'tenant-parcel-test',
  sessionId: 'session-parcel-test',
  traceId: 'trace-parcel-test',
  budgetRemainingCent: 200,
};

const SAMPLE_POLYGON_FEATURE = {
  type: 'Feature' as const,
  id: 901234,
  geometry: {
    type: 'Polygon' as const,
    coordinates: [
      [
        [18.4241, -33.9249],
        [18.4245, -33.9249],
        [18.4245, -33.9252],
        [18.4241, -33.9249],
      ],
    ],
  },
  properties: {
    OBJECTID: 901234,
    TAG_VALUE: '44512',
    PRTY_NMBR: '44512',
    OFC_SBRB_NAME: 'WOODSTOCK',
    INT_ZONE_CODE: 'MU2',
    OWNER_NAME: 'Jane Doe',
    OWNER_EMAIL: 'jane@example.com',
    ID_NUMBER: '8001015009087',
    nested: {
      TITLE_DEED_NUMBER: 'T12345/2020',
      safeField: 'kept',
    },
  },
};

describe('parcelLookupAdapter', () => {
  it('fails closed on [0, 0], near-Null-Island, non-finite, and out-of-bounds coordinates before calling upstream resolvers', async () => {
    let called = false;
    const adapter = createAgentParcelLookupAdapter({
      resolverDeps: {
        queryParcelsByCoords: async () => {
          called = true;
          return { type: 'FeatureCollection', features: [] };
        },
        allowSyntheticSeeds: false,
      },
    });

    const invalidInputs: [number, number][] = [
      [0, 0],
      [0.0001, -0.0001],
      [Number.NaN, -33.92],
      [18.42, Number.POSITIVE_INFINITY],
      [181, -33.92],
      [18.42, -91],
    ];

    for (const lngLat of invalidInputs) {
      await assert.rejects(
        () => adapter({ lngLat }, TEST_CTX),
        /Spatial(?:Boundary|Threshold)Failure/,
        `Expected fail-closed rejection for ${JSON.stringify(lngLat)}`,
      );
    }
    assert.equal(called, false, 'Upstream cadastre resolver must never be called for invalid coordinates');
    assert.deepEqual(assertValidParcelCoordinates(18.4241, -33.9249), [18.4241, -33.9249]);
  });

  it('resolves by lngLat via liveCadastreResolver, scrubs PII deeply, and emits Tier-1 cct-open-data evidence', async () => {
    const adapter = createAgentParcelLookupAdapter({
      resolverDeps: {
        queryParcelsByCoords: async () => ({
          type: 'FeatureCollection',
          features: [SAMPLE_POLYGON_FEATURE],
        }),
        allowSyntheticSeeds: false,
      },
    });

    const deps: AgentEngineDeps = {
      fetch: globalThis.fetch,
      now: () => new Date('2027-01-01T12:00:00.000Z'),
      newId: () => 'id-1',
      parcelLookup: adapter,
    };
    const tool = createParcelLookupTool(deps);
    const result = await tool.handler({ lngLat: [18.4242, -33.925] }, TEST_CTX);

    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].source, 'cct-open-data');
    assert.equal(result.evidence[0].tier, 1);
    assert.equal(result.evidence[0].toolName, 'parcel_lookup');

    const jsonBlock = result.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const feature = jsonBlock.data as { properties: Record<string, unknown> };
    assert.equal(feature.properties.PRTY_NMBR, '44512');
    assert.equal(feature.properties.OWNER_NAME, undefined);
    assert.equal(feature.properties.OWNER_EMAIL, undefined);
    assert.equal(feature.properties.ID_NUMBER, undefined);
    assert.equal((feature.properties.nested as Record<string, unknown>).TITLE_DEED_NUMBER, undefined);
    assert.equal((feature.properties.nested as Record<string, unknown>).safeField, 'kept');
  });

  it('resolves by erfNo via liveCadastreResolver, scrubs PII deeply, and emits Tier-1 cct-open-data evidence', async () => {
    const adapter = createAgentParcelLookupAdapter({
      resolverDeps: {
        searchParcels: async (query) =>
          query === '44512'
            ? {
                type: 'FeatureCollection',
                features: [SAMPLE_POLYGON_FEATURE],
              }
            : { type: 'FeatureCollection', features: [] },
        allowSyntheticSeeds: false,
      },
    });

    const deps: AgentEngineDeps = {
      fetch: globalThis.fetch,
      now: () => new Date('2027-01-01T12:00:00.000Z'),
      newId: () => 'id-2',
      parcelLookup: adapter,
    };
    const tool = createParcelLookupTool(deps);
    const result = await tool.handler({ erfNo: '44512' }, TEST_CTX);

    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].source, 'cct-open-data');
    assert.equal(result.evidence[0].tier, 1);

    const jsonBlock = result.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const feature = jsonBlock.data as { properties: Record<string, unknown> };
    assert.equal(feature.properties.erfNumber, '44512');
    assert.equal(feature.properties.OWNER_NAME, undefined);
    assert.equal(feature.properties.OWNER_EMAIL, undefined);
    assert.equal(feature.properties.ID_NUMBER, undefined);
  });

  it('scrubPayloadDeep recursively strips nested PII while preserving safe fields', () => {
    const scrubbed = scrubPayloadDeep({
      erfNumber: '1029',
      ownerName: 'John Smith',
      details: [{ OWNER_EMAIL: 'john@example.com', ID_NUMBER: '8001015009087', zoning: 'SR1' }],
    }) as Record<string, unknown>;
    assert.equal(scrubbed.erfNumber, '1029');
    assert.equal(scrubbed.ownerName, undefined);
    const details = scrubbed.details as Array<Record<string, unknown>>;
    assert.equal(details[0].OWNER_EMAIL, undefined);
    assert.equal(details[0].ID_NUMBER, undefined);
    assert.equal(details[0].zoning, 'SR1');
  });

  it('server.ts wires createAgentParcelLookupAdapter into both POST /api/agent/run and createAgentStreamHandlers', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(
      serverSrc,
      /import\s*\{\s*createAgentParcelLookupAdapter\s*\}\s*from\s*['"]\.\/src\/server\/services\/parcelLookupAdapter\.ts['"]/,
      'server.ts must import createAgentParcelLookupAdapter',
    );
    const runIdx = serverSrc.indexOf("app.post('/api/agent/run'");
    assert.ok(runIdx > 0, 'POST /api/agent/run route must exist in server.ts');
    const runSlice = serverSrc.slice(runIdx, runIdx + 3500);
    assert.match(
      runSlice,
      /parcelLookup:\s*createAgentParcelLookupAdapter\(\)/,
      'POST /api/agent/run must inject parcelLookup: createAgentParcelLookupAdapter() into createEngine',
    );

    const streamIdx = serverSrc.indexOf('const agentStreamHandlers = createAgentStreamHandlers(');
    assert.ok(streamIdx > 0, 'createAgentStreamHandlers initialization must exist in server.ts');
    const streamSlice = serverSrc.slice(streamIdx, streamIdx + 1200);
    assert.match(
      streamSlice,
      /parcelLookup:\s*createAgentParcelLookupAdapter\(\)/,
      'createAgentStreamHandlers must receive parcelLookup: createAgentParcelLookupAdapter()',
    );
  });
});
