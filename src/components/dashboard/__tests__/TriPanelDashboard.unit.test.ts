/**
 * ============================================================
 * FILE: src/components/dashboard/__tests__/TriPanelDashboard.unit.test.ts
 * PURPOSE:
 *   Regression guard for the /app/dashboard workspace-grid cap.
 *
 *   A tenant with 1169 saved_projects rendered ~105k characters of DOM text
 *   because the Active & Recent Projects grid mapped every project unconditionally.
 *   The grid is a summary surface (the full list lives at /app/projects), so it
 *   now renders at most DASHBOARD_PROJECT_LIMIT cards while the heading keeps
 *   reporting projects.length.
 *
 *   No render harness exists in this repo (tests are node:test with
 *   source/contract assertions, see PermitRightsMatrixView.unit.test.ts), so
 *   this asserts the contract at the source level: the cap constant exists, the
 *   render loop is capped, and the honest total is preserved.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SOURCE_PATH = path.resolve(
  process.cwd(),
  'src/components/dashboard/TriPanelDashboard.tsx'
);

const source = fs.readFileSync(SOURCE_PATH, 'utf8');

describe('TriPanelDashboard — workspace grid cap (S-3)', () => {
  test('1. declares a finite DASHBOARD_PROJECT_LIMIT', () => {
    assert.match(
      source,
      /const\s+DASHBOARD_PROJECT_LIMIT\s*=\s*\d+\s*;/,
      'TriPanelDashboard.tsx must declare a numeric DASHBOARD_PROJECT_LIMIT'
    );
  });

  test('2. caps the render loop with .slice(0, DASHBOARD_PROJECT_LIMIT)', () => {
    assert.ok(
      source.includes('.slice(0, DASHBOARD_PROJECT_LIMIT).map('),
      'the projects render loop must be capped with .slice(0, DASHBOARD_PROJECT_LIMIT)'
    );
    assert.ok(
      !/{\s*projects\.map\(/.test(source),
      'projects.map must not be used uncapped in the render loop'
    );
  });

  test('3. keeps the honest total in the heading (projects.length)', () => {
    assert.ok(
      source.includes('projects.length'),
      'the heading must keep reporting projects.length so the total stays honest'
    );
  });

  test('4. cap value is a sane preview size (> 0, <= 24)', () => {
    const m = source.match(/const\s+DASHBOARD_PROJECT_LIMIT\s*=\s*(\d+)\s*;/);
    assert.ok(m, 'DASHBOARD_PROJECT_LIMIT must be declared');
    const limit = Number(m![1]);
    assert.ok(limit > 0, 'cap must be positive');
    assert.ok(limit <= 24, `cap must be a preview size, got ${limit}`);
  });
});
