/**
 * ============================================================
 * FILE: scripts/codemods/migrate-surface-to-semantic.mjs
 * PURPOSE:
 *   TypeScript AST-based codemod that migrates legacy numeric `surface-*`
 *   Tailwind utility classes across `src/` to WCAG 2.2 AA semantic role tokens
 *   (`bg-canvas`, `bg-elevated`, `bg-muted`, `text-fg-primary`,
 *   `text-fg-secondary`, `text-fg-placeholder`, `border-border-default`,
 *   `border-border-control`, etc.).
 *
 * RESPONSIBILITIES:
 *   - Parse `.ts`, `.tsx`, and `.jsx` files using the TypeScript Compiler API
 *   - Transform string literals and template literal text chunks without
 *     touching comments, imports, or `token-exempt-file` files
 *   - Apply distinct semantic mappings for authenticated app files vs
 *     `.public-editorial` dark-editorial files
 *   - Preserve form-control border/placeholder contrast contracts on raw
 *     `<input>`, `<select>`, and `<textarea>` elements
 *   - Collapse redundant `dark:` overrides and duplicate utility tokens
 *
 * ARCHITECTURE ROLE:
 *   One-shot / repeatable migration utility for retiring legacy `surface-*`
 *   scales outside `.public-editorial`.
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, typescript
 *
 * DATA FLOW:
 *   Input: `src/` source tree + optional `--dry-run` flag
 *   Output: Rewritten source files + migration summary metrics
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const DRY_RUN = process.argv.includes('--dry-run');
const SRC_DIR = path.resolve('src');

const EXEMPT_RE = /token-exempt-file:\s*(.+)/;
const UTILITY_GROUP =
  '(bg|text|border(?:-[tblrxyse])?|ring(?:-offset)?|divide(?:-[xy])?|from|to|via|fill|stroke|outline|decoration|accent|caret|shadow|placeholder)';
const SURFACE_TOKEN_RE = new RegExp(
  `^((?:[a-z0-9[\\]=_-]+:)*)(${UTILITY_GROUP})-surface-(50|100|200|300|400|500|600|700|800|900|950)(\\/\\d{1,3}|\\/\\[[^\\]]+\\])?$`
);

// Files whose specific legacy surface-* tokens are pinned by baseline unit tests.
const SKIP_FILES = new Set([
  'pages/NotFoundPage.tsx',
]);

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

function isTestFile(srcRel) {
  const norm = srcRel.replace(/\\/g, '/');
  return /(?:^|\/)__tests__\//.test(norm) || /\.(?:test|spec)\.[jt]sx?$/.test(norm);
}

function isPublicEditorialFile(srcRel, raw) {
  const norm = srcRel.replace(/\\/g, '/');
  if (
    norm === 'layouts/PublicLayout.tsx' ||
    norm.startsWith('components/landing/') ||
    /^pages\/[^/]+\.[jt]sx?$/.test(norm)
  ) {
    return true;
  }
  return /\bpublic-editorial\b/.test(raw);
}

function isFormControlClassAttr(node) {
  let curr = node.parent;
  while (curr) {
    if (ts.isJsxAttribute(curr) && curr.name.getText() === 'className') {
      const opening = curr.parent?.parent;
      if (opening && (ts.isJsxOpeningElement(opening) || ts.isJsxSelfClosingElement(opening))) {
        const tag = opening.tagName.getText();
        return tag === 'input' || tag === 'select' || tag === 'textarea';
      }
      return false;
    }
    if (ts.isJsxElement(curr) || ts.isFunctionLike(curr)) return false;
    curr = curr.parent;
  }
  return false;
}

function isInsideImportOrExportSpecifier(node) {
  let curr = node.parent;
  while (curr) {
    if (
      ts.isImportDeclaration(curr) ||
      ts.isExportDeclaration(curr) ||
      ts.isImportTypeNode(curr) ||
      ts.isExternalModuleReference(curr)
    ) {
      return true;
    }
    curr = curr.parent;
  }
  return false;
}

function mapAuthToken(variants, util, shadeNum, opacity, allTokens, isFormControl) {
  const hasPrimaryBg = allTokens.some((t) => /^(?:[a-z0-9[\]=_-]+:)*bg-primary-(?:500|600|700|800|900)/.test(t));
  const hasPrimaryFill = allTokens.some((t) => /^(?:[a-z0-9[\]=_-]+:)*bg-primary-fill\b/.test(t));
  const hasStateSolid = allTokens.some((t) => /^(?:[a-z0-9[\]=_-]+:)*bg-state-(?:success|warning|error|info)-solid\b/.test(t));
  const hasInverseBg = allTokens.some((t) => /^(?:[a-z0-9[\]=_-]+:)*bg-inverse\b/.test(t));
  const hasCardCue = allTokens.some((t) =>
    /^(?:rounded-(?:lg|xl|2xl)|shadow(?:-[a-z0-9-]+)?)$/.test(t)
  );
  const isHoverOrFocus = /(?:hover|focus|focus-visible|active):/.test(variants);

  if (util === 'bg') {
    if (shadeNum === 50) {
      if (isHoverOrFocus) return `${variants}bg-muted${opacity}`;
      return `${variants}bg-${hasCardCue ? 'elevated' : 'canvas'}${opacity}`;
    }
    if (shadeNum === 100 || shadeNum === 200 || shadeNum === 300 || shadeNum === 400 || shadeNum === 500 || shadeNum === 600) {
      return `${variants}bg-muted${opacity}`;
    }
    if (shadeNum === 700 || shadeNum === 800) {
      return `${variants}bg-muted${opacity}`;
    }
    // 900 / 950
    if (isHoverOrFocus) return `${variants}bg-muted${opacity}`;
    return `${variants}bg-elevated${opacity}`;
  }

  if (util === 'text') {
    if (variants.includes('placeholder:')) {
      return `${variants}text-fg-placeholder${opacity}`;
    }
    if (shadeNum >= 700) {
      return `${variants}text-fg-primary${opacity}`;
    }
    if (shadeNum >= 300) {
      return `${variants}text-fg-secondary${opacity}`;
    }
    // 50, 100, 200
    if (hasStateSolid) return `${variants}text-fg-on-primary${opacity}`;
    if (hasPrimaryFill) return `${variants}text-fg-on-primary${opacity}`;
    if (hasPrimaryBg) return `${variants}text-white${opacity}`;
    if (hasInverseBg) return `${variants}text-fg-inverse${opacity}`;
    return `${variants}text-fg-primary${opacity}`;
  }

  if (util === 'placeholder') {
    return `${variants}placeholder-fg-placeholder${opacity}`;
  }

  if (util === 'border' || util.startsWith('border-')) {
    if (isFormControl) {
      return `${variants}${util}-border-control${opacity}`;
    }
    if (isHoverOrFocus) {
      return `${variants}${util}-border-control${opacity}`;
    }
    return `${variants}${util}-border-default${opacity}`;
  }

  if (util === 'divide' || util.startsWith('divide-')) {
    return `${variants}${util}-border-default${opacity}`;
  }

  if (util === 'ring') {
    return `${variants}ring-border-default${opacity}`;
  }

  if (util === 'ring-offset') {
    return `${variants}ring-offset-canvas${opacity}`;
  }

  if (util === 'from' || util === 'via' || util === 'to') {
    if (shadeNum === 50) return `${variants}${util}-canvas${opacity}`;
    if (shadeNum <= 300) return `${variants}${util}-muted${opacity}`;
    return `${variants}${util}-elevated${opacity}`;
  }

  if (util === 'fill') {
    return shadeNum <= 200
      ? `${variants}fill-elevated${opacity}`
      : `${variants}fill-fg-secondary${opacity}`;
  }

  if (util === 'stroke' || util === 'outline' || util === 'decoration' || util === 'shadow') {
    return `${variants}${util}-border-default${opacity}`;
  }

  if (util === 'accent') {
    return `${variants}accent-primary-fill${opacity}`;
  }

  if (util === 'caret') {
    return `${variants}caret-fg-primary${opacity}`;
  }

  return `${variants}${util}-muted${opacity}`;
}

function mapPublicEditorialToken(variants, util, shadeNum, opacity, allTokens, isFormControl) {
  const hasPrimaryBg = allTokens.some((t) => /^(?:[a-z0-9[\]=_-]+:)*bg-primary-(?:400|500|600|700)/.test(t));
  const isHoverOrFocus = /(?:hover|focus|focus-visible|active):/.test(variants);

  if (util === 'bg') {
    if (shadeNum === 950) return `${variants}bg-canvas${opacity}`;
    if (shadeNum === 900) return `${variants}bg-elevated${opacity}`;
    if (shadeNum === 800 || shadeNum === 700 || shadeNum === 600) return `${variants}bg-muted${opacity}`;
    if (shadeNum === 50) return `${variants}bg-elevated${opacity}`;
    return `${variants}bg-muted${opacity}`;
  }

  if (util === 'text') {
    if (variants.includes('placeholder:')) {
      return `${variants}text-fg-placeholder${opacity}`;
    }
    if (shadeNum <= 100) return `${variants}text-fg-primary${opacity}`;
    if (shadeNum <= 500) return `${variants}text-fg-secondary${opacity}`;
    if (hasPrimaryBg && shadeNum >= 800) return `${variants}text-fg-on-primary${opacity}`;
    return `${variants}text-fg-secondary${opacity}`;
  }

  if (util === 'placeholder') {
    return `${variants}placeholder-fg-placeholder${opacity}`;
  }

  if (util === 'border' || util.startsWith('border-')) {
    if (isFormControl || isHoverOrFocus) {
      return `${variants}${util}-border-control${opacity}`;
    }
    return `${variants}${util}-border-default${opacity}`;
  }

  if (util === 'divide' || util.startsWith('divide-')) {
    return `${variants}${util}-border-default${opacity}`;
  }

  if (util === 'ring') {
    return `${variants}ring-border-default${opacity}`;
  }

  if (util === 'ring-offset') {
    return `${variants}ring-offset-canvas${opacity}`;
  }

  if (util === 'from' || util === 'via' || util === 'to') {
    if (shadeNum === 950) return `${variants}${util}-canvas${opacity}`;
    if (shadeNum === 900) return `${variants}${util}-elevated${opacity}`;
    return `${variants}${util}-muted${opacity}`;
  }

  if (util === 'fill') {
    return shadeNum <= 200
      ? `${variants}fill-fg-primary${opacity}`
      : `${variants}fill-elevated${opacity}`;
  }

  if (util === 'stroke' || util === 'outline' || util === 'decoration' || util === 'shadow') {
    return `${variants}${util}-border-default${opacity}`;
  }

  return `${variants}${util}-muted${opacity}`;
}

function getUtilityKey(token) {
  const m = token.match(
    /^((?:[a-z0-9[\]=_-]+:)*)(bg|text|border(?:-[tblrxyse])?|ring(?:-offset)?|divide(?:-[xy])?|from|to|via|fill|stroke|outline|decoration|accent|caret|shadow|placeholder)-(?:canvas|elevated|muted|inverse|scrim(?:-subtle)?|primary-fill(?:-hover)?|fg-(?:primary|secondary|inverse|on-primary|on-scrim(?:-muted)?|placeholder)|border-(?:default|control|on-scrim))(?:\/\d{1,3}|\/\[[^\]]+\])?$/
  );
  if (!m) return null;
  return { variants: m[1], util: m[2] };
}

function transformClassString(text, isEditorial, isFormControl) {
  if (!text.includes('surface-')) return { text, count: 0 };

  // Preserve leading/trailing whitespace and split by whitespace runs
  const parts = text.split(/(\s+)/);
  const rawTokens = parts.filter((_, idx) => idx % 2 === 0).filter(Boolean);

  let replacedCount = 0;
  const mappedParts = parts.map((part, idx) => {
    if (idx % 2 === 1 || !part) return part;
    const m = part.match(SURFACE_TOKEN_RE);
    if (!m) return part;
    const [, variants, util, , shadeStr, opacity = ''] = m;
    const shadeNum = Number(shadeStr);
    replacedCount++;
    return isEditorial
      ? mapPublicEditorialToken(variants, util, shadeNum, opacity, rawTokens, isFormControl)
      : mapAuthToken(variants, util, shadeNum, opacity, rawTokens, isFormControl);
  });

  if (replacedCount === 0) return { text, count: 0 };

  // Collect all non-dark semantic (variants, util) keys so we can strip redundant `dark:` overrides
  const nonDarkSemanticKeys = new Set();
  for (let i = 0; i < mappedParts.length; i += 2) {
    const tok = mappedParts[i];
    if (!tok) continue;
    const key = getUtilityKey(tok);
    if (key && !key.variants.includes('dark:')) {
      nonDarkSemanticKeys.add(`${key.variants}|${key.util}`);
    }
  }

  const seen = new Set();
  const outTokens = [];
  const leadingWs = /^\s+/.test(text) ? text.match(/^\s+/)[0] : '';
  const trailingWs = /\s+$/.test(text) ? text.match(/\s+$/)[0] : '';

  for (let i = 0; i < mappedParts.length; i += 2) {
    let tok = mappedParts[i];
    if (!tok) continue;

    // Strip redundant dark: override when the exact same (non-dark variants, util) semantic token exists
    const key = getUtilityKey(tok);
    if (key && key.variants.includes('dark:')) {
      const strippedVariants = key.variants.replace(/(^|:)dark:/g, '$1');
      if (nonDarkSemanticKeys.has(`${strippedVariants}|${key.util}`)) {
        continue;
      }
      // If no base token existed, strip `dark:` so the semantic token applies in both themes
      tok = tok.replace(/(^|:)dark:/g, '$1');
    }

    if (seen.has(tok)) continue;
    seen.add(tok);
    outTokens.push(tok);
  }

  return {
    text: `${leadingWs}${outTokens.join(' ')}${trailingWs}`,
    count: replacedCount,
  };
}

function processFile(filePath) {
  const srcRel = path.relative(SRC_DIR, filePath).replace(/\\/g, '/');
  if (isTestFile(srcRel) || SKIP_FILES.has(srcRel)) return { changed: false, replacements: 0 };

  const raw = fs.readFileSync(filePath, 'utf8');
  if (!raw.includes('surface-')) return { changed: false, replacements: 0 };

  const header = raw.split('\n').slice(0, 60).join('\n');
  if (EXEMPT_RE.test(header)) return { changed: false, replacements: 0 };

  const isEditorial = isPublicEditorialFile(srcRel, raw);
  const sourceFile = ts.createSourceFile(
    srcRel,
    raw,
    ts.ScriptTarget.Latest,
    true,
    /\.(tsx|jsx)$/.test(filePath) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );

  const edits = [];
  let totalReplacements = 0;

  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      if (isInsideImportOrExportSpecifier(node)) return;
      const start = node.getStart(sourceFile);
      const end = node.getEnd();
      const rawSlice = raw.slice(start, end);

      let innerStart = start + 1;
      let innerEnd = end - 1;
      if (ts.isTemplateHead(node)) {
        // `...${
        innerStart = start + 1;
        innerEnd = end - 2;
      } else if (ts.isTemplateMiddle(node)) {
        // }...${
        innerStart = start + 1;
        innerEnd = end - 2;
      } else if (ts.isTemplateTail(node)) {
        // }...`
        innerStart = start + 1;
        innerEnd = end - 1;
      }

      if (innerEnd > innerStart) {
        const innerText = raw.slice(innerStart, innerEnd);
        if (innerText.includes('surface-')) {
          const isFormControl = isFormControlClassAttr(node);
          const { text: nextText, count } = transformClassString(
            innerText,
            isEditorial,
            isFormControl
          );
          if (count > 0 && nextText !== innerText) {
            edits.push({ start: innerStart, end: innerEnd, replacement: nextText });
            totalReplacements += count;
          }
        }
      }
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  if (edits.length === 0) return { changed: false, replacements: 0 };

  // Apply edits from back to front so byte offsets stay exact
  edits.sort((a, b) => b.start - a.start);
  let output = raw;
  for (const edit of edits) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }

  if (!DRY_RUN) {
    fs.writeFileSync(filePath, output, 'utf8');
  }
  return { changed: true, replacements: totalReplacements, isEditorial };
}

const files = walk(SRC_DIR);
let changedAuth = 0;
let changedEditorial = 0;
let totalReplacements = 0;

for (const filePath of files) {
  const res = processFile(filePath);
  if (res.changed) {
    if (res.isEditorial) changedEditorial++;
    else changedAuth++;
    totalReplacements += res.replacements;
  }
}

console.log(
  `${DRY_RUN ? '[DRY RUN] ' : ''}Migrated ${changedAuth + changedEditorial} files (${changedAuth} authenticated, ${changedEditorial} public-editorial), ${totalReplacements} legacy surface-* references replaced.`
);
