/**
 * ============================================================
 * FILE: scripts/pbi-beyond-limits.cycle2.test.ts
 * PURPOSE:
 *   End-to-end TDD & contract verification for Beyond Limits Cycle 2:
 *     1. Live CoCT ODP_SPLIT_3 (DATA-022) HPOZ heritage adapter & fallback
 *     2. GeoAI Natural-Language Spatial Engine (development_precedent,
 *        heritage_lookup, deterministic multi-step planning, LLM prompt parity)
 *     3. Machine-enforced licence-gate.mjs <-> mapLayerRegistry.ts parity
 *
 * RESPONSIBILITIES:
 *   - Verify live ODP_SPLIT_3 GeoJSON parsing (Polygon + MultiPolygon), TTL cache,
 *     gazette metadata enrichment, and fail-soft static fallback.
 *   - Verify all 24 tools in REGISTERED_TOOL_NAMES are documented in
 *     LLM_PLANNER_SYSTEM_PROMPT and accepted by validateDagPlan.
 *   - Verify deterministicPlanner routes precedent, heritage, flood, comparables,
 *     and composite parcel_due_diligence queries cleanly within MAX_STEPS = 8.
 *   - Verify AgentEngine executes multi-step due-diligence DAG with Tier-0/1
 *     provenance and Null-Island rejection.
 *   - Verify licence-gate.mjs passes on the repo and FAILS on a synthetic
 *     mapLayerRegistry fixture missing licenceDatasetId.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path
 *   - @/services/planning/hpozLiveAdapter
 *   - @/services/planning/HeritageService
 *   - @/agent-core/index
 *   - @/agent-core/planner/llmPlanner
 *   - @/agent-core/planner/dagValidator
 *   - @/agent-core/tools/registry
 *
 * CHANGE NOTES:
 *   - 2026-12-06: Initial Beyond Limits Cycle 2 verification suite.
 *   - 2026-12-29: Updated registered tool count from 19 to 20 for coct_municipal_rates.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  clearLiveHpozCache,
  evaluateHeritageLive,
  parseLiveHpozGeoJson,
} from '@/services/planning/hpozLiveAdapter';
import { HeritageService, handleHeritageRequest } from '@/services/planning/HeritageService';
import { AgentEngine } from '@/agent-core/loop';
import {
  classifyIntent,
  extractErfAndSuburb,
  extractYearBuilt,
  plan,
} from '@/agent-core/planner/deterministicPlanner';
import { LLM_PLANNER_SYSTEM_PROMPT } from '@/agent-core/planner/llmPlanner';
import { validateDagPlan } from '@/agent-core/planner/dagValidator';
import { REGISTERED_TOOL_NAMES, createDefaultRegistry } from '@/agent-core/tools/registry';
import type { AgentEngineDeps } from '@/agent-core/types';

const SAMPLE_LIVE_HPOZ_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        OBJECTID: 3,
        CNSR_AREA: 'Green Point HPOZ',
        GZT_NMBR: '4899',
        GZT_DATE: 779328000000,
        STTS: 'Declared',
        GRD: 'Grade 2',
        ML: 'Local',
        PLAN_NMBR: 'TPZ11293',
        FILE_NMBR: 'TP2428/20',
        STMT_SGNF: 'Historic Victorian & Edwardian residential precinct.',
        SPCL_PRVS: 'Consent required for external alterations.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.405, -33.913],
            [18.412, -33.913],
            [18.412, -33.908],
            [18.405, -33.908],
            [18.405, -33.913],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        OBJECTID: 9,
        CNSR_AREA: 'Kalk Bay Multi HPOZ',
        GZT_NMBR: '5100',
        GZT_DATE: 946684800000,
        STTS: 'Declared',
        GRD: 'Grade 3A',
        ML: 'Local',
      },
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [18.445, -34.130],
              [18.450, -34.130],
              [18.450, -34.126],
              [18.445, -34.126],
              [18.445, -34.130],
            ],
          ],
        ],
      },
    },
  ],
};

describe('Beyond Limits Cycle 2 — Live ODP_SPLIT_3 Heritage Adapter (DATA-022)', () => {
  beforeEach(() => {
    clearLiveHpozCache();
  });

  it('parses Polygon and MultiPolygon features with official gazette fields', () => {
    const parsed = parseLiveHpozGeoJson(SAMPLE_LIVE_HPOZ_GEOJSON);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].properties.zoneName, 'Green Point HPOZ');
    assert.match(parsed[0].properties.proclamationGazette, /Gazette 4899/);
    assert.equal(parsed[0].properties.planNumber, 'TPZ11293');
    assert.equal(parsed[0].properties.fileNumber, 'TP2428/20');
    assert.equal(parsed[1].geometry.type, 'MultiPolygon');
  });

  it('evaluates live ODP_SPLIT_3 polygon hit with DATA-022 provenance and per-cell TTL cache', async () => {
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify(SAMPLE_LIVE_HPOZ_GEOJSON), { status: 200 });
    }) as unknown as typeof fetch;

    const first = await evaluateHeritageLive([18.408, -33.910], { yearBuilt: 1940 }, { fetchImpl: mockFetch });
    assert.equal(first.verdict, 'INSIDE_MAPPED_HPOZ');
    assert.equal(first.zoneName, 'Green Point HPOZ');
    assert.equal(first.dataSource, 'cct-odp-split3-live');
    assert.equal(first.datasetId, 'DATA-022');
    assert.equal(first.planNumber, 'TPZ11293');
    assert.equal(first.section34.section34Triggered, true);
    assert.equal(requestedUrls.length, 1);

    const firstUrl = new URL(requestedUrls[0]);
    assert.equal(firstUrl.searchParams.get('geometryType'), 'esriGeometryEnvelope');
    assert.equal(firstUrl.searchParams.get('spatialRel'), 'esriSpatialRelIntersects');
    assert.equal(firstUrl.searchParams.get('inSR'), '4326');
    assert.equal(firstUrl.searchParams.get('where'), null);

    // Second lookup in the same 0.05-degree grid cell must hit the cell TTL cache.
    const sameCell = await evaluateHeritageLive([18.409, -33.911], undefined, { fetchImpl: mockFetch });
    assert.equal(sameCell.verdict, 'INSIDE_MAPPED_HPOZ');
    assert.equal(sameCell.zoneName, 'Green Point HPOZ');
    assert.equal(requestedUrls.length, 1, 'Cell TTL cache must avoid redundant ODP_SPLIT_3 fetch in same cell');

    // Lookup in a different 0.05-degree grid cell (Kalk Bay) triggers a cell-scoped fetch and caches it.
    const secondCell = await evaluateHeritageLive([18.447, -34.128], undefined, { fetchImpl: mockFetch });
    assert.equal(secondCell.verdict, 'INSIDE_MAPPED_HPOZ');
    assert.equal(secondCell.zoneName, 'Kalk Bay Multi HPOZ');
    assert.equal(requestedUrls.length, 2, 'Different grid cell must issue its own spatial envelope query');

    const secondCellCached = await evaluateHeritageLive([18.448, -34.127], undefined, { fetchImpl: mockFetch });
    assert.equal(secondCellCached.verdict, 'INSIDE_MAPPED_HPOZ');
    assert.equal(secondCellCached.zoneName, 'Kalk Bay Multi HPOZ');
    assert.equal(requestedUrls.length, 2, 'Repeat lookup in second cell must hit cell TTL cache');
  });

  it('falls back honestly to static boundaries when ODP_SPLIT_3 fails', async () => {
    const failingFetch = (async () => new Response('Upstream Error', { status: 503 })) as unknown as typeof fetch;

    const res = await HeritageService.checkHeritageStatusLive([18.4135, -33.9210], undefined, {
      fetchImpl: failingFetch,
    });
    assert.equal(res.verdict, 'INSIDE_MAPPED_HPOZ');
    assert.equal(res.zoneName, 'Bo-Kaap Historic Precinct');
    assert.equal(res.dataSource, 'cct-hpoz-static-seed');
    assert.match(res.liveFallbackReason ?? '', /503/);
  });

  it('handleHeritageRequest surfaces live ODP_SPLIT_3 assessment when fetchImpl succeeds', async () => {
    let status = 0;
    let body: any = null;
    const res = {
      status: (c: number) => {
        status = c;
        return res;
      },
      json: (d: unknown) => {
        body = d;
        return res;
      },
    };
    const mockFetch = (async () => new Response(JSON.stringify(SAMPLE_LIVE_HPOZ_GEOJSON), { status: 200 })) as unknown as typeof fetch;

    await handleHeritageRequest(
      {
        query: { lng: '18.408', lat: '-33.910' },
        auth: { decodedToken: { uid: 'u1' } },
      },
      res,
      { fetchImpl: mockFetch }
    );

    assert.equal(status, 200);
    assert.equal(body?.data?.dataSource, 'cct-odp-split3-live');
    assert.equal(body?.data?.zoneName, 'Green Point HPOZ');
  });
});

describe('Beyond Limits Cycle 2 — GeoAI Natural-Language Engine & Prompt Parity', () => {
  beforeEach(() => {
    clearLiveHpozCache();
  });

  it('registers all 31 tools and keeps LLM_PLANNER_SYSTEM_PROMPT 100% synced', () => {
    assert.ok(REGISTERED_TOOL_NAMES.has('development_precedent'));
    assert.ok(REGISTERED_TOOL_NAMES.has('heritage_lookup'));
    assert.ok(REGISTERED_TOOL_NAMES.has('development_pipeline'));
    assert.ok(REGISTERED_TOOL_NAMES.has('grid_capacity'));
    assert.ok(REGISTERED_TOOL_NAMES.has('coct_municipal_rates'));
    assert.ok(REGISTERED_TOOL_NAMES.has('bylaw_rag_search'));
    assert.ok(REGISTERED_TOOL_NAMES.has('valuation_estimate'));
    assert.ok(REGISTERED_TOOL_NAMES.has('site_assembly_evaluate'));
    assert.ok(REGISTERED_TOOL_NAMES.has('parcel_mcda_compare'));
    assert.ok(REGISTERED_TOOL_NAMES.has('infrastructure_siting_screen'));
    assert.ok(REGISTERED_TOOL_NAMES.has('spatial_corridor_buffer'));
    assert.ok(REGISTERED_TOOL_NAMES.has('coct_development_charges'));
    assert.ok(REGISTERED_TOOL_NAMES.has('permitwise_prescreen'));
    assert.ok(REGISTERED_TOOL_NAMES.has('parcel_potential_score'));
    assert.equal(REGISTERED_TOOL_NAMES.size, 31);

    for (const toolName of REGISTERED_TOOL_NAMES) {
      assert.ok(
        LLM_PLANNER_SYSTEM_PROMPT.includes(toolName),
        `LLM_PLANNER_SYSTEM_PROMPT must document registered tool "${toolName}"`
      );
    }
  });

  it('extracts erf, suburb, and construction year cleanly from natural language', () => {
    const parsed = extractErfAndSuburb('Check building plan precedent for erf 20488-RE in Hunters Creek');
    assert.equal(parsed.erfNo, '20488-RE');
    assert.equal(parsed.suburb, 'HUNTERS CREEK');
    assert.equal(extractYearBuilt('Due diligence for property built in 1952 in Bo-Kaap'), 1952);
  });

  it('routes planner intents to valid DAGs within MAX_STEPS', () => {
    const cases: Array<{ query: string; expectedIntent: string; expectedTool: string }> = [
      {
        query: 'Check building plan precedent for erf 20488-RE in Hunters Creek',
        expectedIntent: 'development_precedent',
        expectedTool: 'development_precedent',
      },
      {
        query: 'Heritage HPOZ and Section 34 status built in 1945',
        expectedIntent: 'heritage_status',
        expectedTool: 'heritage_lookup',
      },
      {
        query: 'Assess flood and coastal setback risk here',
        expectedIntent: 'flood_risk_check',
        expectedTool: 'flood_risk',
      },
      {
        query: 'Find comparable parcels within 800m',
        expectedIntent: 'comparable_sales',
        expectedTool: 'cct_comparables',
      },
      {
        query: 'Full planning due diligence for erf 20488-RE in Hunters Creek built in 1950',
        expectedIntent: 'parcel_due_diligence',
        expectedTool: 'development_precedent',
      },
    ];

    for (const c of cases) {
      assert.equal(classifyIntent(c.query), c.expectedIntent);
      const generated = plan({ query: c.query, center: [18.4241, -33.9249] });
      assert.ok(generated.steps.some((s) => s.toolName === c.expectedTool));
      assert.equal(generated.steps[generated.steps.length - 1].toolName, 'evidence_compile');
      assert.ok(generated.steps.length <= 8);
      const valid = validateDagPlan(generated);
      assert.equal(valid.valid, true, valid.error);
    }
  });

  it('executes composite parcel_due_diligence DAG end-to-end with Tier-0/1 provenance', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('Zoning/FeatureServer')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { CODE: 'SR1', ZONE_DESC: 'Single Residential 1', SUBURB: 'HUNTERS CREEK' },
                geometry: { type: 'Point', coordinates: [18.408, -33.910] },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('Property/FeatureServer')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { PRTY_NMBR: '20488-RE', OFC_SBRB_NAME: 'HUNTERS CREEK', WARD_NAME: 'Ward 57' },
                geometry: { type: 'Point', coordinates: [18.408, -33.910] },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('ODP_SPLIT_3/FeatureServer/3')) {
        return new Response(JSON.stringify(SAMPLE_LIVE_HPOZ_GEOJSON), { status: 200 });
      }
      if (url.includes('Building_Plan_Approvals_2014_to_2025')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 1,
                  ERF_Number: '20488',
                  Suburb: 'HUNTERS CREEK',
                  Case_ID: '70499999',
                  Submission_Date: 1590883200000,
                  Approval_Date: 1745798400000,
                  Area_of_New_Work: 120,
                  Number_of_Units: 1,
                  Building_Work_Value: 1278862,
                  Financial_Year: '2024/2025',
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const deps: AgentEngineDeps = {
      fetch: mockFetch,
      now: () => new Date('2026-12-06T10:00:00Z'),
      newId: () => 'cycle2-test',
    };
    const registry = createDefaultRegistry(deps);
    const engine = new AgentEngine(registry, deps);

    const run = await engine.run(
      {
        query: 'Run full planning due diligence for erf 20488-RE in Hunters Creek built in 1945',
        center: [18.408, -33.910],
      },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-cycle2',
        budgetRemainingCent: 500,
      }
    );

    assert.equal(run.converged, true);
    assert.equal(run.totalCostCent, 0);
    assert.ok(run.evidence.some((e) => e.toolName === 'heritage_lookup' && e.tier === 1));
    assert.ok(run.evidence.some((e) => e.toolName === 'development_precedent' && e.tier === 1));
    assert.ok(run.evidence.some((e) => e.toolName === 'flood_risk' && e.tier === 0));
    assert.match(run.answer, /Green Point HPOZ/);
    assert.match(run.answer, /1 official approval\(s\)/);
    assert.match(run.answer, /Sources \(\d+\):/);
    assert.match(run.answer, /AI-generated insights are indicative and advisory/);
  });

  it('rejects Null-Island [0, 0] in heritage_lookup', async () => {
    const deps: AgentEngineDeps = {
      fetch: (async () => new Response('{}')) as unknown as typeof fetch,
      now: () => new Date(),
      newId: () => 'id-1',
    };
    const registry = createDefaultRegistry(deps);
    const heritageTool = registry.find((t) => t.name === 'heritage_lookup');
    assert.ok(heritageTool);

    await assert.rejects(
      () =>
        Promise.resolve(
          heritageTool.handler(
            { center: [0, 0] },
            { userId: 'u', tenantId: 't', sessionId: 's', traceId: 'tr', budgetRemainingCent: 100 }
          )
        ),
      /Null-Island/
    );
  });
});

describe('Beyond Limits Cycle 2 — Licence-Gate <-> mapLayerRegistry Parity', () => {
  it('passes licence-gate.mjs across all source-backed mapLayerRegistry entries', () => {
    const res = spawnSync('node', ['scripts/quality/licence-gate.mjs'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `licence-gate.mjs failed:\n${res.stdout}\n${res.stderr}`);
  });

  it('fails closed when a mapLayerRegistry source lacks licenceDatasetId (positive control)', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'cw-licence-parity-'));
    try {
      const fakeRegPath = join(tmpDir, 'fakeMapRegistry.ts');
      writeFileSync(
        fakeRegPath,
        `export const MAP_LAYER_REGISTRY = [\n  {\n    id: 'rogue_unlicensed_layer',\n    url: 'https://example.com/rogue/FeatureServer/0',\n  },\n];\n`,
        'utf8'
      );
      const res = spawnSync(
        'node',
        ['scripts/quality/licence-gate.mjs', '--map-registry', fakeRegPath],
        { cwd: process.cwd(), encoding: 'utf8' }
      );
      assert.equal(res.status, 1, 'Expected licence-gate to fail on unmapped layer');
      assert.match(res.stderr, /without licenceDatasetId/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('fails with exit 1 when positiveControlExpectedExit is 1 but the fixture passes', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'cw-licence-selfcheck-pass-'));
    try {
      const passingFixturePath = join(tmpDir, 'passing-fixture.json');
      writeFileSync(
        passingFixturePath,
        JSON.stringify({
          datasets: {
            'FIXTURE-OPEN-001': { status: 'open', licence: 'open', reviewRequired: false },
          },
        }),
        'utf8'
      );
      const registryPath = join(tmpDir, 'registry.json');
      writeFileSync(
        registryPath,
        JSON.stringify({
          datasets: {
            'DATA-TEST-001': { status: 'open', licence: 'open', reviewRequired: false },
          },
          gateRules: {
            positiveControlFixture: passingFixturePath,
            positiveControlExpectedExit: 1,
          },
        }),
        'utf8'
      );
      const res = spawnSync(
        'node',
        ['scripts/quality/licence-gate.mjs', '--fixture', registryPath],
        { cwd: process.cwd(), encoding: 'utf8' }
      );
      assert.equal(
        res.status,
        1,
        `Expected exit 1 on positive-control mismatch:\n${res.stdout}\n${res.stderr}`
      );
      assert.match(res.stderr, /did not trigger a gate failure/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('fails with exit 1 when positiveControlExpectedExit is 0 but the fixture fails', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'cw-licence-selfcheck-fail-'));
    try {
      const failingFixturePath = join(tmpDir, 'failing-fixture.json');
      writeFileSync(
        failingFixturePath,
        JSON.stringify({
          datasets: {
            'FIXTURE-BLOCKED-001': { status: 'UNKNOWN', licence: 'UNKNOWN', reviewRequired: true },
          },
        }),
        'utf8'
      );
      const registryPath = join(tmpDir, 'registry.json');
      writeFileSync(
        registryPath,
        JSON.stringify({
          datasets: {
            'DATA-TEST-001': { status: 'open', licence: 'open', reviewRequired: false },
          },
          gateRules: {
            positiveControlFixture: failingFixturePath,
            positiveControlExpectedExit: 0,
          },
        }),
        'utf8'
      );
      const res = spawnSync(
        'node',
        ['scripts/quality/licence-gate.mjs', '--fixture', registryPath],
        { cwd: process.cwd(), encoding: 'utf8' }
      );
      assert.equal(
        res.status,
        1,
        `Expected exit 1 on positive-control mismatch:\n${res.stdout}\n${res.stderr}`
      );
      assert.match(res.stderr, /triggered an unexpected gate failure/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
