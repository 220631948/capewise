/**
 * ============================================================
 * FILE: scripts/qa/verify-codeql-hygiene.test.mjs
 * PURPOSE:
 *   Unit tests and positive controls for `scripts/qa/verify-codeql-hygiene.mjs`.
 *   Proves the gate validates `.github/codeql/codeql-config.yml`, rejects
 *   malformed YAML or excluded production roots (`src/**`, `server.ts`,
 *   `functions/src/**`), and fails on tracked generated HTML reports under
 *   `artifacts/` or `docs/performance/`.
 *
 * RESPONSIBILITIES:
 *   - Verify live repository config and tracked files pass
 *   - Verify malformed YAML and missing `paths-ignore` fail closed
 *   - Verify excluding `src/**`, `src/*`, `server.ts`, `functions/src/**`,
 *     or blanket wildcards (`**\/\*`, `**\/\*.ts`) fails closed
 *   - Verify synthetic tracked HTML reports under `artifacts/` and
 *     `docs/performance/` fail with actionable errors
 *   - Verify allowlisted WCAG control fixture and non-HTML artifacts pass
 *
 * ARCHITECTURE ROLE:
 *   Guard for `npm run qa:codeql-hygiene`; auto-discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ./verify-codeql-hygiene.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic YAML strings, synthetic tracked file lists, and live repo files
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside `scripts/qa/verify-codeql-hygiene.mjs`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CODEQL_CONFIG_REL_PATH,
  CODEQL_WORKFLOW_REL_PATH,
  findDisallowedTrackedHtml,
  globMatchesPath,
  listTrackedArtifactFiles,
  parseCodeqlConfigYaml,
  validateCodeqlConfig,
  verifyCodeqlHygiene,
} from './verify-codeql-hygiene.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const VALID_CONFIG = [
  'name: "CapeWise CodeQL Config"',
  'paths-ignore:',
  '  - "artifacts/**"',
  '  - "docs/**"',
  '  - "e2e-verification/**"',
  '  - "scripts/archive/**"',
  '  - "scripts/qa/**"',
  '  - "scripts/**/*.test.*"',
  '  - "fixtures/**"',
  '  - "qa_artifacts/**"',
].join('\n');

const VALID_WORKFLOW = [
  '      - name: Initialize CodeQL',
  '        uses: github/codeql-action/init@536ab0cf61cdc964bbc218ac93b5274e7c297b2c # v4',
  '        with:',
  "          languages: 'javascript-typescript'",
  '          queries: security-extended,security-and-quality',
  '          config-file: ./.github/codeql/codeql-config.yml',
].join('\n');

test('passes on valid CodeQL config, wired workflow, and clean tracked files', () => {
  const result = verifyCodeqlHygiene({
    configContent: VALID_CONFIG,
    workflowContent: VALID_WORKFLOW,
    trackedFiles: [
      'artifacts/test-matrix.yaml',
      'docs/performance/00-EXECUTIVE-SUMMARY.md',
      'docs/performance/artifacts/a11y-map/control-fixtures.html',
      'docs/performance/artifacts/diagnostics/metrics.tsv',
    ],
  });

  assert.equal(result.ok, true, `Expected pass, got errors: ${result.errors.join('; ')}`);
  assert.equal(result.pathsIgnore.length, 8);
  assert.deepEqual(result.disallowedHtml, []);
});

test('fails when `src/**` is excluded in paths-ignore', () => {
  const badConfig = `${VALID_CONFIG}\n  - "src/**"\n`;
  const result = validateCodeqlConfig(badConfig, VALID_WORKFLOW);

  assert.equal(result.ok, false);
  assert.ok(
    result.errors.some((e) => e.includes('src/**') && e.includes('src/')),
    `Expected error mentioning excluded src/**, got: ${result.errors.join('; ')}`,
  );
});

