/**
 * ============================================================
 * FILE: scripts/qa/verify-ui-ux-static-tokens.mjs
 * PURPOSE:
 *   Static design-token and UI-hygiene gate for CapeWise. Reads the canonical
 *   token values out of src/index.css (never a duplicated table), computes the
 *   WCAG contrast of the documented text/surface pairs, and scans source text
 *   for off-contract colour utilities, invalid surface shades, raw hex values,
 *   unguarded viewport widths and unlabelled icon buttons.
 *
 * RESPONSIBILITIES:
 *   - Parse --surface-*, --color-primary-* from :root and .dark in src/index.css
 *   - FAIL on forbidden palettes (slate/zinc), off-contract neutral-*,
 *     nonexistent surface shades, raw hex arbitrary values, unguarded
 *     w-screen, and icon-only buttons without an accessible name
 *   - LEDGER (warn, promoted to FAIL by --strict) the mass-migration classes:
 *     surface-950 outside .public-editorial and white/black surface utilities
 *   - Honour `token-exempt-file: <reason>` in a file's first 60 lines (FILE: headers run 35-60 lines per §8)
 *
 * ARCHITECTURE ROLE:
 *   Deterministic headless gate; pinned to the runtime token source so the
 *   numbers in this script can never drift from what the app renders.
 *
 * DEPENDENCIES:
 *   - node:fs, node:path
 *
 * DATA FLOW:
 *   Input: src/index.css (tokens), every .ts/.tsx/.jsx source file, CLI flags
 *   Output: per-class findings + summary; exit 1 when any FAIL class is non-zero
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Added detection of all 18 raw chromatic Tailwind palettes
 *     (emerald, amber, rose, red, cyan, blue, sky, purple, orange, teal,
 *     violet, yellow, lime, stone, pink, gray, green, fuchsia) enforced via a
 *     versioned per-file ratchet baseline (scripts/qa/ui-token-ratchet-baseline.json).
 *     Existing non-exempt files cannot exceed their recorded count; new files
 *     must have zero violations.
 *   - 2026-10-28 (B2): the icon-only-button check now parses with the TypeScript
 *     AST instead of a regex. The regex only saw `<button …><Icon/>` written on
 *     one line, so 9 real icon-only buttons were invisible, and it called every
 *     `{cond ? 'A' : 'B'}` button a violation. Detection went 7 → 17 findings.
 *   - 2026-10-28 (B1): token table replaced with a src/index.css parser; the
 *     exit predicate previously ignored overflow and a11y findings, so the gate
 *     reported 112 violations and still passed. neutral-*, raw hex and the
 *     surface-950 ledger added; `token-exempt-file:` marker added for the
 *     printable A4 dossier (decision 6).
 *   - 2026-10-28: Initial authoring.
 * AI AGENT NOTES:
 *   - Never widen an exemption to get a green run; exemptions carry a reason.
 *   - `--strict` is the post-migration mode: ledger classes become failures.
 *   - The a11y class accepts aria-label, aria-labelledby or title, and any text
 *     child; a toggle switch needs role="switch" + aria-checked to pass review
 *     even though this gate only checks the name.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && idx + 1 < process.argv.length ? process.argv[idx + 1] : null;
}

const STRICT = process.argv.includes('--strict');
const WRITE_BASELINE = process.argv.includes('--write-baseline');
const SRC_DIR = path.resolve(getArgValue('--src-dir') || 'src');
const BASELINE_PATH = path.resolve(
  getArgValue('--baseline') || 'scripts/qa/ui-token-ratchet-baseline.json'
);
const CSS_PATH = path.resolve('src/index.css');

console.log('--- CapeWise UI/UX, Responsiveness & Contrast Token Verification ---');
if (STRICT) console.log('Mode: --strict (ledger classes are failures)\n');

// ---------------------------------------------------------------- tokens ---
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

function luminance([r, g, b]) {
  const s = [r / 255, g / 255, b / 255].map((v) =>
    v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  );
  return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
}

function contrast(hex1, hex2) {
  const l1 = luminance(hexToRgb(hex1));
  const l2 = luminance(hexToRgb(hex2));
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

// Top-level blocks in index.css hold only declarations, so a brace-depth scan
// is unnecessary: the block ends at the first line that is just "}".
function readBlock(css, selector) {
  const start = css.search(new RegExp(`(^|\\n)${selector}\\s*\\{`));
  if (start === -1) throw new Error(`src/index.css: missing ${selector} block`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('\n}', open);
  return css.slice(open + 1, close);
}

function declarations(block) {
  const out = {};
  for (const m of block.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) out[m[1]] = m[2];
  return out;
}

const css = fs.readFileSync(CSS_PATH, 'utf8');
const rootTokens = declarations(readBlock(css, ':root'));
const darkTokens = declarations(readBlock(css, '\\.dark'));
// Palette primaries live in the Tailwind @theme block, not in :root.
const themeTokens = declarations(readBlock(css, '@theme'));

function surfaces(tokens, theme) {
  const out = {};
  for (const [name, value] of Object.entries(tokens)) {
    const m = name.match(/^surface-(\d{2,3})$/);
    if (m) out[m[1]] = value;
  }
  if (Object.keys(out).length === 0) throw new Error(`src/index.css: no --surface-* in ${theme}`);
  return out;
}

const light = surfaces(rootTokens, ':root');
const dark = surfaces(darkTokens, '.dark');
const primaryLight = themeTokens['color-primary-600'];
const primaryDark = themeTokens['color-primary-400'];

const pairs = [
  ['Light Mode: Body text (surface-900 on surface-50)', light['900'], light['50'], 4.5],
  ['Light Mode: Secondary text (surface-700 on surface-50)', light['700'], light['50'], 4.5],
  ['Light Mode: Muted text (surface-600 on surface-50)', light['600'], light['50'], 4.5],
  ['Light Mode: Tertiary meta (surface-500 on surface-50)', light['500'], light['50'], 4.5],
  ['Light Mode: Action link (primary-600 on surface-50)', primaryLight, light['50'], 4.5],
  ['Dark Mode: Body text (surface-900 on surface-50)', dark['900'], dark['50'], 4.5],
  ['Dark Mode: Secondary text (surface-800 on surface-50)', dark['800'], dark['50'], 4.5],
  ['Dark Mode: Muted text (surface-700 on surface-50)', dark['700'], dark['50'], 4.5],
  ['Dark Mode: Tertiary meta (surface-600 on surface-50)', dark['600'], dark['50'], 4.5],
  ['Dark Mode: Dimmed meta (surface-500 on surface-50)', dark['500'], dark['50'], 4.5],
  ['Dark Mode: Action link (primary-400 on surface-50)', primaryDark, dark['50'], 4.5],
];

console.log('\n1. Contrast of the documented token pairs (WCAG 2.2 AA):');
let contrastFails = 0;
for (const [label, fg, bg, min] of pairs) {
  if (!fg || !bg) {
    console.log(`  ✖ UNRESOLVED ${label}: token missing from src/index.css`);
    contrastFails++;
    continue;
  }
  const ratio = contrast(fg, bg);
  const pass = ratio >= min;
  if (!pass) contrastFails++;
  console.log(`  ${pass ? '✔ PASS' : '✖ FAIL'} ${label}: ${ratio.toFixed(2)}:1 (min ${min}:1)`);
}

// ------------------------------------------------------------------ scan ---
// Whole-line comments and block comments only. `//` inside a URL string once
// swallowed the rest of the line and hid real violations.
// shortcut: trailing `// note` on a code line is not stripped, revisit if it
// produces a false positive.
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function walk(dir, list = []) {
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (fs.statSync(full).isDirectory()) {
      if (!['node_modules', 'dist', '.git'].includes(entry)) walk(full, list);
    } else if (/\.(tsx?|jsx)$/.test(entry)) {
      list.push(full);
    }
  }
  return list;
}

const EXEMPT = /token-exempt-file:\s*(.+)/;
const TEST_FILE = /(?:^|\/)__tests__\/|\.test\.[jt]sx?$/;
const UTILITY = '(?:bg|text|border|ring|divide|from|to|via|fill|stroke)';
const CHROMATIC_PALETTES = [
  'emerald',
  'amber',
  'rose',
  'red',
  'cyan',
  'blue',
  'sky',
  'purple',
  'orange',
  'teal',
  'violet',
  'yellow',
  'lime',
  'stone',
  'pink',
  'gray',
  'green',
  'fuchsia',
];
const CHROMATIC_RE = new RegExp(`\\b${UTILITY}-(${CHROMATIC_PALETTES.join('|')})-\\d{2,3}\\b`, 'g');

let baselineData = { version: 1, initialTotal: 3515, files: {} };
if (!WRITE_BASELINE) {
  if (!fs.existsSync(BASELINE_PATH)) {
    console.error(`✖ Missing ratchet baseline ledger: ${path.relative(process.cwd(), BASELINE_PATH)}`);
    process.exit(1);
  }
  baselineData = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
}
const baselineFiles = baselineData.files || {};

const findings = {
  forbiddenPalette: [],
  neutralPalette: [],
  chromaticRatchet: [],
  invalidShade: [],
  rawHex: [],
  overflowRisk: [],
  iconA11y: [],
  surface950: [],
  whiteBlack: [],
};
const exemptions = [];
const chromaticCounts = {};
const ratchetImprovements = [];
let totalChromaticHits = 0;

const files = walk(SRC_DIR);
console.log(`\n2. Scanning ${files.length} source files for contract violations:`);

/**
 * A button carries an accessible name when it renders text. Regexes cannot tell
 * `{busy ? 'Saving…' : 'Save'}` (named) from `{busy && <Loader />}` (icon-only),
 * and they miss multiline tags altogether — hence the AST.
 *
 * Rule: a JSX expression names the button unless it renders JSX. An expression
 * that renders JSX names it only when text is found inside those elements, so an
 * icon never counts. Attribute values are never traversed, so `className="w-4"`
 * cannot masquerade as a name.
 */
