#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-non-ui-reachability.mjs
 * PURPOSE:
 *   Static TypeScript AST reachability gate for both non-UI and UI modules.
 *   Prevents orphaned backend, service, worker, hook, utility, type, and UI
 *   (`src/components/`, `src/pages/`, `src/layouts/`) modules from accumulating
 *   outside the six canonical production entry points.
 *
 * RESPONSIBILITIES:
 *   - Parse production entry points and transitive dependencies via the
 *     TypeScript compiler API (static imports/re-exports, dynamic import(),
 *     require(), and Worker/URL specifiers)
 *   - Flag any non-UI TypeScript module not reachable from production entry
 *     points and not explicitly listed in ALLOWLIST
 *   - Flag any UI TypeScript module (`src/components/`, `src/pages/`,
 *     `src/layouts/`) not reachable from production entry points and not
 *     explicitly listed in the bounded UI_ALLOWLIST
 *   - Exit 0 when clean, exit 1 when unreachable non-UI or UI modules are detected
 *
 * ARCHITECTURE ROLE:
 *   Repository-integrity quality gate invoked by `npm run qa:reachability`,
 *   `npm run gates`, and `.github/workflows/ci.yml`.
 *
 * KEY ELEMENTS:
 *   - ENTRY_POINTS: six canonical production roots
 *   - ALLOWLIST: explicit, reasoned exceptions for CLI, test-only, or
 *     separately tracked non-UI modules
 *   - UI_ALLOWLIST: strictly bounded 12-file exception list for test-imported
 *     or static-contract-read-only UI modules
 *   - checkReachability(): exported helper for programmatic checks/tests
 *
 * DEPENDENCIES:
 *   - typescript (AST parser)
 *   - node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  repository source tree rooted at process.cwd()
 *   Output: exit code + list of unreachable non-UI/UI module paths on stderr
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created alongside four-batch removal of orphaned non-UI
 *     modules to block future dead-code regressions.
 *   - 2026-12-24: Extended to scan UI modules (`src/components/`, `src/pages/`,
 *     `src/layouts/`) with the bounded 12-file UI_ALLOWLIST and added
 *     `src/entry-server.tsx` to ENTRY_POINTS after removing 55 dead UI files.
 *
 * AI AGENT NOTES:
 *   - Never widen ALLOWLIST or UI_ALLOWLIST to silence a newly orphaned module;
 *     wire it into a production entry point or delete it instead.
 * ============================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const ENTRY_POINTS = [
  'src/main.tsx',
  'src/entry-server.tsx',
  'server.ts',
  'vite.config.ts',
  'functions/src/index.ts',
  'bin/capewise-mcp.ts',
];

const UI_PREFIXES = ['src/components/', 'src/pages/', 'src/layouts/'];
const SCAN_ROOTS = ['src', 'server'];
const RESOLVE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json'];

/**
 * Documented exceptions: non-UI modules intentionally retained despite not
 * being reachable from the five production entry points (e.g. CLI configs,
 * test-covered utilities, or separately tracked deprecations).
 * Paths are repo-relative with POSIX slashes.
 */
