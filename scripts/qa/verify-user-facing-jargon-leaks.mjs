/**
 * ============================================================
 * FILE: scripts/qa/verify-user-facing-jargon-leaks.mjs
 * PURPOSE:
 *   TypeScript AST-based guardrail that fails when internal engineering jargon
 *   (backend vendor names like Firebase/Firestore, raw role enums like
 *   standard_user/tenant_admin/super_admin, internal database keys like
 *   tenantId, wire specs like BOM UTF-8/RFC4180, or sci-fi auth labels)
 *   escapes into user-facing JSX text, UI attributes, toast notifications,
 *   or copy literals in `src/`.
 *
 * RESPONSIBILITIES:
 *   - Parse TS/TSX/JS/JSX files with the TypeScript AST (never raw line regex)
 *   - Inspect ONLY user-facing literal strings and JSX text so code identifiers,
 *     comments, imports, type definitions, comparisons, console logs, and test
 *     files never trigger false positives
 *   - Apply explicit, documented allowlist entries for legal subprocessor
 *     disclosures, SuperAdmin diagnostics, and collapsible GIS/technical specs
 *   - Support --staged / --worktree / --dir / --range modes
 *   - Exit 0 PASS / 1 FAIL / 2 BLOCKED / 3 SKIPPED / 4 NOT_APPLICABLE
 *
 * ARCHITECTURE ROLE:
 *   Companion to scripts/qa/verify-user-facing-governance-leaks.mjs; wired into
 *   `npm run jargon:gate` and `npm run gates`.
 *
 * KEY ELEMENTS:
 *   - TRIGGERS: J1 backend vendor, J2 raw role enum, J3 database key,
 *     J4 sci-fi auth label, J5 wire/DB implementation jargon, J6 resilience/mock
 *     jargon, J7 protocol/payment acronym, J8 raw permission/billing jargon,
 *     J9 internal tenant wording
 *   - TECHNICAL_ALLOWLIST: explicit documented exemptions for legal disclosures,
 *     SuperAdmin diagnostics, and specialist collapsible technical disclosures
 *   - scanSourceText: exported AST scanner for unit tests and CLI execution
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:child_process, node:url
 *   - typescript (AST classification is mandatory)
 *   - git (for --staged, --worktree, --range file enumeration)
 *
 * DATA FLOW:
 *   Input:  `src/` source files (or targeted --dir/--staged/--range paths)
 *   Output: per-leak `JARGON <trigger> <file>:<line> "<text>"` lines + verdict
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created modeled on verify-user-facing-governance-leaks.mjs.
 *
 * AI AGENT NOTES:
 *   - Never widen TECHNICAL_ALLOWLIST to mask new product copy leaks; use
 *     src/utils/displayCopy.ts helpers instead.
 * ============================================================
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, basename, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const EXIT = { PASS: 0, FAIL: 1, BLOCKED: 2, SKIPPED: 3, NOT_APPLICABLE: 4 };

const SCAN_ROOTS = ['src'];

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
  '__tests__',
]);

const SCANNABLE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

/**
 * Triggers evaluated strictly against user-facing literal text and JSX text.
 */
export const TRIGGERS = [
  {
    id: 'J1',
    name: 'backend vendor name',
    re: /\b(?:Firebase|Firestore)\b/g,
    hint: 'use plain product language ("cloud sync", "your account", "server-side workspace isolation") instead of internal database/auth vendors',
  },
  {
    id: 'J2',
    name: 'raw role enum',
    re: /\b(?:standard_user|tenant_admin|super_admin)\b/g,
    hint: 'format user roles with formatRoleLabel() from src/utils/displayCopy.ts',
  },
  {
    id: 'J3',
    name: 'internal database key',
    re: /\btenantId\b/g,
    hint: 'use formatWorkspaceLabel() for primary UI and place exact Workspace IDs inside a collapsible disclosure',
  },
  {
    id: 'J4',
    name: 'sci-fi auth phrase',
    re: /\b(?:Security Key|Email Designation|Encrypted Relay|Identity Sync|Create Credentials)\b/gi,
    hint: 'use standard plain-language auth copy from AUTH_COPY in src/utils/displayCopy.ts',
  },
  {
    id: 'J5',
    name: 'wire/DB implementation jargon',
    re: /\b(?:Row-Level Isolation\s*\(RLS\)|BOM UTF-8|RFC4180|Null[\s-]Island)\b/gi,
    hint: 'use plain-language copy by default and place specialist wire/GIS specs inside a collapsible <details> disclosure',
  },
  {
    id: 'J6',
    name: 'internal resilience/mock jargon',
    re: /\b(?:fail-closed|Stale mocks)\b/gi,
    hint: 'use plain-language availability or status copy instead of internal engineering terms',
  },
  {
    id: 'J7',
    name: 'GIS/payment protocol acronym',
    re: /\b(?:FeatureServer|ITN)\b/g,
    hint: 'use plain product wording ("municipal property register", "payment confirmation") instead of protocol acronyms',
  },
  {
    id: 'J8',
    name: 'raw permission/billing jargon',
    re: /\b(?:manage_billing|billing ledger)\b/gi,
    hint: 'use plain billing copy from BILLING_COPY in src/utils/displayCopy.ts',
  },
  {
    id: 'J9',
    name: 'internal tenant wording',
    re: /\b(?:tenant layer|your tenant)\b/gi,
    hint: 'use workspace wording ("workspace layer", "your workspace") from src/utils/displayCopy.ts',
  },
];

