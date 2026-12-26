/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AnalyticsPage.chartShapes.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying the Recharts 3.x `shape` prop renderers in
 *   AnalyticsPage.tsx after migrating away from the deprecated `Cell`
 *   component.
 *
 * RESPONSIBILITIES:
 *   - Verify per-item fill selection and safe fallbacks for zoning Pie,
 *     property-type Bar, and sub-area price Bar shape renderers
 *   - Verify geometry and corner-radius props are preserved on Sector/Rectangle
 *   - Verify Recharts Sector and Rectangle render SVG paths with expected fill colors
 *   - Guard against reintroducing deprecated `Cell` imports or JSX tags
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting AnalyticsPage chart rendering contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server, recharts
 *   - @/pages/app/AnalyticsPage
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created during Recharts Cell-to-shape migration.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Sector, Rectangle, type BarShapeProps, type PieSectorShapeProps } from 'recharts';
import {
  renderZoningPieShape,
  renderPropertyTypeBarShape,
  renderSubAreaPriceBarShape,
} from '@/pages/app/AnalyticsPage';

const ANALYTICS_PAGE_PATH = path.resolve(process.cwd(), 'src/pages/app/AnalyticsPage.tsx');

describe('AnalyticsPage Recharts shape renderers', () => {
  it('does not import or render deprecated Recharts Cell', () => {
    const source = fs.readFileSync(ANALYTICS_PAGE_PATH, 'utf8');
    const rechartsImport = source.match(/import\s*\{[\s\S]*?\}\s*from\s*['"]recharts['"]/);
    assert.ok(rechartsImport, 'AnalyticsPage.tsx should import from recharts');
    assert.ok(!/\bCell\b/.test(rechartsImport[0]), 'AnalyticsPage.tsx must not import deprecated Recharts Cell');
    assert.ok(!/<Cell\b/.test(source), 'AnalyticsPage.tsx must not render <Cell> elements');
  });

  it('renderZoningPieShape selects payload.color and falls back to props.fill while preserving sector geometry', () => {
    const baseProps = {
      cx: 150,
      cy: 150,
      innerRadius: 60,
      outerRadius: 80,
      startAngle: 0,
      endAngle: 90,
      fill: '#64748b',
      index: 0,
      isActive: false,
      payload: { name: 'Single Residential (SR1)', percentage: 64, color: '#0e98d9' },
    } as unknown as PieSectorShapeProps;

    const withColor = renderZoningPieShape(baseProps);
    assert.equal(withColor.type, Sector);
    assert.equal(withColor.props.fill, '#0e98d9');
    assert.equal(withColor.props.innerRadius, 60);
    assert.equal(withColor.props.outerRadius, 80);

    const { payload: _omitted, ...withoutPayload } = baseProps;
    const fallback = renderZoningPieShape(withoutPayload as unknown as PieSectorShapeProps);
    assert.equal(fallback.type, Sector);
    assert.equal(fallback.props.fill, '#64748b');

    const svgHtml = renderToStaticMarkup(<svg>{withColor}</svg>);
    assert.ok(svgHtml.includes('fill="#0e98d9"'), 'Sector should render SVG path with payload color fill');
  });

  it('renderPropertyTypeBarShape selects payload.color and falls back to props.fill while preserving radius', () => {
    const baseProps = {
      x: 10,
      y: 20,
      width: 120,
      height: 24,
      radius: [0, 6, 6, 0],
      fill: '#334155',
      index: 1,
      isActive: false,
      payload: { name: 'Apartments', value: 38, color: '#10B981' },
    } as unknown as BarShapeProps;

    const withColor = renderPropertyTypeBarShape(baseProps);
    assert.equal(withColor.type, Rectangle);
    assert.equal(withColor.props.fill, '#10B981');
    assert.deepEqual(withColor.props.radius, [0, 6, 6, 0]);
    assert.equal(withColor.props.width, 120);

    const fallback = renderPropertyTypeBarShape({
      ...baseProps,
      payload: {},
    } as unknown as BarShapeProps);
    assert.equal(fallback.props.fill, '#334155');

    const svgHtml = renderToStaticMarkup(<svg>{withColor}</svg>);
    assert.ok(svgHtml.includes('fill="#10B981"'), 'Rectangle should render SVG path with payload color fill');
  });

  it('renderSubAreaPriceBarShape highlights index 0 with var(--state-success) and subsequent bars with var(--color-primary-500)', () => {
    const baseProps = {
      x: 16,
      y: 40,
      width: 28,
      height: 110,
      radius: [6, 6, 0, 0],
      fill: 'var(--color-primary-500)',
      isActive: false,
    };

    const first = renderSubAreaPriceBarShape({ ...baseProps, index: 0 } as unknown as BarShapeProps);
    assert.equal(first.type, Rectangle);
    assert.equal(first.props.fill, 'var(--state-success)');
    assert.deepEqual(first.props.radius, [6, 6, 0, 0]);

    const second = renderSubAreaPriceBarShape({ ...baseProps, index: 1 } as unknown as BarShapeProps);
    assert.equal(second.type, Rectangle);
    assert.equal(second.props.fill, 'var(--color-primary-500)');

    const svgHtml = renderToStaticMarkup(
      <svg>
        {first}
        {second}
      </svg>,
    );
    assert.ok(svgHtml.includes('fill="var(--state-success)"'), 'Sub-area bar index 0 should render fill="var(--state-success)"');
    assert.ok(svgHtml.includes('fill="var(--color-primary-500)"'), 'Sub-area bar index > 0 should render fill="var(--color-primary-500)"');
  });
});