export const ALLOWLIST = new Map([
  ['src/db/drizzle.config.ts', 'Drizzle CLI configuration and scripts/pbi043.energySchema.test.ts'],
  ['src/db/schema_sectional_title.ts', 'Tested by scripts/pbi015.sectional_title_schema.test.ts'],
  ['src/lib/agentSkills.ts', 'Retained static AI persona registry outside initial dead-module cleanup scope'],
  ['src/lib/suburb-headroom-store.ts', 'CLI-invoked via scripts/build-suburb-headroom.ts'],
  ['src/server/claimsMutation.ts', 'Tested by scripts/claims-mutation.test.ts'],
  ['src/server/contentSecurityPolicy.ts', 'Tested by scripts/qa/verify-csp-contract.test.mjs'],
  ['src/server/functions/seedDatabase.ts', 'CLI-invoked via scripts/seed.ts and scripts/db/run_seed.ts'],
  ['src/server/middleware/llmPayloadScrubber.ts', 'Imported by geminiRoutes.ts and tested by scripts/security-regression.test.ts'],
  ['src/server/routes/earthEngineRoutes.ts', 'Unit-tested route module (src/server/routes/earthEngineRoutes.test.ts)'],
  ['src/server/routes/geminiRoutes.ts', 'Unit-tested route module (src/server/routes/geminiRoutes.test.ts)'],
  ['src/server/routes/planningDossierRoutes.ts', 'Unit-tested route module (src/server/routes/planningDossierRoutes.test.ts)'],
  ['src/server/routes/valuationAppealPacket.ts', 'Unit-tested route module (src/server/routes/valuationAppealPacket.test.ts)'],
  ['src/server/text/sanitizeAgentText.ts', 'Imported by planningDossierRoutes.ts and valuationAppealPacket.test.ts'],
  ['src/services/EvidenceEngine.ts', 'Tested by scripts/test_evidence_engine.ts and capewise-quality.regression.test.ts'],
  ['src/services/EvidenceFindingService.ts', 'Tested by scripts/test_evidence_finding_preflight.ts and capewise-quality.regression.test.ts'],
  ['src/services/ReportPreflightService.ts', 'Tested by scripts/test_evidence_finding_preflight.ts'],
  ['src/services/solar/pvgisAdapter.ts', 'Tested by scripts/pbi047.pvgisAdapter.test.ts and screeningTileService.ts'],
  ['src/services/solar/pvgisCache.ts', 'CLI/test-covered via scripts/generate-screening-tiles.ts and pbi047.pvgisAdapter.test.ts'],
  ['src/services/solar/screeningTileService.ts', 'CLI-invoked via scripts/generate-screening-tiles.ts'],
  ['src/services/solarSimulationService.ts', 'Tested by src/services/__tests__/astronomyCore.test.ts'],
  ['src/store/index.ts', 'Preserved per separate deprecation tracking and tested by scripts/test-p0-security-fixes.ts'],
  ['src/types/simulation3d.ts', 'Imported by solarSimulationService.ts and tested by astronomyCore.test.ts'],
  ['src/utils/cryptoUtils.ts', 'Imported by ReportPreflightService.ts and tested by scripts/test_evidence_finding_preflight.ts'],
  ['src/utils/memoSpatial.ts', 'Tested by src/utils/__tests__/memoSpatial.test.ts'],
]);

/**
 * Strictly bounded UI exceptions (12 files): UI modules intentionally retained
 * despite not being reachable from production entry points because active unit
 * or static contract tests import or read them. Never add new entries to
 * silence newly orphaned UI files — wire them in or delete them instead.
 */