/**
 * Explicit, documented allowlist entries for places where technical vendors,
 * legal subprocessors, SuperAdmin diagnostics, or collapsible GIS/wire specs
 * are intentionally shown to specialists or required by law.
 *
 * Each entry must document:
 *   - path: exact repo-relative path (or pathPrefix)
 *   - triggers: array of trigger IDs allowed in that scope
 *   - insideDetailsOnly: optional boolean — when true, only matches nested inside
 *     a JSX <details> element are exempted (default copy outside <details> still fails!)
 *   - reason: written justification
 */
export const TECHNICAL_ALLOWLIST = [
  {
    path: 'src/pages/PrivacyPage.tsx',
    triggers: ['J1'],
    reason: 'POPIA statutory subprocessor disclosure listing Firebase Authentication and Cloud Firestore.',
  },
  {
    path: 'src/pages/PaiaPage.tsx',
    triggers: ['J1'],
    reason: 'PAIA legal manual naming Firebase as account/tenant infrastructure subprocessor.',
  },
  {
    path: 'src/pages/SupportPage.tsx',
    triggers: ['J1'],
    reason: 'Account deletion help disclosure referencing the user Firebase Auth profile.',
  },
  {
    path: 'src/pages/app/SuperAdminUsersPage.tsx',
    triggers: ['J1'],
    reason: 'SuperAdmin-only reconciliation screen comparing Firebase Auth, SQL, and Firestore roles.',
  },
  {
    path: 'src/pages/app/SuperAdminRolesPage.tsx',
    triggers: ['J1'],
    reason: 'SuperAdmin-only custom claims inspection screen.',
  },
  {
    path: 'src/pages/app/SuperAdminDashboard.tsx',
    triggers: ['J1'],
    reason: 'SuperAdmin-only platform health and Firestore security status overview.',
  },
  {
    path: 'src/pages/app/FeatureVerificationPage.tsx',
    triggers: ['J1'],
    reason: 'Internal QA verification lab explicitly testing Firestore tenancy rules.',
  },
  {
    path: 'src/components/admin/UserAuthSqlMismatchPanel.tsx',
    triggers: ['J1'],
    reason: 'SuperAdmin diagnostic panel comparing Firebase Auth UIDs against SQL users and Firestore profiles.',
  },
  {
    path: 'src/components/admin/FirebaseAuthUsersTable.tsx',
    triggers: ['J1'],
    reason: 'SuperAdmin diagnostic table inspecting active Firebase Auth user contexts.',
  },
  {
    path: 'src/components/map/SpatialDiagnosticsOverlay.tsx',
    triggers: ['J1'],
    reason: 'Developer/admin spatial diagnostics overlay displaying live Firestore connection trace.',
  },
  {
    path: 'src/components/landing/ArchitectureEngineeringSection.tsx',
    triggers: ['J1', 'J5'],
    reason: 'Dedicated engineering architecture deep-dive section documenting datastore topology and coordinate guards.',
  },
  {
    path: 'src/components/ai/AiProviderBadge.tsx',
    triggers: ['J1'],
    reason: 'AI inference telemetry badge naming Firebase AI Logic runtime.',
  },
  {
    path: 'src/components/export/ExportChoiceDialog.tsx',
    triggers: ['J5'],
    insideDetailsOnly: true,
    reason: 'Collapsible <details> technical disclosure showing BOM UTF-8, RFC4180, and EPSG:4326 specs to GIS specialists.',
  },
  {
    path: 'src/pages/app/ImportPage.tsx',
    triggers: ['J5'],
    insideDetailsOnly: true,
    reason: 'Collapsible <details> coordinate disclosure showing EPSG:4326 and Null Island [0,0] validation specs to GIS specialists.',
  },
  {
    path: 'src/components/map/openData/CustomFeedTab.tsx',
    triggers: ['J5'],
    reason: 'GIS specialist custom GeoJSON/OGC feed validator explaining Null-Island [0,0] coordinate rejection.',
  },
  {
    path: 'src/components/map/PropertySpatialContextCard.tsx',
    triggers: ['J5'],
    reason: 'Spatial context error guard rejecting invalid Null-Island [0,0] coordinates.',
  },
  {
    path: 'src/components/map/SectionalUnitsLayer.tsx',
    triggers: ['J5'],
    reason: 'GIS layer validation guard rejecting invalid Null-Island [0,0] coordinates.',
  },
  {
    path: 'src/components/env/AirQualityPanel.tsx',
    triggers: ['J5'],
    reason: 'Environmental coordinate validation error rejecting Null-Island [0,0].',
  },
  {
    path: 'src/components/env/SolarPotentialPanel.tsx',
    triggers: ['J5'],
    reason: 'Solar coordinate validation error rejecting Null-Island [0,0].',
  },
];

