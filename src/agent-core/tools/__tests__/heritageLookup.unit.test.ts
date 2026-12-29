/**
 * ============================================================
 * FILE: src/agent-core/tools/__tests__/heritageLookup.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that `heritage_lookup` returns all five live
 *   CoCT ODP_SPLIT_3 fields (`managementLevel`, `statementOfSignificance`,
 *   `specialProvisions`, `planNumber`, `fileNumber`) in both its human-readable
 *   summary text and structured JSON output.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHeritageLookupTool } from '../heritageLookup';
import { clearLiveHpozCache } from '../../../services/planning/hpozLiveAdapter';

const MOCK_HPOZ_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        OBJECTID: 42,
        CNSR_AREA: 'Bo-Kaap HPOZ',
        GZT_NMBR: '8120',
        GZT_DATE: 1556668800000,
        STTS: 'Declared',
        GRD: 'Grade II',
        ML: 'Local Heritage Management Level 1',
        PLAN_NMBR: 'TPZ-BK-2019',
        FILE_NMBR: 'HWC/BK/1423',
        STMT_SGNF: 'Historic Cape Malay residential & cultural streetscape.',
        SPCL_PRVS: 'Preserve facade proportions, lime plaster, and parapet detailing.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.410, -33.924],
            [18.416, -33.924],
            [18.416, -33.919],
            [18.410, -33.919],
            [18.410, -33.924],
          ],
        ],
      },
    },
  ],
};

describe('heritage_lookup agent tool ODP_SPLIT_3 field surfacing', () => {
  beforeEach(() => {
    clearLiveHpozCache();
  });

  it('includes managementLevel, statementOfSignificance, specialProvisions, planNumber, and fileNumber in summary text and JSON', async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify(MOCK_HPOZ_GEOJSON), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;

    const tool = createHeritageLookupTool({
      fetch: mockFetch,
      now: () => new Date('2026-12-28T00:00:00.000Z'),
      newId: () => 'id-1',
    });

    const result = await tool.handler(
      { center: [18.413, -33.921], yearBuilt: 1924 },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-1',
        budgetRemainingCent: 100,
      }
    );

    const textBlock = result.content.find((c) => c.type === 'text');
    const jsonBlock = result.content.find((c) => c.type === 'json');
    assert.ok(textBlock && textBlock.type === 'text');
    assert.ok(jsonBlock && jsonBlock.type === 'json');

    const summary = textBlock.text;
    assert.match(summary, /Management Level: Local Heritage Management Level 1/);
    assert.match(summary, /Plan Number: TPZ-BK-2019/);
    assert.match(summary, /File Number: HWC\/BK\/1423/);
    assert.match(summary, /Statement of Significance: Historic Cape Malay residential & cultural streetscape\./);
    assert.match(summary, /Special Provisions: Preserve facade proportions, lime plaster, and parapet detailing\./);

    const data = jsonBlock.data as Record<string, unknown>;
    assert.equal(data.managementLevel, 'Local Heritage Management Level 1');
    assert.equal(data.planNumber, 'TPZ-BK-2019');
    assert.equal(data.fileNumber, 'HWC/BK/1423');
    assert.equal(data.statementOfSignificance, 'Historic Cape Malay residential & cultural streetscape.');
    assert.equal(data.specialProvisions, 'Preserve facade proportions, lime plaster, and parapet detailing.');
  });
});