export const UI_ALLOWLIST = new Map([
  [
    'src/components/acquisition/AcquisitionIntelligencePanel.tsx',
    'Imported by src/components/acquisition/__tests__/AcquisitionIntelligencePanel.unit.test.ts',
  ],
  [
    'src/components/landing/LiveMvpGisCard.tsx',
    'Static contract test read via readFileSync in WorkspaceOnboardingModal.unit.test.ts and scripts/workspace-onboarding-flow.static.test.ts',
  ],
  [
    'src/components/map/3d/Map3DMassingLayer.ts',
    'Imported by scripts/map-3d-massing.test.ts',
  ],
  [
    'src/components/map/3d/types.ts',
    'Imported by scripts/map-3d-massing.test.ts and Map3DMassingLayer.ts',
  ],
  [
    'src/components/map/drawer/index.ts',
    'Barrel imported by src/components/map/drawer/__tests__/RightDetailDrawer.unit.test.ts',
  ],
  [
    'src/components/planning/PropertyPlanningTab.tsx',
    'Imported by scripts/test-planning-heritage.ts',
  ],
  [
    'src/components/planning/permitwise/AssessmentJobProgressCard.tsx',
    'Imported by src/components/planning/permitwise/__tests__/AssessmentJobProgressCard.unit.test.ts',
  ],
  [
    'src/components/planning/permitwise/ConsolidationYieldCard.tsx',
    'Imported by src/components/planning/permitwise/__tests__/ConsolidationYieldCard.unit.test.ts',
  ],
  [
    'src/components/planning/permitwise/RegulatoryCurrencyAlertBanner.tsx',
    'Imported by src/components/planning/permitwise/__tests__/RegulatoryCurrencyAlertBanner.unit.test.ts',
  ],
  [
    'src/components/property/RatesScorecard.tsx',
    'Static contract test read via readRepoFile in scripts/slice1a.truthAndRoutes.test.ts',
  ],
  [
    'src/components/property/TariffEstimator.tsx',
    'Imported by scripts/pbi044.tariffEstimator.test.ts',
  ],
  [
    'src/pages/app/map/mapInteractionGuards.ts',
    'Imported by src/pages/app/map/__tests__/mapPanelMemoization.unit.test.ts',
  ],
]);

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function isTestOrDeclaration(relPosix) {
  return (
    relPosix.endsWith('.d.ts') ||
    relPosix.includes('/__tests__/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(relPosix)
  );
}

function isUiModule(relPosix) {
  return UI_PREFIXES.some((prefix) => relPosix.startsWith(prefix));
}

function collectCandidateFiles(rootDir) {
  const nonUi = [];
  const ui = [];

  function walk(absDir) {
    if (!fs.existsSync(absDir)) return;
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
        continue;
      }
      const absPath = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        walk(absPath);
      } else if (entry.isFile() && /\.[cm]?tsx?$/.test(entry.name)) {
        const relPosix = toPosix(path.relative(rootDir, absPath));
        if (isTestOrDeclaration(relPosix)) continue;
        if (isUiModule(relPosix)) {
          ui.push(relPosix);
        } else {
          nonUi.push(relPosix);
        }
      }
    }
  }

  for (const scanRoot of SCAN_ROOTS) {
    walk(path.join(rootDir, scanRoot));
  }

  return {
    nonUi: nonUi.sort(),
    ui: ui.sort(),
  };
}

function resolveCandidatePath(baseAbs) {
  if (fs.existsSync(baseAbs) && fs.statSync(baseAbs).isFile()) {
    return baseAbs;
  }

  // Handle TypeScript ESM-style .js/.jsx/.mjs/.cjs specifiers pointing to .ts/.tsx
  const jsExtMatch = baseAbs.match(/\.([cm]?)js(x?)$/);
  if (jsExtMatch) {
    const stem = baseAbs.slice(0, -jsExtMatch[0].length);
    const prefix = jsExtMatch[1];
    const x = jsExtMatch[2];
    const tsCandidates = [
      `${stem}.${prefix}ts${x}`,
      `${stem}.${prefix}tsx`,
      `${stem}.${prefix}ts`,
    ];
    for (const cand of tsCandidates) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        return cand;
      }
    }
  }

  for (const ext of RESOLVE_EXTS) {
    const withExt = baseAbs + ext;
    if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) {
      return withExt;
    }
  }

  if (fs.existsSync(baseAbs) && fs.statSync(baseAbs).isDirectory()) {
    for (const ext of RESOLVE_EXTS) {
      const idx = path.join(baseAbs, `index${ext}`);
      if (fs.existsSync(idx) && fs.statSync(idx).isFile()) {
        return idx;
      }
    }
  }

  return null;
}

function resolveSpecifier(specifier, fromAbs, rootDir) {
  const clean = specifier.split('?')[0].split('#')[0];
  if (!clean) return null;

  let targetBase = null;
  if (clean.startsWith('@/')) {
    targetBase = path.join(rootDir, 'src', clean.slice(2));
  } else if (clean.startsWith('./') || clean.startsWith('../')) {
    targetBase = path.resolve(path.dirname(fromAbs), clean);
  } else {
    return null;
  }

  return resolveCandidatePath(targetBase);
}

