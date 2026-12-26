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
 *   - Assert audited compact icon buttons, links, and checkboxes meet 24px minimums
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe static unit test (npm run test:discover).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 * ============================================================
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(process.cwd());

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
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

test('Audited compact icon buttons and links enforce 24px minimum target sizes', () => {
  const iconButtonChecks: Array<{ file: string; anchor: string }> = [
    { file: 'src/pages/app/TenantSettingsPage.tsx', anchor: 'title="Copy API Key"' },
    { file: 'src/pages/app/TenantSettingsPage.tsx', anchor: 'Reveal API Key' },
    { file: 'src/components/map/LayerAttributionBar.tsx', anchor: 'Remove ${layer.title} layer' },
  ];

  for (const { file, anchor } of iconButtonChecks) {
    const src = readSource(file);
    const idx = src.indexOf(anchor);
    assert.ok(idx !== -1, `Expected anchor "${anchor}" in ${file}`);
    const snippet = src.slice(Math.max(0, idx - 600), Math.min(src.length, idx + 200));
    assert.match(snippet, /<IconButton\b/, `Expected <IconButton> near "${anchor}" in ${file}`);
    assert.match(snippet, /size="compact"/, `Expected size="compact" on <IconButton> near "${anchor}" in ${file}`);
  }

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

  const targetMin24Checks: Array<{ file: string; anchor: string }> = [
    { file: 'src/components/search/OmniSearchPalette.tsx', anchor: 'onClick={clearAllRecentSearches}' },
    { file: 'src/pages/PrivacyPage.tsx', anchor: '<LinkIcon className="w-3 h-3" /> Home' },
  ];

  for (const { file, anchor } of targetMin24Checks) {
    const src = readSource(file);
    const idx = src.indexOf(anchor);
    assert.ok(idx !== -1, `Expected anchor "${anchor}" in ${file}`);
    const snippet = src.slice(Math.max(0, idx - 300), Math.min(src.length, idx + 300));
    assert.match(snippet, /min-h-6/, `Expected min-h-6 near "${anchor}" in ${file}`);
    assert.match(snippet, /target-min-24/, `Expected target-min-24 near "${anchor}" in ${file}`);
  }
});

test('Audited checkboxes use the shared Checkbox primitive (24x24px)', () => {
  const symbology = readSource('src/components/map/SymbologyPanel.tsx');
  assert.match(symbology, /<Checkbox\b[\s\S]*?aria-label=\{`Toggle category \$\{cat\.label \|\| i \+ 1\}`\}/);
  assert.match(symbology, /<Checkbox\b[\s\S]*?id="symbology-reverse-colours"/);

  const deals = readSource('src/pages/app/DealsPage.tsx');
  assert.match(deals, /<Checkbox\b[\s\S]*?id=\{`deals-col-\$\{key\}`\}/);
  assert.match(deals, /<Checkbox\b[\s\S]*?aria-label="Select all deals in current view"/);
  assert.match(deals, /<Checkbox\b[\s\S]*?aria-label=\{`Select deal \$\{deal\.projectName\}`\}/);

  const cadastre = readSource('src/components/map/CadastreDataTableModal.tsx');
  assert.match(cadastre, /<Checkbox\b[\s\S]*?id=\{`cadastre-col-\$\{colKey\}`\}/);

  const neighborhood = readSource('src/components/neighborhood/NeighborhoodProfile.tsx');
  assert.match(neighborhood, /<Checkbox\b[\s\S]*?id="neighborhood-fixture-mode"/);

  const permitwise = readSource('src/components/planning/permitwise/OpportunityScoreCard.tsx');
  const permitwiseMatches = permitwise.match(/<Checkbox\b[\s\S]*?id="opp-sim-/g) || [];
  assert.equal(permitwiseMatches.length, 4, 'Expected all 4 OpportunityScoreCard constraints to use shared <Checkbox>');
});
