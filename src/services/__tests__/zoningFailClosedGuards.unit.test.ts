/**
 * ============================================================
 * FILE: src/services/__tests__/zoningFailClosedGuards.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying defensive fail-closed guards and post-2025
 *   R1/R2 alias resolution across all six zoning service boundaries.
 *
 * RESPONSIBILITIES:
 *   - Verify getDmsZoningParams, getZoningDetails, and normalizeZoningCode
 *     return null for empty, undefined, and unmapped zoning codes
 *   - Verify createZoningEnvelopeFeature returns null on missing/<=0 areaSqm
 *     or missing/unmapped zoning instead of fabricating 500 m² or SR1
 *   - Verify evaluateDevelopmentRights / evaluateFallbackRights returns
 *     unverified: true with null coverage, floorFactor, GFA, and setbacks
 *   - Verify evaluateCurrency and computeNormativeRuleHash fail closed on
 *     missing/unrecognized zoning codes and omit SR1 defaults from hashes
 *   - Verify mapDmsZoningRights returns baseParams: null when zoningResolved is false
 *   - Verify R1 -> SR1 and R2 -> SR2 alias resolution across all four lookups
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getDmsZoningParams,
  createZoningEnvelopeFeature,
  calculateStatutoryBulk,
  SpatialBoundaryFailure,
} from '@/services/ZoningEnvelopeMassingService';
import { getZoningDetails } from '@/utils/zoningLookup';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';
import { StatutoryCurrencyService } from '@/services/permitwise/StatutoryCurrencyService';
import { computeNormativeRuleHash } from '@/services/permitwise/statutoryVersions';
import { getDmsZoningRules } from '@/services/permitwise/dms2015RulesMatrix';
import { mapDmsZoningRights } from '@/utils/dmsZoningRightsMapper';

const VALID_PARCEL_POLYGON: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.4875, -34.0545],
      [18.4879, -34.0545],
      [18.4879, -34.0549],
      [18.4875, -34.0549],
      [18.4875, -34.0545],
    ],
  ],
};

describe('Zoning service boundary fail-closed guards', () => {
  describe('1. getDmsZoningParams (ZoningEnvelopeMassingService)', () => {
    it('returns null for empty, whitespace, undefined, and unmapped codes', () => {
      for (const input of [undefined, '', '   ', 'AG', 'OS1', 'CO1', 'TR2', 'LB1', 'XYZ_UNKNOWN']) {
        assert.strictEqual(
          getDmsZoningParams(input),
          null,
          `Expected getDmsZoningParams(${String(input)}) to return null`
        );
      }
    });

    it('resolves R1 to SR1 and R2 to SR2 without misclassifying TR2/GR1/GR2', () => {
      const r1 = getDmsZoningParams('R1');
      assert.ok(r1 !== null);
      assert.strictEqual(r1.code, 'SR1');

      const r2 = getDmsZoningParams('R2');
      assert.ok(r2 !== null);
      assert.strictEqual(r2.code, 'SR2');

      assert.strictEqual(getDmsZoningParams('TR2'), null);
      assert.strictEqual(getDmsZoningParams('GR1')?.code, 'GR1');
      assert.strictEqual(getDmsZoningParams('GR2')?.code, 'GR2');
    });

    it('calculateStatutoryBulk throws SpatialBoundaryFailure for unmapped zoning', () => {
      assert.throws(
        () => calculateStatutoryBulk({ parcelAreaM2: 600, zoningCode: 'AG' }),
        SpatialBoundaryFailure
      );
    });
  });

  describe('2. createZoningEnvelopeFeature (ZoningEnvelopeMassingService)', () => {
    it('returns null when areaSqm is missing, zero, or negative', () => {
      assert.strictEqual(
        createZoningEnvelopeFeature({
          id: 'p-missing-area',
          zoning: 'SR1',
          geometry: VALID_PARCEL_POLYGON,
        }),
        null
      );

      assert.strictEqual(
        createZoningEnvelopeFeature({
          id: 'p-zero-area',
          areaSqm: 0,
          zoning: 'SR1',
          geometry: VALID_PARCEL_POLYGON,
        }),
        null
      );

      assert.strictEqual(
        createZoningEnvelopeFeature({
          id: 'p-neg-area',
          areaSqm: -250,
          zoning: 'SR1',
          geometry: VALID_PARCEL_POLYGON,
        }),
        null
      );
    });

    it('returns null when zoning is missing or unmapped', () => {
      assert.strictEqual(
        createZoningEnvelopeFeature({
          id: 'p-missing-zoning',
          areaSqm: 600,
          geometry: VALID_PARCEL_POLYGON,
        }),
        null
      );

      assert.strictEqual(
        createZoningEnvelopeFeature({
          id: 'p-unmapped-zoning',
          areaSqm: 600,
          zoning: 'AG',
          geometry: VALID_PARCEL_POLYGON,
        }),
        null
      );
    });

    it('creates a valid feature for R1 alias with verified positive areaSqm', () => {
      const feat = createZoningEnvelopeFeature({
        id: 'p-r1',
        areaSqm: 650,
        zoning: 'R1',
        geometry: VALID_PARCEL_POLYGON,
      });
      assert.ok(feat !== null);
      assert.strictEqual(feat.properties.zoningCode, 'SR1');
      assert.strictEqual(feat.properties.parcelAreaM2, 650);
    });
  });

  describe('3. getZoningDetails (zoningLookup)', () => {
    it('returns null for empty, undefined, and unmapped codes (AG, TR2, GB7, MU2, XYZ)', () => {
      for (const input of [undefined, '', '   ', 'AG', 'TR2', 'GB7', 'MU2', 'XYZ_UNKNOWN']) {
        assert.strictEqual(
          getZoningDetails(input),
          null,
          `Expected getZoningDetails(${String(input)}) to return null`
        );
      }
    });

    it('resolves R1 to SR1 and R2 to SR2 without spreading SR1 onto unmapped codes', () => {
      const r1 = getZoningDetails('R1');
      assert.ok(r1 !== null);
      assert.strictEqual(r1.code, 'SR1');

      const r2 = getZoningDetails('R2');
      assert.ok(r2 !== null);
      assert.strictEqual(r2.code, 'SR2');

      assert.strictEqual(getZoningDetails('TR2'), null);
    });
  });

  describe('4. normalizeZoningCode & evaluateFallbackRights (DevelopmentRightsService)', () => {
    it('normalizeZoningCode returns null for empty, undefined, and unmapped codes', () => {
      for (const input of [undefined, '', '   ', 'AG', 'OS1', 'CO1', 'TR2', 'LB1', 'XYZ_UNKNOWN']) {
        assert.strictEqual(
          DevelopmentRightsService.normalizeZoningCode(input),
          null,
          `Expected normalizeZoningCode(${String(input)}) to return null`
        );
      }
    });

    it('normalizeZoningCode maps R1 to SR1 and R2 to SR2', () => {
      assert.strictEqual(DevelopmentRightsService.normalizeZoningCode('R1'), 'SR1');
      assert.strictEqual(DevelopmentRightsService.normalizeZoningCode('R2'), 'SR2');
    });

    it('evaluateDevelopmentRights returns explicit unverified: true with null bulk and setbacks for unlisted/empty zones', () => {
      for (const code of ['', 'AG', 'OS1', 'CO1', 'TR2', 'LB1']) {
        const result = DevelopmentRightsService.evaluateDevelopmentRights({
          zoningCode: code,
          erfAreaSqm: 800,
        });

        assert.strictEqual(result.unverified, true, `Expected unverified: true for ${code || '(empty)'}`);
        assert.strictEqual(result.coveragePct, null);
        assert.strictEqual(result.maxCoverageSqm, null);
        assert.strictEqual(result.floorFactor, null);
        assert.strictEqual(result.maxGfaSqm, null);
        assert.strictEqual(result.setbacks.streetSetbackM, null);
        assert.strictEqual(result.setbacks.commonSetbackM, null);
        assert.strictEqual(result.setbacks.rearSetbackM, null);
        assert.strictEqual(result.secondaryDwelling, null);
        assert.strictEqual(result.commercialBulk, null);
      }
    });
  });

  describe('5. evaluateCurrency & computeNormativeRuleHash (StatutoryCurrencyService / statutoryVersions)', () => {
    it('computeNormativeRuleHash returns null for missing or unrecognized zoningCode', () => {
      assert.strictEqual(computeNormativeRuleHash(''), null);
      assert.strictEqual(computeNormativeRuleHash('   '), null);
      assert.strictEqual(computeNormativeRuleHash(undefined), null);
      assert.strictEqual(computeNormativeRuleHash('AG'), null);
      assert.strictEqual(computeNormativeRuleHash('OS1'), null);
      assert.strictEqual(computeNormativeRuleHash('TR2'), null);
    });

    it('computeNormativeRuleHash resolves R1 identically to SR1 and R2 identically to SR2', () => {
      const sr1Hash = computeNormativeRuleHash('SR1', 'DMS-2015-v2.4');
      const r1Hash = computeNormativeRuleHash('R1', 'DMS-2015-v2.4');
      assert.ok(sr1Hash !== null);
      assert.strictEqual(r1Hash, sr1Hash);

      const sr2Hash = computeNormativeRuleHash('SR2', 'DMS-2015-v2.4');
      const r2Hash = computeNormativeRuleHash('R2', 'DMS-2015-v2.4');
      assert.ok(sr2Hash !== null);
      assert.strictEqual(r2Hash, sr2Hash);
    });

    it('evaluateCurrency fails closed with unverified status when zoningCode is missing or unrecognized', async () => {
      const testSg26 = 'C01600010000100100000';

      const missingReport = await StatutoryCurrencyService.evaluateCurrency({
        sg26: testSg26,
      });
      assert.strictEqual(missingReport.unverified, true);
      assert.strictEqual(missingReport.status, 'unverified');
      assert.strictEqual(missingReport.isCurrent, false);
      assert.strictEqual(missingReport.amendmentDetected, false);
      assert.notStrictEqual(missingReport.zoningCode, 'SR1');

      const unmappedReport = await StatutoryCurrencyService.evaluateCurrency({
        sg26: testSg26,
        zoningCode: 'AG',
      });
      assert.strictEqual(unmappedReport.unverified, true);
      assert.strictEqual(unmappedReport.status, 'unverified');
      assert.strictEqual(unmappedReport.isCurrent, false);
      assert.strictEqual(unmappedReport.amendmentDetected, false);
    });
  });

  describe('6. mapDmsZoningRights & getDmsZoningRules (dmsZoningRightsMapper / dms2015RulesMatrix)', () => {
    it('getDmsZoningRules maps R1 to SR1 and R2 to SR2 instead of OTHER fallback', () => {
      const r1Rules = getDmsZoningRules('R1');
      assert.strictEqual(r1Rules.code, 'SR1');
      assert.strictEqual(r1Rules.category, 'RESIDENTIAL');

      const r2Rules = getDmsZoningRules('R2');
      assert.strictEqual(r2Rules.code, 'SR2');
      assert.strictEqual(r2Rules.category, 'RESIDENTIAL');

      const tr2Rules = getDmsZoningRules('TR2');
      assert.strictEqual(tr2Rules.category, 'OTHER');
    });

    it('mapDmsZoningRights returns baseParams: null whenever zoningResolved is false', () => {
      for (const code of ['', '   ', 'AG', 'OS1', 'CO1', 'TR2', 'LB1']) {
        const mapped = mapDmsZoningRights(code);
        assert.strictEqual(mapped.zoningResolved, false);
        assert.strictEqual(mapped.baseParams, null);
        assert.strictEqual(mapped.zoning.code, 'UNAVAILABLE');
      }
    });
  });
});
