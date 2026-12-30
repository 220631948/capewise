/**
 * ============================================================
 * FILE: scripts/dms2015.canonical_registry.test.ts
 * PURPOSE:
 *   Promulgated CoCT DMS 2015 Schedule 3 and MPBL citation regression
 *   test suite verifying single-source-of-truth parity across
 *   DmsScheduleRepository, ConsolidationYieldService, DepartureDeltaService,
 *   siteAssemblyService, zoningLookup, and statutoryVersions.
 *
 * RESPONSIBILITIES:
 *   - Verify promulgated DMS Item 22 SR1 area bands across 7 erf extents
 *   - Verify cross-service parity for floor space, height, setbacks, and unbounded coverage
 *   - Verify two contiguous 700 m2 SR1 erven consolidation yield & no phantom DC trigger
 *   - Verify canonical typed statutory citations (SPLUMA s49, MPBL s66/s37/s42, DMS Items 21-22)
 *   - Verify computeNormativeRuleHash changes when canonical area bands change
 *   - Guard against reintroduction of duplicate SR1_BANDS or miscited MPBL/DMS strings
 *
 * ARCHITECTURE ROLE:
 *   Runtime regression suite wired into package.json test:quality.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - src/services/permitwise/DmsScheduleRepository
 *   - src/services/permitwise/ConsolidationYieldService
 *   - src/services/permitwise/DepartureDeltaService
 *   - src/services/permitwise/statutoryVersions
 *   - src/services/siteAssemblyService
 *   - src/utils/zoningLookup
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DMS_SR1_AREA_BANDS,
  DMS_SR1_MAX_DWELLING_UNITS_PER_ERF,
  InMemoryDmsScheduleRepository,
  STATUTORY_CITATIONS,
  resolveCanonicalSr1Envelope,
} from '../src/services/permitwise/DmsScheduleRepository';
import {
  ConsolidationYieldService,
  resolveSr1Envelope,
} from '../src/services/permitwise/ConsolidationYieldService';
import { DepartureDeltaService } from '../src/services/permitwise/DepartureDeltaService';
import { computeNormativeRuleHash } from '../src/services/permitwise/statutoryVersions';
import {
  calculateScenarioBulk,
  generateStatutoryFeasibility,
  computeScenarioComparison,
} from '../src/services/siteAssemblyService';
import { getZoningDetails } from '../src/utils/zoningLookup';
import type { AssembledParcel, CadastralParcelInput } from '../src/types/siteAssembly';

const VALID_SG26 = 'C0160001000004920000100000';

interface ExpectedSr1Band {
  areaSqm: number;
  floorSpaceSqm: number;
  wallplateHeightM: number;
  topOfRoofHeightM: number;
  streetSetbackM: number;
  commonSetbackM: number;
}

const PROMULGATED_SR1_CASES: readonly ExpectedSr1Band[] = [
  { areaSqm: 150, floorSpaceSqm: 150, wallplateHeightM: 8.0, topOfRoofHeightM: 10.0, streetSetbackM: 1.0, commonSetbackM: 0.0 },
  { areaSqm: 300, floorSpaceSqm: 300, wallplateHeightM: 8.0, topOfRoofHeightM: 10.0, streetSetbackM: 1.5, commonSetbackM: 0.0 },
  { areaSqm: 450, floorSpaceSqm: 450, wallplateHeightM: 8.0, topOfRoofHeightM: 10.0, streetSetbackM: 3.5, commonSetbackM: 3.0 },
  { areaSqm: 600, floorSpaceSqm: 600, wallplateHeightM: 8.0, topOfRoofHeightM: 10.0, streetSetbackM: 3.5, commonSetbackM: 3.0 },
  { areaSqm: 700, floorSpaceSqm: 1500, wallplateHeightM: 9.0, topOfRoofHeightM: 11.0, streetSetbackM: 3.5, commonSetbackM: 3.0 },
  { areaSqm: 1400, floorSpaceSqm: 1500, wallplateHeightM: 9.0, topOfRoofHeightM: 11.0, streetSetbackM: 4.5, commonSetbackM: 3.0 },
  { areaSqm: 2500, floorSpaceSqm: 1500, wallplateHeightM: 9.0, topOfRoofHeightM: 11.0, streetSetbackM: 6.0, commonSetbackM: 6.0 },
];

describe('Canonical CoCT DMS 2015 Schedule 3 & MPBL Citation Registry', () => {
  it('1. Encodes promulgated DMS Item 22 SR1 area bands and canonical citations', () => {
    const repo = new InMemoryDmsScheduleRepository();
    assert.equal(repo.getAreaBands('SR1').length, 7);
    assert.equal(repo.getZone('UNSUPPORTED_ZONE'), null, 'Must fail closed on unsupported zones');
    assert.equal(repo.resolveEnvelope('UNSUPPORTED_ZONE', 700), null, 'resolveEnvelope must fail closed');

    // Typed canonical citations
    assert.ok(STATUTORY_CITATIONS.DEVELOPMENT_CHARGES.fullRef.includes('SPLUMA Section 49'));
    assert.ok(STATUTORY_CITATIONS.DEVELOPMENT_CHARGES.fullRef.includes('CoCT MPBL Section 66'));
    assert.equal(STATUTORY_CITATIONS.MPBL_SECTION_37.shortRef, 'CoCT MPBL Section 37');
    assert.equal(STATUTORY_CITATIONS.MPBL_SECTION_42_A.shortRef, 'CoCT MPBL Section 42(a)');
    assert.equal(STATUTORY_CITATIONS.MPBL_SECTION_42_B.shortRef, 'CoCT MPBL Section 42(b)');
    assert.equal(STATUTORY_CITATIONS.MPBL_SECTION_42_F.shortRef, 'CoCT MPBL Section 42(f)');
    assert.equal(STATUTORY_CITATIONS.MPBL_SECTION_42_I.shortRef, 'CoCT MPBL Section 42(i)');
    assert.equal(STATUTORY_CITATIONS.DMS_ITEM_21_B.shortRef, 'CoCT DMS Item 21(b)');
    assert.equal(STATUTORY_CITATIONS.DMS_ITEM_22.shortRef, 'CoCT DMS Item 22');
    assert.equal(DMS_SR1_MAX_DWELLING_UNITS_PER_ERF, 3);
  });

  it('2. ConsolidationYieldService, DepartureDeltaService, siteAssemblyService, and zoningLookup agree across all 7 SR1 erf extents', () => {
    for (const expected of PROMULGATED_SR1_CASES) {
      const canonical = resolveCanonicalSr1Envelope(expected.areaSqm);
      const consolidation = resolveSr1Envelope(expected.areaSqm);
      const assemblyBulk = calculateScenarioBulk(expected.areaSqm, 'SR1');
      const lookup = getZoningDetails('SR1', expected.areaSqm);

      const departure = DepartureDeltaService.evaluateDepartures(
        VALID_SG26,
        'SR1',
        {
          proposedHeightM: expected.topOfRoofHeightM,
          proposedFloorFactor: canonical.floorFactor,
          proposedCoveragePct: 95, // Must NEVER flag coverage departure on SR1
          proposedStreetSetbackM: expected.streetSetbackM,
          proposedCommonSetbackM: expected.commonSetbackM,
          proposedParkingBays: 2,
          expectedUnits: 1,
        },
        { areaSqm: expected.areaSqm },
      );

      // Floor space parity
      assert.equal(canonical.permissibleGfaSqm, expected.floorSpaceSqm, `canonical GFA for ${expected.areaSqm}m2`);
      assert.equal(consolidation.permissibleGfaSqm, expected.floorSpaceSqm, `consolidation GFA for ${expected.areaSqm}m2`);
      assert.equal(assemblyBulk.permissibleGlaSqm, expected.floorSpaceSqm, `siteAssembly GFA for ${expected.areaSqm}m2`);

      // Height parity (wallplate & top of roof)
      assert.equal(canonical.wallplateHeightM, expected.wallplateHeightM);
      assert.equal(consolidation.wallplateHeightM, expected.wallplateHeightM);
      assert.equal(assemblyBulk.wallplateHeightMeters, expected.wallplateHeightM);
      assert.equal(canonical.topOfRoofHeightM, expected.topOfRoofHeightM);
      assert.equal(consolidation.maxHeightMeters, expected.topOfRoofHeightM);
      assert.equal(assemblyBulk.maxHeightMeters, expected.topOfRoofHeightM);
      const heightDelta = departure.deltas.find((d) => d.dimension === 'HEIGHT');
      assert.equal(heightDelta?.statutoryLimit, expected.topOfRoofHeightM);

      // Setback parity
      assert.equal(consolidation.streetSetbackM, expected.streetSetbackM);
      assert.equal(consolidation.commonSetbackM, expected.commonSetbackM);
      const streetDelta = departure.deltas.find((d) => d.dimension === 'STREET_SETBACK');
      const commonDelta = departure.deltas.find((d) => d.dimension === 'COMMON_SETBACK');
      assert.equal(streetDelta?.statutoryLimit, expected.streetSetbackM);
      assert.equal(commonDelta?.statutoryLimit, expected.commonSetbackM);
      assert.equal(assemblyBulk.setbacks.street, `${expected.streetSetbackM.toFixed(1)}m`);
      assert.equal(assemblyBulk.setbacks.side, `${expected.commonSetbackM.toFixed(1)}m`);
      assert.equal(assemblyBulk.setbacks.rear, `${expected.commonSetbackM.toFixed(1)}m`);
      assert.equal(lookup.setbacks.street, `${expected.streetSetbackM.toFixed(1)}m`);

      // Unbounded coverage parity (no NaN, no false coverage departure)
      assert.equal(canonical.maxCoveragePct, null);
      assert.equal(consolidation.maxCoverageSqm, null);
      assert.equal(consolidation.coverageRatio, null);
      assert.equal(assemblyBulk.maxCoveragePercent, null);
      assert.equal(assemblyBulk.isCoverageUnbounded, true);
      assert.ok(lookup.maxCoverage.toLowerCase().includes('no statutory coverage limit'));

      const coverageDelta = departure.deltas.find((d) => d.dimension === 'COVERAGE');
      assert.equal(coverageDelta?.statutoryLimit, null);
      assert.equal(coverageDelta?.departureRequired, false);
      assert.equal(coverageDelta?.deltaAbs, 0);
      assert.equal(coverageDelta?.deltaPct, 0);
      assert.equal(Number.isNaN(coverageDelta?.deltaPct ?? 0), false);
      assert.equal(departure.departuresRequiredCount, 0);
    }
  });

  it('3. Two contiguous 700 m2 SR1 erven return 3,000 m2 baseline bulk, 1,500 m2 consolidated bulk, no phantom DC trigger, and SPLUMA s49 / MPBL s66 citations', () => {
    const poly1 = {
      type: 'Feature' as const,
      properties: { erfNumber: '701' },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [[[18.423, -33.924], [18.424, -33.924], [18.424, -33.925], [18.423, -33.925], [18.423, -33.924]]],
      },
    };
    const poly2 = {
      type: 'Feature' as const,
      properties: { erfNumber: '702' },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [[[18.424, -33.924], [18.425, -33.924], [18.425, -33.925], [18.424, -33.925], [18.424, -33.924]]],
      },
    };

    const parcels: CadastralParcelInput[] = [
      { sg26: 'C01600010000070100000', erfNumber: '701', areaSqm: 700, zoningCode: 'SR1', geometry: poly1 },
      { sg26: 'C01600010000070200000', erfNumber: '702', areaSqm: 700, zoningCode: 'SR1', geometry: poly2 },
    ];

    const result = ConsolidationYieldService.evaluateYield({ parcels });
    assert.equal(result.ok, true);
    assert.equal(result.baseline.totalPermissibleGfaSqm, 3000);
    assert.equal(result.consolidated.permissibleGfaSqm, 1500);
    assert.equal(result.lift.gfaLiftSqm, -1500);
    assert.equal(result.baseline.totalDwellingUnits, 6);
    assert.equal(result.consolidated.maxDwellingUnits, 3);
    assert.equal(result.lift.dwellingUnitLift, -3);
    assert.equal(result.developmentCharges.applicable, false);
    assert.equal(result.developmentCharges.noticeCode, 'NO_ADDITIONAL_DC_TRIGGERED');
    assert.ok(result.developmentCharges.statutoryReference.includes('SPLUMA Section 49'));
    assert.ok(result.developmentCharges.statutoryReference.includes('MPBL Section 66'));
    assert.ok(result.developmentCharges.disclaimer.includes('SPLUMA Section 49'));
    assert.ok(result.developmentCharges.disclaimer.includes('MPBL Section 66'));
    assert.equal(Number.isNaN(result.lift.footprintExpansionPercent), false);
  });

  it('4. Site Assembly offline fallback cites CoCT MPBL Section 42(a) and SPLUMA s49 / MPBL s66', async () => {
    const parcel: AssembledParcel = {
      id: 'p1',
      erfNumber: '701',
      suburb: 'Claremont',
      municipality: 'City of Cape Town',
      areaSqm: 700,
      currentZoning: 'SR1',
      currentValuationZar: 3000000,
      geometry: {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [[[18.46, -33.98], [18.47, -33.98], [18.47, -33.99], [18.46, -33.99], [18.46, -33.98]]],
        },
        properties: {},
      },
    };
    const asIs = calculateScenarioBulk(700, 'SR1');
    const proposed = calculateScenarioBulk(700, 'GR2');
    const comparison = computeScenarioComparison(asIs, proposed);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error('offline test');
    }) as typeof fetch;

    try {
      const report = await generateStatutoryFeasibility([parcel], asIs, proposed, comparison);
      assert.equal(report.isOfflineFallback, true);
      const rezoningHurdle = report.statutoryHurdles[0];
      assert.equal(rezoningHurdle.byLawReference, 'CoCT MPBL Section 42(a)');
      assert.ok(!rezoningHurdle.byLawReference.includes('DMS Section 141'));
      const dcHurdle = report.statutoryHurdles[1];
      assert.ok(dcHurdle.byLawReference.includes('SPLUMA Section 49'));
      assert.ok(dcHurdle.byLawReference.includes('MPBL Section 66'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('5. computeNormativeRuleHash hashes canonical area-banded envelopes and detects band amendments', () => {
    const baselineHash = computeNormativeRuleHash('SR1', 'DMS-2015-v2.4');
    const amendedBands = DMS_SR1_AREA_BANDS.map((band) =>
      band.bandId === 'SR1_GT_2000' ? { ...band, streetSetbackM: 7.5 } : band,
    );
    const amendedHash = computeNormativeRuleHash('SR1', 'DMS-2015-v2.4', amendedBands);

    assert.equal(baselineHash.length, 64);
    assert.notEqual(
      baselineHash,
      amendedHash,
      'Amending a canonical SR1 area band must change the normative rule hash',
    );
  });

  it('6. Regression guard: no duplicate SR1_BANDS or miscited MPBL/DMS strings remain in PermitWise or siteAssemblyService', () => {
    const permitwiseDir = path.resolve(process.cwd(), 'src/services/permitwise');
    const filesToScan = fs
      .readdirSync(permitwiseDir)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .map((f) => path.join(permitwiseDir, f));
    filesToScan.push(path.resolve(process.cwd(), 'src/services/siteAssemblyService.ts'));

    const forbiddenPatterns = [
      'SR1_BANDS',
      'MPBL Item 139',
      'MPBL Section 38',
      'MPBL §35',
      'DMS Section 141',
    ];

    for (const filePath of filesToScan) {
      const content = fs.readFileSync(filePath, 'utf8');
      const isCanonicalCitationRegistry =
        path.basename(filePath) === 'statutoryCitationRegistry.ts';
      for (const pattern of forbiddenPatterns) {
        if (
          isCanonicalCitationRegistry &&
          (pattern === 'MPBL Section 38' || pattern === 'MPBL §35')
        ) {
          // statutoryCitationRegistry.ts legitimately defines MPBL_SECTION_35_BASE_RIGHTS
          // and MPBL_SECTION_38_NON_CONFORMING_USE under their proper statutory meanings.
          continue;
        }
        assert.equal(
          content.includes(pattern),
          false,
          `Forbidden legacy string "${pattern}" found in ${path.relative(process.cwd(), filePath)}`,
        );
      }
    }
  });
});
