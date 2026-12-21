/**
 * ============================================================
 * FILE: scripts/qa/verify-user-facing-governance-leaks.mjs
 * PURPOSE:
 *   Guardrail that fails when an internal governance marker (AGENTS.md,
 *   GEMINI.md, CLAUDE.md, Spec/handbook section pointers, and their ASCII
 *   folded forms) appears in text that can reach an end user: rendered JSX,
 *   product string literals, generated report/PDF text, or error/reason
 *   messages returned to clients. It exists because 19 such sites shipped in
 *   the built bundle — `AGENTS.md §5` was visible in the valuation panel, in
 *   client-facing deal-memo and cadastre PDFs, and inside Null-Island error
 *   strings — while governance prose legitimately uses `§` as its own
 *   addressing system (2,400+ refs). This is a containment boundary, not a
 *   `§` ban, and it deliberately does NOT relax the AGENTS.md §10 duty to
 *   cite file:line in evidence.
 *
 * RESPONSIBILITIES:
 *   - Classify literal vs comment text with the TypeScript AST (never line regex)
 *   - Apply the statutory-citation allowlist with a written reason per entry
 *   - Support --staged / --worktree / --dir / --range over the same rules
 *   - Exit 0 PASS / 1 FAIL / 2 BLOCKED / 3 SKIPPED / 4 NOT_APPLICABLE
 *
 * ARCHITECTURE ROLE:
 *   Pre-commit stage 3 (.githooks/pre-commit) + CI jobs.validate step.
 *   Companion to security-gate.sh (secrets) and verify-documented-scripts.mjs
 *   (phantom scripts); neither covers product-surface text.
 *
 * KEY ELEMENTS:
 *   - TRIGGERS: T1 governance filename, T2 spec pointer, T3 bare section marker
 *   - STATUTORY_ALLOWLIST: SA legal citations rendered on purpose
 *   - EXCLUDE: markdown + nested AGENTS.md — the mandated home for `§`
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:child_process, node:url
 *   - typescript (production dependency; AST classification is mandatory)
 *   - git (file enumeration and staged/indexed blob reads)
 *
 * DATA FLOW:
 *   Input:  product-path source files (indexed blob in --staged mode)
 *   Output: per-leak `LEAK <trigger> <file>:<line> "<text>"` lines + verdict
 *
 * CHANGE NOTES:
 *   - A node fails even if it is only PARTLY allowlisted: allowlisting a
 *     statute can never mask `AGENTS.md §34` in the same literal.
 *   - In --staged mode the whole indexed blob is parsed, then hits are
 *     intersected with diff-added line numbers, because a diff hunk is not a
 *     parseable unit.
 *   - Multi-line JSX text reports the line of the MATCH, not the node start.
 *   - The TypeScript import is deferred until a scannable product path exists,
 *     so a docs-only staged commit exits NOT_APPLICABLE instead of BLOCKED.
 *     A real source commit with an unresolvable `typescript` still exits BLOCKED.
 *
 * AI AGENT NOTES:
 *   - Never widen STATUTORY_ALLOWLIST or EXCLUDE to get a green run; add the
 *     mechanism wording to the product copy instead (AGENTS.md §18.10).
 *   - Parse failure exits 2 BLOCKED, never a silent regex downgrade — a tool
 *     failure is not a clean result.
 *   - Comment/header/doc occurrences are out of scope BY DESIGN; do not
 *     "fix" them by deleting governance citations from evidence.
 * ============================================================
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const EXIT = { PASS: 0, FAIL: 1, BLOCKED: 2, SKIPPED: 3, NOT_APPLICABLE: 4 };

/**
 * The ONLY roots that can reach an end user. Scanning the whole repo is wrong
 * twice over: governance prose legitimately contains `§`, and stale build
 * artifacts (stale `.qa` bundles, `dist/`) replay already-fixed strings.
 * Each entry names what it ships.
 */
const SCAN_ROOTS = [
  'src', // React app: JSX, copy, PDF/report generators, client errors
  'server.ts', // Express API: client-facing error + generated PDF text
  'functions/src', // Cloud Functions: responses returned to clients
  'bin', // capewise-mcp CLI output
  'index.html', // first-paint document shell
];

