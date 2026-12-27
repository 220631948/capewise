/**
 * ============================================================
 * FILE: src/components/ui/__tests__/sliderAccessibilityDiscipline.test.ts
 * PURPOSE:
 *   Static regression guard ensuring every shipped range slider under `src/`
 *   uses the shared accessible `Slider` primitive (`src/components/ui/Slider.tsx`)
 *   rather than raw `<input type="range">` elements, preventing WCAG 2.2 SC 4.1.2
 *   F68/F111 labeling regressions and missing `aria-valuetext`.
 *
 * RESPONSIBILITIES:
 *   - Walk all shipped `.tsx` source files under `src/` (excluding tests)
 *   - Strip comments so documentation prose never triggers false positives
 *   - Reject any raw `<input ... type="range" ...>` outside `src/components/ui/Slider.tsx`
 *   - Verify `src/components/ui/Slider.tsx` exists and is exported from `src/components/ui/index.ts`
 *   - Prove the guard fails when a fixture file renders a raw `<input type="range">`
 *
 * ARCHITECTURE ROLE:
 *   Quality-regression suite member, executed by `npm run test:quality`
 *   alongside `chartAccessibilityDiscipline.test.ts`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path
 *
 * DATA FLOW:
 *   Input:  Shipped `.tsx` files under `src/` (and temp fixture files)
 *   Output: Assertion failures if any raw `<input type="range">` exists outside `Slider.tsx`
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to enforce shared accessible Slider primitive adoption
 *     across all 37 range controls in capewise.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const SRC_ROOT = path.resolve(REPO_ROOT, 'src');
const ALLOWED_SLIDER_FILE = 'src/components/ui/Slider.tsx';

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

export interface RawRangeInputOffender {
  file: string;
  line: number;
  reason: string;
}

/**
 * Inspect a single `.tsx` file's source and return any raw `<input type="range">`
 * occurrences (with any attribute order or quote style).
 */
export function inspectRawRangeInputDiscipline(
  fileLabel: string,
  source: string,
): RawRangeInputOffender[] {
  if (fileLabel === ALLOWED_SLIDER_FILE) {
    return [];
  }

  const code = stripComments(source);
  const offenders: RawRangeInputOffender[] = [];

  const inputTagRegex = /<input\b[\s\S]*?\/?>/g;
  const rangeTypeRegex = /\btype\s*=\s*(?:["']range["']|\{\s*["']range["']\s*\})/;

  let match: RegExpExecArray | null;
  while ((match = inputTagRegex.exec(code)) !== null) {
    const tag = match[0];
    if (rangeTypeRegex.test(tag)) {
      const line = code.slice(0, match.index).split('\n').length;
      offenders.push({
        file: fileLabel,
        line,
        reason: 'Raw <input type="range"> rendered outside src/components/ui/Slider.tsx; use shared Slider primitive',
      });
    }
  }

  return offenders;
}

/** Scan all shipped `.tsx` files under `rootDir` for raw `<input type="range">` tags. */
export function scanDirectoryForRawRangeInputs(
  rootDir: string,
): { checkedFiles: number; sliderConsumerFiles: number; offenders: RawRangeInputOffender[] } {
  let checkedFiles = 0;
  let sliderConsumerFiles = 0;
  const offenders: RawRangeInputOffender[] = [];

  for (const full of listShippedTsxFiles(rootDir)) {
    checkedFiles += 1;
    const source = fs.readFileSync(full, 'utf8');
    const fileLabel = relPath(full);
    const code = stripComments(source);
    if (fileLabel !== ALLOWED_SLIDER_FILE && /<Slider\b/.test(code)) {
      sliderConsumerFiles += 1;
    }
    offenders.push(...inspectRawRangeInputDiscipline(fileLabel, source));
  }

  return { checkedFiles, sliderConsumerFiles, offenders };
}

describe('Accessible Slider Primitive Discipline', () => {
  test('src/components/ui/Slider.tsx exists and is re-exported from src/components/ui/index.ts', () => {
    const sliderPath = path.resolve(REPO_ROOT, ALLOWED_SLIDER_FILE);
    const barrelPath = path.resolve(REPO_ROOT, 'src/components/ui/index.ts');

    assert.ok(fs.existsSync(sliderPath), 'src/components/ui/Slider.tsx must exist');
    const sliderSrc = fs.readFileSync(sliderPath, 'utf8');
    assert.match(sliderSrc, /type="range"/, 'Slider.tsx must wrap a native <input type="range">');
    assert.match(sliderSrc, /focus-visible:ring-focus-ring/, 'Slider.tsx must use --focus-ring token');
    assert.match(sliderSrc, /min-h-\[44px\]/, 'Slider.tsx must enforce min-h-[44px] touch target');

    const barrelSrc = fs.readFileSync(barrelPath, 'utf8');
    assert.match(barrelSrc, /export\s*\{[^}]*\bSlider\b[^}]*\}\s*from\s*['"]\.\/Slider['"]/, 'index.ts must export Slider');
    assert.match(barrelSrc, /\bSliderProps\b/, 'index.ts must export SliderProps');
  });

  test('zero shipped .tsx files outside src/components/ui/Slider.tsx render raw <input type="range">', () => {
    const { checkedFiles, sliderConsumerFiles, offenders } = scanDirectoryForRawRangeInputs(SRC_ROOT);

    assert.ok(checkedFiles > 100, `Expected >100 shipped .tsx files under src/, found ${checkedFiles}`);
    assert.ok(
      sliderConsumerFiles >= 20,
      `Expected at least 20 shipped files using shared <Slider>, found ${sliderConsumerFiles}`,
    );
    assert.deepStrictEqual(
      offenders,
      [],
      `Found raw <input type="range"> outside ${ALLOWED_SLIDER_FILE}: ${offenders
        .map((o) => `${o.file}:${o.line} (${o.reason})`)
        .join(', ')}`,
    );
  });

  test('guard fails on a fixture file rendering a raw <input type="range">', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slider-a11y-guard-'));
    try {
      const bareFixture = path.join(tmpDir, 'RawSliderFixture.tsx');
      fs.writeFileSync(
        bareFixture,
        [
          "import React from 'react';",
          'export const RawSliderFixture = () => (',
          '  <div>',
          '    <input',
          '      min={0}',
          '      max={10}',
          '      type="range"',
          '      value={5}',
          '      onChange={() => {}}',
          '    />',
          '  </div>',
          ');',
        ].join('\n'),
        'utf8',
      );

      const { checkedFiles, offenders } = scanDirectoryForRawRangeInputs(tmpDir);
      assert.equal(checkedFiles, 1, 'should scan the fixture file');
      assert.equal(offenders.length, 1, 'should report the raw <input type="range"> as an offender');
      assert.equal(offenders[0].line, 4, 'should report exact line of raw <input>');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('guard ignores commented-out <input type="range"> prose', () => {
    const commentedSource = [
      '/* Do not use <input type="range" /> directly. */',
      '// <input type="range" min={0} max={10} />',
      "import { Slider } from '@/components/ui/Slider';",
      'export const GoodSlider = () => <Slider aria-label="Weight" value={5} min={0} max={10} formatValueText={(v) => `${v}/10`} onChange={() => {}} />;',
    ].join('\n');

    const offenders = inspectRawRangeInputDiscipline('src/components/GoodSlider.tsx', commentedSource);
    assert.deepStrictEqual(offenders, []);
  });
});
