/**
 * ============================================================
 * FILE: src/components/audit/__tests__/SuperAdminAuditDashboard.chartShapes.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying the Recharts 3.x `shape` prop renderer in
 *   SuperAdminAuditDashboard.tsx after migrating away from the
 *   deprecated `Cell` component.
 *
 * RESPONSIBILITIES:
 *   - Verify red (#ef4444) fill for delete and quota audit event bars
 *   - Verify indigo (#6366f1) fill for standard audit event bars
 *   - Verify safe handling of missing or non-string payload names
 *   - Verify Recharts Rectangle renders SVG paths with expected fill colors
 *   - Guard against reintroducing deprecated `Cell` imports or JSX tags
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting SuperAdminAuditDashboard chart rendering.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server, recharts
 *   - @/components/audit/SuperAdminAuditDashboard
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
import { Rectangle, type BarShapeProps } from 'recharts';
import { renderAuditEventBarShape } from '@/components/audit/SuperAdminAuditDashboard';

const DASHBOARD_PATH = path.resolve(process.cwd(), 'src/components/audit/SuperAdminAuditDashboard.tsx');

describe('SuperAdminAuditDashboard Recharts shape renderer', () => {
  it('does not import or render deprecated Recharts Cell', () => {
    const source = fs.readFileSync(DASHBOARD_PATH, 'utf8');
    const rechartsImport = source.match(/import\s*\{[\s\S]*?\}\s*from\s*['"]recharts['"]/);
    assert.ok(rechartsImport, 'SuperAdminAuditDashboard.tsx should import from recharts');
    assert.ok(!/\bCell\b/.test(rechartsImport[0]), 'SuperAdminAuditDashboard.tsx must not import deprecated Recharts Cell');
    assert.ok(!/<Cell\b/.test(source), 'SuperAdminAuditDashboard.tsx must not render <Cell> elements');
  });

  it('colors delete and quota events with var(--state-error) and other events with var(--color-zoning-industrial)', () => {
    const baseProps = {
      x: 12,
      y: 24,
      width: 32,
      height: 80,
      radius: [4, 4, 0, 0],
      index: 0,
      isActive: false,
    };

    const deleteBar = renderAuditEventBarShape({
      ...baseProps,
      payload: { name: 'user delete', count: 3 },
    } as unknown as BarShapeProps);
    assert.equal(deleteBar.type, Rectangle);
    assert.equal(deleteBar.props.fill, 'var(--state-error)');
    assert.deepEqual(deleteBar.props.radius, [4, 4, 0, 0]);

    const quotaBar = renderAuditEventBarShape({
      ...baseProps,
      payload: { name: 'quota exceeded', count: 5 },
    } as unknown as BarShapeProps);
    assert.equal(quotaBar.props.fill, 'var(--state-error)');

    const standardBar = renderAuditEventBarShape({
      ...baseProps,
      payload: { name: 'impersonation start', count: 2 },
    } as unknown as BarShapeProps);
    assert.equal(standardBar.props.fill, 'var(--color-zoning-industrial)');

    const svgHtml = renderToStaticMarkup(
      <svg>
        {deleteBar}
        {standardBar}
      </svg>,
    );
    assert.ok(svgHtml.includes('fill="var(--state-error)"'), 'Audit delete bar should render fill="var(--state-error)"');
    assert.ok(svgHtml.includes('fill="var(--color-zoning-industrial)"'), 'Audit standard bar should render fill="var(--color-zoning-industrial)"');
  });

  it('safely falls back to var(--color-zoning-industrial) when payload or payload.name is missing or non-string', () => {
    const baseProps = {
      x: 0,
      y: 0,
      width: 20,
      height: 40,
      radius: [4, 4, 0, 0],
      index: 0,
      isActive: false,
    };

    assert.equal(
      renderAuditEventBarShape(baseProps as unknown as BarShapeProps).props.fill,
      'var(--color-zoning-industrial)',
    );
    assert.equal(
      renderAuditEventBarShape({ ...baseProps, payload: { name: null } } as unknown as BarShapeProps).props.fill,
      'var(--color-zoning-industrial)',
    );
    assert.equal(
      renderAuditEventBarShape({ ...baseProps, payload: { name: 42 } } as unknown as BarShapeProps).props.fill,
      'var(--color-zoning-industrial)',
    );
  });
});
