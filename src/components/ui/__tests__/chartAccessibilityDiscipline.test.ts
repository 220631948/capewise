/**
 * ============================================================
 * FILE: src/components/ui/__tests__/chartAccessibilityDiscipline.test.ts
 * PURPOSE:
 *   Static regression guard ensuring every shipped Recharts
 *   `<ResponsiveContainer>` under `src/` is wrapped inside
 *   `AccessibleChartContainer` so no unlabeled chart can ship.
 *
 * RESPONSIBILITIES:
 *   - Walk all shipped `.tsx` source files under `src/` (excluding tests)
 *   - Strip comments so documentation prose never triggers false positives
 *   - Verify every `<ResponsiveContainer>` occurs inside an open
 *     `<AccessibleChartContainer>...</AccessibleChartContainer>` wrapper
 *   - Prove the guard fails when a fixture file renders a bare
 *     `<ResponsiveContainer>` without `AccessibleChartContainer`
 *
 * ARCHITECTURE ROLE:
 *   Quality-regression suite member, executed by `npm run test:quality`
 *   alongside `drawerLazyImportDiscipline.test.ts`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path
 *
 * DATA FLOW:
 *   Input:  Shipped `.tsx` files under `src/` (and temp fixture files)
 *   Output: Assertion failures if any `<ResponsiveContainer>` bypasses
 *           `AccessibleChartContainer`
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to enforce AccessibleChartContainer adoption
 *     across all Recharts charts.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const SRC_ROOT = path.resolve(REPO_ROOT, 'src');

/** Strip block and line comments while preserving line count for diagnostics. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** Walk all shipped `.tsx` files under `dir`, excluding tests and build outputs. */
function listShippedTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '__tests__') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listShippedTsxFiles(full));
      continue;
    }
    if (!entry.name.endsWith('.tsx')) continue;
    if (/\.(test|spec)\.tsx$/.test(entry.name)) continue;
    results.push(full);
  }
  return results;
}

function relPath(fullPath: string): string {
  return path.relative(REPO_ROOT, fullPath).split(path.sep).join('/');
}

export interface UnwrappedChartOffender {
  file: string;
  line: number;
  reason: string;
}

/**
 * Inspect a single `.tsx` file's source and return any `<ResponsiveContainer>`
 * occurrences not nested inside `<AccessibleChartContainer>...</AccessibleChartContainer>`.
 */
export function inspectChartWrapperDiscipline(
  fileLabel: string,
  source: string,
): UnwrappedChartOffender[] {
  const code = stripComments(source);
  const offenders: UnwrappedChartOffender[] = [];

  const tokenRegex =
    /<AccessibleChartContainer\b[^>]*>|<\/AccessibleChartContainer\s*>|<ResponsiveContainer\b/g;

  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(code)) !== null) {
    const token = match[0];
    if (token.startsWith('</AccessibleChartContainer')) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (token.startsWith('<AccessibleChartContainer')) {
      if (!token.endsWith('/>')) {
        depth += 1;
      }
      continue;
    }
    if (token.startsWith('<ResponsiveContainer')) {
      if (depth <= 0) {
        const line = code.slice(0, match.index).split('\n').length;
        offenders.push({
          file: fileLabel,
          line,
          reason: '<ResponsiveContainer> rendered outside <AccessibleChartContainer>',
        });
      }
    }
  }

  return offenders;
}

/** Scan all shipped `.tsx` files under `rootDir` for unwrapped `<ResponsiveContainer>` tags. */
export function scanDirectoryForUnwrappedCharts(
  rootDir: string,
): { checkedChartFiles: number; offenders: UnwrappedChartOffender[] } {
  let checkedChartFiles = 0;
  const offenders: UnwrappedChartOffender[] = [];

  for (const full of listShippedTsxFiles(rootDir)) {
    const source = fs.readFileSync(full, 'utf8');
    const code = stripComments(source);
    if (!/<ResponsiveContainer\b/.test(code)) continue;
    checkedChartFiles += 1;
    offenders.push(...inspectChartWrapperDiscipline(relPath(full), source));
  }

  return { checkedChartFiles, offenders };
}

describe('Recharts AccessibleChartContainer Wrapper Discipline', () => {
  test('every shipped .tsx file rendering <ResponsiveContainer> wraps it in AccessibleChartContainer', () => {
    const { checkedChartFiles, offenders } = scanDirectoryForUnwrappedCharts(SRC_ROOT);

    assert.ok(
      checkedChartFiles >= 11,
      `Expected at least 11 shipped Recharts files under src/, found ${checkedChartFiles}`,
    );
    assert.deepStrictEqual(
      offenders,
      [],
      `Found <ResponsiveContainer> without AccessibleChartContainer: ${offenders
        .map((o) => `${o.file}:${o.line} (${o.reason})`)
        .join(', ')}`,
    );
  });

  test('guard fails on a fixture file rendering a bare <ResponsiveContainer>', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chart-a11y-guard-'));
    try {
      const bareFixture = path.join(tmpDir, 'BareChartFixture.tsx');
      fs.writeFileSync(
        bareFixture,
        [
          "import React from 'react';",
          "import { ResponsiveContainer, BarChart } from 'recharts';",
          'export const BareChartFixture = () => (',
          '  <div className="h-64">',
          '    <ResponsiveContainer width="100%" height="100%">',
          '      <BarChart data={[]} />',
          '    </ResponsiveContainer>',
          '  </div>',
          ');',
        ].join('\n'),
        'utf8',
      );

      const { checkedChartFiles, offenders } = scanDirectoryForUnwrappedCharts(tmpDir);
      assert.equal(checkedChartFiles, 1, 'should detect the fixture file');
      assert.equal(offenders.length, 1, 'should report the bare <ResponsiveContainer> as an offender');
      assert.equal(offenders[0].line, 5, 'should report exact line of bare <ResponsiveContainer>');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('guard catches a second unwrapped <ResponsiveContainer> in a file that already wraps another chart', () => {
    const mixedSource = [
      "import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';",
      "import { ResponsiveContainer, BarChart } from 'recharts';",
      'export const MixedCharts = () => (',
      '  <div>',
      '    <AccessibleChartContainer label="Wrapped chart">',
      '      <ResponsiveContainer width="100%" height={200}><BarChart data={[]} /></ResponsiveContainer>',
      '    </AccessibleChartContainer>',
      '    <ResponsiveContainer width="100%" height={200}><BarChart data={[]} /></ResponsiveContainer>',
      '  </div>',
      ');',
    ].join('\n');

    const offenders = inspectChartWrapperDiscipline('MixedCharts.tsx', mixedSource);
    assert.equal(offenders.length, 1, 'should flag only the unwrapped second chart');
    assert.equal(offenders[0].line, 8);
  });
});