test('fails when `server.ts`, `functions/src/**`, or wildcard globs exclude production roots', () => {
  for (const badPattern of ['server.ts', 'functions/src/**', 'functions/**', 'src/*', 'src/', '**/*', '**/*.ts']) {
    const badConfig = `name: "Bad"\npaths-ignore:\n  - "artifacts/**"\n  - "${badPattern}"\n`;
    const result = validateCodeqlConfig(badConfig, VALID_WORKFLOW);
    assert.equal(result.ok, false, `Expected pattern "${badPattern}" to be rejected`);
    assert.ok(
      result.errors.some((e) => e.includes(badPattern)),
      `Expected error for "${badPattern}", got: ${result.errors.join('; ')}`,
    );
  }
});

test('fails on malformed YAML syntax, tabs, or missing paths-ignore', () => {
  assert.equal(parseCodeqlConfigYaml('').ok, false);
  assert.equal(parseCodeqlConfigYaml('paths-ignore:\n\t- "artifacts/**"').ok, false);
  assert.equal(parseCodeqlConfigYaml('paths-ignore:\n  - "unclosed').ok, false);
  assert.equal(validateCodeqlConfig('name: "No ignores"', VALID_WORKFLOW).ok, false);
  assert.equal(validateCodeqlConfig('name: "Empty ignores"\npaths-ignore:\n', VALID_WORKFLOW).ok, false);
});

test('fails when codeql.yml does not wire config-file', () => {
  const unwiredWorkflow = [
    '      - name: Initialize CodeQL',
    '        uses: github/codeql-action/init@536ab0cf61cdc964bbc218ac93b5274e7c297b2c # v4',
    '        with:',
    "          languages: 'javascript-typescript'",
  ].join('\n');

  const result = validateCodeqlConfig(VALID_CONFIG, unwiredWorkflow);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('config-file')));
});

test('fails on synthetic tracked HTML reports under artifacts/ or docs/performance/', () => {
  const disallowed = findDisallowedTrackedHtml([
    'artifacts/lighthouse/report.html',
    'docs/performance/artifacts/diagnostics/report.html',
    'docs/performance/artifacts/a11y-map/control-fixtures.html',
    'artifacts/screenshots/route_map.png',
    'docs/performance/08-LIGHTHOUSE-BASELINE.md',
  ]);

  assert.deepEqual(disallowed, [
    'artifacts/lighthouse/report.html',
    'docs/performance/artifacts/diagnostics/report.html',
  ]);

  const result = verifyCodeqlHygiene({
    configContent: VALID_CONFIG,
    workflowContent: VALID_WORKFLOW,
    trackedFiles: ['artifacts/lighthouse/report.html'],
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('artifacts/lighthouse/report.html')));
});

test('globMatchesPath handles recursive, single-segment, and directory patterns accurately', () => {
  assert.equal(globMatchesPath('artifacts/**', 'artifacts/lighthouse/report.html'), true);
  assert.equal(globMatchesPath('scripts/**/*.test.*', 'scripts/qa/verify-codeql-hygiene.test.mjs'), true);
  assert.equal(globMatchesPath('scripts/**/*.test.*', 'src/App.tsx'), false);
  assert.equal(globMatchesPath('src/', 'src/App.tsx'), true);
  assert.equal(globMatchesPath('functions/src', 'functions/src/index.ts'), true);
});

test('live repository CodeQL config, workflow wiring, and tracked artifacts pass hygiene gate', () => {
  const configContent = readFileSync(resolve(REPO_ROOT, CODEQL_CONFIG_REL_PATH), 'utf8');
  const workflowContent = readFileSync(resolve(REPO_ROOT, CODEQL_WORKFLOW_REL_PATH), 'utf8');
  const trackedFiles = listTrackedArtifactFiles(REPO_ROOT);

  const result = verifyCodeqlHygiene({ configContent, workflowContent, trackedFiles });
  assert.equal(result.ok, true, `Live repo hygiene check failed: ${result.errors.join('; ')}`);
});
