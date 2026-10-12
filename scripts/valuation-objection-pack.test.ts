import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ValuationAppealService } from '../src/services/valuationAppealService.ts';

describe('Valuation Objection Evidence Pack (PBI-010)', () => {
  it('computes CoCT statutory property rates with R300,000 rebate for residential properties', () => {
    // R4,850,000 residential -> taxable R4,550,000 * 0.0063 / 12 = R2,389/mo
    const res = ValuationAppealService.computeValuationRollRecord('GV2025', 4850000, 750, 'SR1');

    assert.equal(res.isCommercial, false);
    assert.equal(res.exemptValueZar, 300000);
    assert.equal(res.taxableValueZar, 4550000);
    assert.equal(res.rateFactor, 0.0063);
    assert.equal(res.monthlyRatesZar, Math.round((4550000 * 0.0063) / 12));
    assert.equal(res.annualRatesZar, res.monthlyRatesZar * 12);
  });

  it('computes CoCT statutory property rates without rebate for commercial properties', () => {
    // R10,000,000 commercial -> taxable R10,000,000 * 0.0126 / 12 = R10,500/mo
    const comm = ValuationAppealService.computeValuationRollRecord('GV2025', 10000000, 1500, 'GB1');

    assert.equal(comm.isCommercial, true);
    assert.equal(comm.exemptValueZar, 0);
    assert.equal(comm.taxableValueZar, 10000000);
    assert.equal(comm.rateFactor, 0.0126);
    assert.equal(comm.monthlyRatesZar, Math.round((10000000 * 0.0126) / 12));
  });

  it('detects overvaluation anomaly and computes 5-year cycle tax relief', () => {
    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: '1042',
        suburb: 'Claremont',
        zoning: 'SR1',
        areaSqm: 750,
        currentValuationZar: 4850000,
        historicValuations: { 'GV2022': 3400000 },
      },
      3400000,
      3950000
    );

    assert.equal(analysis.erfNumber, '1042');
    assert.ok(analysis.percentageChange > 40); // 3.4M -> 4.85M = +42.6%
    assert.equal(analysis.anomalySeverity, 'CRITICAL');
    assert.equal(analysis.appealViability, 'HIGH');
    assert.ok(analysis.potentialMonthlySavingsZar > 0);
    assert.equal(analysis.potentialFiveYearCycleSavingsZar, analysis.potentialAnnualSavingsZar * 5);
    assert.ok(analysis.comparableEvidence.length > 0);
    assert.ok(analysis.statutoryGrounds.length >= 3);
  });
});
