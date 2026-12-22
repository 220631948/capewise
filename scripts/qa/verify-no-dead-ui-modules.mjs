#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-no-dead-ui-modules.mjs
 * PURPOSE:
 *   Fail when any non-allowlisted UI module under `src/components/` or
 *   `src/pages/` is unreachable from production entry points, tests, or
 *   scripts. Prevents orphaned components and pages from accumulating after
 *   refactors.
 *
 * RESPONSIBILITIES:
 *   - Trace static ES imports/re-exports, dynamic `import()`, and `require()`
 *     starting from `src/main.tsx`, `server.ts`, tests, `scripts/`, and
 *     `e2e-verification/`
 *   - Detect static repo-relative path string references in tests/scripts
 *     (e.g. fs.readFileSync-based static regression tests)
 *   - Honor a narrow, reasoned ALLOWLIST for tracked `@deprecated` UI shims
 *   - Exit 1 on any unreachable UI module, exit 0 when clean
 *
 * ARCHITECTURE ROLE:
 *   Repository dead-code gate. Wired to `npm run qa:dead-ui` and invoked by
 *   the CI `validate` job in `.github/workflows/ci.yml`.
 *
 * KEY ELEMENTS:
 *   - findDeadUiModules(rootDir, options): pure analyzer exported for tests
 *   - ALLOWLIST: tracked `@deprecated` UI shims excluded until their separate
 *     deprecation cleanup lands
 *
 * DEPENDENCIES:
 *   - Node built-ins only (`node:fs`, `node:path`, `node:url`)
 *
 * DATA FLOW:
 *   Input:  repository source tree rooted at `process.cwd()`
 *   Output: exit code + sorted list of unreachable UI module paths on stderr
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created alongside removal of 53 orphaned UI modules (11,151 LOC).
 *
 * AI AGENT NOTES:
 *   - Never widen ALLOWLIST to bypass a refactor cleanup; delete dead UI files
 *     in the same pull request instead.
 *   - Remove entries from ALLOWLIST as soon as the tracked `@deprecated` shims
 *     are retired.
 * ============================================================
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const UI_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);
const IGNORED_DIRS = new Set(['node_modules', 'dist', '.git', 'artifacts', 'qa_artifacts']);

const SELF_RELATIVE_PATHS = new Set([
  'scripts/qa/verify-no-dead-ui-modules.mjs',
  'scripts/qa/verify-no-dead-ui-modules.test.mjs',
]);

/**
 * Explicitly tracked `@deprecated` UI shims kept intact for a separate
 * deprecation cleanup. Paths are POSIX repo-relative and exact.
 */
export const ALLOWLIST = new Map([
  [
    'src/components/map/analysis/BufferAnalysisTool.tsx',
    'Tracked @deprecated UI shim pending separate deprecation cleanup',
  ],
  [
    'src/components/map/BaseMapToggle.tsx',
    'Tracked @deprecated UI shim pending separate deprecation cleanup',
  ],
  [
    'src/components/map/analysis/SpatialAnalysisPanel.tsx',
    'Tracked @deprecated UI shim pending separate deprecation cleanup',
  ],
  [
    'src/components/map/AlgoliaFloatingSearch.tsx',
    'Tracked @deprecated UI shim pending separate deprecation cleanup',
  ],
  [
    'src/components/map/GooglePlacesAutocomplete.tsx',
    'Tracked @deprecated UI shim pending separate deprecation cleanup',
  ],
  [
    'src/components/search/OmniSearchCommandPalette.tsx',
    'Tracked @deprecated UI shim pending separate deprecation cleanup',
  ],
]);

const IMPORT_RE =
  /\bimport\s+(?:type\s+)?(?:[^;=(]*?\s+from\s+)?['"]([^'"]+)['"]|\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;

function toPosix(filePath) {
  return filePath.replace(/\\/g, '/');
}

function isTestFile(relPosixPath) {
  return (
    relPosixPath.includes('/__tests__/') ||
    relPosixPath.startsWith('__tests__/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(relPosixPath)
  );
}

function walkSourceFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(fullPath, out);
    } else if (SOURCE_EXTENSIONS.includes(extname(entry.name))) {
      out.push(normalize(fullPath));
    }
  }
  return out;
}

function stripComments(source) {
  // Remove block and line comments while preserving string/template literals.
  return source.replace(
    /\/\*[\s\S]*?\*\/|(?<![:\\])\/\/.*$|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/gm,
    (match) => {
      if (match.startsWith('/*') || match.startsWith('//')) return '';
      return match;
    },
  );
}

