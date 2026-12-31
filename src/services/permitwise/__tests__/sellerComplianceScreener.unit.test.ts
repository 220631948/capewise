/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/sellerComplianceScreener.unit.test.ts
 * PURPOSE:
 *   Unit tests for the pure Cape Town seller compliance screener service
 *   (`src/services/permitwise/sellerComplianceScreener.ts`) and URL query
 *   parameter helper (`src/utils/sellReadyUrl.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify Section 118 advance clearance rates buffer across 2..5 months
 *     and residential/commercial/industrial categories
 *   - Verify ANNEXURE6_FIXED_UTILITIES_VERIFIED=false excludes unverified
 *     fixed utilities from verified numeric totals
 *   - Verify deterministic 5-CoC readiness rules and STATUTORY_CITATION_REGISTRY
 *     linkage for every certificate
 *   - Verify /sell-ready URL parameter parsing and canonical path building
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by `npm run test:unit` and `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import { computeCoctRates } from '@/services/municipalRatesService';
import { STATUTORY_CITATION_REGISTRY } from '@/services/permitwise/statutoryCitationRegistry';
import {
  clampAdvanceMonths,
  computeSection118ClearanceBuffer,
  evaluateTransferCocChecklist,
} from '@/services/permitwise/sellerComplianceScreener';
import {
  buildSellReadyPath,
  buildSellReadySearchParams,
  parseSellReadyAdvanceMonths,
  parseSellReadyBoolean,
  parseSellReadyCategory,
  parseSellReadyValuation,
  parseSellReadyWaterSource,
} from '@/utils/sellReadyUrl';

describe('sellerComplianceScreener domain service', () => {
  it('keeps compile-time compliance flags gated to false', () => {
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
  });

  it('computes indicative Section 118 advance rates buffer across 2 to 5 months reusing computeCoctRates', () => {
    const baseRates = computeCoctRates({
      marketValueZar: 3_500_000,
      category: 'residential',
      includeFixedUtilities: true,
    });

    for (const months of [2, 3, 4, 5] as const) {
      const result = computeSection118ClearanceBuffer({
        marketValueZar: 3_500_000,
        category: 'residential',
        advanceMonths: months,
      });

      assert.strictEqual(result.advanceMonths, months);
      assert.strictEqual(result.monthlyRatesZar, baseRates.monthlyRatesZar);
      assert.strictEqual(result.annualRatesZar, baseRates.annualRatesZar);
      assert.strictEqual(result.advanceRatesBufferZar, Math.round(baseRates.monthlyRatesZar * months));
      assert.strictEqual(result.fixedUtilitiesProvisional, true);
      assert.strictEqual(result.verifiedFixedUtilitiesBufferZar, null);
      assert.strictEqual(result.verifiedTotalBufferZar, result.advanceRatesBufferZar);
      assert.strictEqual(result.citation.key, 'MSA_SECTION_118_RATES_CLEARANCE');
      assert.ok(result.utilityScheduleNotice.toLowerCase().includes('provisional'));
    }
  });

  it('respects R8,000,000 residential exemption cap and commercial/industrial categories', () => {
    const aboveCapRes = computeSection118ClearanceBuffer({
      marketValueZar: 9_000_000,
      category: 'residential',
      advanceMonths: 4,
    });
    assert.strictEqual(aboveCapRes.rates.exemptValueZar, 0);
    assert.strictEqual(aboveCapRes.rates.rebateCapExceeded, true);

    const commercial = computeSection118ClearanceBuffer({
      marketValueZar: 5_000_000,
      category: 'commercial',
      advanceMonths: 3,
    });
    assert.strictEqual(commercial.rates.exemptValueZar, 0);
    assert.strictEqual(commercial.rates.rateFactor, 0.01691);
    assert.strictEqual(commercial.advanceRatesBufferZar, commercial.monthlyRatesZar * 3);

    const industrial = computeSection118ClearanceBuffer({
      marketValueZar: 5_000_000,
      category: 'industrial',
      advanceMonths: 2,
    });
    assert.strictEqual(industrial.rates.rateFactor, 0.01691);
    assert.strictEqual(industrial.advanceRatesBufferZar, industrial.monthlyRatesZar * 2);
  });

  it('clamps advanceMonths to [2, 5] and rejects negative or non-finite valuations', () => {
    assert.strictEqual(clampAdvanceMonths(1), 2);
    assert.strictEqual(clampAdvanceMonths(9), 5);
    assert.strictEqual(clampAdvanceMonths(Number.NaN), 4);

    assert.throws(
      () =>
        computeSection118ClearanceBuffer({
          marketValueZar: -100,
          category: 'residential',
          advanceMonths: 4,
        }),
      RangeError
    );
  });

  it('only includes fixed utilities in verified totals when annexure6FixedVerified is explicitly true', () => {
    const unverified = computeSection118ClearanceBuffer({
      marketValueZar: 3_500_000,
      category: 'residential',
      advanceMonths: 4,
      annexure6FixedVerified: false,
    });
    assert.strictEqual(unverified.fixedUtilitiesProvisional, true);
    assert.strictEqual(unverified.verifiedFixedUtilitiesBufferZar, null);
    assert.strictEqual(unverified.verifiedTotalBufferZar, unverified.advanceRatesBufferZar);

    const verified = computeSection118ClearanceBuffer({
      marketValueZar: 3_500_000,
      category: 'residential',
      advanceMonths: 4,
      annexure6FixedVerified: true,
    });
    assert.strictEqual(verified.fixedUtilitiesProvisional, false);
    assert.ok(
      typeof verified.verifiedFixedUtilitiesBufferZar === 'number' &&
        verified.verifiedFixedUtilitiesBufferZar > 0
    );
    assert.strictEqual(
      verified.verifiedTotalBufferZar,
      Math.round((verified.advanceRatesBufferZar + verified.verifiedFixedUtilitiesBufferZar!) * 100) /
        100
    );
  });

  it('evaluates all 5 transfer CoCs deterministically and resolves every citation in STATUTORY_CITATION_REGISTRY', () => {
    const baseline = evaluateTransferCocChecklist({
      hasGas: false,
      hasElectricFence: false,
      waterSource: 'municipal',
      includeBeetleClause: true,
    });

    assert.strictEqual(baseline.items.length, 5);
    assert.strictEqual(baseline.requiredCount, 2); // Electrical + Water
    assert.strictEqual(baseline.contractualCount, 1); // Beetle
    assert.strictEqual(baseline.notApplicableCount, 2); // Gas + Electric Fence

    for (const item of baseline.items) {
      assert.strictEqual(STATUTORY_CITATION_REGISTRY[item.citationKey], item.citation);
      assert.ok(!item.citation.fullCitation.includes('§'));
    }

    const fullFeatures = evaluateTransferCocChecklist({
      hasGas: true,
      hasElectricFence: true,
      waterSource: 'both',
      includeBeetleClause: true,
    });
    assert.strictEqual(fullFeatures.requiredCount, 4);
    assert.strictEqual(fullFeatures.contractualCount, 1);
    assert.strictEqual(fullFeatures.notApplicableCount, 0);

    const boreholeOnly = evaluateTransferCocChecklist({
      hasGas: false,
      hasElectricFence: false,
      waterSource: 'borehole',
      includeBeetleClause: false,
    });
    const waterItem = boreholeOnly.items.find((i) => i.id === 'water');
    const beetleItem = boreholeOnly.items.find((i) => i.id === 'beetle');
    assert.strictEqual(waterItem?.status, 'VERIFY_CONNECTION');
    assert.strictEqual(beetleItem?.status, 'NOT_APPLICABLE');
    assert.strictEqual(boreholeOnly.verifyCount, 1);
  });
});

describe('sellReadyUrl query parameter helpers', () => {
  it('parses valid query parameters and rejects malformed values', () => {
    assert.strictEqual(parseSellReadyValuation('4200000'), 4_200_000);
    assert.strictEqual(parseSellReadyValuation('-5'), undefined);
    assert.strictEqual(parseSellReadyCategory('commercial'), 'commercial');
    assert.strictEqual(parseSellReadyCategory('agricultural'), undefined);
    assert.strictEqual(parseSellReadyAdvanceMonths('3'), 3);
    assert.strictEqual(parseSellReadyAdvanceMonths('6'), undefined);
    assert.strictEqual(parseSellReadyAdvanceMonths('1'), undefined);
    assert.strictEqual(parseSellReadyBoolean('1'), true);
    assert.strictEqual(parseSellReadyBoolean('false'), false);
    assert.strictEqual(parseSellReadyBoolean('maybe'), undefined);
    assert.strictEqual(parseSellReadyWaterSource('borehole'), 'borehole');
    assert.strictEqual(parseSellReadyWaterSource('both'), 'both');
    assert.strictEqual(parseSellReadyWaterSource('rain'), undefined);
  });

  it('builds canonical shareable /sell-ready paths cleanly', () => {
    const params = buildSellReadySearchParams({
      val: 3_500_000,
      cat: 'residential',
      months: 4,
      gas: true,
      fence: false,
      water: 'both',
      beetle: true,
      erf: ' 1234 ',
      suburb: ' Sea Point ',
    });

    assert.strictEqual(params.get('val'), '3500000');
    assert.strictEqual(params.get('cat'), 'residential');
    assert.strictEqual(params.get('months'), '4');
    assert.strictEqual(params.get('gas'), '1');
    assert.strictEqual(params.get('fence'), '0');
    assert.strictEqual(params.get('water'), 'both');
    assert.strictEqual(params.get('beetle'), '1');
    assert.strictEqual(params.get('erf'), '1234');
    assert.strictEqual(params.get('suburb'), 'Sea Point');

    const path = buildSellReadyPath({ val: 2_000_000, months: 5, gas: true });
    assert.strictEqual(path, '/sell-ready?val=2000000&months=5&gas=1');
    assert.strictEqual(buildSellReadyPath({}), '/sell-ready');
  });
});
