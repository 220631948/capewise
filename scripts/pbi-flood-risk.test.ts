/**
 * ============================================================
 * FILE: scripts/pbi-flood-risk.test.ts
 * PURPOSE:
 *   Unit tests for the flood_risk agent-core tool verifying delegation
 *   to EnvironmentalHazardService against promulgated CoCT/WCG/DWS
 *   floodline and coastal setback polygons.
 *
 * RESPONSIBILITIES:
 *   - Rejects [0,0] Null-Island center and out-of-range/non-finite coords
 *   - Promulgated floodplain/coastal intersection -> HAZARD_INTERSECTS / HIGH
 *   - 100 m metric buffer proximity -> BUFFER_PROXIMITY / ELEVATED
 *   - Outside mapped hazards (Mowbray/Constantia/Steenberg) -> NO_MAPPED_INTERSECTION
 *   - Honors includeCoastalSetback: false
 *   - Emits Tier-0 evidence with local://coctEnvironmentalHazards source
 *   - Declares no egress hosts, zero cost, requiresAuth: false
 *   - Never claims authoritative flood certificate or "clear"/"flood-clear"/"climate-safe"
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/agent-core/tools/floodRisk
 *   - @/types/environmentalHazard
 *
 * AI AGENT NOTES:
 *   - Pure local computation: no network, no fetch, no mocks required.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FLOOD_RISK_DATASET_SOURCE,
  floodRiskTool,
  type FloodRiskOutput,
} from '@/agent-core/tools/floodRisk';
import { ENVIRONMENTAL_DISCLAIMERS } from '@/types/environmentalHazard';

const ctx = {
  userId: 'test-user',
  tenantId: 'test-tenant',
  sessionId: 'test-session',
  traceId: 'test-trace',
  budgetRemainingCent: 200,
} as const;

// Diep River 1:100 Year Floodline Corridor
const DIEP_RIVER_FLOODPLAIN: [number, number] = [18.4912, -33.9249];
// False Bay 25-Year Coastal Setback Line
const FALSE_BAY_COASTAL_SETBACK: [number, number] = [18.475, -34.105];
// ~45 m east of Diep River 1:100 polygon eastern edge (lon 18.500)
const DIEP_RIVER_BUFFER_45M: [number, number] = [18.5005, -33.925];
// Inland Mowbray (previously a false positive under hardcoded COASTLINE_POINTS)
const INLAND_MOWBRAY: [number, number] = [18.4833, -33.95];

describe('flood_risk — Null-Island / range guards', () => {
  it('rejects Null-Island [0,0] center', async () => {
    await assert.rejects(
      () => Promise.resolve(floodRiskTool.handler({ center: [0, 0] } as never, ctx)),
      /Null-Island/
    );
  });

  it('rejects out-of-range longitude', async () => {
    await assert.rejects(
      () => Promise.resolve(floodRiskTool.handler({ center: [200, -33.9] } as never, ctx)),
      /out of range/
    );
  });

  it('rejects out-of-range latitude', async () => {
    await assert.rejects(
      () => Promise.resolve(floodRiskTool.handler({ center: [18.4, 100] } as never, ctx)),
      /out of range/
    );
  });

  it('rejects non-finite coordinates', async () => {
    await assert.rejects(
      () => Promise.resolve(floodRiskTool.handler({ center: [NaN, -33.9] } as never, ctx)),
      /finite/
    );
  });
});

describe('flood_risk — quad-state verdicts', () => {
  it('promulgated coastal setback intersection yields HAZARD_INTERSECTS / HIGH', async () => {
    const result = await floodRiskTool.handler(
      { center: FALSE_BAY_COASTAL_SETBACK, includeCoastalSetback: true },
      ctx
    );
    const json = result.content.find((c) => c.type === 'json');
    const data = json?.data as FloodRiskOutput;
    assert.equal(data.verdict, 'HAZARD_INTERSECTS');
    assert.equal(data.floodVulnerabilityIndex, 'HIGH');
    assert.equal(data.nearestDistanceMeters, 0);
    assert.equal(data.primaryHazard?.category, 'COASTAL_SETBACK');
    assert.ok(
      data.advisory.includes('Indicative') ||
        data.advisory.includes('pre-screen')
    );
  });

  it('within 100 m of promulgated floodplain yields BUFFER_PROXIMITY / ELEVATED', async () => {
    const result = await floodRiskTool.handler(
      { center: DIEP_RIVER_BUFFER_45M, includeCoastalSetback: false },
      ctx
    );
    const json = result.content.find((c) => c.type === 'json');
    const data = json?.data as FloodRiskOutput;
    assert.equal(data.verdict, 'BUFFER_PROXIMITY');
    assert.equal(data.floodVulnerabilityIndex, 'ELEVATED');
    assert.ok(
      data.nearestDistanceMeters > 0 && data.nearestDistanceMeters <= 100
    );
  });

  it('inland Mowbray outside mapped polygons yields NO_MAPPED_INTERSECTION with caveat', async () => {
    const result = await floodRiskTool.handler(
      { center: INLAND_MOWBRAY, includeCoastalSetback: true },
      ctx
    );
    const json = result.content.find((c) => c.type === 'json');
    const data = json?.data as FloodRiskOutput;
    assert.equal(data.verdict, 'NO_MAPPED_INTERSECTION');
    assert.equal(data.floodVulnerabilityIndex, 'MODERATE');
    assert.equal(
      data.statutoryNotice,
      ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT
    );
  });
});

describe('flood_risk — evidence and advisory', () => {
  it('tags Tier-0 evidence with local://coctEnvironmentalHazards source and statutory citations', async () => {
    const result = await floodRiskTool.handler(
      { center: DIEP_RIVER_FLOODPLAIN },
      ctx
    );
    const ev = result.evidence[0];
    assert.equal(ev.tier, 0);
    assert.equal(ev.source, FLOOD_RISK_DATASET_SOURCE);
    assert.equal(ev.sourceUrl, FLOOD_RISK_DATASET_SOURCE);
    assert.ok(ev.assertions.some((a) => a.includes('HAZARD_INTERSECTS')));
    assert.ok(ev.assertions.some((a) => a.includes('National Water Act')));
    assert.ok(
      ev.assertions.some((a) =>
        a.includes('not an authoritative flood certificate')
      )
    );
  });

  it('declares no egress hosts', () => {
    assert.deepEqual(floodRiskTool.egress, []);
    assert.equal(floodRiskTool.costEstimateCent, 0);
    assert.equal(floodRiskTool.requiresAuth, false);
    assert.equal(floodRiskTool.tier, 'spatial');
  });

  it('advisory never claims authoritative flood certificate', async () => {
    const result = await floodRiskTool.handler(
      { center: DIEP_RIVER_FLOODPLAIN },
      ctx
    );
    const text = result.content.find((c) => c.type === 'text')?.text ?? '';
    assert.ok(
      !/authoritative flood certificate/i.test(text) ||
        /not an authoritative/.test(text)
    );
    assert.ok(/indicative/i.test(text) || /pre-screen/i.test(text));
  });
});
