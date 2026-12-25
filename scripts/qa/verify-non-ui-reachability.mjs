#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-non-ui-reachability.mjs
 * PURPOSE:
 *   Static TypeScript AST reachability gate for non-UI modules.
 *   Prevents orphaned backend, service, worker, hook, utility, and type
 *   modules from accumulating outside the five production entry points.
 *
 * RESPONSIBILITIES:
 *   - Parse production entry points and transitive dependencies via the
 *     TypeScript compiler API (static imports/re-exports, dynamic import(),
 *     require(), and Worker/URL specifiers)
 *   - Flag any non-UI TypeScript module not reachable from production entry
 *     points and not explicitly listed in ALLOWLIST
 *   - Flag any stale ALLOWLIST entry that points to a missing file on disk or
 *     a module already reachable from production entry points
 *   - Exit 0 when clean, exit 1 when unreachable non-UI modules or stale
 *     allowlist entries are detected
 *
 * ARCHITECTURE ROLE:
 *   Repository-integrity quality gate invoked by `npm run qa:reachability`
 *   and `npm run gates`.
 *
 * KEY ELEMENTS:
 *   - ENTRY_POINTS: five canonical production roots
 *   - ALLOWLIST: explicit, reasoned exceptions for CLI, test-only, or
 *     separately tracked modules
 *   - checkReachability(): exported helper for programmatic checks/tests
 *
 * DEPENDENCIES:
 *   - typescript (AST parser)
 *   - node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  repository source tree rooted at process.cwd()
 *   Output: exit code + list of unreachable non-UI module paths on stderr
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created alongside four-batch removal of orphaned non-UI
 *     modules to block future dead-code regressions.
 *   - 2026-12-24: Pruned 18 dead/stale ALLOWLIST entries down to 6 verified
 *     CLI/contract exceptions and hardened checkReachability() to fail on
 *     missing or already-reachable ALLOWLIST entries.
 *
 * AI AGENT NOTES:
 *   - Never widen ALLOWLIST to silence a newly orphaned module; wire it into
 *     a production entry point or delete it instead.
 * ============================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const ENTRY_POINTS = [
  'src/main.tsx',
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
  ['src/server/contentSecurityPolicy.ts', 'Tested by scripts/qa/verify-csp-contract.test.mjs'],
  ['src/server/functions/seedDatabase.ts', 'CLI-invoked via scripts/seed.ts and scripts/db/run_seed.ts'],
  ['src/services/solar/pvgisAdapter.ts', 'Tested by scripts/pbi047.pvgisAdapter.test.ts and screeningTileService.ts'],
  ['src/services/solar/pvgisCache.ts', 'CLI/test-covered via scripts/generate-screening-tiles.ts and pbi047.pvgisAdapter.test.ts'],
  ['src/services/solar/screeningTileService.ts', 'CLI-invoked via scripts/generate-screening-tiles.ts'],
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
  const results = [];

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
        if (!isTestOrDeclaration(relPosix) && !isUiModule(relPosix)) {
          results.push(relPosix);
        }
      }
    }
  }

  for (const scanRoot of SCAN_ROOTS) {
    walk(path.join(rootDir, scanRoot));
  }

  return results.sort();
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

export function checkReachability(rootDir = process.cwd(), allowlist = ALLOWLIST) {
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

  const candidates = collectCandidateFiles(rootDir);
  const unreachable = [];
  const allowlisted = [];
  const staleAllowlisted = [];

  for (const rel of candidates) {
    if (reachable.has(rel)) continue;
    if (allowlist.has(rel)) {
      allowlisted.push(rel);
    } else {
      unreachable.push(rel);
    }
  }

  for (const rel of allowlist.keys()) {
    const absPath = path.resolve(rootDir, rel);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      staleAllowlisted.push({ file: rel, reason: 'missing' });
    } else if (reachable.has(rel)) {
      staleAllowlisted.push({ file: rel, reason: 'already-reachable' });
    }
  }

  staleAllowlisted.sort((a, b) => a.file.localeCompare(b.file));

  return {
    entryPoints: ENTRY_POINTS,
    reachableCount: reachable.size,
    candidateCount: candidates.length,
    allowlisted,
    unreachable,
    staleAllowlisted,
  };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const result = checkReachability(process.cwd());
  let hasFailures = false;

  if (result.unreachable.length > 0) {
    hasFailures = true;
    console.error(
      `FAIL — found ${result.unreachable.length} unreachable non-UI module(s) not in ALLOWLIST:`,
    );
    for (const file of result.unreachable) {
      console.error(`  - ${file}`);
    }
    console.error(
      '\nWire each module into a production entry point, delete it if unused, or document an explicit exception in scripts/qa/verify-non-ui-reachability.mjs.',
    );
  }

  if (result.staleAllowlisted.length > 0) {
    hasFailures = true;
    console.error(
      `FAIL — found ${result.staleAllowlisted.length} stale ALLOWLIST entr${result.staleAllowlisted.length === 1 ? 'y' : 'ies'}:`,
    );
    for (const { file, reason } of result.staleAllowlisted) {
      const detail =
        reason === 'missing'
          ? 'file does not exist on disk'
          : 'module is already reachable from ENTRY_POINTS';
      console.error(`  - ${file} (${detail})`);
    }
    console.error(
      '\nRemove stale entries from ALLOWLIST in scripts/qa/verify-non-ui-reachability.mjs.',
    );
  }

  if (hasFailures) {
    process.exit(1);
  }

  console.log(
    `PASS — non-UI reachability check (${result.candidateCount} non-UI modules checked, ${result.reachableCount} total reachable files, ${result.allowlisted.length} allowlisted, ${result.staleAllowlisted.length} stale).`,
  );
}
