/**
 * ============================================================
 * FILE: scripts/qa/verify-no-decorative-infinite-animations.test.mjs
 * PURPOSE:
 *   Static accessibility regression test enforcing WCAG 2.2 Level A
 *   SC 2.2.2 (Pause, Stop, Hide) and Failure F112 across src/.
 *
 * RESPONSIBILITIES:
 *   - Scan src/ (.ts, .tsx, .css) for animate-ping, animate-pulse,
 *     animate-bounce, arbitrary infinite Tailwind utilities, and CSS
 *     infinite animations outside an explicit loading/spinner allowlist.
 *   - Verify negative cases fail when decorative infinite animation
 *     utilities are reintroduced on non-loading components.
 *   - Verify A11yManager delegates to MotionPreferenceContext, which syncs
 *     document.documentElement.dataset.reduceMotion, and src/index.css honors
 *     :root[data-reduce-motion="true"] while keeping the .animate-spin
 *     loading exemption intact.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`scripts/qa/run-discovered-tests.mjs`)
 *   and executed in CI `jobs.tests` to prevent decorative infinite
 *   motion regressions.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to guard the removal of 16 decorative infinite
 *     animations across 12 components and the A11yManager reduced-motion hook.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const SRC_DIR = path.join(REPO_ROOT, 'src');

/**
 * Matches decorative/unbounded CSS and Tailwind animation utilities:
 * - animate-ping, animate-pulse, animate-bounce
 * - Tailwind arbitrary infinite utilities such as animate-[spin_18s_linear_infinite]
 * - CSS `animation: ... infinite` and `animation-iteration-count: infinite`
 */
const INFINITE_ANIMATION_RE =
  /\banimate-(?:ping|pulse|bounce)\b|\banimate-\[[^\]]*infinite[^\]]*\]|animation(?:-iteration-count)?\s*:[^;]*\binfinite\b/g;

/**
 * Explicit allowlist of files that contain legitimate loading skeletons,
 * active blocking-request/typing/progress indicators, or CSS reduced-motion
 * spinner exemptions (WCAG 2.2 SC 2.2.2 Note 4).
 *
 * Do NOT add decorative status dots, badges, or icons here.
 */
