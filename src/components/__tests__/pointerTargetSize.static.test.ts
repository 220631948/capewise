/**
 * ============================================================
 * FILE: src/components/__tests__/pointerTargetSize.static.test.ts
 * PURPOSE:
 *   Static regression guard for WCAG 2.2 SC 2.5.8 Target Size (Minimum):
 *   verifies the Tailwind v4 @utility target-min-24 rule in src/index.css
 *   and WCAG 2.5.8 compliance (via shared Switch, Checkbox, compact IconButton
 *   primitives, 24x24px swatch buttons, and target-min-24 inline controls)
 *   across audited compact controls.
 *
 * RESPONSIBILITIES:
 *   - Assert @utility target-min-24 defines centered ::after with 24x24px min size
 *   - Assert all five LayerPanel toggles use the shared Switch primitive
 *   - Assert PropertyWorkspacePanel card color swatches enforce 24x24px hit areas and meet_attach uses Checkbox
 *   - Assert zero WCAG 2.2 SC 2.5.8 target-size violations across all production src/**\/*.tsx files
 *   - Assert migrated compact icon buttons, marker pills, and checkboxes use shared 24px primitives
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe static unit test (npm run test:discover).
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

test('LayerPanel toggles all use the shared Switch primitive (44x24px)', () => {
  const src = readSource('src/components/map/LayerPanel.tsx');
  const requiredAriaLabels = [
    'Toggle Spatial Project Pulse',
    'Toggle Suburb Valuation Choropleth',
    'Terrain hillshade',
    '3D map mode',
    'Historical imagery',
  ];

  for (const label of requiredAriaLabels) {
    const idx = src.indexOf(`aria-label="${label}"`);
    assert.ok(idx !== -1, `Expected Switch with aria-label="${label}" in LayerPanel.tsx`);
    const windowStart = Math.max(0, idx - 260);
    const windowEnd = Math.min(src.length, idx + 160);
    const snippet = src.slice(windowStart, windowEnd);
    assert.match(snippet, /<Switch\b/, `Expected shared <Switch> primitive on "${label}"`);
  }
});

test('PropertyWorkspacePanel color swatches enforce 24x24px hit areas and meet_attach uses shared Checkbox', () => {
  const src = readSource('src/components/workspace/PropertyWorkspacePanel.tsx');

  const colorIdx = src.indexOf('Card Color:');
  assert.ok(colorIdx !== -1, 'Expected Card Color section');
  const colorSnippet = src.slice(colorIdx, colorIdx + 1400);
  assert.match(colorSnippet, /h-6 w-6 min-h-6 min-w-6/, 'Expected 24x24px hit area on swatch buttons');

  const meetIdx = src.indexOf('id="meet_attach"');
  assert.ok(meetIdx !== -1, 'Expected meet_attach checkbox');
  const meetSnippet = src.slice(Math.max(0, meetIdx - 120), meetIdx + 260);
  assert.match(meetSnippet, /<Checkbox\b[\s\S]*?id="meet_attach"/, 'Expected shared <Checkbox> for meet_attach');
});

test('Repo-wide static check: all production src/**/*.tsx files pass no-undersized-custom-controls', () => {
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

test('MapPage proximity alert uses InlineAlert with 24x24px dismiss target', () => {
  const mapPageSrc = readSource('src/pages/app/MapPage.tsx');
  const dismissIdx = mapPageSrc.indexOf('dismissLabel="Dismiss alert"');
  assert.ok(dismissIdx !== -1, 'Expected InlineAlert with dismissLabel="Dismiss alert" in src/pages/app/MapPage.tsx');
  const mapAlertSnippet = mapPageSrc.slice(Math.max(0, dismissIdx - 600), Math.min(mapPageSrc.length, dismissIdx + 120));
  assert.match(mapAlertSnippet, /<InlineAlert\b/, 'Expected shared <InlineAlert> for proximity alert in MapPage.tsx');

  const inlineAlertSrc = readSource('src/components/ui/InlineAlert.tsx');
  const dismissBtnIdx = inlineAlertSrc.indexOf('aria-label={dismissLabel}');
  assert.ok(dismissBtnIdx !== -1, 'Expected dismiss button with aria-label={dismissLabel} in InlineAlert.tsx');
  const dismissBtnSnippet = inlineAlertSrc.slice(dismissBtnIdx, Math.min(inlineAlertSrc.length, dismissBtnIdx + 300));
  assert.match(dismissBtnSnippet, /min-h-6/, 'Expected min-h-6 on InlineAlert dismiss button');
  assert.match(dismissBtnSnippet, /min-w-6/, 'Expected min-w-6 on InlineAlert dismiss button');
});

test('Migrated compact icon buttons, parcel marker pills, and checkboxes use 24px primitives', () => {
  const municipalitySrc = readSource('src/components/map/MunicipalitySelector.tsx');
  assert.match(
    municipalitySrc,
    /<IconButton[\s\S]*?size="compact"[\s\S]*?label="Clear municipality filter"/,
    'Expected MunicipalitySelector clear control to use <IconButton size="compact">'
  );

  const mapPageSrc = readSource('src/pages/app/MapPage.tsx');
  assert.match(
    mapPageSrc,
    /<IconButton[\s\S]*?size="compact"[\s\S]*?label="Dismiss offline warning"/,
    'Expected MapPage offline warning dismiss to use <IconButton size="compact">'
  );
  const similarPillIdx = mapPageSrc.indexOf('similar-marker-');
  assert.ok(similarPillIdx !== -1, 'Expected clustered parcel marker pill in MapPage.tsx');
  const similarPillSnippet = mapPageSrc.slice(similarPillIdx, similarPillIdx + 600);
  assert.match(similarPillSnippet, /\bmin-h-6\b/, 'Expected clustered parcel marker pill to enforce min-h-6');

  const importSrc = readSource('src/pages/app/ImportPage.tsx');
  assert.match(importSrc, /<Checkbox\b[\s\S]*?id="import-watchlist-alerts"/);
  assert.match(importSrc, /<Checkbox\b[\s\S]*?aria-label=\{`Select row \$\{item\.row\} for retry`\}/);

  const simulatorSrc = readSource('src/components/planning/permitwise/DepartureDeltaSimulator.tsx');
  const simulatorMatches = simulatorSrc.match(/<Checkbox\b[\s\S]*?id="departure-sim-/g) || [];
  assert.equal(
    simulatorMatches.length,
    4,
    'Expected all 4 DepartureDeltaSimulator toggles to use shared <Checkbox>'
  );

  const profileSrc = readSource('src/pages/app/ProfilePage.tsx');
  assert.match(profileSrc, /<Checkbox\b[\s\S]*?id=\{`layer-pref-\$\{source\.sourceId\}`\}/);
  assert.match(profileSrc, /<Checkbox\b[\s\S]*?id=\{`layer-pref-\$\{layerId\}`\}/);
});
