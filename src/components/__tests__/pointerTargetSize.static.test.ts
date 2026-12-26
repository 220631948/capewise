/**
 * ============================================================
 * FILE: src/components/__tests__/pointerTargetSize.static.test.ts
 * PURPOSE:
 *   Static regression guard for WCAG 2.2 SC 2.5.8 Target Size (Minimum):
 *   verifies the Tailwind v4 @utility target-min-24 rule in src/index.css
 *   and its adoption (plus role="switch", swatch gap-2 pitch, and min-h-6
 *   checkbox label wrappers) across audited compact controls.
 *
 * RESPONSIBILITIES:
 *   - Assert @utility target-min-24 defines centered ::after with 24x24px min size
 *   - Assert all five LayerPanel custom switches carry role="switch", aria-checked, and target-min-24
 *   - Assert PropertyWorkspacePanel card color swatches use gap-2 and target-min-24
 *   - Assert audited compact icon buttons, links, and raw checkbox labels meet 24px minimums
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

test('LayerPanel custom switches all expose role="switch", aria-checked, and target-min-24', () => {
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
    assert.ok(idx !== -1, `Expected switch with aria-label="${label}" in LayerPanel.tsx`);
    const windowStart = Math.max(0, idx - 260);
    const windowEnd = Math.min(src.length, idx + 360);
    const snippet = src.slice(windowStart, windowEnd);
    assert.match(snippet, /role="switch"/, `Missing role="switch" on "${label}"`);
    assert.match(snippet, /aria-checked=\{/, `Missing aria-checked on "${label}"`);
    assert.match(snippet, /target-min-24/, `Missing target-min-24 on "${label}"`);
  }
});

test('PropertyWorkspacePanel color swatches use gap-2 pitch and target-min-24, and meet_attach uses min-h-6 label', () => {
  const src = readSource('src/components/workspace/PropertyWorkspacePanel.tsx');

  const colorIdx = src.indexOf('Card Color:');
  assert.ok(colorIdx !== -1, 'Expected Card Color section');
  const colorSnippet = src.slice(colorIdx, colorIdx + 1400);
  assert.match(colorSnippet, /flex items-center gap-2/, 'Expected gap-2 on swatch row for 24px pitch');
  assert.match(colorSnippet, /target-min-24/, 'Expected target-min-24 on swatch buttons');

  const meetIdx = src.indexOf('id="meet_attach"');
  assert.ok(meetIdx !== -1, 'Expected meet_attach checkbox');
  const meetSnippet = src.slice(Math.max(0, meetIdx - 220), meetIdx + 260);
  assert.match(meetSnippet, /<label[^>]*htmlFor="meet_attach"[^>]*min-h-6/, 'Expected min-h-6 label wrapping meet_attach');
});

test('Audited compact icon buttons and links apply target-min-24', () => {
  const checks: Array<{ file: string; anchor: string }> = [
    { file: 'src/pages/app/TenantSettingsPage.tsx', anchor: 'title="Copy API Key"' },
    { file: 'src/pages/app/TenantSettingsPage.tsx', anchor: 'Reveal API Key' },
    { file: 'src/components/map/LayerAttributionBar.tsx', anchor: 'Remove ${layer.title} layer' },
    { file: 'src/pages/app/MapPage.tsx', anchor: 'aria-label="Dismiss alert"' },
    { file: 'src/components/search/OmniSearchPalette.tsx', anchor: 'onClick={clearAllRecentSearches}' },
    { file: 'src/pages/PrivacyPage.tsx', anchor: '<LinkIcon className="w-3 h-3" /> Home' },
  ];

  for (const { file, anchor } of checks) {
    const src = readSource(file);
    const idx = src.indexOf(anchor);
    assert.ok(idx !== -1, `Expected anchor "${anchor}" in ${file}`);
    const snippet = src.slice(Math.max(0, idx - 300), Math.min(src.length, idx + 300));
    assert.match(snippet, /target-min-24/, `Expected target-min-24 near "${anchor}" in ${file}`);
  }
});

test('Audited raw checkboxes are wrapped in min-h-6 clickable labels', () => {
  const symbology = readSource('src/components/map/SymbologyPanel.tsx');
  assert.match(symbology, /<label className="[^"]*min-h-6 min-w-6[^"]*">\s*<input\s+type="checkbox"/);
  assert.match(symbology, /<label className="[^"]*min-h-6[^"]*">\s*<input type="checkbox" checked=\{localConfig\.graduatedColoursConfig\?\.reverseColours\}/);

  const deals = readSource('src/pages/app/DealsPage.tsx');
  assert.match(deals, /<label key=\{key\} className="[^"]*min-h-6[^"]*">/);
  assert.match(deals, /<label className="[^"]*min-h-6 min-w-6[^"]*">\s*<input\s+type="checkbox"[\s\S]*?aria-label="Select all deals in current view"/);
  assert.match(deals, /<label className="[^"]*min-h-6 min-w-6[^"]*">\s*<input\s+type="checkbox"[\s\S]*?aria-label=\{`Select deal \$\{deal\.projectName\}`\}/);

  const cadastre = readSource('src/components/map/CadastreDataTableModal.tsx');
  assert.match(cadastre, /<label className="[^"]*min-h-6[^"]*">\s*<span className="flex items-center gap-2 text-xs font-medium text-surface-200">\s*<input type="checkbox"/);

  const neighborhood = readSource('src/components/neighborhood/NeighborhoodProfile.tsx');
  assert.match(neighborhood, /<label className="[^"]*min-h-6[^"]*">\s*<input\s+type="checkbox"\s+checked=\{isFixtureMode\}/);

  const permitwise = readSource('src/components/planning/permitwise/OpportunityScoreCard.tsx');
  const permitwiseMatches = permitwise.match(/<label className="flex items-center gap-2 min-h-6 cursor-pointer/g) || [];
  assert.equal(permitwiseMatches.length, 4, 'Expected all 4 OpportunityScoreCard constraint labels to include min-h-6');
});
