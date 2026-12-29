/**
 * ============================================================
 * FILE: src/agent-core/tools/osmGeocoder.test.ts
 * PURPOSE:
 *   Tests the `osm_geocoder` agent-core tool for OSM Nominatim Usage
 *   Policy compliance: configurable `NOMINATIM_USER_AGENT` (fail closed
 *   when unset or containing `.example`) and shared 1 req/s pacing via
 *   `src/utils/nominatimPolicy.ts`.
 *
 * RESPONSIBILITIES:
 *   - Assert `osm_geocoder` rejects unset or `.example` NOMINATIM_USER_AGENT
 *     before making any outbound `deps.fetch` call.
 *   - Assert `osm_geocoder` sends the configured `NOMINATIM_USER_AGENT` header.
 *   - Assert `osm_geocoder` shares the PacingRateLimiter with `scheduleNominatimRequest`
 *     (the same limiter used by `geocodeRoutes.ts`).
 *
 * ARCHITECTURE ROLE:
 *   Regression guard for Requirement 6 on the pure-TS agent-core boundary.
 *
 * KEY ELEMENTS:
 *   - createOsmGeocoderTool
 *   - configureSharedNominatimRateLimitForTesting, scheduleNominatimRequest
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./osmGeocoder.ts
 *   - ../../utils/nominatimPolicy.ts
 *
 * DATA FLOW:
 *   Input: OsmGeocoderInput + injected stub fetch
 *   Output: ToolResult assertions + header/pacing verification
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside configurable NOMINATIM_USER_AGENT & shared pacing.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOsmGeocoderTool } from './osmGeocoder.ts';
import {
  NominatimConfigError,
  configureSharedNominatimRateLimitForTesting,
  resetSharedNominatimRateLimitForTesting,
  scheduleNominatimRequest,
} from '../../utils/nominatimPolicy.ts';

const VALID_UA = 'CapeWise/1.0 (https://capewise.co.za; contact: ops@capewise.co.za)';

const stubCtx = {
  traceId: 'trace-osm-test',
  tenantId: 'tenant-1',
  userId: 'user-1',
} as any;

test('osm_geocoder fails closed with zero fetch calls when NOMINATIM_USER_AGENT is unset or uses .example', async () => {
  const originalUa = process.env.NOMINATIM_USER_AGENT;
  let fetchCalls = 0;

  const tool = createOsmGeocoderTool({
    fetch: async () => {
      fetchCalls++;
      return new Response('[]', { status: 200 });
    },
  } as any);

  try {
    delete process.env.NOMINATIM_USER_AGENT;
    await assert.rejects(
      async () => tool.handler({ query: 'Cape Town' }, stubCtx),
      (err: unknown) => err instanceof NominatimConfigError,
    );

    process.env.NOMINATIM_USER_AGENT = 'CapeWise/1.0 (contact: ops@capewise.example)';
    await assert.rejects(
      async () => tool.handler({ query: 'Cape Town' }, stubCtx),
      (err: unknown) => err instanceof NominatimConfigError,
    );

    assert.equal(fetchCalls, 0, 'must make zero outbound fetch calls when NOMINATIM_USER_AGENT is invalid');
  } finally {
    if (originalUa === undefined) delete process.env.NOMINATIM_USER_AGENT;
    else process.env.NOMINATIM_USER_AGENT = originalUa;
  }
});

test('osm_geocoder sends configured NOMINATIM_USER_AGENT and shares pacing limiter with scheduleNominatimRequest', async () => {
  const originalUa = process.env.NOMINATIM_USER_AGENT;
  process.env.NOMINATIM_USER_AGENT = VALID_UA;
  configureSharedNominatimRateLimitForTesting(50);

  let capturedUa: string | undefined;
  const timestamps: number[] = [];

  const tool = createOsmGeocoderTool({
    fetch: async (_url: string, init?: RequestInit) => {
      timestamps.push(Date.now());
      capturedUa = (init?.headers as Record<string, string>)?.['User-Agent'];
      return new Response(
        JSON.stringify([
          {
            place_id: 1,
            osm_type: 'relation',
            osm_id: 79604,
            lat: '-33.9249',
            lon: '18.4241',
            display_name: 'Cape Town, Western Cape, South Africa',
            category: 'boundary',
            type: 'administrative',
            importance: 0.9,
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  } as any);

  try {
    await Promise.all([
      scheduleNominatimRequest(async () => {
        timestamps.push(Date.now());
        return 'route-call';
      }),
      tool.handler({ query: 'Cape Town' }, stubCtx),
    ]);

    assert.equal(capturedUa, VALID_UA);
    assert.equal(timestamps.length, 2);
    const delta = timestamps[1] - timestamps[0];
    assert.ok(delta >= 40, `expected shared pacing interval >= 40ms, got ${delta}ms`);
  } finally {
    if (originalUa === undefined) delete process.env.NOMINATIM_USER_AGENT;
    else process.env.NOMINATIM_USER_AGENT = originalUa;
    resetSharedNominatimRateLimitForTesting();
  }
});
