/**
 * ============================================================
 * FILE: scripts/codemods/migrate-raw-tailwind-colors.mjs
 * PURPOSE:
 *   Deterministic TypeScript AST codemod that rewrites static raw Tailwind
 *   color utilities across non-exempt files under src/ onto CapeWise's
 *   sanctioned semantic tokens (state-*, primary-*, surface-*).
 *
 * USAGE:
 *   node scripts/codemods/migrate-raw-tailwind-colors.mjs [--dry-run]
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const DRY_RUN = process.argv.includes('--dry-run');
const SRC_DIR = path.resolve('src');
const EXEMPT = /token-exempt-file:\s*(.+)/;

const RAW_PALETTES = [
  'slate',
  'gray',
  'zinc',
  'neutral',
  'stone',
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'emerald',
  'teal',
  'cyan',
  'sky',
  'blue',
  'violet',
  'purple',
  'fuchsia',
  'pink',
  'rose',
];

const UTILITY_PATTERN =
  '(?:bg|text|border(?:-[tblrxyse])?|ring(?:-offset)?|divide(?:-[xy])?|from|to|via|fill|stroke|outline|decoration|accent|caret|shadow|placeholder)';

const TOKEN_RE = new RegExp(
  `^((?:[a-z0-9\\[\\]()\\-_&>*+./]+:)*)(!)?(${UTILITY_PATTERN})-(${RAW_PALETTES.join('|')})-(\\d{2,3})(\\/[0-9a-zA-Z\\[\\].%]+)?$`
);

const PALETTE_GROUP = {
  emerald: { kind: 'state', token: 'state-success' },
  green: { kind: 'state', token: 'state-success' },
  teal: { kind: 'state', token: 'state-success' },
  lime: { kind: 'state', token: 'state-success' },
  amber: { kind: 'state', token: 'state-warning' },
  yellow: { kind: 'state', token: 'state-warning' },
  orange: { kind: 'state', token: 'state-warning' },
  rose: { kind: 'state', token: 'state-error' },
  red: { kind: 'state', token: 'state-error' },
  pink: { kind: 'state', token: 'state-error' },
  cyan: { kind: 'scale', token: 'primary' },
  sky: { kind: 'scale', token: 'primary' },
  blue: { kind: 'scale', token: 'primary' },
  purple: { kind: 'scale', token: 'primary' },
  violet: { kind: 'scale', token: 'primary' },
  fuchsia: { kind: 'scale', token: 'primary' },
  stone: { kind: 'surface', token: 'surface' },
  gray: { kind: 'surface', token: 'surface' },
  slate: { kind: 'surface', token: 'surface' },
  zinc: { kind: 'surface', token: 'surface' },
  neutral: { kind: 'surface', token: 'surface' },
};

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

function mapToken(tok, hasTextWhite) {
  const m = tok.match(TOKEN_RE);
  if (!m) return null;

  const [, variants = '', imp = '', util, palette, shade, opacity = ''] = m;
  const mapping = PALETTE_GROUP[palette];
  if (!mapping) return null;

  const shadeNum = parseInt(shade, 10);
  const isDark = /(?:^|:)dark:$/.test(variants) || variants.includes('dark:');
  const isHover = variants.includes('hover:');

  if (mapping.kind === 'scale') {
    const validShade = shadeNum < 50 ? '50' : shadeNum > 950 ? '950' : shade;
    return `${variants}${imp}${util}-${mapping.token}-${validShade}${opacity}`;
  }

  if (mapping.kind === 'surface') {
    const validShade = shadeNum >= 950 ? '900' : shadeNum < 50 ? '50' : shade;
    return `${variants}${imp}${util}-${mapping.token}-${validShade}${opacity}`;
  }

  // Semantic state-* mapping
  const sem = mapping.token;

  if (util === 'bg') {
    if (opacity) {
      if (isDark && shadeNum >= 900) {
        return `${variants}${imp}bg-${sem}-bg`;
      }
      return `${variants}${imp}bg-${sem}${opacity}`;
    }
    if (shadeNum <= 200) {
      if (isHover) return `${variants}${imp}bg-${sem}/15`;
      return `${variants}${imp}bg-${sem}-bg`;
    }
    if (isDark && shadeNum >= 900) {
      return `${variants}${imp}bg-${sem}-bg`;
    }
    if (shadeNum >= 600 || (shadeNum === 500 && hasTextWhite)) {
      if (isHover) return `${variants}${imp}bg-${sem}-solid/90`;
      return `${variants}${imp}bg-${sem}-solid`;
    }
    return `${variants}${imp}bg-${sem}`;
  }

  if (util.startsWith('border') || util.startsWith('divide')) {
    if (opacity) {
      if (isDark && shadeNum >= 700) {
        return `${variants}${imp}${util}-${sem}-border`;
      }
      return `${variants}${imp}${util}-${sem}${opacity}`;
    }
    if (shadeNum <= 300 || (isDark && shadeNum >= 700)) {
      return `${variants}${imp}${util}-${sem}-border`;
    }
    return `${variants}${imp}${util}-${sem}`;
  }

  return `${variants}${imp}${util}-${sem}${opacity}`;
}

function rewriteClassString(input) {
  // Fast path: check if any raw palette appears at all
  if (
    !/(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|violet|purple|fuchsia|pink|rose)-\d{2,3}/.test(
      input
    )
  ) {
    return { changed: false, output: input, replacements: 0 };
  }

  const parts = input.split(/(\s+)/);
  const hasTextWhite = parts.some((p) => p === 'text-white' || p.endsWith(':text-white'));

  let replacements = 0;
  const rewrittenFlags = new Array(parts.length).fill(false);

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part || /^\s+$/.test(part)) continue;
    const mapped = mapToken(part, hasTextWhite);
    if (mapped && mapped !== part) {
      parts[i] = mapped;
      rewrittenFlags[i] = true;
      replacements++;
    }
  }

  if (replacements === 0) {
    return { changed: false, output: input, replacements: 0 };
  }

  // Deduplicate redundant dark: overrides for auto-adapting state-* tokens and exact duplicates
  const presentTokens = new Set(parts.filter((p) => p && !/^\s+$/.test(p)));
  const seenTokens = new Set();
  const kept = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    if (/^\s+$/.test(part)) {
      kept.push(part);
      continue;
    }

    let drop = false;
    if (rewrittenFlags[i]) {
      // Drop dark:bg-state-*-bg / dark:text-state-* / dark:border-state-*-border if base is already present
      if (part.startsWith('dark:')) {
        const base = part.slice(5);
        if (
          /(?:bg|text|border(?:-[tblrxyse])?|divide(?:-[xy])?|ring|fill|stroke)-state-(?:success|warning|error|info)(?:-bg|-border)?$/.test(
            base
          ) &&
          presentTokens.has(base)
        ) {
          drop = true;
        }
      }
      if (!drop && seenTokens.has(part)) {
        drop = true;
      }
    }

    if (drop) {
      // Remove preceding single-space separator if any
      if (kept.length > 0 && /^\s+$/.test(kept[kept.length - 1])) {
        kept.pop();
      }
      continue;
    }

    seenTokens.add(part);
    kept.push(part);
  }

  const output = kept.join('').replace(/^ +(?=[^ ])/, (m) => (input.startsWith(' ') ? m : ''));
  return { changed: output !== input, output, replacements };
}

function processFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const header = raw.split('\n').slice(0, 60).join('\n');
  if (EXEMPT.test(header)) {
    return { skipped: true, edits: 0, tokens: 0 };
  }

  const scriptKind = /\.(tsx|jsx)$/.test(filePath) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(filePath, raw, ts.ScriptTarget.Latest, true, scriptKind);

  const edits = [];
  let tokenCount = 0;

  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const start = node.getStart(sourceFile);
      const end = node.getEnd();
      const rawText = raw.slice(start, end);

      let prefixLen = 1;
      let suffixLen = 1;
      if (ts.isTemplateHead(node)) {
        prefixLen = 1; // `
        suffixLen = 2; // ${
      } else if (ts.isTemplateMiddle(node)) {
        prefixLen = 1; // }
        suffixLen = 2; // ${
      } else if (ts.isTemplateTail(node)) {
        prefixLen = 1; // }
        suffixLen = 1; // `
      }

      const inner = rawText.slice(prefixLen, rawText.length - suffixLen);
      const res = rewriteClassString(inner);
      if (res.changed) {
        edits.push({
          start: start + prefixLen,
          end: end - suffixLen,
          replacement: res.output,
        });
        tokenCount += res.replacements;
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  if (edits.length === 0) {
    return { skipped: false, edits: 0, tokens: 0 };
  }

  // Apply edits in reverse offset order to preserve exact source positions
  edits.sort((a, b) => b.start - a.start);
  let next = raw;
  for (const e of edits) {
    next = next.slice(0, e.start) + e.replacement + next.slice(e.end);
  }

  if (!DRY_RUN) {
    fs.writeFileSync(filePath, next, 'utf8');
  }

  return { skipped: false, edits: edits.length, tokens: tokenCount };
}

const files = walk(SRC_DIR);
let filesModified = 0;
let totalNodes = 0;
let totalTokens = 0;
let skippedExempt = 0;

for (const f of files) {
  const res = processFile(f);
  if (res.skipped) {
    skippedExempt++;
  } else if (res.edits > 0) {
    filesModified++;
    totalNodes += res.edits;
    totalTokens += res.tokens;
  }
}

console.log(
  `${DRY_RUN ? '[DRY RUN] ' : ''}Codemod complete: ${filesModified} file(s) updated, ${totalNodes} AST literal(s), ${totalTokens} raw color utility token(s) migrated (${skippedExempt} exempt file skipped).`
);
