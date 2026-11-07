/**
 * FILE: scripts/pbi-flood-risk.test.ts
 * PURPOSE: TDD test for the flood_risk agent-core tool.
 *          Covers Null-Island/range guards, quad-state verdicts,
 *          distance thresholds, evidence tiering, and indicative
 *          (non-authoritative) advisory language.
 * STATUS: RED (written before implementation wiring verified)
 * RESPONSIBILITIES:
 *   - Rejects [0,0] Null-Island center
 *   - Rejects out-of-range coordinates
 *   - Coastal proximity (<=2km) -> HAZARD_INTERSECTS / HIGH
 *   - Cape Flats proximity (<=5km) -> BUFFER_PROXIMITY / ELEVATED
 *   - Far from both -> NO_MAPPED_INTERSECTION / MODERATE or LOW
 *   - Tags Tier-0 evidence with 'computed' source
 *   - Declares no egress hosts
 *   - Advisory states indicative pre-screen, not authoritative certificate
 * DEPENDENCIES: node:test, node:assert/strict
 * AI AGENT NOTES:
 *   - Pure computation: no network, no fetch, no mocks required.
 *   - Distances use haversine; reference points are approximate Cape Town
 *     geography and are labeled indicative in the tool itself.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { floodRiskTool } from '@/agent-core/tools/floodRisk';

const ctx = {
  userId: 'test-user',
  tenantId: 'test-tenant',
  sessionId: 'test-session',
  traceId: 'test-trace',
  budgetRemainingCent: 200,
} as const;

// Table Bay / Woodbridge Island area (~coastline point)
const COASTAL_CENTER: [number, number] = [18.4160, -33.9130];
// Cape Flats centroid area
const CAPE_FLATS_CENTER: [number, number] = [18.5500, -34.0000];
// Inland, far from coast and flats
const INLAND_CENTER: [number, number] = [18.4000, -33.8500];

describe('flood_risk — Null-Island / range guards', () => {
  it('rejects Null-Island [0,0] center', async () => {
    await assert.rejects(
      () => floodRiskTool.handler({ center: [0, 0] } as never, ctx),
      /Null-Island/
    );
  });

  it('rejects out-of-range longitude', async () => {
    await assert.rejects(
      () => floodRiskTool.handler({ center: [200, -33.9] } as never, ctx),
      /out of range/
    );
  });

  it('rejects out-of-range latitude', async () => {
    await assert.rejects(
      () => floodRiskTool.handler({ center: [18.4, 100] } as never, ctx),
      /out of range/
    );
  });

  it('rejects non-finite coordinates', async () => {
    await assert.rejects(
      () => floodRiskTool.handler({ center: [NaN, -33.9] } as never, ctx),
      /finite/
    );
  });
});

describe('flood_risk — quad-state verdicts', () => {
  it('coastal proximity (<=2km) yields HAZARD_INTERSECTS / HIGH', async () => {
    const result = await floodRiskTool.handler(
      { center: COASTAL_CENTER, includeCoastalSetback: true },
      ctx
    );
    const json = result.content.find((c) => c.type === 'json');
    const data = json?.data as Record<string, unknown>;
    assert.equal(data.verdict, 'HAZARD_INTERSECTS');
    assert.equal(data.floodVulnerabilityIndex, 'HIGH');
    assert.ok(
      typeof data.distanceToCoastKm === 'number' &&
        data.distanceToCoastKm! <= 2
    );
    assert.ok(
      data.advisory.includes('indicative') ||
        data.advisory.includes('pre-screen')
    );
  });

  it('Cape Flats proximity (<=5km) yields BUFFER_PROXIMITY / ELEVATED', async () => {
    const result = await floodRiskTool.handler(
      { center: CAPE_FLATS_CENTER, includeCoastalSetback: false },
      ctx
    );
    const json = result.content.find((c) => c.type === 'json');
    const data = json?.data as Record<string, unknown>;
    assert.equal(data.verdict, 'BUFFER_PROXIMITY');
    assert.equal(data.floodVulnerabilityIndex, 'ELEVATED');
    assert.ok(
      typeof data.distanceToCapeFlatsKm === 'number' &&
        data.distanceToCapeFlatsKm! <= 5
    );
  });

  it('inland far from both yields NO_MAPPED_INTERSECTION', async () => {
    const result = await floodRiskTool.handler(
      { center: INLAND_CENTER, includeCoastalSetback: false },
      ctx
    );
    const json = result.content.find((c) => c.type === 'json');
    const data = json?.data as Record<string, unknown>;
    assert.equal(data.verdict, 'NO_MAPPED_INTERSECTION');
    assert.equal(data.floodVulnerabilityIndex, 'MODERATE');
  });
});

describe('flood_risk — evidence and advisory', () => {
  it('tags Tier-0 evidence with computed source and low confidence', async () => {
    const result = await floodRiskTool.handler(
      { center: COASTAL_CENTER },
      ctx
    );
    const ev = result.evidence[0];
    assert.equal(ev.tier, 0);
    assert.equal(ev.source, 'computed');
    assert.equal(ev.confidence, 'low');
    assert.ok(ev.assertions.some((a) => a.includes('verdict')));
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
      { center: COASTAL_CENTER },
      ctx
    );
    const text = result.content.find((c) => c.type === 'text')?.text ?? '';
    assert.ok(
      !/authoritative flood certificate/i.test(text) ||
        /not an authoritative/.test(text)
    );
    assert.ok(/indicative/.test(text) || /pre-screen/.test(text));
  });
});
