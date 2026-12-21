/**
 * ============================================================
 * FILE: src/components/ui/__tests__/AccessibleChartContainer.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying AccessibleChartContainer renders WCAG 2.2 SC 1.1.1
 *   semantics: role="img" with descriptive aria-label on the visual chart
 *   wrapper, aria-hidden="true" on the visual canvas when a summary table is
 *   provided, and the sr-only semantic <table> as a sibling (not descendant)
 *   of role="img" so VoiceOver and NVDA preserve table semantics.
 *
 * RESPONSIBILITIES:
 *   - Assert role="img" and aria-label with and without summary
 *   - Assert sr-only table renders as a sibling outside role="img"
 *   - Assert aria-hidden="true" hides the visual chart when tableData is present
 *   - Assert no table is rendered when tableData is omitted or empty
 *
 * ARCHITECTURE ROLE:
 *   Deterministic SSR-based unit test executed via node:test + tsx.
 *
 * KEY ELEMENTS:
 *   - node:test cases using react-dom/server renderToStaticMarkup
 *
 * DEPENDENCIES:
 *   - react, react-dom/server, node:assert, node:test, ../AccessibleChartContainer
 *
 * DATA FLOW:
 *   Input:  AccessibleChartContainer props
 *   Output: Verified HTML markup assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created alongside AccessibleChartContainer primitive.
 * ============================================================
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import assert from 'node:assert/strict';
import test from 'node:test';
import { AccessibleChartContainer } from '../AccessibleChartContainer';

test('AccessibleChartContainer renders role=img with label and optional summary', () => {
  const html = renderToStaticMarkup(
    <AccessibleChartContainer
      label="Valuation trend chart"
      summary="Average R 1.8m across 4 years."
    >
      <svg data-testid="chart-svg" />
    </AccessibleChartContainer>
  );

  assert.ok(html.includes('role="img"'), 'should render role=img wrapper');
  assert.ok(
    html.includes('aria-label="Valuation trend chart. Average R 1.8m across 4 years."'),
    'should combine label and summary in aria-label'
  );
  assert.ok(!html.includes('<table'), 'should not render table when tableData is omitted');
  assert.ok(!html.includes('aria-hidden="true"'), 'should not hide visual chart when no tableData');
});

test('AccessibleChartContainer renders sr-only table as a sibling of role=img and hides visual canvas', () => {
  const html = renderToStaticMarkup(
    <AccessibleChartContainer
      label="Tenant usage telemetry bar chart"
      tableData={{
        caption: 'Tenant usage telemetry',
        headers: ['Tenant', 'API Calls', 'Active Users'],
        rows: [
          ['CoCT', 1250, 24],
          ['Stellenbosch', 840, 14],
        ],
      }}
    >
      <svg data-testid="chart-svg" />
    </AccessibleChartContainer>
  );

  const imgStart = html.indexOf('role="img"');
  const tableStart = html.indexOf('<table class="sr-only">');
  assert.ok(imgStart !== -1, 'should render role=img');
  assert.ok(tableStart !== -1, 'should render sr-only table');
  assert.ok(
    html.includes(
      '<div aria-hidden="true" class="w-full h-full"><svg data-testid="chart-svg"></svg></div></div><table class="sr-only">'
    ),
    'sr-only table must be a sibling outside the role=img container and visual canvas must be aria-hidden'
  );
  assert.ok(
    html.includes('<caption>Tenant usage telemetry</caption>'),
    'should render table caption'
  );
  assert.ok(html.includes('<th scope="col">Tenant</th>'), 'should render column headers');
  assert.ok(
    html.includes('<th scope="row">CoCT</th><td>1250</td><td>24</td>'),
    'should render row header and data cells'
  );
});