/** User-facing JSX attribute names whose string values reach end users or screen readers. */
const USER_FACING_JSX_ATTRS = new Set([
  'title',
  'aria-label',
  'aria-description',
  'placeholder',
  'alt',
  'label',
  'description',
  'helperText',
  'subtitle',
  'eyebrow',
  'headline',
  'ctaText',
  'ctaNote',
  'tooltip',
  'statutoryNotices',
]);

/** Object property names commonly used in UI copy arrays/configs and toast payloads. */
const USER_FACING_PROP_NAMES = new Set([
  'title',
  'description',
  'subtitle',
  'headline',
  'features',
  'highlights',
  'keyFeatures',
  'technicalBasis',
  'label',
  'ctaText',
  'ctaNote',
  'message',
  'summary',
  'desc',
]);

/** Callee names for user-facing toast/banner/error feedback calls. */
const USER_FACING_CALLS = new Set([
  'toast',
  'setError',
  'setSuccess',
  'setErrorMsg',
  'setSuccessMsg',
  'setSyncMessage',
]);

/** Callee names that are internal/non-user-facing even when passed strings. */
const IGNORED_CALLS = new Set([
  'where',
  'collection',
  'doc',
  'orderBy',
  'includes',
  'indexOf',
  'startsWith',
  'endsWith',
  'getItem',
  'setItem',
  'removeItem',
  'getAttribute',
  'setAttribute',
  'querySelector',
  'querySelectorAll',
  'addEventListener',
  'removeEventListener',
  'fetch',
]);

export function isExcludedPath(rel) {
  const normalized = rel.replace(/\\/g, '/');
  if (normalized.endsWith('.md')) return true;
  if (basename(normalized) === 'AGENTS.md') return true;
  if (/\.(test|spec|stories)\.[cm]?[jt]sx?$/.test(normalized)) return true;
  if (normalized.split('/').some((d) => ARTIFACT_DIRS.has(d))) return true;
  return false;
}

function inScanRoots(rel) {
  const normalized = rel.replace(/\\/g, '/');
  return SCAN_ROOTS.some((root) => normalized === root || normalized.startsWith(`${root}/`));
}

function isConsoleCall(node, ts) {
  if (!ts.isCallExpression(node)) return false;
  const expr = node.expression;
  return (
    ts.isPropertyAccessExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === 'console'
  );
}

function getCallName(node, ts) {
  if (!ts.isCallExpression(node)) return null;
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  if (ts.isPropertyAccessExpression(node.expression)) return node.expression.name.text;
  return null;
}

function getJsxTagName(openingElement, ts) {
  if (!openingElement || !openingElement.tagName) return '';
  return ts.isIdentifier(openingElement.tagName) ? openingElement.tagName.text : '';
}