function childrenNameTheButton(node) {
  if (ts.isJsxText(node)) return node.getText().trim().length > 0;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text.trim().length > 0;
  if (ts.isTemplateExpression(node)) {
    return node.head.text.trim().length > 0 || node.templateSpans.some((s) => s.literal.text.trim().length > 0);
  }
  if (ts.isJsxExpression(node)) return Boolean(node.expression) && childrenNameTheButton(node.expression);
  if (ts.isJsxSelfClosingElement(node)) return false;
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) return node.children.some(childrenNameTheButton);
  if (!containsJsx(node)) return true;
  let named = false;
  ts.forEachChild(node, (child) => {
    if (!named && childrenNameTheButton(child)) named = true;
  });
  return named;
}

function containsJsx(node) {
  if (ts.isJsxElement(node) || ts.isJsxFragment(node) || ts.isJsxSelfClosingElement(node)) return true;
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && containsJsx(child)) found = true;
  });
  return found;
}

function scanButtons(rel, raw, filePath) {
  const sourceFile = ts.createSourceFile(
    rel,
    raw,
    ts.ScriptTarget.Latest,
    true,
    /\.(tsx|jsx)$/.test(filePath) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const visit = (node) => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(sourceFile) === 'button') {
      const labelled = node.openingElement.attributes.properties.some(
        (attr) =>
          ts.isJsxAttribute(attr) && ['aria-label', 'aria-labelledby', 'title'].includes(attr.name.getText(sourceFile))
      );
      if (!labelled && !node.children.some(childrenNameTheButton)) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        findings.iconA11y.push(`${rel}:${line}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

for (const filePath of files) {
  const rel = path.relative(process.cwd(), filePath).split(path.sep).join('/');
  const raw = fs.readFileSync(filePath, 'utf8');
  const header = raw.split('\n').slice(0, 60).join('\n');
  const exemption = header.match(EXEMPT);
  if (exemption) {
    exemptions.push(`${rel} — ${exemption[1].trim()}`);
    continue;
  }

  const content = stripComments(raw);

  for (const m of content.matchAll(new RegExp(`\\b${UTILITY}-(slate|zinc)-\\d{2,3}\\b`, 'g'))) {
    findings.forbiddenPalette.push(`${rel}: ${m[0]}`);
  }
  for (const m of content.matchAll(new RegExp(`\\b${UTILITY}-neutral-\\d{2,3}\\b`, 'g'))) {
    findings.neutralPalette.push(`${rel}: ${m[0]}`);
  }
  if (!TEST_FILE.test(rel)) {
    const chromaticMatches = [...content.matchAll(CHROMATIC_RE)].map((m) => m[0]);
    const count = chromaticMatches.length;
    if (count > 0) {
      chromaticCounts[rel] = count;
      totalChromaticHits += count;
    }
    const allowed = Object.prototype.hasOwnProperty.call(baselineFiles, rel) ? baselineFiles[rel] : 0;
    if (!WRITE_BASELINE && count > allowed) {
      const sample = [...new Set(chromaticMatches)].slice(0, 6).join(', ');
      const extra = new Set(chromaticMatches).size > 6 ? ', …' : '';
      findings.chromaticRatchet.push(
        `${rel}: ${count} > baseline ${allowed} [${sample}${extra}] — use primary-*, surface-50..900, state-success/warning/error/info, zoning-*, or layer-* tokens`
      );
    } else if (!WRITE_BASELINE && count < allowed) {
      ratchetImprovements.push(`${rel}: ${allowed} → ${count}`);
    }
  }
  for (const m of content.matchAll(/\b(?:bg|text|border)-surface-(150|250|350|450|550|650|750|850)\b/g)) {
    findings.invalidShade.push(`${rel}: ${m[0]}`);
  }
  for (const m of content.matchAll(new RegExp(`\\b${UTILITY}-\\[#[0-9a-fA-F]{3,8}\\]`, 'g'))) {
    findings.rawHex.push(`${rel}: ${m[0]}`);
  }
  for (const m of content.matchAll(/\b(bg|border)-(white|black)\b(?!\/)/g)) {
    findings.whiteBlack.push(`${rel}: ${m[0]}`);
  }
  if (/\bsurface-950\b/.test(content)) findings.surface950.push(rel);

  for (const m of content.matchAll(/\bw-screen\b/g)) {
    if (!content.includes('overflow-hidden') && !content.includes('overflow-x-hidden')) {
      findings.overflowRisk.push(rel);
      break;
    }
  }

  scanButtons(rel, raw, filePath);
}

if (WRITE_BASELINE) {
  const sortedFiles = Object.fromEntries(
    Object.entries(chromaticCounts).sort(([a], [b]) => a.localeCompare(b))
  );
  const payload = {
    version: 1,
    description:
      'Per-file ratchet baseline for raw chromatic Tailwind color utilities across non-exempt, non-test src/ files. Counts may only decrease; new files must have 0 violations.',
    initialTotal: baselineData.initialTotal || 3515,
    currentTotal: totalChromaticHits,
    fileCount: Object.keys(sortedFiles).length,
    files: sortedFiles,
  };
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(
    `\n✔ Wrote ratchet baseline to ${path.relative(process.cwd(), BASELINE_PATH)}: ${totalChromaticHits} hits across ${payload.fileCount} files.`
  );
  process.exit(0);
}

let failClassCount = 0;
function report(title, list, { fail, show = 5 } = {}) {
  const isFail = fail ?? true;
  if (list.length === 0) {
    console.log(`  ✔ ${title}: 0`);
    return 0;
  }
  if (isFail) failClassCount++;
  else if (STRICT) failClassCount++;
  const status = isFail ? '✖ FAIL' : STRICT ? '✖ FAIL (--strict)' : '⚠ LEDGER';
  console.log(`  ${status} ${title}: ${list.length}`);
  for (const item of list.slice(0, show)) console.log(`      - ${item}`);
  if (list.length > show) console.log(`      … ${list.length - show} more`);
  return isFail || STRICT ? 1 : 0;
}

const baselineTotal = Object.values(baselineFiles).reduce((sum, n) => sum + n, 0);
let gatesFailed = 0;
gatesFailed += report('Forbidden palette (slate/zinc)', findings.forbiddenPalette);
gatesFailed += report('Off-contract neutral-* palette', findings.neutralPalette);
gatesFailed += report(
  'Raw chromatic Tailwind palette ratchet regressions (18 palettes)',
  findings.chromaticRatchet,
  { show: 50 }
);
gatesFailed += report('Nonexistent surface shade', findings.invalidShade);
gatesFailed += report('Raw hex arbitrary value', findings.rawHex);
gatesFailed += report('Unguarded w-screen', findings.overflowRisk);
gatesFailed += report('Icon-only button without accessible name', findings.iconA11y, { show: 50 });
gatesFailed += report('surface-950 outside .public-editorial (LPD-005)', findings.surface950, { fail: false, show: 3 });
gatesFailed += report('white/black surface or border utility', findings.whiteBlack, { fail: false, show: 3 });

if (ratchetImprovements.length > 0) {
  console.log(`  ℹ Ratchet improvements (${ratchetImprovements.length} file(s) below baseline — run with --write-baseline to tighten):`);
  for (const item of ratchetImprovements.slice(0, 10)) console.log(`      - ${item}`);
  if (ratchetImprovements.length > 10) console.log(`      … ${ratchetImprovements.length - 10} more`);
}

if (exemptions.length > 0) {
  console.log(`  ℹ Exempted files: ${exemptions.length}`);
  for (const e of exemptions) console.log(`      - ${e}`);
}

console.log('\n--- Summary ---');
console.log(`Contrast pairs: ${pairs.length} (${pairs.length - contrastFails} passing, ${contrastFails} failing)`);
console.log(`Files scanned: ${files.length} (${exemptions.length} exempted)`);
console.log(
  `Chromatic ratchet: ${totalChromaticHits} / ${baselineTotal} allowed across ${Object.keys(chromaticCounts).length} non-exempt source file(s)`
);
console.log(
  `Fail classes with findings: ${failClassCount}` +
    ` | Ledger: surface-950 ${findings.surface950.length} file(s), white/black ${findings.whiteBlack.length}`
);

if (contrastFails === 0 && gatesFailed === 0) {
  console.log('\n✔ All token, contrast and UI-hygiene checks passed.');
  process.exit(0);
}
console.log(`\n✖ Gate failed: ${contrastFails} contrast pair(s), ${gatesFailed} contract class(es).`);
process.exit(1);
