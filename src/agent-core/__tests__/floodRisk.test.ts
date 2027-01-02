/**
 * ============================================================
 * FILE: src/agent-core/__tests__/floodRisk.test.ts
 * PURPOSE:
 *   Unit tests verifying that the flood_risk agent-core tool delegates
 *   to EnvironmentalHazardService against promulgated CoCT/WCG/DWS
 *   polygons, eliminates inland false positives, honors
 *   includeCoastalSetback, emits Tier-0 provenance, and fails closed
 *   on invalid coordinates or UNKNOWN verdicts.
 *
 * RESPONSIBILITIES:
 *   - Verify Mowbray, Constantia, and Steenberg return NO_MAPPED_INTERSECTION
 *     with ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT.
 *   - Verify Diep River, Liesbeek & Black River, and False Bay coastal
 *     setback coordinates return HAZARD_INTERSECTS with statutory citations.
 *   - Verify 100 m metric buffer proximity returns BUFFER_PROXIMITY with
 *     metric boundary distance.
 *   - Verify includeCoastalSetback: false excludes COASTAL_SETBACK and
 *     HIGH_WATER_MARK features while preserving riverine floodlines.
 *   - Verify Tier-0 EvidenceItem records local://coctEnvironmentalHazards,
 *     statutory citations, and exact verdict provenance.
 *   - Verify fail-closed conservative UNKNOWN handling and invalid/Null-Island
 *     coordinate rejection.
 *   - Verify no output ever claims a parcel is "clear", "flood-clear", or
 *     "climate-safe".
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for agent-core flood_risk spatial accuracy
 *   and governance invariants. Zero network or Firebase dependencies.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../tools/floodRisk.ts
 *   - ../../types/environmentalHazard.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FLOOD_RISK_DATASET_SOURCE,
  createFloodRiskTool,
  floodRiskTool,
  type FloodRiskOutput,
} from '../tools/floodRisk.ts';
import {
  ENVIRONMENTAL_DISCLAIMERS,
  type EnvironmentalHazardResult,
} from '../../types/environmentalHazard.ts';
import {
  EnvironmentalHazardRepository,
  POSTGIS_HAZARD_PROVENANCE,
} from '../../services/spatial/EnvironmentalHazardRepository.ts';

const ctx = {
  userId: '',
  tenantId: '',
  sessionId: 'sess-flood-1',
  traceId: 'trace-flood-1',
  budgetRemainingCent: 100,
} as const;

function extractOutput(result: Awaited<ReturnType<typeof floodRiskTool.handler>>): {
  data: FloodRiskOutput;
  text: string;
} {
  const jsonItem = result.content.find((c) => c.type === 'json');
  assert.ok(jsonItem && jsonItem.type === 'json', 'Expected json content item');
  const textItem = result.content.find((c) => c.type === 'text');
  assert.ok(textItem && textItem.type === 'text', 'Expected text content item');
  return {
    data: jsonItem.data as FloodRiskOutput,
    text: textItem.text,
  };
}

function assertNoForbiddenClearLanguage(output: FloodRiskOutput, text: string): void {
  const corpus = [
    output.statutoryNotice,
    output.advisory,
    text,
    ...output.contributingFactors,
    ...output.recommendations,
  ].join('\n');

  assert.equal(
    /\b(flood-clear|climate-safe|clear)\b/i.test(corpus),
    false,
    `Output must never claim a parcel is clear/flood-clear/climate-safe; got:\n${corpus}`
  );
}

describe('flood_risk tool — promulgated polygon delegation', () => {
  it('preserves zero-egress, zero-cost, unauthenticated Tier-0 metadata', () => {
    assert.equal(floodRiskTool.name, 'flood_risk');
    assert.equal(floodRiskTool.tier, 'spatial');
    assert.equal(floodRiskTool.costEstimateCent, 0);
    assert.equal(floodRiskTool.requiresAuth, false);
    assert.deepEqual(floodRiskTool.egress, []);
  });

  it('returns NO_MAPPED_INTERSECTION with statutory caveat for Mowbray, Constantia, and Steenberg', async () => {
    const inlandSuburbs: Array<{ name: string; center: [number, number] }> = [
      { name: 'Mowbray', center: [18.4833, -33.95] },
      { name: 'Constantia', center: [18.42, -34.05] },
      { name: 'Steenberg', center: [18.43, -34.1] },
    ];

    for (const suburb of inlandSuburbs) {
      const result = await floodRiskTool.handler(
        { center: suburb.center, includeCoastalSetback: true },
        ctx
      );
      const { data, text } = extractOutput(result);

      assert.equal(
        data.verdict,
        'NO_MAPPED_INTERSECTION',
        `${suburb.name} must not trigger false HAZARD_INTERSECTS`
      );
      assert.equal(data.floodVulnerabilityIndex, 'MODERATE');
      assert.equal(data.primaryHazard, null);
      assert.deepEqual(data.allHazards, []);
      assert.ok(
        data.nearestDistanceMeters > 100,
        `${suburb.name} nearestDistanceMeters should be > 100m, got ${data.nearestDistanceMeters}`
      );
      assert.equal(
        data.statutoryNotice,
        ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT
      );
      assert.ok(data.advisory.includes(ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT));
      assert.ok(data.citations.length >= 1);
      assertNoForbiddenClearLanguage(data, text);
    }
  });

  it('flags Diep River 1:100 floodplain as HAZARD_INTERSECTS with NWA Section 144 citation', async () => {
    const result = await floodRiskTool.handler(
      { center: [18.4912, -33.9249], includeCoastalSetback: true },
      ctx
    );
    const { data, text } = extractOutput(result);

    assert.equal(data.verdict, 'HAZARD_INTERSECTS');
    assert.equal(data.floodVulnerabilityIndex, 'HIGH');
    assert.equal(data.nearestDistanceMeters, 0);
    assert.ok(data.primaryHazard !== null);
    assert.equal(data.primaryHazard.hazardType, 'flood_1_100');
    assert.equal(data.primaryHazard.category, 'RIVERINE_FLOOD');
    assert.match(data.primaryHazard.watercourseOrReach, /Diep River/i);
    assert.ok(
      data.citations.some(
        (c) => c.statute.includes('National Water Act') && c.section.includes('Section 144')
      ),
      'Expected NWA Section 144 citation'
    );
    assert.ok(data.contributingFactors.some((f) => f.includes('Diep River')));
    assert.ok(data.recommendations.length >= 2);
    assertNoForbiddenClearLanguage(data, text);
  });

  it('flags Liesbeek & Black River 1:50 floodplain as HAZARD_INTERSECTS with Policy 21142 citation', async () => {
    const result = await floodRiskTool.handler(
      { center: [18.475, -33.935], includeCoastalSetback: true },
      ctx
    );
    const { data, text } = extractOutput(result);

    assert.equal(data.verdict, 'HAZARD_INTERSECTS');
    assert.equal(data.floodVulnerabilityIndex, 'HIGH');
    assert.equal(data.nearestDistanceMeters, 0);
    assert.ok(data.primaryHazard !== null);
    assert.equal(data.primaryHazard.hazardType, 'flood_1_50');
    assert.match(data.primaryHazard.watercourseOrReach, /Liesbeek/i);
    assert.ok(
      data.citations.some((c) => c.statute.includes('Policy 21142')),
      'Expected CoCT Stormwater Policy 21142 citation'
    );
    assertNoForbiddenClearLanguage(data, text);
  });

  it('flags False Bay 25-year coastal setback as HAZARD_INTERSECTS with Coastal By-Law citation', async () => {
    const result = await floodRiskTool.handler(
      { center: [18.475, -34.105], includeCoastalSetback: true },
      ctx
    );
    const { data, text } = extractOutput(result);

    assert.equal(data.verdict, 'HAZARD_INTERSECTS');
    assert.equal(data.floodVulnerabilityIndex, 'HIGH');
    assert.equal(data.nearestDistanceMeters, 0);
    assert.ok(data.primaryHazard !== null);
    assert.equal(data.primaryHazard.hazardType, 'coastal_setback_25yr');
    assert.equal(data.primaryHazard.category, 'COASTAL_SETBACK');
    assert.ok(
      data.citations.some((c) => c.statute.includes('Coastal Management By-Law 2020')),
      'Expected Coastal Management By-Law 2020 citation'
    );
    assertNoForbiddenClearLanguage(data, text);
  });

  it('returns BUFFER_PROXIMITY with metric boundary distance when within 100 m of a mapped polygon', async () => {
    // ~45 m east of Diep River 1:100 polygon eastern edge (lon 18.500)
    const result = await floodRiskTool.handler(
      { center: [18.5005, -33.925], includeCoastalSetback: true },
      ctx
    );
    const { data, text } = extractOutput(result);

    assert.equal(data.verdict, 'BUFFER_PROXIMITY');
    assert.equal(data.floodVulnerabilityIndex, 'ELEVATED');
    assert.ok(
      data.nearestDistanceMeters >= 1 && data.nearestDistanceMeters <= 100,
      `Expected metric distance in [1, 100], got ${data.nearestDistanceMeters}`
    );
    assert.ok(data.primaryHazard !== null);
    assert.equal(data.primaryHazard.hazardType, 'flood_1_100');
    assert.ok(data.allHazards.length >= 1);
    assertNoForbiddenClearLanguage(data, text);
  });

  it('honors includeCoastalSetback: false by excluding COASTAL_SETBACK and HIGH_WATER_MARK while keeping riverine floodlines', async () => {
    // 1. False Bay coastal setback is suppressed
    const coastalResult = await floodRiskTool.handler(
      { center: [18.475, -34.105], includeCoastalSetback: false },
      ctx
    );
    const coastal = extractOutput(coastalResult);
    assert.equal(coastal.data.verdict, 'NO_MAPPED_INTERSECTION');
    assert.equal(coastal.data.primaryHazard, null);

    // 2. Table Bay 100m HWM buffer is also suppressed
    const hwmResult = await floodRiskTool.handler(
      { center: [18.437, -33.895], includeCoastalSetback: false },
      ctx
    );
    const hwm = extractOutput(hwmResult);
    assert.equal(hwm.data.verdict, 'NO_MAPPED_INTERSECTION');
    assert.equal(hwm.data.primaryHazard, null);

    // 3. Diep River riverine floodplain is still flagged
    const riverineResult = await floodRiskTool.handler(
      { center: [18.4912, -33.9249], includeCoastalSetback: false },
      ctx
    );
    const riverine = extractOutput(riverineResult);
    assert.equal(riverine.data.verdict, 'HAZARD_INTERSECTS');
    assert.equal(riverine.data.primaryHazard?.category, 'RIVERINE_FLOOD');

    // 4. Overlapping Diep River Lagoon Mouth (coastal_setback_25yr + flood_1_100):
    //    with coastal enabled -> coastal_setback_25yr wins precedence;
    //    with coastal disabled -> flood_1_100 is primary and coastal feature is excluded.
    const overlapWithCoastal = extractOutput(
      await floodRiskTool.handler(
        { center: [18.49, -33.89], includeCoastalSetback: true },
        ctx
      )
    );
    assert.equal(overlapWithCoastal.data.primaryHazard?.hazardType, 'coastal_setback_25yr');

    const overlapWithoutCoastal = extractOutput(
      await floodRiskTool.handler(
        { center: [18.49, -33.89], includeCoastalSetback: false },
        ctx
      )
    );
    assert.equal(overlapWithoutCoastal.data.verdict, 'HAZARD_INTERSECTS');
    assert.equal(overlapWithoutCoastal.data.primaryHazard?.hazardType, 'flood_1_100');
    assert.equal(
      overlapWithoutCoastal.data.allHazards.some(
        (h) => h.category === 'COASTAL_SETBACK' || h.category === 'HIGH_WATER_MARK'
      ),
      false
    );
  });

  it('emits Tier-0 EvidenceItem with local://coctEnvironmentalHazards, citations, and exact verdict provenance', async () => {
    const result = await floodRiskTool.handler(
      { center: [18.4912, -33.9249], includeCoastalSetback: true },
      ctx
    );
    assert.equal(result.evidence.length, 1);
    const ev = result.evidence[0];

    assert.equal(ev.id, `${ctx.traceId}:flood_risk`);
    assert.equal(ev.tier, 0);
    assert.equal(ev.toolName, 'flood_risk');
    assert.equal(ev.source, FLOOD_RISK_DATASET_SOURCE);
    assert.equal(ev.sourceUrl, FLOOD_RISK_DATASET_SOURCE);
    assert.equal(ev.geometryType, 'point');
    assert.ok(ev.assertions.some((a) => a.includes('HAZARD_INTERSECTS')));
    assert.ok(ev.assertions.some((a) => a.includes('National Water Act')));
    assert.ok(ev.assertions.some((a) => a.includes(FLOOD_RISK_DATASET_SOURCE)));
  });

  it('fails closed on Null-Island and invalid coordinates', async () => {
    await assert.rejects(
      () => Promise.resolve(floodRiskTool.handler({ center: [0, 0] }, ctx)),
      /Null-Island/
    );
    await assert.rejects(
      () => Promise.resolve(floodRiskTool.handler({ center: [200, -33.9] }, ctx)),
      /out of range/
    );
    await assert.rejects(
      () => Promise.resolve(floodRiskTool.handler({ center: [18.4, 95] }, ctx)),
      /out of range/
    );
    await assert.rejects(
      () => Promise.resolve(floodRiskTool.handler({ center: [Number.NaN, -33.9] }, ctx)),
      /finite/
    );
  });

  it('maps degraded UNKNOWN verdicts conservatively so they never appear as LOW risk or clear', async () => {
    const degradedEvaluator = (): EnvironmentalHazardResult => ({
      verdict: 'UNKNOWN',
      hazardIntersects: false,
      bufferProximity: false,
      primaryHazard: null,
      allHazards: [],
      nearestDistanceMeters: -1,
      statutoryNotice: 'Environmental spatial evaluation error degraded gracefully.',
      citations: [],
      evaluatedAt: '2026-12-30T12:00:00.000Z',
    });

    const degradedTool = createFloodRiskTool(degradedEvaluator);
    const result = await degradedTool.handler(
      { center: [18.4833, -33.95], includeCoastalSetback: true },
      ctx
    );
    const { data, text } = extractOutput(result);

    assert.equal(data.verdict, 'UNKNOWN');
    assert.notEqual(data.floodVulnerabilityIndex, 'LOW');
    assert.equal(data.floodVulnerabilityIndex, 'ELEVATED');
    assert.equal(data.nearestDistanceMeters, -1);
    assert.equal(data.primaryHazard, null);
    assert.equal(result.evidence[0].tier, 0);
    assert.equal(result.evidence[0].confidence, 'low');
    assert.ok(result.evidence[0].assertions.some((a) => a.includes('UNKNOWN')));
    assertNoForbiddenClearLanguage(data, text);
  });

  it('invokes EnvironmentalHazardService.evaluateCoordinateAsync and emits POSTGIS_HAZARD_PROVENANCE when PostGIS is configured', async () => {
    const prevSqlHost = process.env.SQL_HOST;
    process.env.SQL_HOST = '127.0.0.1';
    EnvironmentalHazardRepository.setPostgisExecutor(async () => [
      {
        verdict: 'HAZARD_INTERSECTS',
        hazard_id: 'pg-diep-100',
        hazard_type: 'flood_1_100',
        recurrence_interval: 100,
        watercourse_or_reach: 'Diep River (PostGIS)',
        source_authority: 'City of Cape Town',
        distance_meters: 0,
        development_restricted: true,
        statutory_notice: ENVIRONMENTAL_DISCLAIMERS.HAZARD_INTERSECTS_NOTICE,
      },
    ]);

    try {
      const result = await floodRiskTool.handler(
        { center: [18.4912, -33.9249], includeCoastalSetback: true },
        ctx
      );
      const { data, text } = extractOutput(result);

      assert.equal(data.verdict, 'HAZARD_INTERSECTS');
      assert.equal(data.floodVulnerabilityIndex, 'HIGH');
      assert.equal(data.datasetProvenance.source, POSTGIS_HAZARD_PROVENANCE.source);
      assert.equal(data.datasetProvenance.mode, 'postgis');
      assert.equal(data.datasetProvenance.authoritative, true);
      assert.equal(result.evidence.length, 1);
      assert.equal(result.evidence[0].source, POSTGIS_HAZARD_PROVENANCE.source);
      assert.equal(result.evidence[0].sourceUrl, POSTGIS_HAZARD_PROVENANCE.source);
      assert.equal(result.evidence[0].confidence, 'high');
      assert.ok(
        result.evidence[0].assertions.some((a) => a.includes(POSTGIS_HAZARD_PROVENANCE.source))
      );
      assertNoForbiddenClearLanguage(data, text);
    } finally {
      EnvironmentalHazardRepository.setPostgisExecutor(null);
      if (prevSqlHost === undefined) {
        delete process.env.SQL_HOST;
      } else {
        process.env.SQL_HOST = prevSqlHost;
      }
    }
  });

  it('fails closed to UNKNOWN with ELEVATED vulnerability when PostGIS throws a database error', async () => {
    const prevSqlHost = process.env.SQL_HOST;
    process.env.SQL_HOST = '127.0.0.1';
    EnvironmentalHazardRepository.setPostgisExecutor(async () => {
      throw new Error('ECONNREFUSED postgis');
    });

    try {
      const result = await floodRiskTool.handler(
        { center: [18.4833, -33.95], includeCoastalSetback: true },
        ctx
      );
      const { data, text } = extractOutput(result);

      assert.equal(data.verdict, 'UNKNOWN');
      assert.equal(data.floodVulnerabilityIndex, 'ELEVATED');
      assert.equal(data.datasetProvenance.source, POSTGIS_HAZARD_PROVENANCE.source);
      assert.equal(data.datasetProvenance.mode, 'postgis_error');
      assert.equal(data.datasetProvenance.authoritative, false);
      assert.equal(result.evidence[0].confidence, 'low');
      assert.equal(result.evidence[0].source, POSTGIS_HAZARD_PROVENANCE.source);
      assertNoForbiddenClearLanguage(data, text);
    } finally {
      EnvironmentalHazardRepository.setPostgisExecutor(null);
      if (prevSqlHost === undefined) {
        delete process.env.SQL_HOST;
      } else {
        process.env.SQL_HOST = prevSqlHost;
      }
    }
  });

  it('supports injectable async evaluators in createFloodRiskTool', async () => {
    const asyncTool = createFloodRiskTool(async () => ({
      verdict: 'BUFFER_PROXIMITY',
      hazardIntersects: false,
      bufferProximity: true,
      primaryHazard: null,
      allHazards: [],
      nearestDistanceMeters: 42,
      statutoryNotice: ENVIRONMENTAL_DISCLAIMERS.BUFFER_PROXIMITY_NOTICE,
      citations: [],
      evaluatedAt: '2027-01-02T00:00:00.000Z',
      datasetProvenance: { ...POSTGIS_HAZARD_PROVENANCE },
    }));

    const result = await asyncTool.handler({ center: [18.49, -33.92] }, ctx);
    const { data } = extractOutput(result);
    assert.equal(data.verdict, 'BUFFER_PROXIMITY');
    assert.equal(data.floodVulnerabilityIndex, 'ELEVATED');
    assert.equal(data.datasetProvenance.source, POSTGIS_HAZARD_PROVENANCE.source);
    assert.equal(result.evidence[0].source, POSTGIS_HAZARD_PROVENANCE.source);
  });
});
