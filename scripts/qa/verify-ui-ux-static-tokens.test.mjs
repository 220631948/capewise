/**
 * ============================================================
 * FILE: scripts/qa/verify-ui-ux-static-tokens.test.mjs
 * PURPOSE:
 *   Unit tests for scripts/qa/verify-ui-ux-static-tokens.mjs verifying
 *   detection of all 18 raw chromatic Tailwind palettes, per-file ratchet
 *   enforcement (new files must have 0 violations, existing files cannot
 *   exceed baseline), and preservation of token-exempt-file exemptions.
 *
 * RESPONSIBILITIES:
 *   - Verify every one of the 18 chromatic Tailwind palettes triggers failure
 *   - Verify new files with chromatic utilities fail with non-zero exit
 *   - Verify existing files exceeding baseline fail with non-zero exit
 *   - Verify files at or below baseline pass
 *   - Verify token-exempt-file header remains respected
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for the CI UI token ratchet gate.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT_PATH = path.resolve('scripts/qa/verify-ui-ux-static-tokens.mjs');

function runGate(srcDir, baselinePath) {
  return spawnSync(
    process.execPath,
    [SCRIPT_PATH, '--src-dir', srcDir, '--baseline', baselinePath],
    { encoding: 'utf8' }
  );
}

function withTempWorkspace(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-token-ratchet-'));
  try {
    return fn(tmpDir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe('verify-ui-ux-static-tokens.mjs chromatic ratchet gate', () => {
  test('detects all 18 raw chromatic Tailwind palettes and fails on new files', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      const baselinePath = path.join(tmpDir, 'baseline.json');
      fs.writeFileSync(baselinePath, JSON.stringify({ version: 1, files: {} }));

      const palettes = [
        'emerald',
        'amber',
        'rose',
        'red',
        'cyan',
        'blue',
        'sky',
        'purple',
        'orange',
        'teal',
        'violet',
        'yellow',
        'lime',
        'stone',
        'pink',
        'gray',
        'green',
        'fuchsia',
      ];
      const classes = palettes.map((p) => `text-${p}-600`).join(' ');
      fs.writeFileSync(
        path.join(srcDir, 'NewWidget.tsx'),
        `export const NewWidget = () => <div className="${classes}">Hi</div>;\n`
      );

      const res = runGate(srcDir, baselinePath);
      assert.notStrictEqual(res.status, 0, 'Expected non-zero exit for new file with chromatic classes');
      assert.match(res.stdout, /18 > baseline 0/);
      assert.match(res.stdout, /Raw chromatic Tailwind palette ratchet regressions/);
    });
  });

  test('passes when existing file is at or below baseline and fails when increased', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      const filePath = path.join(srcDir, 'LegacyCard.tsx');
      const relKey = path.relative(process.cwd(), filePath).split(path.sep).join('/');
      const baselinePath = path.join(tmpDir, 'baseline.json');
      fs.writeFileSync(baselinePath, JSON.stringify({ version: 1, files: { [relKey]: 2 } }));

      // At baseline (2 hits) -> PASS
      fs.writeFileSync(
        filePath,
        `export const LegacyCard = () => <div className="bg-emerald-50 text-emerald-700">Ok</div>;\n`
      );
      const passRes = runGate(srcDir, baselinePath);
      assert.strictEqual(passRes.status, 0, `Expected pass at baseline, got:\n${passRes.stdout}\n${passRes.stderr}`);

      // Exceeds baseline (3 hits) -> FAIL
      fs.writeFileSync(
        filePath,
        `export const LegacyCard = () => <div className="bg-emerald-50 text-emerald-700 border-emerald-200">Bad</div>;\n`
      );
      const failRes = runGate(srcDir, baselinePath);
      assert.notStrictEqual(failRes.status, 0, 'Expected failure when exceeding baseline');
      assert.match(failRes.stdout, /3 > baseline 2/);
    });
  });

  test('preserves token-exempt-file header exemption', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      const baselinePath = path.join(tmpDir, 'baseline.json');
      fs.writeFileSync(baselinePath, JSON.stringify({ version: 1, files: {} }));

      fs.writeFileSync(
        path.join(srcDir, 'PrintableDossier.tsx'),
        `// token-exempt-file: print-only A4 layout\nexport const PrintableDossier = () => <div className="bg-emerald-50 text-rose-700">Print</div>;\n`
      );

      const res = runGate(srcDir, baselinePath);
      assert.strictEqual(res.status, 0, `Expected exempt file to pass, got:\n${res.stdout}\n${res.stderr}`);
      assert.match(res.stdout, /Exempted files: 1/);
    });
  });
});