const ALLOWED_LOADING_ANIMATIONS = new Map([
  ['src/components/RequireAuth.tsx', { tokens: ['animate-pulse'], max: 3, reason: 'Auth session loading skeleton' }],
  ['src/components/admin/RBACDiagnosticView.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Active RBAC diagnostic probe state' }],
  ['src/components/admin/UserAuthSqlMismatchPanel.tsx', { tokens: ['animate-pulse'], max: 3, reason: 'Table loading skeleton' }],
  ['src/components/ai/MarketChatPanel.tsx', { tokens: ['animate-bounce'], max: 3, reason: 'Active AI response typing indicator' }],
  ['src/components/ai/SpatialCommandBar.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Active spatial mask targeting indicator' }],
  ['src/components/charts/PriceForecastChart.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Chart mount skeleton' }],
  ['src/components/charts/ValuationTrendChart.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Chart mount skeleton' }],
  ['src/components/compare/PropertyComparisonModal.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Active comparison loading indicator' }],
  ['src/components/env/AirQualityPanel.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Panel loading skeleton' }],
  ['src/components/env/ElevationPanel.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Panel loading skeleton' }],
  ['src/components/env/SolarPotentialPanel.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Panel loading skeleton' }],
  ['src/components/environmental/NdviVegetationCard.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Card loading skeleton' }],
  ['src/components/environmental/WildfireRiskCard.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Card loading skeleton' }],
  ['src/components/forecast/PriceForecastChart.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Chart mount skeleton' }],
  ['src/components/history/TransactionTimeline.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Timeline mount skeleton' }],
  ['src/components/landing/spatial/SpatialPrimitives.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Legacy GeoBadge pulse prop (default false, unused)' }],
  ['src/components/layout/WatchlistAlertsPopover.tsx', { tokens: ['animate-pulse'], max: 2, reason: 'Popover loading skeleton' }],
  ['src/components/map/AddressValidationPanel.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Loading skeleton' }],
  ['src/components/map/CollaborationPanel.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Active call indicator' }],
  ['src/components/map/EarthEngineStatusBanner.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Banner loading skeleton' }],
  ['src/components/map/GoogleNearbyPlaces.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Active neighborhood scan loading text' }],
  ['src/components/map/LayerPanel.tsx', { tokens: ['animate-pulse'], max: 2, reason: 'Active layer/AI loading state' }],
  ['src/components/map/MapShell.tsx', { tokens: ['animate-pulse'], max: 4, reason: 'Map workspace loading shell skeleton' }],
  ['src/components/map/SpatialDiagnosticsOverlay.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Active service health checking state' }],
  ['src/components/map/rail/RailBookmarksPanel.tsx', { tokens: ['animate-pulse'], max: 3, reason: 'Bookmarks loading skeleton' }],
  ['src/components/map/rail/RailProjectsPanel.tsx', { tokens: ['animate-pulse'], max: 3, reason: 'Projects loading skeleton' }],
  ['src/components/planning/DevelopmentPrecedentSection.tsx', { tokens: ['animate-pulse'], max: 3, reason: 'Section loading skeleton' }],
  ['src/components/planning/permitwise/StatutoryBlockerSection.tsx', { tokens: ['animate-pulse'], max: 3, reason: 'Section loading skeleton' }],
  ['src/components/property/AIZoningPanel.tsx', { tokens: ['animate-pulse'], max: 2, reason: 'Active CCT-DMS policy query indicator' }],
  ['src/components/property/AccessibilityScorecardCard.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Scorecard loading skeleton' }],
  ['src/components/property/RatesScorecard.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Scorecard loading skeleton' }],
  ['src/components/property/RatesServicesScorecard.tsx', { tokens: ['animate-pulse'], max: 2, reason: 'Scorecard loading skeleton' }],
  ['src/components/search/OmniSearchPalette.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Active voice listening state' }],
  ['src/components/solar/ScreenTab.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Solar screening metrics loading skeleton' }],
  ['src/components/suburb/SuburbTable.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Table row loading skeleton' }],
  ['src/components/ui/Skeleton.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Core Skeleton primitive' }],
  ['src/components/ui/SkeletonBlock.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Core SkeletonBlock primitive' }],
  ['src/components/workspace/PropertyWorkspacePanel.tsx', { tokens: ['animate-pulse'], max: 3, reason: 'Active sync/media workspace indicators' }],
  ['src/index.css', { tokens: ['css-infinite', 'animate-ping', 'animate-pulse', 'animate-bounce'], max: 11, reason: '.animate-spin reduced-motion exemption, reduced-motion suppression selectors, and unused legacy helper classes' }],
  ['src/pages/app/AnalyticsPage.tsx', { tokens: ['animate-pulse'], max: 9, reason: 'Analytics loading skeletons and active query/sandbox indicators' }],
  ['src/pages/app/MapPage.tsx', { tokens: ['animate-pulse'], max: 7, reason: 'Suspense fallbacks and active map loading indicators' }],
  ['src/pages/app/TasksPage.tsx', { tokens: ['animate-arbitrary-infinite'], max: 1, reason: 'Active indeterminate task progress bar' }],
  ['src/pages/app/TenantRolesPage.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Role matrix loading text' }],
  ['src/pages/app/TenantUsersPage.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Team directory loading text' }],
  ['src/pages/app/WatchlistsPage.tsx', { tokens: ['animate-pulse'], max: 1, reason: 'Watchlists loading text' }],
]);

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (match, prefix) => prefix + ' '.repeat(match.length - prefix.length));
}

function classifyToken(token) {
  if (token === 'animate-ping' || token === 'animate-pulse' || token === 'animate-bounce') {
    return token;
  }
  if (token.startsWith('animate-[')) {
    return 'animate-arbitrary-infinite';
  }
  return 'css-infinite';
}

