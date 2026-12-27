/**
 * ============================================================
 * FILE: src/utils/__tests__/municipalRatesCalculator.unit.test.ts
 * PURPOSE:
 *   Unit tests for municipalRatesCalculator.ts covering valued residential,
 *   valued commercial, unvalued parcels (with and without explanatoryNote),
 *   SAPOA judicial notice, and browser-safe module boundary checks.
 *
 * RESPONSIBILITIES:
 *   - Verify coctFY2025 sliding-scale parity and interim uniform rates math
 *   - Verify commercial zoning classification (GB, MU, CO, IN, GI)
 *   - Verify includeUnvaluedExplanatoryNote opt-in behavior on unvalued parcels
 *   - Verify zero runtime imports of server-only or PDF modules
 *
 * ARCHITECTURE ROLE:
 *   Regression gate for shared Cape Town dual-model municipal rates calculation.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coctFY2025 } from '@/services/SpatialComputationService';
import {
  SAPOA_JUDICIAL_NOTICE,
  UNVALUED_PARCEL_EXPLANATORY_NOTE,
  calculateDualModelMunicipalRates,
  isCommercialZoningCode,
} from '@/utils/municipalRatesCalculator';

describe('municipalRatesCalculator', () => {
  it('classifies commercial vs residential zoning codes accurately', () => {
    for (const code of ['GB1', 'gb5', 'MU2', 'CO1', 'IN1', 'GI2', '  mu1  ']) {
      assert.strictEqual(isCommercialZoningCode(code), true, `Expected ${code} to be commercial`);
    }
    for (const code of ['SR1', 'GR2', 'GR4', 'OS2', 'AG', '']) {
      assert.strictEqual(isCommercialZoningCode(code), false, `Expected ${code} to be non-commercial`);
    }
  });

  it('computes dual-model rates for valued residential parcels with residential rebate', () => {
    const valuationZar = 2_500_000;
    const expectedPromulgated = coctFY2025(valuationZar, 'SR1');
    const result = calculateDualModelMunicipalRates({
      valuationZar,
      zoningCode: 'sr1',
      includeUnvaluedExplanatoryNote: true,
    });

    assert.strictEqual(result.valuationStatus, 'VALUED');
    assert.strictEqual(result.valuationZar, valuationZar);
    assert.strictEqual(result.judicialNotice, SAPOA_JUDICIAL_NOTICE);
    assert.strictEqual('explanatoryNote' in result, false, 'Valued parcel must not include unvalued explanatoryNote');

    assert.strictEqual(result.promulgatedModel.monthlyRatesZar, expectedPromulgated.monthlyPropertyRatesZar);
    assert.strictEqual(result.promulgatedModel.annualRatesZar, expectedPromulgated.monthlyPropertyRatesZar * 12);
    assert.strictEqual(result.promulgatedModel.rateFactor, expectedPromulgated.band.residentialRateFactor);
    assert.ok(result.promulgatedModel.description.includes(expectedPromulgated.band.tier));

    const expectedInterimTaxable = Math.max(0, valuationZar - expectedPromulgated.exemptValueZar);
    const expectedInterimMonthly = (expectedInterimTaxable * 0.00654) / 12;
    assert.strictEqual(result.interimUniformModel.rateFactor, 0.00654);
    assert.strictEqual(result.interimUniformModel.monthlyRatesZar, expectedInterimMonthly);
    assert.strictEqual(result.interimUniformModel.annualRatesZar, expectedInterimMonthly * 12);
    assert.strictEqual(
      result.interimUniformModel.description,
      'Post-Judgment Interim Uniform Rate (0.654% Residential Base)'
    );
  });

  it('computes dual-model rates for valued commercial parcels without residential rebate', () => {
    const valuationZar = 5_000_000;
    const expectedPromulgated = coctFY2025(valuationZar, 'GB1');
    const result = calculateDualModelMunicipalRates({
      valuationZar,
      zoningCode: 'GB1',
    });

    assert.strictEqual(result.valuationStatus, 'VALUED');
    assert.strictEqual(result.valuationZar, valuationZar);
    assert.strictEqual(result.promulgatedModel.monthlyRatesZar, expectedPromulgated.monthlyPropertyRatesZar);
    assert.strictEqual(result.promulgatedModel.rateFactor, expectedPromulgated.band.commercialRateFactor);

    const expectedInterimMonthly = (valuationZar * 0.01308) / 12;
    assert.strictEqual(result.interimUniformModel.rateFactor, 0.01308);
    assert.strictEqual(result.interimUniformModel.monthlyRatesZar, expectedInterimMonthly);
    assert.strictEqual(result.interimUniformModel.annualRatesZar, expectedInterimMonthly * 12);
    assert.strictEqual(
      result.interimUniformModel.description,
      'Post-Judgment Interim Uniform Rate (1.308% Commercial Base)'
    );
  });

  it('omits explanatoryNote for unvalued parcels by default (dossierPdfService parity)', () => {
    for (const unvalued of [0, null, undefined, -100, Number.NaN]) {
      const result = calculateDualModelMunicipalRates({
        valuationZar: unvalued,
        zoningCode: 'SR1',
      });

      assert.strictEqual(result.valuationStatus, 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED');
      assert.strictEqual(result.valuationZar, null);
      assert.strictEqual(result.promulgatedModel.monthlyRatesZar, null);
      assert.strictEqual(result.promulgatedModel.annualRatesZar, null);
      assert.strictEqual(result.promulgatedModel.rateFactor, 0);
      assert.strictEqual(result.promulgatedModel.description, 'Not Assessed on General Valuation Roll');
      assert.strictEqual(result.interimUniformModel.monthlyRatesZar, null);
      assert.strictEqual(result.interimUniformModel.annualRatesZar, null);
      assert.strictEqual(result.interimUniformModel.rateFactor, 0);
      assert.strictEqual(result.interimUniformModel.description, 'Not Assessed on General Valuation Roll');
      assert.strictEqual(result.judicialNotice, SAPOA_JUDICIAL_NOTICE);
      assert.strictEqual('explanatoryNote' in result, false);
    }
  });

  it('includes explanatoryNote for unvalued parcels when includeUnvaluedExplanatoryNote is true', () => {
    const result = calculateDualModelMunicipalRates({
      valuationZar: 0,
      zoningCode: 'SR1',
      includeUnvaluedExplanatoryNote: true,
    });

    assert.strictEqual(result.valuationStatus, 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED');
    assert.strictEqual(result.explanatoryNote, UNVALUED_PARCEL_EXPLANATORY_NOTE);
  });

  it('remains browser-safe with no forbidden server or PDF runtime imports', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = fs
      .readFileSync(path.resolve(here, '../municipalRatesCalculator.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');

    assert.doesNotMatch(
      src,
      /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*(?:FeasibilityDossierService|ReportSealEngine|node:crypto|pdf-lib)['"]/m,
      'municipalRatesCalculator.ts must not runtime-import FeasibilityDossierService, ReportSealEngine, node:crypto, or pdf-lib'
    );
  });
});
