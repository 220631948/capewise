/**
 * ============================================================
 * FILE: src/data/__tests__/wardDemographics.116wards.test.ts
 * PURPOSE:
 *   Point-in-polygon and provenance verification test suite covering all
 *   116 City of Cape Town electoral wards (StatsSA Census 2022) and
 *   demographic evidence sealing in src/server/routes/geminiRoutes.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify all 116 Cape Town wards exist with unique codes and geodesic areas
 *   - Verify exact point-in-polygon resolution for every single ward (1..116)
 *   - Verify out-of-bounds and Null-Island [0, 0] coords fall back honestly
 *     to stats-sa-census-metro-fallback with degradedProvenance=true
 *   - Verify geminiRoutes.ts never seals a metro benchmark as stats-sa-census-ward
 *   - Verify resolveWardDemographicsAsync prefers PostgreSQL / Azure Blob sources
 *
 * ARCHITECTURE ROLE:
 *   Spatial & unit regression suite executed by test:spatial and test:discover.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPE_TOWN_WARD_COUNT,
  CAPE_TOWN_WARDS_116,
} from '../capeTownWards116.ts';
import {
  CCT_METRO_BENCHMARK,
  CCT_WARD_DEMOGRAPHICS,
  findCapeTownWardByPoint,
  resolveWardDemographics,
  resolveWardDemographicsAsync,
} from '../wardDemographics.ts';
import {
  buildDemographicsEvidenceEntry,
  buildDemographicsPromptRule,
} from '../../server/routes/geminiRoutes.ts';

describe('City of Cape Town 116-ward point-in-polygon demographics', () => {
  it('defines all 116 Cape Town electoral wards with unique codes and positive geodesic area', () => {
    assert.equal(CAPE_TOWN_WARD_COUNT, 116);
    assert.equal(CAPE_TOWN_WARDS_116.length, 116);
    assert.equal(Object.keys(CCT_WARD_DEMOGRAPHICS).length, 116);

    const seenCodes = new Set<string>();
    const seenNumbers = new Set<number>();

    for (const ward of CAPE_TOWN_WARDS_116) {
      assert.ok(ward.wardNumber >= 1 && ward.wardNumber <= 116);
      assert.ok(!seenNumbers.has(ward.wardNumber), `duplicate wardNumber ${ward.wardNumber}`);
      assert.ok(!seenCodes.has(ward.wardCode), `duplicate wardCode ${ward.wardCode}`);
      assert.ok(ward.areaKm2 > 0, `ward ${ward.wardNumber} must have positive geodesic areaKm2`);
      assert.equal(ward.censusYear, 2022);
      seenNumbers.add(ward.wardNumber);
      seenCodes.add(ward.wardCode);
    }
  });

  it('resolves exact ward via point-in-polygon for every one of the 116 Cape Town wards', () => {
    for (const ward of CAPE_TOWN_WARDS_116) {
      const pointMatch = findCapeTownWardByPoint(ward.centroid);
      assert.ok(pointMatch, `Expected point-in-polygon match for Ward ${ward.wardNumber} centroid`);
      assert.equal(
        pointMatch.wardCode,
        ward.wardCode,
        `Centroid of Ward ${ward.wardNumber} resolved to ${pointMatch.wardCode} instead of ${ward.wardCode}`,
      );

      const resolved = resolveWardDemographics(undefined, ward.centroid);
      assert.equal(resolved.wardCode, ward.wardCode);
      assert.equal(resolved.matchStatus, 'verified-ward');
      assert.equal(resolved.matchMethod, 'point-in-polygon');
      assert.equal(resolved.provenanceSource, 'stats-sa-census-ward');
      assert.equal(resolved.degradedProvenance, false);
    }
  });

  it('resolves Cape Town CBD [18.4241, -33.9249] to Ward 115 with verified provenance', () => {
    const cbd = resolveWardDemographics(undefined, [18.4241, -33.9249]);
    assert.equal(cbd.wardCode, '19100115');
    assert.equal(cbd.population, 36850);
    assert.equal(cbd.matchStatus, 'verified-ward');
    assert.equal(cbd.provenanceSource, 'stats-sa-census-ward');
  });

  it('rejects Null-Island [0, 0] and out-of-municipal coords with honest metro fallback provenance', () => {
    const nullIsland = resolveWardDemographics(undefined, [0, 0]);
    assert.equal(nullIsland.wardCode, CCT_METRO_BENCHMARK.wardCode);
    assert.equal(nullIsland.matchStatus, 'metro-fallback');
    assert.equal(nullIsland.provenanceSource, 'stats-sa-census-metro-fallback');
    assert.equal(nullIsland.degradedProvenance, true);
    assert.match(nullIsland.degradedReason ?? '', /Null-Island/i);

    // Stellenbosch (outside Cape Town municipal boundary)
    const stellenbosch = resolveWardDemographics(undefined, [18.8602, -33.9321]);
    assert.equal(stellenbosch.wardCode, CCT_METRO_BENCHMARK.wardCode);
    assert.equal(stellenbosch.matchStatus, 'metro-fallback');
    assert.equal(stellenbosch.provenanceSource, 'stats-sa-census-metro-fallback');
    assert.equal(stellenbosch.degradedProvenance, true);

    // Unknown ward name
    const unknownWard = resolveWardDemographics('Ward 99999');
    assert.equal(unknownWard.wardCode, CCT_METRO_BENCHMARK.wardCode);
    assert.equal(unknownWard.provenanceSource, 'stats-sa-census-metro-fallback');
    assert.equal(unknownWard.degradedProvenance, true);
  });

  it('geminiRoutes.ts seals verified wards as stats-sa-census-ward and never seals metro fallback as ward data', () => {
    const verifiedWard = resolveWardDemographics(undefined, [18.4241, -33.9249]);
    const verifiedEntry = buildDemographicsEvidenceEntry(verifiedWard);
    assert.equal(verifiedEntry.id, 'demographics');
    assert.equal(verifiedEntry.tier, 1);
    assert.equal(verifiedEntry.source, 'stats-sa-census-ward');
    assert.equal(verifiedEntry.degraded, false);
    assert.match(buildDemographicsPromptRule(verifiedWard), /ward-level aggregates/i);

    const metroFallback = resolveWardDemographics(undefined, [18.8602, -33.9321]);
    const fallbackEntry = buildDemographicsEvidenceEntry(metroFallback);
    assert.equal(fallbackEntry.id, 'demographics');
    assert.equal(fallbackEntry.tier, 1);
    assert.equal(fallbackEntry.source, 'stats-sa-census-metro-fallback');
    assert.equal(fallbackEntry.degraded, true);
    assert.notEqual(fallbackEntry.source, 'stats-sa-census-ward');
    assert.match(
      buildDemographicsPromptRule(metroFallback),
      /metropolitan average benchmarks \(fallback, not ward-level aggregates\)/i,
    );
  });

  it('resolveWardDemographicsAsync prefers PostgreSQL then Azure Blob when configured', async () => {
    const sqlResult = await resolveWardDemographicsAsync(undefined, [18.4241, -33.9249], {
      loadFromSql: async () => [...CAPE_TOWN_WARDS_116],
    });
    assert.equal(sqlResult.wardCode, '19100115');
    assert.equal(sqlResult.geometrySource, 'postgresql-postgis');
    assert.equal(sqlResult.provenanceSource, 'stats-sa-census-ward');

    const blobResult = await resolveWardDemographicsAsync(undefined, [18.4241, -33.9249], {
      loadFromSql: async () => null,
      loadFromBlob: async () => [...CAPE_TOWN_WARDS_116],
    });
    assert.equal(blobResult.wardCode, '19100115');
    assert.equal(blobResult.geometrySource, 'azure-blob');
    assert.equal(blobResult.provenanceSource, 'stats-sa-census-ward');
  });
});
