/**
 * ============================================================
 * FILE: scripts/qa/verify-tablist-guardrails.test.mjs
 * PURPOSE:
 *   Static accessibility regression test enforcing that tabbed UIs
 *   use the shared Radix Tabs primitive (`src/components/ui/Tabs.tsx`)
 *   rather than hand-rolled `role="tablist"` markup.
 *
 * RESPONSIBILITIES:
 *   - Scan `src/` (excluding tests and comments) and reject any unapproved
 *     raw `role="tablist"` attribute outside `src/components/ui/Tabs.tsx`.
 *   - Maintain an explicit temporary allowlist for deferred legacy tablists
 *     (`SpatialSuitabilityStudioDrawer.tsx` and `SpatialStorySection.tsx`).
 *   - Verify `src/components/ui/Tabs.tsx` defines the `pill` variant alongside
 *     `default`, `drawer`, `underline`, and `segmented`, and preserves 44px
 *     touch targets and `focus-visible:ring-2 focus-visible:ring-focus-ring`.
 *   - Verify all 7 migrated components import shared `Tabs` and render zero
 *     raw `role="tablist"` attributes.
 *   - Verify `MapRightRail.tsx` places its close button outside `TabsList`.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   regressions against WCAG 2.2 SC 4.1.2 (Name, Role, Value) and SC 2.1.1
 *   (Keyboard).
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');

// Explicitly deferred legacy tablists tracked for follow-up cleanup.
const ALLOWED_RAW_TABLIST_FILES = new Set([
  'src/components/ui/Tabs.tsx',
  'src/components/map/SpatialSuitabilityStudioDrawer.tsx',
  'src/components/landing/SpatialStorySection.tsx',
]);

const MIGRATED_TABLIST_FILES = [
  'src/components/workspace/LinkToProjectDialog.tsx',
  'src/pages/app/PlanningPage.tsx',
  'src/components/map/rail/MapRightRail.tsx',
  'src/components/landing/ProductCapabilitiesMatrix.tsx',
  'src/components/landing/LiveMvpGisCard.tsx',
  'src/components/landing/AppScreensExplorer.tsx',
  'src/components/landing/CustomerSolutionsSection.tsx',
];

function walkSourceFiles(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walkSourceFiles(fullPath, results);
    } else if (
      /\.(tsx|jsx|ts)$/.test(entry.name) &&
      !/\.(test|spec)\.(tsx|jsx|ts)$/.test(entry.name)
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const RAW_TABLIST_RE = /\brole\s*=\s*(?:"tablist"|'tablist'|\{\s*['"]tablist['"]\s*\})/;

test('no unapproved raw role="tablist" markup exists under src/', () => {
  const files = walkSourceFiles(SRC_DIR);
  const violations = [];

  for (const filePath of files) {
    const relPath = path.relative(ROOT, filePath).split(path.sep).join('/');
    if (ALLOWED_RAW_TABLIST_FILES.has(relPath)) continue;

    const codeOnly = stripComments(fs.readFileSync(filePath, 'utf8'));
    if (RAW_TABLIST_RE.test(codeOnly)) {
      violations.push(relPath);
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found unapproved raw role="tablist" outside src/components/ui/Tabs.tsx: ${violations.join(', ')}. Migrate to shared Tabs, TabsList, TabsTrigger, and TabsContent.`
  );
});

test('src/components/ui/Tabs.tsx preserves all variants, 44px touch targets, and focus ring', () => {
  const tabsPath = path.join(ROOT, 'src/components/ui/Tabs.tsx');
  const content = fs.readFileSync(tabsPath, 'utf8');

  for (const variant of ['default', 'drawer', 'underline', 'segmented', 'pill']) {
    assert.match(
      content,
      new RegExp(`\\b${variant}:`),
      `Tabs.tsx must define the "${variant}" variant`
    );
  }

  assert.match(content, /min-h-\[44px\]/, 'Tabs.tsx must enforce min-h-[44px] touch targets');
  assert.match(
    content,
    /focus-visible:ring-2\s+focus-visible:ring-focus-ring/,
    'Tabs.tsx must preserve focus-visible:ring-2 focus-visible:ring-focus-ring'
  );
  assert.match(content, /@radix-ui\/react-tabs/, 'Tabs.tsx must wrap @radix-ui/react-tabs');
});

test('all 7 migrated components use shared Tabs primitives without raw role="tablist"', () => {
  for (const relPath of MIGRATED_TABLIST_FILES) {
    const fullPath = path.join(ROOT, relPath);
    const raw = fs.readFileSync(fullPath, 'utf8');
    const codeOnly = stripComments(raw);

    assert.equal(
      RAW_TABLIST_RE.test(codeOnly),
      false,
      `${relPath} must not render raw role="tablist"`
    );
    assert.match(
      codeOnly,
      /from\s+['"](?:@\/components\/ui\/Tabs|\.\.\/ui\/Tabs)['"]/,
      `${relPath} must import shared Tabs primitives`
    );
    assert.match(codeOnly, /<TabsList\b/, `${relPath} must render <TabsList>`);
    assert.match(codeOnly, /<TabsTrigger\b/, `${relPath} must render <TabsTrigger>`);
    assert.match(codeOnly, /<TabsContent\b/, `${relPath} must render <TabsContent>`);
  }
});

test('MapRightRail.tsx keeps close button outside TabsList', () => {
  const railPath = path.join(ROOT, 'src/components/map/rail/MapRightRail.tsx');
  const codeOnly = stripComments(fs.readFileSync(railPath, 'utf8'));
  const tabsListMatch = codeOnly.match(/<TabsList\b[\s\S]*?<\/TabsList>/);
  assert.ok(tabsListMatch, 'MapRightRail.tsx must render <TabsList>...</TabsList>');
  assert.doesNotMatch(
    tabsListMatch[0],
    /aria-label="Close panel"/,
    'MapRightRail.tsx close button must not be nested inside <TabsList>'
  );
});
