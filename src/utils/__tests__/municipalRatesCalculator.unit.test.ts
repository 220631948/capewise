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
import { coctFY2025, computeCoctRates } from '@/services/SpatialComputationService';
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

  it('computes official FY2026/27 residential rates for R1,500,000 (R514/mo) and R2,500,000 (R1,098/mo)', () => {
    const res15 = calculateDualModelMunicipalRates({
      valuationZar: 1_500_000,
      zoningCode: 'SR1',
    });
    assert.strictEqual(res15.interimUniformModel.rateFactor, 0.00701);
    assert.strictEqual(res15.interimUniformModel.monthlyRatesZar, 514);
    assert.strictEqual(res15.interimUniformModel.annualRatesZar, 6169);
    assert.strictEqual(
      res15.interimUniformModel.description,
      'Official FY2026/27 Post-SAPOA Rate (0.701% Residential; R620,000 relief up to R8,000,000)'
    );

    const valuationZar = 2_500_000;
    const expectedPromulgated = coctFY2025(valuationZar, 'SR1');
    const expectedPostSapoa = computeCoctRates({ marketValueZar: valuationZar, category: 'residential' });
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

    assert.strictEqual(result.interimUniformModel.rateFactor, expectedPostSapoa.rateFactor);
    assert.strictEqual(result.interimUniformModel.rateFactor, 0.00701);
    assert.strictEqual(result.interimUniformModel.monthlyRatesZar, 1098);
    assert.strictEqual(result.interimUniformModel.annualRatesZar, expectedPostSapoa.annualRatesZar);
    assert.strictEqual(
      result.interimUniformModel.description,
      'Official FY2026/27 Post-SAPOA Rate (0.701% Residential; R620,000 relief up to R8,000,000)'
    );
  });

  it('applies R0 residential exemption above the R8,000,000 relief cap (R8,500,000 residential)', () => {
    const valuationZar = 8_500_000;
    const expectedPostSapoa = computeCoctRates({ marketValueZar: valuationZar, category: 'residential' });
    const result = calculateDualModelMunicipalRates({
      valuationZar,
      zoningCode: 'SR1',
    });

    assert.strictEqual(expectedPostSapoa.rebateCapExceeded, true);
    assert.strictEqual(expectedPostSapoa.exemptValueZar, 0);
    assert.strictEqual(result.interimUniformModel.rateFactor, 0.00701);
    assert.strictEqual(result.interimUniformModel.monthlyRatesZar, expectedPostSapoa.monthlyRatesZar);
    assert.strictEqual(result.interimUniformModel.annualRatesZar, expectedPostSapoa.annualRatesZar);
    assert.strictEqual(
      result.interimUniformModel.description,
      'Official FY2026/27 Post-SAPOA Rate (0.701% Residential; R0 relief above R8,000,000 cap)'
    );
  });

  it('computes official FY2026/27 commercial rates without residential relief (R2,500,000 -> R3,523/mo)', () => {
    const valuationZar = 2_500_000;
    const expectedPromulgated = coctFY2025(valuationZar, 'GB1');
    const expectedPostSapoa = computeCoctRates({ marketValueZar: valuationZar, category: 'commercial' });
    const result = calculateDualModelMunicipalRates({
      valuationZar,
      zoningCode: 'GB1',
    });

    assert.strictEqual(result.valuationStatus, 'VALUED');
    assert.strictEqual(result.valuationZar, valuationZar);
    assert.strictEqual(result.promulgatedModel.monthlyRatesZar, expectedPromulgated.monthlyPropertyRatesZar);
    assert.strictEqual(result.promulgatedModel.rateFactor, expectedPromulgated.band.commercialRateFactor);

    assert.strictEqual(result.interimUniformModel.rateFactor, 0.01691);
    assert.strictEqual(result.interimUniformModel.monthlyRatesZar, 3523);
    assert.strictEqual(result.interimUniformModel.annualRatesZar, expectedPostSapoa.annualRatesZar);
    assert.strictEqual(
      result.interimUniformModel.description,
      'Official FY2026/27 Post-SAPOA Rate (1.691% Commercial)'
    );
  });

  it('cites the 30 April 2026 High Court ruling and 22 May 2026 CoCT acceptance without ongoing-litigation wording', () => {
    assert.match(SAPOA_JUDICIAL_NOTICE, /30 April 2026/);
    assert.match(SAPOA_JUDICIAL_NOTICE, /SAPOA v City of Cape Town/);
    assert.match(SAPOA_JUDICIAL_NOTICE, /value-linked fixed utility charges/i);
    assert.match(SAPOA_JUDICIAL_NOTICE, /22 May 2026/);
    assert.match(SAPOA_JUDICIAL_NOTICE, /accepted the judgment without appeal/i);
    assert.doesNotMatch(
      SAPOA_JUDICIAL_NOTICE,
      /remain subject to High Court litigation|subject to ongoing litigation/i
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