function resolveImportSpecifier(rootDir, fromFile, specifier) {
  let base;
  if (specifier.startsWith('@/')) {
    base = join(rootDir, 'src', specifier.slice(2));
  } else if (specifier.startsWith('.')) {
    base = resolve(dirname(fromFile), specifier);
  } else {
    return null;
  }

  base = base.split('?')[0].split('#')[0];
  const candidates = [base];
  for (const ext of SOURCE_EXTENSIONS) {
    candidates.push(base + ext);
    candidates.push(join(base, `index${ext}`));
  }
  if (base.endsWith('.js') || base.endsWith('.jsx') || base.endsWith('.mjs')) {
    const stem = base.slice(0, base.lastIndexOf('.'));
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`);
  }

  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return normalize(candidate);
    }
  }
  return null;
}

function extractSpecifiers(source) {
  const cleaned = stripComments(source);
  const specifiers = [];
  for (const match of cleaned.matchAll(IMPORT_RE)) {
    const spec = match[1] || match[2] || match[3] || match[4];
    if (spec) specifiers.push(spec);
  }
  return specifiers;
}

/**
 * Compute unreachable UI files under `src/components/` and `src/pages/`.
 *
 * @param {string} rootDir Absolute path to the repository root
 * @param {{ allowlist?: Map<string, string> | Set<string> }} [options]
 * @returns {{ deadFiles: string[], checkedCount: number, allowlistedCount: number }}
 */
export function findDeadUiModules(rootDir, options = {}) {
  const allowlist = options.allowlist ?? ALLOWLIST;
  const resolvedRoot = resolve(rootDir);

  const srcFiles = walkSourceFiles(join(resolvedRoot, 'src'));
  const scriptFiles = walkSourceFiles(join(resolvedRoot, 'scripts'));
  const e2eFiles = walkSourceFiles(join(resolvedRoot, 'e2e-verification'));
  const serverEntry = normalize(join(resolvedRoot, 'server.ts'));

  const allFiles = [
    ...srcFiles,
    ...scriptFiles,
    ...e2eFiles,
    ...(existsSync(serverEntry) ? [serverEntry] : []),
  ];

  const fileContents = new Map();
  const adjacency = new Map();

  for (const filePath of allFiles) {
    const content = readFileSync(filePath, 'utf8');
    fileContents.set(filePath, content);
    const deps = new Set();
    for (const spec of extractSpecifiers(content)) {
      const target = resolveImportSpecifier(resolvedRoot, filePath, spec);
      if (target) deps.add(target);
    }
    adjacency.set(filePath, deps);
  }

  // Entry points: src/main.tsx, server.ts, all tests, all scripts, all e2e specs.
  const entryPoints = new Set();
  const mainEntry = normalize(join(resolvedRoot, 'src', 'main.tsx'));
  if (existsSync(mainEntry)) entryPoints.add(mainEntry);
  if (existsSync(serverEntry)) entryPoints.add(serverEntry);

  for (const filePath of scriptFiles) {
    const rel = toPosix(relative(resolvedRoot, filePath));
    if (!SELF_RELATIVE_PATHS.has(rel)) entryPoints.add(filePath);
  }
  for (const filePath of e2eFiles) entryPoints.add(filePath);
  for (const filePath of srcFiles) {
    const rel = toPosix(relative(resolvedRoot, filePath));
    if (isTestFile(rel)) entryPoints.add(filePath);
  }

  // Target UI modules under src/components/ and src/pages/.
  const uiFiles = srcFiles.filter((filePath) => {
    const rel = toPosix(relative(resolvedRoot, filePath));
    if (!rel.startsWith('src/components/') && !rel.startsWith('src/pages/')) return false;
    if (isTestFile(rel)) return false;
    if (rel.endsWith('.d.ts')) return false;
    return UI_EXTENSIONS.has(extname(rel));
  });

  // Also treat UI files explicitly referenced by repo-relative path string inside
  // tests or scripts (such as fs.readFileSync static tests) as reachable roots.
  const testAndScriptEntries = [...entryPoints].filter((filePath) => {
    const rel = toPosix(relative(resolvedRoot, filePath));
    return rel !== 'src/main.tsx' && rel !== 'server.ts';
  });

  const visited = new Set(entryPoints);
  const queue = [...entryPoints];

  function traverse() {
    while (queue.length > 0) {
      const current = queue.shift();
      const deps = adjacency.get(current);
      if (!deps) continue;
      for (const dep of deps) {
        if (!visited.has(dep)) {
          visited.add(dep);
          queue.push(dep);
        }
      }
    }
  }

  traverse();

  for (const uiFile of uiFiles) {
    if (visited.has(uiFile)) continue;
    const rel = toPosix(relative(resolvedRoot, uiFile));
    const stem = rel.replace(/\.(tsx?|jsx?)$/, '');
    for (const caller of testAndScriptEntries) {
      const text = fileContents.get(caller) || '';
      if (text.includes(rel) || text.includes(stem)) {
        visited.add(uiFile);
        queue.push(uiFile);
        break;
      }
    }
  }

  traverse();

  const deadFiles = [];
  let allowlistedCount = 0;

  for (const uiFile of uiFiles) {
    if (visited.has(uiFile)) continue;
    const rel = toPosix(relative(resolvedRoot, uiFile));
    if (allowlist.has(rel)) {
      allowlistedCount += 1;
      continue;
    }
    deadFiles.push(rel);
  }

  deadFiles.sort();
  return { deadFiles, checkedCount: uiFiles.length, allowlistedCount };
}

function main() {
  const { deadFiles, checkedCount, allowlistedCount } = findDeadUiModules(process.cwd());

  if (deadFiles.length === 0) {
    console.log(
      `dead UI modules: none in ${checkedCount} UI files (${allowlistedCount} tracked @deprecated shim(s) allowlisted)`,
    );
    return;
  }

  console.error(`FAIL: ${deadFiles.length} unreachable UI module(s) under src/components/ or src/pages/:`);
  for (const file of deadFiles) {
    console.error(`  ${file}`);
  }
  console.error(
    '\nDelete orphaned UI files in the same pull request, or wire them into a live route/component/test.',
  );
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