/** Directory names that are always artifacts or tooling state, at any depth. */
const ARTIFACT_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.qa',
  '.playwright-mcp',
  'artifacts',
  'qa_artifacts',
  'coverage',
  '.next',
  '.turbo',
  'build',
  'out',
]);

/** Paths that are governance prose or generated output. `§` is correct here. */
const EXCLUDE_PREFIXES = [
  'docs/', // canonical prose — AGENTS.md §19 owns it
  '.claude/', // path-scoped adapters (compressed mirrors of §)
  '.github/', // instruction adapters + CI YAML
  '.agents/', // working config root
  '.ai-memory/', // gitignored session memory
  'scripts/', // developer-facing tooling, never rendered to users
  'e2e-verification/', // test specs, developer-facing
  'functions/lib/', // compiled Cloud Functions output — never hand-edited
];

/** Basename rules: the nested AGENTS.md files live UNDER product paths. */
function isExcludedPath(rel) {
  if (rel.endsWith('.md')) return true; // governance prose at any depth
  if (basename(rel) === 'AGENTS.md') return true; // src/agent-core/AGENTS.md etc.
  if (/\.(test|spec|stories)\.[cm]?[jt]sx?$/.test(rel)) return true; // never rendered to users
  if (rel.split(sep).some((d) => ARTIFACT_DIRS.has(d))) return true; // build/tool output
  return EXCLUDE_PREFIXES.some((p) => rel.startsWith(p));
}

/** True when a repo-relative path is inside a user-reachable root. */
function inScanRoots(rel) {
  return SCAN_ROOTS.some((root) => rel === root || rel.startsWith(`${root}/`));
}

/** Only these extensions can carry user-reachable text. */
const SCANNABLE = {
  '.ts': 'ts',
  '.tsx': 'ts',
  '.js': 'ts',
  '.cjs': 'ts',
  '.mjs': 'ts',
  '.jsx': 'ts',
  '.sql': 'sql',
  '.html': 'html',
};

/**
 * Triggers evaluated against literal text only (comments are absent by
 * construction — the AST never yields them).
 */