function extractSpecifiers(absPath) {
  const sourceText = fs.readFileSync(absPath, 'utf8');
  const scriptKind = absPath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : absPath.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : absPath.endsWith('.js') || absPath.endsWith('.mjs') || absPath.endsWith('.cjs')
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;

  const sourceFile = ts.createSourceFile(
    absPath,
    sourceText,
    ts.ScriptTarget.Latest,
    false,
    scriptKind,
  );

  const specifiers = [];

  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const firstArg = node.arguments[0];
      if (
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
        ts.isStringLiteralLike(firstArg)
      ) {
        specifiers.push(firstArg.text);
      }
    } else if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'URL' &&
      node.arguments &&
      node.arguments.length >= 1 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return specifiers;
}

export function checkReachability(rootDir = process.cwd()) {
  const reachable = new Set();
  const queue = [];

  for (const entry of ENTRY_POINTS) {
    const absEntry = path.resolve(rootDir, entry);
    if (fs.existsSync(absEntry)) {
      const rel = toPosix(path.relative(rootDir, absEntry));
      if (!reachable.has(rel)) {
        reachable.add(rel);
        queue.push(absEntry);
      }
    }
  }

  while (queue.length > 0) {
    const currentAbs = queue.pop();
    if (!/\.[cm]?[jt]sx?$/.test(currentAbs)) continue;

    const specs = extractSpecifiers(currentAbs);
    for (const spec of specs) {
      const resolved = resolveSpecifier(spec, currentAbs, rootDir);
      if (!resolved) continue;
      const rel = toPosix(path.relative(rootDir, resolved));
      if (rel.startsWith('..') || rel.startsWith('node_modules/')) continue;
      if (!reachable.has(rel)) {
        reachable.add(rel);
        queue.push(resolved);
      }
    }
  }

  const { nonUi: nonUiCandidates, ui: uiCandidates } = collectCandidateFiles(rootDir);
  const unreachable = [];
  const allowlisted = [];
  const uiUnreachable = [];
  const uiAllowlisted = [];

  for (const rel of nonUiCandidates) {
    if (reachable.has(rel)) continue;
    if (ALLOWLIST.has(rel)) {
      allowlisted.push(rel);
    } else {
      unreachable.push(rel);
    }
  }

  for (const rel of uiCandidates) {
    if (reachable.has(rel)) continue;
    if (UI_ALLOWLIST.has(rel)) {
      uiAllowlisted.push(rel);
    } else {
      uiUnreachable.push(rel);
    }
  }

  return {
    entryPoints: ENTRY_POINTS,
    reachableCount: reachable.size,
    candidateCount: nonUiCandidates.length,
    allowlisted,
    unreachable,
    uiCandidateCount: uiCandidates.length,
    uiAllowlisted,
    uiUnreachable,
  };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const result = checkReachability(process.cwd());
  if (result.unreachable.length > 0 || result.uiUnreachable.length > 0) {
    if (result.unreachable.length > 0) {
      console.error(
        `FAIL — found ${result.unreachable.length} unreachable non-UI module(s) not in ALLOWLIST:`,
      );
      for (const file of result.unreachable) {
        console.error(`  - ${file}`);
      }
    }
    if (result.uiUnreachable.length > 0) {
      console.error(
        `FAIL — found ${result.uiUnreachable.length} unreachable UI module(s) not in UI_ALLOWLIST:`,
      );
      for (const file of result.uiUnreachable) {
        console.error(`  - ${file}`);
      }
    }
    console.error(
      '\nWire each module into a production entry point or delete it if unused. Do not widen ALLOWLIST/UI_ALLOWLIST to silence newly orphaned files.',
    );
    process.exit(1);
  }

  console.log(
    `PASS — reachability check (${result.candidateCount} non-UI modules checked, ${result.allowlisted.length} allowlisted; ${result.uiCandidateCount} UI modules checked, ${result.uiAllowlisted.length} allowlisted; ${result.reachableCount} total reachable files).`,
  );
}
