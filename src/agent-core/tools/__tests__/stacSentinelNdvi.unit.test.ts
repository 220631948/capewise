/**
 * ============================================================
 * FILE: src/agent-core/tools/__tests__/stacSentinelNdvi.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for stac_sentinel_ndvi in
 *   src/agent-core/tools/stacSentinelNdvi.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify Null-Island [0,0] and out-of-range WGS84 bbox rejection
 *   - Verify scene metadata and B04/B08 asset URLs with indexComputed: false
 *   - Verify [cloud-degraded] assertion and medium confidence when cloud cover > 15%
 *   - Verify graceful fallback when STAC returns empty features, HTTP errors, or throws
 *   - Restore globalThis.fetch in afterEach for test isolation
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered offline unit test suite for stac_sentinel_ndvi agent tool.
 *
 * KEY ELEMENTS:
 *   - stacSentinelNdviTool
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../stacSentinelNdvi, ../../types
 *
 * DATA FLOW:
 *   Input: Stubbed globalThis.fetch STAC search responses
 *   Output: ToolResult, StacSentinelNdviOutput, and EvidenceItem assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created offline unit tests for stac_sentinel_ndvi.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentToolContext } from '../../types';
import { stacSentinelNdviTool, type StacSentinelNdviOutput } from '../stacSentinelNdvi';

const CTX: AgentToolContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  sessionId: 'sess-1',
  traceId: 'trace-stac-001',
  budgetRemainingCent: 100,
};

const CAPE_TOWN_BBOX: [number, number, number, number] = [18.41, -33.94, 18.44, -33.91];
const ORIGINAL_FETCH = globalThis.fetch;

describe('stac_sentinel_ndvi tool', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  it('rejects Null-Island and out-of-range WGS84 bounding boxes before calling fetch', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response('{}');
    }) as typeof fetch;

    await assert.rejects(
      () => Promise.resolve(stacSentinelNdviTool.handler({ bbox: [0, 0, 0, 0] }, CTX)),
      /Null-Island/,
    );
    await assert.rejects(
      () => Promise.resolve(stacSentinelNdviTool.handler({ bbox: [-0.002, -0.002, 0.002, 0.002] }, CTX)),
      /Null-Island/,
    );
    await assert.rejects(
      () => Promise.resolve(stacSentinelNdviTool.handler({ bbox: [-190, -34, 18, -33] }, CTX)),
      /out of valid WGS84 range/,
    );
    assert.equal(calls, 0);
  });

  it('returns scene metadata and band URLs with indexComputed: false and high confidence for clear scenes', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              id: 'S2B_34HBH_20261220_0_L2A',
              properties: {
                datetime: '2026-12-20T08:30:00Z',
                'eo:cloud_cover': 4.2,
              },
              assets: {
                thumbnail: { href: 'https://earth-search.aws.element84.com/thumb.jpg' },
                B04: { href: 'https://earth-search.aws.element84.com/B04.tif' },
                B08: { href: 'https://earth-search.aws.element84.com/B08.tif' },
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch;

    const res = await stacSentinelNdviTool.handler({ bbox: CAPE_TOWN_BBOX, daysLookback: 14 }, CTX);
    const output = (res.content[0] as { type: 'json'; data: StacSentinelNdviOutput }).data;

    assert.equal(output.sceneId, 'S2B_34HBH_20261220_0_L2A');
    assert.equal(output.cloudCoverPercent, 4.2);
    assert.equal(output.indexComputed, false);
    assert.equal(output.assetUrls.redBand, 'https://earth-search.aws.element84.com/B04.tif');
    assert.equal(output.assetUrls.nirBand, 'https://earth-search.aws.element84.com/B08.tif');
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].tier, 1);
    assert.equal(res.evidence[0].source, 'stac-sentinel2');
    assert.equal(res.evidence[0].confidence, 'high');
    assert.ok(!res.evidence[0].assertions.some((a) => a.includes('[cloud-degraded]')));
  });

  it('tags marginal cloud cover (>15%) with [cloud-degraded] and medium confidence', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              id: 'S2A_34HBH_20261218_0_L2A',
              properties: {
                datetime: '2026-12-18T08:30:00Z',
                'eo:cloud_cover': 19.5,
              },
              assets: {
                red: { href: 'https://earth-search.aws.element84.com/red.tif' },
                nir: { href: 'https://earth-search.aws.element84.com/nir.tif' },
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch;

    const res = await stacSentinelNdviTool.handler({ bbox: CAPE_TOWN_BBOX }, CTX);
    assert.equal(res.evidence[0].confidence, 'medium');
    assert.ok(res.evidence[0].assertions.some((a) => a.includes('[cloud-degraded]')));
  });

  it('returns empty evidence and graceful text when STAC returns no scenes or fails', async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ features: [] }), { status: 200 })) as typeof fetch;
    const emptyRes = await stacSentinelNdviTool.handler({ bbox: CAPE_TOWN_BBOX }, CTX);
    assert.equal(emptyRes.evidence.length, 0);
    assert.match((emptyRes.content[0] as { type: 'text'; text: string }).text, /No cloud-free Sentinel-2/);

    globalThis.fetch = (async () => {
      throw new Error('offline-stac-timeout');
    }) as typeof fetch;
    const errRes = await stacSentinelNdviTool.handler({ bbox: CAPE_TOWN_BBOX }, CTX);
    assert.equal(errRes.evidence.length, 0);
    assert.match((errRes.content[0] as { type: 'text'; text: string }).text, /No cloud-free Sentinel-2/);
  });
});