function isInsideDetailsElement(node, ts) {
  let cur = node.parent;
  while (cur) {
    if (ts.isJsxElement(cur) && getJsxTagName(cur.openingElement, ts) === 'details') {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

function isReadOnlyInputValueAttr(attrNode, ts) {
  if (!ts.isJsxAttribute(attrNode)) return false;
  const attrName = attrNode.name.getText();
  if (attrName !== 'value') return false;
  const opening = attrNode.parent?.parent;
  if (!opening || (!ts.isJsxOpeningElement(opening) && !ts.isJsxSelfClosingElement(opening))) {
    return false;
  }
  if (getJsxTagName(opening, ts) !== 'input') return false;
  return opening.attributes.properties.some(
    (p) => ts.isJsxAttribute(p) && p.name.getText() === 'readOnly',
  );
}

/**
 * Determine whether a string literal or template chunk sits in a user-facing AST context.
 */
function isUserFacingStringNode(node, ts) {
  let cur = node;
  let insideComparisonOrIgnored = false;

  while (cur && cur.parent) {
    const parent = cur.parent;

    // Never scan imports, exports, or TypeScript types.
    if (
      ts.isImportDeclaration(parent) ||
      ts.isExportDeclaration(parent) ||
      ts.isTypeNode(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isInterfaceDeclaration(parent)
    ) {
      return false;
    }

    // Never scan console.* arguments.
    if (isConsoleCall(parent, ts)) {
      return false;
    }

    // Never scan comparison operands (e.g. role === 'super_admin') or switch case labels.
    if (ts.isCaseClause(parent) && parent.expression === cur) {
      return false;
    }
    if (
      ts.isBinaryExpression(parent) &&
      (parent.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        parent.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        parent.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken ||
        parent.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken)
    ) {
      insideComparisonOrIgnored = true;
    }

    // Skip ignored internal helper calls (where('tenantId', ...), includes('super_admin'), etc.)
    if (ts.isCallExpression(parent)) {
      const name = getCallName(parent, ts);
      if (name && IGNORED_CALLS.has(name)) {
        return false;
      }
      if (name && USER_FACING_CALLS.has(name) && !insideComparisonOrIgnored) {
        return true;
      }
    }

    // JSX attribute (only user-facing attributes or readOnly <input value="...">)
    if (ts.isJsxAttribute(parent)) {
      const attrName = parent.name.getText();
      if (USER_FACING_JSX_ATTRS.has(attrName) || isReadOnlyInputValueAttr(parent, ts)) {
        return !insideComparisonOrIgnored;
      }
      return false;
    }

    // Direct JSX child expression: <span>{cond ? 'Foo' : 'Bar'}</span>
    if (ts.isJsxExpression(parent)) {
      if (ts.isJsxAttribute(parent.parent)) {
        cur = parent;
        continue;
      }
      // If the literal is only part of a condition expression (e.g. role === 'super_admin' ? ...),
      // insideComparisonOrIgnored is true and we reject it.
      if (insideComparisonOrIgnored) return false;
      return true;
    }

    // Object property used in UI copy configs / toast payloads (e.g. features: ['...'], description: '...')
    if (ts.isPropertyAssignment(parent) && parent.initializer === cur) {
      const propName = ts.isIdentifier(parent.name)
        ? parent.name.text
        : ts.isStringLiteral(parent.name)
          ? parent.name.text
          : '';
      if (USER_FACING_PROP_NAMES.has(propName) && !insideComparisonOrIgnored) {
        return true;
      }
      // Non-user-facing object keys (e.g. { id: 'super_admin', label: 'Platform Admins' })
      // should not inherit user-facing status from an enclosing JsxExpression.
      return false;
    }

    // Array element inside a user-facing property (e.g. features: ['...'])
    if (ts.isArrayLiteralExpression(parent)) {
      cur = parent;
      continue;
    }

    cur = parent;
  }

  return false;
}

function isAllowlisted(rel, triggerId, insideDetails) {
  const normalized = rel.replace(/\\/g, '/');
  return TECHNICAL_ALLOWLIST.some((entry) => {
    const pathMatches = entry.path
      ? normalized === entry.path
      : entry.pathPrefix
        ? normalized.startsWith(entry.pathPrefix)
        : false;
    if (!pathMatches) return false;
    if (!entry.triggers.includes(triggerId)) return false;
    if (entry.insideDetailsOnly && !insideDetails) return false;
    return true;
  });
}

function snippet(text) {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > 96 ? `${one.slice(0, 93)}...` : one;
}

/**
 * Evaluate a single user-facing literal string against all jargon triggers.
 */
export function evaluateLiteral(text, rel, startLine, insideDetails = false) {
  const findings = [];
  for (const t of TRIGGERS) {
    if (isAllowlisted(rel, t.id, insideDetails)) continue;
    const globalRe = new RegExp(t.re.source, t.re.flags.includes('g') ? t.re.flags : `${t.re.flags}g`);
    for (const m of text.matchAll(globalRe)) {
      const offsetLines = text.slice(0, m.index).split('\n').length - 1;
      findings.push({
        trigger: t.id,
        name: t.name,
        match: m[0],
        file: rel.replace(/\\/g, '/'),
        line: startLine + offsetLines,
        text: snippet(text),
        hint: t.hint,
      });
    }
  }
  return findings;
}

/**
 * Parse a single TypeScript/TSX/JS/JSX source string and return all jargon findings.
 */
export function scanSourceText(rel, content, ts) {
  const normalized = rel.replace(/\\/g, '/');
  const scriptKind =
    normalized.endsWith('.tsx') || normalized.endsWith('.jsx')
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS;

  const sourceFile = ts.createSourceFile(normalized, content, ts.ScriptTarget.Latest, true, scriptKind);
  const lineOf = (offset) => sourceFile.getLineAndCharacterOfPosition(offset).line + 1;
  const findings = [];

  const record = (text, startOffset, node) => {
    if (!text || !text.trim()) return;
    const insideDetails = isInsideDetailsElement(node, ts);
    findings.push(...evaluateLiteral(text, normalized, lineOf(startOffset), insideDetails));
  };

  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.JsxText) {
      const raw = node.getText(sourceFile);
      if (raw.trim()) {
        record(raw, node.getStart(sourceFile), node);
      }
      return;
    }

    if (
      node.kind === ts.SyntaxKind.StringLiteral ||
      node.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral
    ) {
      if (isUserFacingStringNode(node, ts)) {
        record(node.text, node.getStart(sourceFile), node);
      }
      return;
    }

    if (node.kind === ts.SyntaxKind.TemplateExpression) {
      if (isUserFacingStringNode(node, ts)) {
        record(node.head.text, node.head.getStart(sourceFile), node);
        for (const span of node.templateSpans) {
          record(span.literal.text, span.literal.getStart(sourceFile), node);
          visit(span.expression);
        }
        return;
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return findings;
}

// ---------------------------------------------------------------- CLI

function parseArgs(argv) {
  const out = { mode: 'dir', target: 'src' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--staged') out.mode = 'staged';
    else if (a === '--worktree') out.mode = 'worktree';
    else if (a === '--dir') {
      out.mode = 'dir';
      out.target = argv[i + 1] ?? 'src';
      i += 1;
    } else if (a === '--range') {
      out.mode = 'range';
      out.target = argv[i + 1] ?? '';
      i += 1;
    } else if (a === '--help' || a === '-h') {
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
  console.log('usage: node scripts/qa/verify-user-facing-jargon-leaks.mjs [--dir PATH | --staged | --worktree | --range A..B]');
  console.log('  defaults to --dir src');
  console.log('  exit 0 PASS / 1 FAIL / 2 BLOCKED / 3 SKIPPED / 4 NOT_APPLICABLE');
}

function git(args, optional = false) {
  try {
    return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    if (optional) return '';
    throw new Error(`git ${args.join(' ')} failed: ${e.stderr?.toString().trim() || e.message}`);
  }
}

function nulList(s) {
  return s.split('\0').filter(Boolean);
}

function readSource(rel, opts) {
  if (opts.mode === 'staged') {
    try { return git(['show', `:${rel}`], true) || null; } catch { return null; }
  }
  if (opts.mode === 'range') {
    const rev = opts.target.split('..')[1] ?? 'HEAD';
    try { return git(['show', `${rev}:${rel}`], true) || null; } catch { return null; }
  }
  const abs = resolve(REPO_ROOT, rel);
  if (!existsSync(abs)) return null;
  try { return readFileSync(abs, 'utf8'); } catch { return null; }
}

function addedLinesFor(rel, opts) {
  const diffArgs =
    opts.mode === 'staged'
      ? ['diff', '--cached', '-U0', '--unified=0', '--', rel]
      : opts.mode === 'range'
        ? ['diff', '-U0', '--unified=0', opts.target, '--', rel]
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

function trackedFiles(opts) {
  if (opts.mode === 'staged') {
    return nulList(git(['diff', '--cached', '--name-only', '-z'], true));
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
    try { st = statSync(abs); } catch { continue; }
    if (st.isDirectory()) {
      if (ARTIFACT_DIRS.has(entry)) continue;
      walkDir(abs, rel, acc);
    } else {
      acc.push(rel);
    }
  }
  return acc;
}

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

async function runCli() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.mode === 'range' && !opts.target.includes('..')) {
    console.log('BLOCKED - --range expects REVS like `base..head`.');
    process.exit(EXIT.BLOCKED);
  }

  const rawPaths = opts.mode === 'dir' ? dirFiles(opts.target) : trackedFiles(opts);
  const paths = opts.mode === 'dir' ? rawPaths : rawPaths.filter(inScanRoots);

  const hasScannable = paths.some((rel) => {
    if (isExcludedPath(rel)) return false;
    const ext = rel.slice(rel.lastIndexOf('.'));
    return SCANNABLE_EXTS.has(ext);
  });

  if (!hasScannable) {
    console.log(`Jargon-leak gate — mode=${opts.mode}`);
    console.log(`  candidate paths: ${paths.length}   source files scanned: 0`);
    console.log('\nSKIPPED - no scannable UI source in scope for this mode.');
    process.exit(opts.mode === 'staged' && paths.length === 0 ? EXIT.NOT_APPLICABLE : EXIT.SKIPPED);
  }

  let ts;
  try {
    ts = (await import('typescript')).default;
  } catch {
    console.log('BLOCKED - the `typescript` module is not resolvable; AST classification is mandatory.');
    process.exit(EXIT.BLOCKED);
  }

  const findings = [];
  const blocked = [];
  let scanned = 0;
  let considered = 0;

  for (const rel of paths) {
    considered += 1;
    if (isExcludedPath(rel)) continue;
    const ext = rel.slice(rel.lastIndexOf('.'));
    if (!SCANNABLE_EXTS.has(ext)) continue;

    const content = readSource(rel, opts);
    if (content === null) continue;

    let fileFindings;
    try {
      fileFindings = scanSourceText(rel, content, ts);
    } catch (e) {
      blocked.push(`${rel}: ${e.message}`);
      continue;
    }
    scanned += 1;

    const added = addedLinesFor(rel, opts);
    for (const f of fileFindings) {
      if (added && !added.has(f.line)) continue;
      findings.push(f);
    }
  }

  console.log(`Jargon-leak gate — mode=${opts.mode}`);
  console.log(`  candidate paths: ${considered}   source files scanned: ${scanned}`);

  if (blocked.length > 0) {
    console.log(`\nBLOCKED - ${blocked.length} file(s) could not be parsed:`);
    for (const b of blocked) console.log(`  ${b}`);
    process.exit(EXIT.BLOCKED);
  }

  if (scanned === 0) {
    console.log('\nSKIPPED - no scannable UI source in scope for this mode.');
    process.exit(opts.mode === 'staged' && paths.length === 0 ? EXIT.NOT_APPLICABLE : EXIT.SKIPPED);
  }

  if (findings.length === 0) {
    console.log('\nPASS - no unapproved internal jargon found in user-facing text.');
    process.exit(EXIT.PASS);
  }

  const uniq = new Map();
  for (const f of findings) {
    const key = `${f.file}:${f.line}:${f.trigger}:${f.match}`;
    if (!uniq.has(key)) uniq.set(key, f);
  }

  console.log(`\nFAIL - ${uniq.size} user-facing jargon leak(s) detected:\n`);
  for (const f of [...uniq.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
    console.log(`  JARGON ${f.trigger} ${f.file}:${f.line} [${f.match}] "${f.text}"`);
    console.log(`         -> ${f.hint}`);
  }
  console.log(
    '\nFix by using plain-language helpers in src/utils/displayCopy.ts (formatRoleLabel, formatWorkspaceLabel, formatBookmarkTypeLabel, AUTH_COPY, EXPORT_FORMAT_COPY, BILLING_COPY, IMPORT_COPY)',
  );
  process.exit(EXIT.FAIL);
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  runCli();
}