export function scanSourceForInfiniteAnimations(source, relativePath, allowlist = ALLOWED_LOADING_ANIMATIONS) {
  const clean = stripComments(source);
  const lines = clean.split('\n');
  const hits = [];

  for (let i = 0; i < lines.length; i += 1) {
    const matches = lines[i].match(INFINITE_ANIMATION_RE);
    if (!matches) continue;
    for (const token of matches) {
      hits.push({
        file: relativePath,
        line: i + 1,
        token,
        kind: classifyToken(token),
      });
    }
  }

  const rule = allowlist.get(relativePath);
  if (!rule) {
    return hits.map((hit) => `${hit.file}:${hit.line} disallowed "${hit.token}" (not in loading allowlist)`);
  }

  const violations = [];
  for (const hit of hits) {
    if (!rule.tokens.includes(hit.kind)) {
      violations.push(
        `${hit.file}:${hit.line} disallowed "${hit.token}" (allowlist only permits: ${rule.tokens.join(', ')})`
      );
    }
  }
  if (hits.length > rule.max) {
    violations.push(
      `${relativePath} has ${hits.length} infinite animation occurrences (allowlist max: ${rule.max})`
    );
  }
  return violations;
}

function walkSrcFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walkSrcFiles(fullPath, out);
    } else if (/\.(ts|tsx|css)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

test('src/ contains no decorative infinite animations outside the loading/spinner allowlist', () => {
  const files = walkSrcFiles(SRC_DIR);
  const violations = [];

  for (const fullPath of files) {
    const relativePath = path.relative(REPO_ROOT, fullPath).split(path.sep).join('/');
    const source = fs.readFileSync(fullPath, 'utf8');
    violations.push(...scanSourceForInfiniteAnimations(source, relativePath));
  }

  assert.deepEqual(
    violations,
    [],
    `Found disallowed infinite animations:\n${violations.join('\n')}`
  );
});

test('scanner fails when decorative animate-ping, animate-pulse, animate-bounce, or infinite spin is reintroduced', () => {
  const sampleCases = [
    {
      file: 'src/components/ui/DataFreshnessPill.tsx',
      code: '<span className="animate-ping rounded-full bg-state-success" />',
    },
    {
      file: 'src/components/landing/AppScreensExplorer.tsx',
      code: '<div className="h-2.5 w-2.5 rounded-full animate-pulse" />',
    },
    {
      file: 'src/contexts/ImpersonationContext.tsx',
      code: '<div id="impersonation-toast" className="animate-bounce" />',
    },
    {
      file: 'src/components/landing/SpatialStoryMap.tsx',
      code: '<circle className="animate-[spin_18s_linear_infinite]" />',
    },
    {
      file: 'src/pages/app/AnalyticsPage.tsx',
      code: '<span className="animate-ping rounded-full" />',
    },
  ];

  for (const { file, code } of sampleCases) {
    const violations = scanSourceForInfiniteAnimations(code, file);
    assert.ok(
      violations.length > 0,
      `Expected violation when reintroducing infinite animation in ${file}`
    );
  }
});

test('A11yManager delegates to MotionPreferenceContext for data-reduce-motion and src/index.css honors :root[data-reduce-motion="true"]', () => {
  const a11yManagerSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/landing/cinematic/A11yManager.tsx'),
    'utf8'
  );
  assert.match(a11yManagerSource, /useMotionPreference/);

  const motionContextSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src/contexts/MotionPreferenceContext.tsx'),
    'utf8'
  );
  assert.match(motionContextSource, /document\.documentElement/);
  assert.match(motionContextSource, /\.dataset\.reduceMotion\s*=\s*['"]true['"]/);
  assert.match(motionContextSource, /delete\s+\w+\.dataset\.reduceMotion/);

  const indexCssSource = fs.readFileSync(path.join(REPO_ROOT, 'src/index.css'), 'utf8');
  assert.match(indexCssSource, /:root\[data-reduce-motion="true"\]/);
  assert.match(indexCssSource, /:root\[data-reduce-motion="true"\]\s+\.animate-spin/);
});
