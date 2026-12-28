/**
 * ============================================================
 * FILE: scripts/qa/verify-popia-ai-scrubbing.mjs
 * PURPOSE:
 *   Static CI enforcement gate verifying that every source file across
 *   src/, server.ts, and functions/src/ invoking Gemini generateContent or
 *   generateContentStream also invokes a verified POPIA scrubber, and that
 *   Cloud Functions gisAgent never interpolates safeUserId into prompts.
 *
 * RESPONSIBILITIES:
 *   - Recursively collect source files in src/, server.ts, and functions/src/
 *     (excluding unit/integration test files)
 *   - Strip JS/TS comments to avoid false positives from prose documentation
 *   - Detect every generateContent(...) and generateContentStream(...) call
 *   - Assert each calling file invokes a verified POPIA scrubber
 *     (scrubPopiaText, scrubObject, scrubPopiaObject, or scrubParcelData)
 *   - Assert functions/src/gisAgent.ts does not interpolate safeUserId into
 *     outbound Gemini prompts
 *   - Emit deterministic PASS/FAIL output and exit 0 (clean) or 1 (violation)
 *
 * ARCHITECTURE ROLE:
 *   Invoked by scripts/quality/compliance-check.sh and package.json
 *   (`qa:popia-ai` and `gates`). Tested by
 *   scripts/qa/verify-popia-ai-scrubbing.test.mjs with synthetic fixtures.
 *
 * KEY ELEMENTS:
 *   - stripComments()
 *   - inspectSourceForPopiaScrubbing()
 *   - verifyPopiaAiScrubbing()
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url (Node built-ins only)
 *
 * DATA FLOW:
 *   Input:  Repository root directory (defaults to repo root)
 *   Output: Structured verification report; exit 0 on pass, exit 1 on failure
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created static POPIA AI scrubbing enforcement gate covering
 *     src/, server.ts, and functions/src/.
 * ============================================================
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const DEFAULT_REPO_ROOT = resolve(dirname(__filename), '..', '..');

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);
const IGNORED_DIRS = new Set(['node_modules', 'dist', '.git', '__tests__', 'coverage']);
const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;

// Matches outbound Gemini SDK calls like ai.models.generateContent(,
// model.generateContent(, model.generateContentStream(, deps.generateContent(.
const GEMINI_CALL_RE = /\.\s*generateContent(?:Stream)?\s*\(/g;

// Verified POPIA scrubber invocations accepted by this gate.
const VERIFIED_SCRUBBER_RE = /\b(?:scrubPopiaText|scrubObject|scrubPopiaObject|scrubParcelData)\s*\(/;

// Guard against re-introducing user IDs into the Cloud Function Gemini prompt.
const UNSAFE_GIS_AGENT_USER_ID_RE = /\$\{\s*safeUserId\s*\}/;

/**
 * Remove single-line and multi-line comments while preserving newlines so
 * line numbers remain accurate and comments cannot trigger false positives.
 */
export function stripComments(source) {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inSingle || inDouble || inTemplate) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (inSingle && ch === "'") {
        inSingle = false;
      } else if (inDouble && ch === '"') {
        inDouble = false;
      } else if (inTemplate && ch === '`') {
        inTemplate = false;
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;

    out += ch;
    i += 1;
  }

  return out;
}

function collectFiles(targetPath, files) {
  if (!existsSync(targetPath)) return;
  const stats = statSync(targetPath);
  if (stats.isFile()) {
    if (SOURCE_EXTENSIONS.has(extname(targetPath)) && !TEST_FILE_RE.test(targetPath)) {
      files.push(targetPath);
    }
    return;
  }
  if (!stats.isDirectory()) return;

  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      collectFiles(resolve(targetPath, entry.name), files);
    } else if (entry.isFile()) {
      const fullPath = resolve(targetPath, entry.name);
      if (SOURCE_EXTENSIONS.has(extname(entry.name)) && !TEST_FILE_RE.test(entry.name)) {
        files.push(fullPath);
      }
    }
  }
}

/**
 * Inspect a single source file's contents for Gemini calls and verified POPIA scrubbers.
 */
export function inspectSourceForPopiaScrubbing(relPath, source) {
  const code = stripComments(source);
  const callMatches = [...code.matchAll(GEMINI_CALL_RE)];
  if (callMatches.length === 0) {
    return {
      file: relPath,
      callCount: 0,
      hasVerifiedScrubber: false,
      violations: [],
    };
  }

  const hasVerifiedScrubber = VERIFIED_SCRUBBER_RE.test(code);
  const violations = [];

  if (!hasVerifiedScrubber) {
    violations.push(
      `${relPath}: invokes generateContent/generateContentStream (${callMatches.length} call site(s)) without calling a verified POPIA scrubber (scrubPopiaText, scrubObject, scrubPopiaObject, or scrubParcelData)`
    );
  }

  if (relPath.replace(/\\/g, '/').endsWith('functions/src/gisAgent.ts') && UNSAFE_GIS_AGENT_USER_ID_RE.test(code)) {
    violations.push(
      `${relPath}: interpolates safeUserId into a template string — never transmit user IDs to Gemini`
    );
  }

  return {
    file: relPath,
    callCount: callMatches.length,
    hasVerifiedScrubber,
    violations,
  };
}

/**
 * Scan src/, server.ts, and functions/src/ under repoRoot and return
 * structured results for CLI and unit-test consumers.
 */
export function verifyPopiaAiScrubbing(repoRoot = DEFAULT_REPO_ROOT) {
  const roots = [
    resolve(repoRoot, 'src'),
    resolve(repoRoot, 'server.ts'),
    resolve(repoRoot, 'functions', 'src'),
  ];

  const files = [];
  for (const root of roots) {
    collectFiles(root, files);
  }
  files.sort();

  const checkedCallSites = [];
  const violations = [];

  for (const fullPath of files) {
    const relPath = relative(repoRoot, fullPath).replace(/\\/g, '/');
    const source = readFileSync(fullPath, 'utf8');
    const result = inspectSourceForPopiaScrubbing(relPath, source);
    if (result.callCount > 0) {
      checkedCallSites.push(result);
      violations.push(...result.violations);
    }
  }

  return {
    ok: violations.length === 0,
    scannedFiles: files.length,
    checkedCallSites,
    violations,
  };
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  const dirIdx = process.argv.indexOf('--dir');
  const targetRoot =
    dirIdx !== -1 && process.argv[dirIdx + 1]
      ? resolve(process.argv[dirIdx + 1])
      : DEFAULT_REPO_ROOT;

  const report = verifyPopiaAiScrubbing(targetRoot);
  if (report.ok) {
    console.log(
      `PASS: All ${report.checkedCallSites.length} AI call-site file(s) across src/, server.ts, and functions/src/ invoke a verified POPIA scrubber (${report.scannedFiles} files scanned).`
    );
    for (const site of report.checkedCallSites) {
      console.log(`  - ${site.file} (${site.callCount} call(s))`);
    }
    process.exit(0);
  } else {
    console.error('FAIL: Unscrubbed AI call site(s) detected:');
    for (const violation of report.violations) {
      console.error(`  - ${violation}`);
    }
    process.exit(1);
  }
}
