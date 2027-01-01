/**
 * ============================================================
 * FILE: src/pages/app/services/__tests__/servicesCharts.unit.test.ts
 * PURPOSE:
 *   Unit and static regression tests for the municipal services chart
 *   primitives and pages (/app/services/arrears, /app/services/valuations,
 *   /app/services/billing).
 *
 * RESPONSIBILITIES:
 *   - Verify aggregateArrearsBySuburbBucket + flattenArrearsSeriesForChart
 *     flatten ReadonlyMap ageing buckets into plain numeric row properties
 *     for Recharts <Bar dataKey={bucket} />.
 *   - Verify getBillingSeriesSpec, formatBillingValue, and
 *     formatBillingTooltipValue label water consumption in kilolitres (kL),
 *     electricity consumption in kWh, and billed amounts in ZAR.
 *   - Guard against regressions in leaked technical copy, tabular-n typos,
 *     orphaned CardHeader elements, and duplicate SVG gradient IDs.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite discovered automatically by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/pages/app/services/ArrearsPrepaidPage
 *   - @/pages/app/BillingExplorerPage
 *   - @/lib/chartTheme
 *
 * DATA FLOW:
 *   Input:  Synthetic arrears records, billing unit specs, and page source files
 *   Output: Assertion pass/fail results
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation covering flattened arrears chart rows,
 *     water kL formatting, and services page copy/structure regressions.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  aggregateArrearsBySuburbBucket,
  flattenArrearsSeriesForChart,
} from '../ArrearsPrepaidPage';
import {
  formatBillingTooltipValue,
  formatBillingValue,
  getBillingSeriesSpec,
} from '../../BillingExplorerPage';
import { CHART_COLORS } from '@/lib/chartTheme';
import type { CctMunicipalArrearsRecord } from '@/source_connectors/cctOpenDataClient';

const REPO_ROOT = process.cwd();

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

describe('ArrearsPrepaidPage chart row flattening', () => {
  test('flattens ReadonlyMap ageing buckets into plain numeric row properties for Recharts', () => {
    const records: CctMunicipalArrearsRecord[] = [
      {
        suburb: 'Sea Point',
        serviceType: 'Electricity',
        ageingBucket: '30 days',
        amountZar: 120_000,
        accountCount: 42,
        period: '2026-08',
      },
      {
        suburb: 'Sea Point',
        serviceType: 'Water',
        ageingBucket: '90+ days',
        amountZar: 380_000,
        accountCount: 95,
        period: '2026-08',
      },
      {
        suburb: 'Claremont',
        serviceType: 'Rates',
        ageingBucket: '30 days',
        amountZar: 210_000,
        accountCount: 60,
        period: '2026-08',
      },
    ];

    const series = aggregateArrearsBySuburbBucket(records);
    assert.equal(series.length, 2);
    assert.equal(series[0].suburb, 'Sea Point');
    assert.equal(series[0].total, 500_000);

    const buckets = ['30 days', '90+ days'];
    const rows = flattenArrearsSeriesForChart(series, buckets);

    assert.equal(rows.length, 2);
    assert.deepStrictEqual(rows[0], {
      suburb: 'Sea Point',
      total: 500_000,
      '30 days': 120_000,
      '90+ days': 380_000,
    });
    assert.deepStrictEqual(rows[1], {
      suburb: 'Claremont',
      total: 210_000,
      '30 days': 210_000,
      '90+ days': 0,
    });
  });
});

describe('BillingExplorerPage water kL and electricity kWh formatting', () => {
  test('uses kL for water consumption and kWh for electricity consumption', () => {
    const waterConsumption = getBillingSeriesSpec('water', 'consumptionKwh');
    assert.equal(waterConsumption.unit, 'kL');
    assert.equal(waterConsumption.measureLabel, 'Consumption (kL)');
    assert.equal(waterConsumption.accent, CHART_COLORS.series6);

    const elecConsumption = getBillingSeriesSpec('electricity', 'consumptionKwh');
    assert.equal(elecConsumption.unit, 'kWh');
    assert.equal(elecConsumption.measureLabel, 'Consumption (kWh)');
    assert.equal(elecConsumption.accent, CHART_COLORS.series1);

    const waterBilled = getBillingSeriesSpec('water', 'billedAmountZar');
    assert.equal(waterBilled.unit, 'ZAR');
    assert.equal(waterBilled.measureLabel, 'Billed amount (ZAR)');
  });

  test('formats water kL, electricity kWh, ZAR, and null values cleanly', () => {
    assert.equal(formatBillingValue(null, 'kL'), '—');
    assert.equal(formatBillingTooltipValue(null, 'kL'), '—');
    assert.match(formatBillingTooltipValue(1250, 'kL'), /1[\s\u00a0,]250 kL/);
    assert.match(formatBillingTooltipValue(8400, 'kWh'), /8[\s\u00a0,]400 kWh/);
    assert.match(formatBillingTooltipValue(5400, 'ZAR'), /^R/);
  });
});

describe('Municipal services pages static regressions', () => {
  const arrearsSource = stripComments(
    fs.readFileSync(
      path.resolve(REPO_ROOT, 'src/pages/app/services/ArrearsPrepaidPage.tsx'),
      'utf8',
    ),
  );
  const valuationsSource = stripComments(
    fs.readFileSync(
      path.resolve(REPO_ROOT, 'src/pages/app/ServicesValuationsPage.tsx'),
      'utf8',
    ),
  );
  const billingSource = stripComments(
    fs.readFileSync(
      path.resolve(REPO_ROOT, 'src/pages/app/BillingExplorerPage.tsx'),
      'utf8',
    ),
  );

  test('zero tabular-n class typos remain in ArrearsPrepaidPage', () => {
    assert.doesNotMatch(arrearsSource, /\btabular-n\b/);
  });

  test('zero duplicate hardcoded billing-gradient SVG IDs remain in BillingExplorerPage', () => {
    assert.doesNotMatch(billingSource, /id="billing-gradient"/);
    assert.doesNotMatch(billingSource, /url\(#billing-gradient\)/);
  });

  test('no leaked internal symbols appear in user-facing copy on the three routes', () => {
    assert.doesNotMatch(billingSource, /mapLayerRegistry id:/);
    assert.doesNotMatch(billingSource, /layerDataRights\('suburb_boundaries'\)\s+is/);
    assert.doesNotMatch(billingSource, /Wards sourced from queryAllCctSuburbWards/);
    assert.doesNotMatch(valuationsSource, /cctOpenDataClient through GET \/api\/proxy/);
    assert.doesNotMatch(valuationsSource, /sr-only table/);
    assert.doesNotMatch(arrearsSource, /map layer registry \(layerDataRights/);
  });

  test('ServicesValuationsPage renders no <CardHeader> outside a <Card>', () => {
    const tokenRegex = /<Card\b[^>]*>|<\/Card\s*>|<CardHeader\b/g;
    let cardDepth = 0;
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(valuationsSource)) !== null) {
      const token = match[0];
      if (token.startsWith('</Card')) {
        cardDepth = Math.max(0, cardDepth - 1);
      } else if (token.startsWith('<CardHeader')) {
        assert.ok(cardDepth > 0, 'Found <CardHeader> rendered outside <Card>');
      } else if (token.startsWith('<Card') && !token.endsWith('/>')) {
        cardDepth += 1;
      }
    }
  });
});