const TRIGGERS = [
  {
    id: 'T1',
    name: 'governance filename',
    re: /\b(?:AGENTS|GEMINI|CLAUDE)\.md\b|\b(?:copilot-instructions|cursorrules|windsurfrules)(?:\.md)?\b/i,
    hint: 'name the mechanism instead of the internal file (AGENTS.md §18.10)',
  },
  {
    id: 'T2',
    name: 'spec/handbook pointer',
    re: /\b(?:spec|specs|specification|handbook|operating contract|AGENTS|GEMINI|CLAUDE)\s*(?:§|sec\.?|section|rule|s\.?)\s*\d+[a-z]?/i,
    hint: 'internal spec addressing must not reach product copy',
  },
  {
    id: 'T3',
    name: 'bare section marker',
    re: /§\s*\d+|\bSec\.?\s*\d+|\bRule\s+\d+|(?<=[\s([(])S\d{1,3}(?=[\s).,:;!?]|$)/,
    hint: 'a section pointer with no statute attached — verify it resolves',
  },
];

/**
 * South African statutory citations that are correct legal style and render
 * to users on purpose. Stripped from the text BEFORE the T3 pass only, so a
 * statute can never mask a governance reference in the same literal.
 * Each entry carries its reason; never add one to get a green run.
 */
const STATUTORY_ALLOWLIST = [
  {
    re: /§\s*13quad(?:\(\d+\))?/gi,
    reason:
      'Income Tax Act 58/1962 s 13quad — UDC land-cost exclusion, rendered in the UDT simulator',
  },
  {
    re: /\bNHRA\s*§\s*\d+/gi,
    reason: 'National Heritage Resources Act 25/1999 s 34 — heritage permit notice',
  },
  {
    re: /\bMPBL\s*§\s*\d+/gi,
    reason:
      'City of Cape Town Municipal Planning By-law 2015 clauses (35 primary rights, 162 height controls)',
  },
  {
    re: /\bMPRA\s*§\s*\d+/gi,
    reason: 'Municipal Property Rates Act 6/2005 s 49 — valuation objection right',
  },
  { re: /\bSRA\s*§\s*\d+/gi, reason: 'Survey Act 80/1997 — general plan register citation' },
  {
    re: /\bNEMA\s*§\s*\d+/gi,
    reason: 'National Environmental Management Act — listed-activity citation',
  },
];

let ts;

// ---------------------------------------------------------------- CLI

function parseArgs(argv) {
  const out = { mode: 'staged', target: '.', strict: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--staged') out.mode = 'staged';
    else if (a === '--worktree') out.mode = 'worktree';
    else if (a === '--dir') {
      out.mode = 'dir';
      out.target = argv[i + 1] ?? '.';
      i += 1;
    } else if (a === '--range') {
      out.mode = 'range';
      out.target = argv[i + 1] ?? '';
      i += 1;
    } else if (a === '--strict') out.strict = true;
    else if (a === '--help' || a === '-h') {
      usage();
      process.exit(EXIT.PASS);
    } else if (a.startsWith('--')) {
      console.log(`BLOCKED - unknown flag ${a}`);
      usage();
      process.exit(EXIT.BLOCKED);
    }
  }
  return out;
}

function usage() {
  console.log(
    'usage: node scripts/qa/verify-user-facing-governance-leaks.mjs [--staged | --worktree | --dir PATH | --range A..B] [--strict]'
  );
  console.log('  exit 0 PASS / 1 FAIL / 2 BLOCKED / 3 SKIPPED / 4 NOT_APPLICABLE');
}

// ---------------------------------------------------------------- git helpers

function git(args, optional = false) {
  try {
    return execFileSync('git', args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (e) {
    if (optional) return '';
    throw new Error(`git ${args.join(' ')} failed: ${e.stderr?.toString().trim() || e.message}`);
  }
}

function nulList(s) {
  return s.split('\0').filter(Boolean);
}

/** Read a file's content from the index (--staged), a rev (--range), or disk. */
function readSource(rel, opts) {
  if (opts.mode === 'staged') {
    try {
      return git(['show', `:${rel}`], true) || null;
    } catch {
      return null;
    }
  }
  if (opts.mode === 'range') {
    const rev = opts.target.split('..')[1] ?? 'HEAD';
    try {
      return git(['show', `${rev}:${rel}`], true) || null;
    } catch {
      return null;
    }
  }
  const abs = resolve(REPO_ROOT, rel);
  if (!existsSync(abs)) return null;
  try {
    return readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Line numbers ADDED by the staged/index diff (or the rev range) for one path.
 * Returns null meaning "do not filter". Uses -U0 so context lines never count.
 */
function addedLinesFor(rel, opts) {
  const diffArgs =
    opts.mode === 'staged'
      ? ['diff', '--cached', '-U0', '--unified=0', '--', rel]
      : opts.mode === 'range'
        ? ['diff', '-U0', '--unified=0', `${opts.target}`, '--', rel]
        : null;
  if (!diffArgs) return null;
  const text = git(diffArgs, true);
  if (!text) return new Set();
  const lines = new Set();
  let cur = 0;
  for (const line of text.split('\n')) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) {
      cur = Number(h[1]);
      continue;
    }
    if (cur === 0) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) lines.add(cur);
    if (!line.startsWith('-')) cur += 1;
  }
  return lines;
}

// ---------------------------------------------------------------- file sets

function trackedFiles(opts) {
  if (opts.mode === 'staged') {
    const staged = nulList(git(['diff', '--cached', '--name-only', '-z'], true));
    return staged;
  }
  if (opts.mode === 'range') {
    return nulList(git(['diff', '--name-only', '-z', opts.target], true));
  }
  return nulList(git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']));
}

function walkDir(absRoot, relRoot, acc) {
  for (const entry of readdirSync(absRoot)) {
    const abs = join(absRoot, entry);
    const rel = relRoot ? `${relRoot}/${entry}` : entry;
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (ARTIFACT_DIRS.has(entry)) continue;
      walkDir(abs, rel, acc);
    } else {
      acc.push(rel);
    }
  }
  return acc;
}

/**
 * File set for --dir mode. `.` means every user-reachable root; an explicit
 * path narrows within them (and is still filtered by the excludes).
 */
function dirFiles(target) {
  const roots = target === '.' || target === '' ? SCAN_ROOTS : [target.replace(/\/+$/, '')];
  const acc = [];
  for (const root of roots) {
    const abs = resolve(REPO_ROOT, root);
    if (!existsSync(abs)) continue;
    if (statSync(abs).isFile()) {
      acc.push(root);
      continue;
    }
    walkDir(abs, root, acc);
  }
  return acc;
}

// ---------------------------------------------------------------- classification

/**
 * Collect literal text with file line numbers from a TS/JS/TSX source.
 * Comments, JSDoc and the mandated `FILE:` header blocks are never yielded,
 * which is precisely why this uses the AST instead of a line regex.
 */
function literalsFromTs(rel, content) {
  const out = [];
  const sourceFile = ts.createSourceFile(
    rel,
    content,
    ts.ScriptTarget.Latest,
    true,
    rel.endsWith('.tsx') || rel.endsWith('.jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );

  const lineOf = (offset) => sourceFile.getLineAndCharacterOfPosition(offset).line + 1;
  const push = (text, startOffset) => {
    if (!text) return;
    out.push({ text, startLine: lineOf(startOffset) });
  };

  const visit = (node) => {
    const k = node.kind;
    if (k === ts.SyntaxKind.JsxText) {
      // JsxText content begins immediately after the previous token.
      if (node.getText().trim()) push(node.getText(), node.pos + 1);
      return;
    }
    if (k === ts.SyntaxKind.StringLiteral || k === ts.SyntaxKind.NoSubstitutionTemplateLiteral) {
      push(node.text, node.getStart(sourceFile));
      return;
    }
    if (k === ts.SyntaxKind.TemplateExpression) {
      push(node.head.text, node.head.getStart(sourceFile));
      for (const span of node.templateSpans) {
        push(span.literal.text, span.literal.getStart(sourceFile));
        visit(span.expression);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return out;
}

/** SQL: drop `--` and block comments, then take single-quoted strings. */
function literalsFromSql(_rel, content) {
  const stripped = content.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const regex = /'((?:[^']|'')*)'/g;
  let m;
  while ((m = regex.exec(stripped)) !== null) {
    const line = stripped.slice(0, m.index).split('\n').length;
    out.push({ text: m[1], startLine: line });
  }
  return out;
}

/** HTML: drop comments, take text between tags. */
function literalsFromHtml(_rel, content) {
  const stripped = content.replace(/<!--[\s\S]*?-->/g, '');
  const out = [];
  const regex = />([^<>]+)</g;
  let m;
  while ((m = regex.exec(stripped)) !== null) {
    if (!m[1].trim()) continue;
    out.push({ text: m[1], startLine: stripped.slice(0, m.index).split('\n').length });
  }
  return out;
}

// ---------------------------------------------------------------- evaluation

/** Replace allowlisted statutory citations with padding so offsets survive. */
function maskStatutory(text) {
  let masked = text;
  for (const { re } of STATUTORY_ALLOWLIST) {
    masked = masked.replace(re, (s) => ' '.repeat(s.length));
  }
  return masked;
}

/**
 * Evaluate one literal. Returns the findings for that node.
 * T1/T2 run on the original text; T3 runs on the statutory-masked text, so a
 * statute can never mask a governance reference sitting in the same literal.
 */
function evaluate(text) {
  const findings = [];
  const masked = maskStatutory(text);
  for (const t of TRIGGERS) {
    const hay = t.id === 'T3' ? masked : text;
    const globalRe = new RegExp(
      t.re.source,
      t.re.flags.includes('g') ? t.re.flags : `${t.re.flags}g`
    );
    for (const m of hay.matchAll(globalRe)) {
      const contextLines = text.slice(0, m.index).split('\n').length - 1;
      findings.push({
        trigger: t.id,
        name: t.name,
        match: m[0],
        offsetLines: contextLines,
        hint: t.hint,
      });
    }
  }
  return findings;
}

function snippet(text) {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > 96 ? `${one.slice(0, 93)}...` : one;
}

// ---------------------------------------------------------------- main

const opts = parseArgs(process.argv.slice(2));
const rawPaths = opts.mode === 'dir' ? dirFiles(opts.target) : trackedFiles(opts);
// Non-dir modes still route through the same roots so a staged docs/ edit is
// never mistaken for product surface.
const paths = opts.mode === 'dir' ? rawPaths : rawPaths.filter(inScanRoots);

if (opts.mode === 'range' && !opts.target.includes('..')) {
  console.log('BLOCKED - --range expects REVS like `base..head`.');
  process.exit(EXIT.BLOCKED);
}

// Defer the TypeScript import until we know a scannable product path exists.
// A docs-only commit has nothing to certify; requiring `typescript` first made
// the pre-commit hook report BLOCKED for a scope it never needed to parse.
const hasScannable = paths.some((rel) => {
  if (isExcludedPath(rel)) return false;
  return Boolean(SCANNABLE[rel.slice(rel.lastIndexOf('.'))]);
});

if (!hasScannable) {
  console.log(`Governance-leak gate — mode=${opts.mode}`);
  console.log(`  candidate paths: ${paths.length}   source files scanned: 0`);
  console.log('\nSKIPPED - no scannable product source in scope for this mode.');
  process.exit(opts.mode === 'staged' && paths.length === 0 ? EXIT.NOT_APPLICABLE : EXIT.SKIPPED);
}

try {
  ts = (await import('typescript')).default;
} catch {
  console.log(
    'BLOCKED - the `typescript` module is not resolvable; AST classification is mandatory.'
  );
  console.log('Run `npm ci`. This scanner refuses to degrade to line regexes (AGENTS.md §18.6).');
  process.exit(EXIT.BLOCKED);
}

const findings = [];
const blocked = [];
let scanned = 0;
let considered = 0;

for (const rel of paths) {
  considered += 1;
  if (isExcludedPath(rel)) continue;
  const kind = SCANNABLE[rel.slice(rel.lastIndexOf('.'))];
  if (!kind) continue;

  const content = readSource(rel, opts);
  if (content === null) continue; // deleted in worktree/index

  let literals;
  try {
    literals =
      kind === 'ts'
        ? literalsFromTs(rel, content)
        : kind === 'sql'
          ? literalsFromSql(rel, content)
          : literalsFromHtml(rel, content);
  } catch (e) {
    blocked.push(`${rel}: ${e.message}`);
    continue;
  }
  scanned += 1;

  const added = addedLinesFor(rel, opts);
  for (const lit of literals) {
    for (const f of evaluate(lit.text)) {
      const line = lit.startLine + f.offsetLines;
      if (added && !added.has(line)) continue; // --staged/--range ratchet: new lines only
      findings.push({ ...f, file: rel, line, text: snippet(lit.text) });
    }
  }
}

console.log(`Governance-leak gate — mode=${opts.mode}`);
console.log(`  candidate paths: ${considered}   source files scanned: ${scanned}`);

if (blocked.length > 0) {
  console.log(`\nBLOCKED - ${blocked.length} file(s) could not be parsed; no verdict is possible:`);
  for (const b of blocked) console.log(`  ${b}`);
  process.exit(EXIT.BLOCKED);
}

if (scanned === 0) {
  console.log('\nSKIPPED - no scannable product source in scope for this mode.');
  process.exit(opts.mode === 'staged' && paths.length === 0 ? EXIT.NOT_APPLICABLE : EXIT.SKIPPED);
}

if (findings.length === 0) {
  console.log('\nPASS - no internal governance marker in user-reachable text.');
  process.exit(EXIT.PASS);
}

const uniq = new Map();
for (const f of findings) {
  const key = `${f.file}:${f.line}`;
  const prev = uniq.get(key);
  if (prev) {
    if (!prev.triggers.includes(f.trigger)) prev.triggers.push(f.trigger);
    continue;
  }
  uniq.set(key, { ...f, triggers: [f.trigger] });
}

console.log(
  `\nFAIL - ${uniq.size} user-reachable line(s) carry an internal governance marker (AGENTS.md §18.10):\n`
);
for (const f of [...uniq.values()].sort(
  (a, b) => a.file.localeCompare(b.file) || a.line - b.line
)) {
  console.log(`  LEAK ${f.triggers.join('/')} ${f.file}:${f.line} "${f.text}"`);
  console.log(`        -> ${f.hint}`);
}
console.log(
  '\nFix by naming the mechanism the copy already describes (statute, dataset, valuation band),' +
    '\nnot the repository file that mandates it. Do NOT delete the citation from comments,' +
    '\nFILE: headers or docs — evidence citation is required by AGENTS.md §10.'
);
process.exit(EXIT.FAIL);
