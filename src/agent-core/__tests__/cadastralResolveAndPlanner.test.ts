/**
 * ============================================================
 * FILE: src/agent-core/__tests__/cadastralResolveAndPlanner.test.ts
 * PURPOSE:
 *   Unit and end-to-end tests for the cadastral_resolve agent tool,
 *   extended parcel_lookup tool, and deterministicPlanner $step
 *   chaining across all seven spatial intents without pre-supplied
 *   center coordinates.
 *
 * RESPONSIBILITIES:
 *   - Verify cadastral_resolve returns canonical payload, valid EPSG:4326
 *     [lng, lat], Tier-1 cct-open-data evidence, and zero owner PII.
 *   - Verify cadastral_resolve returns disambiguationRequired: true with
 *     suburb candidates for ambiguous erf queries.
 *   - Verify deterministicPlanner builds valid $step-chained plans starting
 *     with cadastral_resolve for parcels_in_buffer, zoning_at_point,
 *     heritage_status, flood_risk_check, comparable_sales,
 *     development_precedent, and parcel_due_diligence without center.
 *   - Verify AgentEngine executes chained cadastral_resolve -> downstream
 *     spatial tools end-to-end.
 *   - Verify parcel_lookup supports suburb + sg26Code and rejects [0, 0].
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../index, ../planner/deterministicPlanner, ../planner/dagValidator
 *   - ../tools/cadastralResolve, ../tools/parcelLookup
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for unified cadastral resolution in agent-core.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from '../index';
import { plan } from '../planner/deterministicPlanner';
import { validateDagPlan } from '../planner/dagValidator';
import { createCadastralResolveTool } from '../tools/cadastralResolve';
import { createParcelLookupTool } from '../tools/parcelLookup';
import type { AgentEngineDeps, AgentToolContext } from '../types';

const TEST_CTX: AgentToolContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  sessionId: 'sess-1',
  traceId: 'trace-cadastre-1',
  budgetRemainingCent: 200,
};

function makeCoctParcelFc(features: Array<{
  erfNo: string;
  suburb: string;
  sg26Code: string;
  lng: number;
  lat: number;
  strName?: string;
}>) {
  return {
    type: 'FeatureCollection',
    features: features.map((f, idx) => {
      const d = 0.0005;
      return {
        type: 'Feature',
        properties: {
          OBJECTID: idx + 1,
          PRTY_NMBR: f.erfNo,
          OFC_SBRB_NAME: f.suburb,
          SG26_CODE: f.sg26Code,
          SL_LAND_PRCL_KEY: String(1000 + idx),
          ALT_NAME: null,
          ADR_NO: 10 + idx,
          ADR_NO_SFX: null,
          STR_NAME: f.strName ?? 'MAIN',
          LU_STR_NAME_TYPE: 'RD',
          WARD_NAME: 'Ward 54',
          ZONING: 'GR4',
          Shape__Area: 600,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [f.lng - d, f.lat - d],
              [f.lng + d, f.lat - d],
              [f.lng + d, f.lat + d],
              [f.lng - d, f.lat + d],
              [f.lng - d, f.lat - d],
            ],
          ],
        },
      };
    }),
  };
}

describe('cadastral_resolve tool', () => {
  it('resolves Erf + Suburb to validated [lng, lat] and Tier-1 cct-open-data evidence without PII', async () => {
    const deps: AgentEngineDeps = {
      fetch: (async () =>
        new Response(
          JSON.stringify(
            makeCoctParcelFc([
              {
                erfNo: '1234',
                suburb: 'SEA POINT',
                sg26Code: 'C0160007000012340000000000',
                lng: 18.3895,
                lat: -33.9182,
              },
            ])
          ),
          { status: 200 }
        )) as unknown as typeof fetch,
      now: () => new Date('2026-12-29T00:00:00.000Z'),
      newId: () => 'id-1',
      getSuburbNames: async () => ['SEA POINT', 'GREEN POINT'],
    };

    const tool = createCadastralResolveTool(deps);
    const result = await tool.handler({ query: 'Erf 1234 in Sea Point' }, TEST_CTX);

    const jsonPart = result.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as Record<string, unknown>;
    assert.equal(data.disambiguationRequired, false);
    assert.equal(data.erfNo, '1234');
    assert.equal(data.suburb, 'SEA POINT');
    assert.equal(data.sg26Code, 'C0160007000012340000000000');
    assert.ok(Array.isArray(data.center));
    const [lng, lat] = data.center as [number, number];
    assert.ok(Math.abs(lng - 18.3895) < 1e-4);
    assert.ok(Math.abs(lat - -33.9182) < 1e-4);

    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].source, 'cct-open-data');
    assert.equal(result.evidence[0].tier, 1);
    assert.equal(result.evidence[0].toolName, 'cadastral_resolve');
    assert.doesNotMatch(JSON.stringify(result.evidence), /ownerName|idNumber|email/i);
  });

  it('returns disambiguationRequired: true with suburb candidates for ambiguous erf', async () => {
    const deps: AgentEngineDeps = {
      fetch: (async () =>
        new Response(
          JSON.stringify(
            makeCoctParcelFc([
              {
                erfNo: '450',
                suburb: 'SEA POINT',
                sg26Code: 'C0160007000004500000000000',
                lng: 18.389,
                lat: -33.918,
              },
              {
                erfNo: '450',
                suburb: 'WOODSTOCK',
                sg26Code: 'C0160009000004500000000000',
                lng: 18.445,
                lat: -33.927,
              },
            ])
          ),
          { status: 200 }
        )) as unknown as typeof fetch,
      now: () => new Date('2026-12-29T00:00:00.000Z'),
      newId: () => 'id-2',
    };

    const tool = createCadastralResolveTool(deps);
    const result = await tool.handler({ query: 'Check zoning for Erf 450' }, TEST_CTX);

    const jsonPart = result.content.find((c) => c.type === 'json');
    const textPart = result.content.find((c) => c.type === 'text');
    assert.ok(jsonPart && jsonPart.type === 'json');
    assert.ok(textPart && textPart.type === 'text');

    const data = jsonPart.data as {
      disambiguationRequired: boolean;
      center: unknown;
      candidates: Array<{ suburb: string }>;
    };
    assert.equal(data.disambiguationRequired, true);
    assert.equal(data.center, null);
    assert.equal(data.candidates.length, 2);
    assert.match(textPart.text, /SEA POINT/);
    assert.match(textPart.text, /WOODSTOCK/);
  });
});

describe('deterministicPlanner cadastral $step chaining without center', () => {
  const spatialCases: Array<{
    intent: string;
    query: string;
    expectedSecondTool: string;
    expectedRefField: string;
  }> = [
    {
      intent: 'parcels_in_buffer',
      query: 'Find parcels within 500m of Erf 1234 in Sea Point',
      expectedSecondTool: 'spatial_buffer',
      expectedRefField: 'center',
    },
    {
      intent: 'zoning_at_point',
      query: 'Check zoning for Erf 1234 in Sea Point',
      expectedSecondTool: 'cct_zoning',
      expectedRefField: 'center',
    },
    {
      intent: 'heritage_status',
      query: 'Check heritage status for C0160007000012340000000000',
      expectedSecondTool: 'heritage_lookup',
      expectedRefField: 'center',
    },
    {
      intent: 'flood_risk_check',
      query: 'Check flood risk for Portion 4 of Cape Farm 712',
      expectedSecondTool: 'flood_risk',
      expectedRefField: 'center',
    },
    {
      intent: 'comparable_sales',
      query: 'Find comparable parcels near Unit 4, SS Sunset Boulevard in Sea Point',
      expectedSecondTool: 'cct_comparables',
      expectedRefField: 'center',
    },
    {
      intent: 'development_precedent',
      query: 'Check building plan precedent for C0160007000012340000000000',
      expectedSecondTool: 'development_precedent',
      expectedRefField: 'erfNo',
    },
    {
      intent: 'parcel_due_diligence',
      query: 'Run due diligence on Erf 1234 in Sea Point',
      expectedSecondTool: 'cct_zoning',
      expectedRefField: 'center',
    },
  ];

  for (const tc of spatialCases) {
    it(`builds a valid $step-chained plan starting with cadastral_resolve for ${tc.intent}`, () => {
      const p = plan({ query: tc.query });
      assert.equal(p.intent, tc.intent);
      assert.equal(p.steps[0].toolName, 'cadastral_resolve');
      assert.equal(p.steps[1].toolName, tc.expectedSecondTool);
      assert.equal(p.steps[p.steps.length - 1].toolName, 'evidence_compile');
      assert.ok(p.steps.length <= 8, `Plan exceeded MAX_STEPS: ${p.steps.length}`);

      const step1InputStr = JSON.stringify(p.steps[1].input);
      assert.match(step1InputStr, new RegExp(`"\\$step":"1","field":"${tc.expectedRefField}"`));

      const validated = validateDagPlan(p);
      assert.equal(validated.valid, true, `DAG validation failed: ${validated.error}`);
    });
  }

  it('executes end-to-end zoning_at_point from cadastral query without center', async () => {
    const mockFetch = (async (url: string | URL) => {
      const u = String(url);
      if (u.includes('/Property/FeatureServer/0')) {
        return new Response(
          JSON.stringify(
            makeCoctParcelFc([
              {
                erfNo: '1234',
                suburb: 'SEA POINT',
                sg26Code: 'C0160007000012340000000000',
                lng: 18.3895,
                lat: -33.9182,
              },
            ])
          ),
          { status: 200 }
        );
      }
      if (u.includes('/Zoning/FeatureServer/0')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { INT_ZONE_CODE: 'GR4', INT_ZONE_DESC: 'General Residential 4' },
                geometry: { type: 'Point', coordinates: [18.3895, -33.9182] },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const engine = createEngine({
      fetch: mockFetch,
      now: () => new Date('2026-12-29T00:00:00.000Z'),
      newId: () => 'run-1',
    });

    const result = await engine.run(
      { query: 'Check zoning for Erf 1234 in Sea Point' },
      TEST_CTX
    );

    assert.equal(result.converged, true);
    assert.equal(result.stepResults[0].toolName, 'cadastral_resolve');
    assert.equal(result.stepResults[0].ok, true);
    assert.equal(result.stepResults[1].toolName, 'cct_zoning');
    assert.equal(result.stepResults[1].ok, true);
    assert.ok(result.evidence.some((e) => e.toolName === 'cadastral_resolve' && e.tier === 1));
  });
});

describe('parcel_lookup extended inputs', () => {
  it('accepts suburb and sg26Code and rejects [0, 0] coordinates', async () => {
    let seenInput: Record<string, unknown> | null = null;
    const deps: AgentEngineDeps = {
      fetch: (async () => new Response('{}')) as unknown as typeof fetch,
      now: () => new Date('2026-12-29T00:00:00.000Z'),
      newId: () => 'pl-1',
      parcelLookup: async (input) => {
        seenInput = input as Record<string, unknown>;
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.3895, -33.9182] },
          properties: { PRTY_NMBR: '1234', OFC_SBRB_NAME: 'SEA POINT' },
        };
      },
    };

    const tool = createParcelLookupTool(deps);
    const res = await tool.handler(
      { erfNo: '1234', suburb: 'SEA POINT', sg26Code: 'C0160007000012340000000000' },
      TEST_CTX
    );
    assert.equal(res.evidence.length, 1);
    assert.equal(seenInput?.suburb, 'SEA POINT');
    assert.equal(seenInput?.sg26Code, 'C0160007000012340000000000');

    await assert.rejects(
      async () => tool.handler({ lngLat: [0, 0] }, TEST_CTX),
      /rejected/
    );
  });
});
