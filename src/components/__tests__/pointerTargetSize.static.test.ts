/**
 * ============================================================
 * FILE: src/components/__tests__/pointerTargetSize.static.test.ts
 * PURPOSE:
 *   Regression guard for WCAG 2.2 SC 2.5.8 Target Size (Minimum):
 *   verifies the Tailwind v4 @utility target-min-24 rule in src/index.css
 *   and enforces `eslint-rules/no-undersized-custom-controls.cjs` across
 *   all production `src/**\/*.tsx` files.
 *
 * RESPONSIBILITIES:
 *   - Assert @utility target-min-24 defines centered ::after with 24x24px min size
 *   - Assert zero WCAG 2.2 SC 2.5.8 target-size violations across all production src/**\/*.tsx files
 *     via `eslint-rules/no-undersized-custom-controls.cjs`
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe unit test (npm run test:discover).
 *   Computed CSS clipping and transform scaling remain outside automated
 *   AST lint checks.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:module
 *   - eslint, @typescript-eslint/parser, eslint-rules/no-undersized-custom-controls.cjs
 * ============================================================
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';

const require = createRequire(import.meta.url);
const noUndersizedCustomControlsRule = require('../../../eslint-rules/no-undersized-custom-controls.cjs');

const REPO_ROOT = path.resolve(process.cwd());

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function collectProductionTsxFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') {
        continue;
      }
      collectProductionTsxFiles(fullPath, out);
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.tsx') &&
      !entry.name.endsWith('.test.tsx') &&
      !entry.name.endsWith('.spec.tsx')
    ) {
      out.push(fullPath);
    }
  }
  return out;
}

test('src/index.css defines @utility target-min-24 with centered 24x24px ::after pseudo-element', () => {
  const css = readSource('src/index.css');
  const match = css.match(/@utility\s+target-min-24\s*\{[\s\S]*?\n\}/);
  assert.ok(match, 'Expected @utility target-min-24 block in src/index.css');
  const block = match[0];
  assert.match(block, /position:\s*relative;/);
  assert.match(block, /&::after\s*\{/);
  assert.match(block, /min-width:\s*24px;/);
  assert.match(block, /min-height:\s*24px;/);
  assert.match(block, /transform:\s*translate\(-50%,\s*-50%\);/);
});

test('Repo-wide ESLint AST check: all production src/**/*.tsx files pass no-undersized-custom-controls', () => {
  const srcDir = path.join(REPO_ROOT, 'src');
  const tsxFiles = collectProductionTsxFiles(srcDir);
  assert.ok(tsxFiles.length > 50, `Expected >50 production .tsx files under src/, found ${tsxFiles.length}`);

  const linter = new Linter({ configType: 'flat' });
  const config = [
    {
      files: ['**/*.tsx'],
      languageOptions: {
        parser: tsParser,
        parserOptions: {
          ecmaFeatures: { jsx: true },
        },
      },
      plugins: {
        'custom-rules': {
          rules: {
            'no-undersized-custom-controls': noUndersizedCustomControlsRule,
          },
        },
      },
      rules: {
        'custom-rules/no-undersized-custom-controls': 'error' as const,
      },
    },
  ];

  const violations: string[] = [];
  for (const filePath of tsxFiles) {
    const relPath = path.relative(REPO_ROOT, filePath);
    const code = fs.readFileSync(filePath, 'utf8');
    const messages = linter.verify(code, config, filePath);
    for (const msg of messages) {
      if (msg.ruleId === 'custom-rules/no-undersized-custom-controls') {
        violations.push(`${relPath}:${msg.line}:${msg.column} — ${msg.message}`);
      }
    }
  }

  assert.equal(
    violations.length,
    0,
    `Expected 0 WCAG 2.2 SC 2.5.8 target-size violations across ${tsxFiles.length} production .tsx files, found ${violations.length}:\n${violations.join('\n')}`
  );
});
