#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-use-of-color.mjs
 * PURPOSE:
 *   Automated WCAG 2.2 SC 1.4.1 (Use of Color) and Technique G183
 *   verification script. Checks:
 *     1. G183 link tokens (--link-prose, --link-prose-hover) and
 *        @utility inline-prose-link in src/index.css across :root,
 *        .dark, and .public-editorial (>=3.0:1 vs prose, >=4.5:1 vs bg).
 *     2. Inline prose <Link>/<a> elements lacking resting underlines and
 *        falling below 3.0:1 link-to-prose contrast (or missing hover /
 *        focus-visible underline).
 *     3. Standalone color-only bg-state-* status dots (rounded-full +
 *        dot sizing) lacking adjacent visible text or distinct icon shapes.
 *
 * RESPONSIBILITIES:
 *   - Parse canonical CSS tokens from src/index.css (no duplicated tables)
 *   - Scan TSX/JSX files via TypeScript AST for SC 1.4.1 violations
 *   - Export scanSourceForColorOnlyViolations() and verifyCssLinkTokens()
 *     for deterministic unit/regression testing
 *
 * ARCHITECTURE ROLE:
 *   Peer QA verification script under scripts/qa/ alongside
 *   a11y-assert.mjs, contrast-probe.mjs, and verify-ui-ux-static-tokens.mjs.
 *   Exercised in CI by scripts/qa/verify-use-of-color.test.mjs via
 *   npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - parseCssTokenTables(cssText)
 *   - verifyCssLinkTokens(cssText)
 *   - scanSourceForColorOnlyViolations(code, filename, tokenTables)
 *   - REMEDIATED_TARGET_FILES
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url, typescript
 *
 * DATA FLOW:
 *   Input:  src/index.css + target TSX files (or CLI --files / --dir)
 *   Output: structured violation list; CLI exits 0 on pass, 1 on violations
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial authoring for WCAG 2.2 SC 1.4.1 / G183 remediation.
 *
 * AI AGENT NOTES:
 *   - Non-prose button links (flex/inline-flex/border/bg-/px-/py-) and
 *     decorative dots paired with visible text in the same container are
 *     intentionally excluded to prevent false positives.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');

export const REMEDIATED_TARGET_FILES = [
  'src/pages/SignInPage.tsx',
  'src/pages/app/LibraryPage.tsx',
  'src/pages/app/WatchlistsPage.tsx',
  'src/components/map/SpatialDiagnosticsOverlay.tsx',
  'src/components/map/LayerPanel.tsx',
];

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

export function contrastRatio(hexA, hexB) {
  if (!hexA || !hexB || !hexA.startsWith('#') || !hexB.startsWith('#')) return NaN;
  const l1 = luminance(hexToRgb(hexA));
  const l2 = luminance(hexToRgb(hexB));
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

function readBlock(css, selector) {
  const start = css.search(new RegExp(`(^|\\n)${selector}\\s*\\{`));
  if (start === -1) return '';
  const open = css.indexOf('{', start);
  const close = css.indexOf('\n}', open);
  return close === -1 ? '' : css.slice(open + 1, close);
}

function parseDeclarations(block) {
  const out = {};
  for (const m of block.matchAll(
    /--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8}|rgba?\([^;)]+\))\s*;/g
  )) {
    out[m[1]] = m[2].trim();
  }
  return out;
}

export function parseCssTokenTables(cssText) {
  const theme = parseDeclarations(readBlock(cssText, '@theme'));
  const root = parseDeclarations(readBlock(cssText, ':root'));
  const dark = parseDeclarations(readBlock(cssText, '\\.dark'));
  const editorial = parseDeclarations(readBlock(cssText, '\\.public-editorial'));
  return { theme, root, dark, editorial };
}

export function verifyCssLinkTokens(cssText) {
  const { root, dark, editorial } = parseCssTokenTables(cssText);
  const errors = [];

  const utilityMatch = cssText.match(/@utility\s+inline-prose-link\s*\{([\s\S]*?)\n\}/);
  if (!utilityMatch) {
    errors.push('src/index.css: missing @utility inline-prose-link declaration');
  } else {
    const body = utilityMatch[1];
    if (!/var\(--link-prose\)/.test(body)) {
      errors.push('src/index.css: @utility inline-prose-link must consume var(--link-prose)');
    }
    if (!/&:hover[\s\S]*text-decoration-line\s*:\s*underline/.test(body)) {
      errors.push('src/index.css: @utility inline-prose-link must apply underline on :hover');
    }
    if (!/&:focus-visible[\s\S]*text-decoration-line\s*:\s*underline/.test(body)) {
      errors.push('src/index.css: @utility inline-prose-link must apply underline on :focus-visible');
    }
    if (!/&:focus-visible[\s\S]*(outline|box-shadow)[\s\S]*var\(--focus-ring\)/.test(body)) {
      errors.push('src/index.css: @utility inline-prose-link must apply visible var(--focus-ring) on :focus-visible');
    }
  }

  const checks = [
    [':root link-to-prose (--link-prose vs surface-500)', root['link-prose'], root['surface-500'], 3.0],
    [':root link-to-bg (--link-prose vs surface-50)', root['link-prose'], root['surface-50'], 4.5],
    [':root link-to-bg (--link-prose vs bg-elevated)', root['link-prose'], root['bg-elevated'], 4.5],
    ['.dark link-to-prose (--link-prose vs surface-700)', dark['link-prose'], dark['surface-700'], 3.0],
    ['.dark link-to-prose (--link-prose vs fg-primary)', dark['link-prose'], dark['fg-primary'], 3.0],
    ['.dark link-to-bg (--link-prose vs surface-50)', dark['link-prose'], dark['surface-50'], 4.5],
    ['.public-editorial link-to-prose (--link-prose vs color-surface-200)', editorial['link-prose'], editorial['color-surface-200'], 3.0],
    ['.public-editorial link-to-prose (--link-prose vs fg-primary)', editorial['link-prose'], editorial['fg-primary'], 3.0],
    ['.public-editorial link-to-bg (--link-prose vs bg-elevated)', editorial['link-prose'], editorial['bg-elevated'], 4.5],
    ['.public-editorial link-to-bg (--link-prose vs bg-canvas)', editorial['link-prose'], editorial['bg-canvas'], 4.5],
  ];

  for (const [label, fg, bg, min] of checks) {
    const ratio = contrastRatio(fg, bg);
    if (!Number.isFinite(ratio) || ratio < min) {
      errors.push(
        `src/index.css: ${label} measured ${Number.isFinite(ratio) ? ratio.toFixed(2) : 'NaN'}:1 (min ${min}:1; fg=${fg}, bg=${bg})`
      );
    }
  }

  return errors;
}

function getClassNameText(openingElement, sourceFile) {
  const attr = openingElement.attributes.properties.find(
    (p) => ts.isJsxAttribute(p) && p.name.getText(sourceFile) === 'className'
  );
  if (!attr || !ts.isJsxAttribute(attr) || !attr.initializer) return '';
  return attr.initializer.getText(sourceFile);
}

function resolveColorToken(classText, themeName, tokenTables) {
  const { theme, root, dark, editorial } = tokenTables;
  const active =
    themeName === 'editorial' ? editorial : themeName === 'dark' ? dark : root;

  // Match unprefixed text-primary-NNN or text-surface-NNN (not hover:/focus:/dark: prefixed unless dark)
  const matches = [...classText.matchAll(/(?<![a-zA-Z0-9_:-])(?:(dark):)?text-(primary|surface)-(\d{2,3})\b/g)];
  let chosen = null;
  for (const m of matches) {
    const isDarkPrefixed = Boolean(m[1]);
    if (themeName === 'dark' && isDarkPrefixed) {
      chosen = { family: m[2], shade: m[3] };
    } else if (!isDarkPrefixed && !chosen) {
      chosen = { family: m[2], shade: m[3] };
    }
  }
  if (!chosen) return null;

  if (chosen.family === 'primary') {
    const key = `color-primary-${chosen.shade}`;
    return active[key] || theme[key] || null;
  }
  if (chosen.family === 'surface') {
    const rawKey = `surface-${chosen.shade}`;
    const colorKey = `color-surface-${chosen.shade}`;
    return active[rawKey] || active[colorKey] || root[rawKey] || null;
  }
  return null;
}

function hasVisibleTextSibling(parentNode, targetNode) {
  if (!parentNode || !ts.isJsxElement(parentNode)) return false;
  for (const child of parentNode.children) {
    if (child === targetNode) continue;
    if (ts.isJsxText(child) && child.getText().trim().length > 0) return true;
    if (ts.isJsxElement(child)) {
      const tag = child.openingElement.tagName.getText();
      const cls = child.openingElement.attributes.properties
        .filter((p) => ts.isJsxAttribute(p) && p.name.getText() === 'className')
        .map((p) => (p.initializer ? p.initializer.getText() : ''))
        .join(' ');
      if (/\bsr-only\b/.test(cls)) continue;
      // Ignore pure latency/numeric spans or nested icons
      const innerText = child.children
        .filter((c) => ts.isJsxText(c))
        .map((c) => c.getText().trim())
        .join(' ');
      if (tag === 'span' && /^[A-Za-z]/.test(innerText) && !/^\d+ms$/i.test(innerText)) {
        return true;
      }
    }
  }
  return false;
}

function hasSiblingProseText(parentNode, linkNode) {
  if (!parentNode || !ts.isJsxElement(parentNode)) return false;
  for (const child of parentNode.children) {
    if (child === linkNode) continue;
    if (ts.isJsxText(child) && child.getText().trim().length > 0) return true;
  }
  return false;
}

const DOT_SIZE_RE = /\b(?:h-(?:1\.5|2|2\.5|3)|w-(?:1\.5|2|2\.5|3))\b/;
const STATE_DOT_BG_RE = /\bbg-state-(?:success|warning|error|info)\b/;
const BUTTON_LIKE_LINK_RE = /\b(?:inline-flex|flex|rounded-lg|rounded-xl|rounded-full|border|bg-|px-\d|py-\d)\b/;
const RESTING_UNDERLINE_RE = /(?<![a-zA-Z0-9_:-])underline\b/;

/**
 * Scan a TSX/JSX source string for WCAG 2.2 SC 1.4.1 violations:
 *  - color-only-dot: standalone rounded-full dot using bg-state-* without adjacent visible status text
 *  - low-contrast-inline-link: non-underlined inline prose link with < 3.0:1 link-to-prose contrast
 *    or missing hover/focus-visible underline
 */
export function scanSourceForColorOnlyViolations(code, filename, tokenTables) {
  const violations = [];
  const sourceFile = ts.createSourceFile(
    filename,
    code,
    ts.ScriptTarget.Latest,
    true,
    /\.(tsx|jsx)$/.test(filename) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );

  const isEditorialContext =
    /\bpublic-editorial\b/.test(code) || /\bbg-surface-950\b/.test(code);

  const visit = (node, parentJsx = null) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const tag = opening.tagName.getText(sourceFile);
      const classText = getClassNameText(opening, sourceFile);
      const line = sourceFile.getLineAndCharacterOfPosition(opening.getStart(sourceFile)).line + 1;

      // 1. Check standalone bg-state-* status dots
      if (
        (tag === 'span' || tag === 'div') &&
        /\brounded-full\b/.test(classText) &&
        DOT_SIZE_RE.test(classText) &&
        STATE_DOT_BG_RE.test(classText)
      ) {
        const isEmpty = ts.isJsxSelfClosingElement(node) || node.children.length === 0;
        const hasAdjacentLabel = hasVisibleTextSibling(parentJsx, node);
        if (isEmpty && !hasAdjacentLabel) {
          violations.push({
            rule: 'color-only-dot',
            file: filename,
            line,
            message: `Standalone bg-state-* status dot lacks adjacent visible status text or distinct icon shape (${classText.slice(0, 90)})`,
          });
        }
      }

      // 2. Check inline prose links (<Link> or <a>)
      if (
        (tag === 'Link' || tag === 'a') &&
        parentJsx &&
        ts.isJsxElement(parentJsx) &&
        hasSiblingProseText(parentJsx, node)
      ) {
        const usesSharedUtility = /\binline-prose-link\b/.test(classText);
        const hasRestingUnderline = RESTING_UNDERLINE_RE.test(classText);
        const isButtonLike = BUTTON_LIKE_LINK_RE.test(classText);

        if (!usesSharedUtility && !hasRestingUnderline && !isButtonLike) {
          const parentClassText = getClassNameText(parentJsx.openingElement, sourceFile);
          const themesToCheck = isEditorialContext ? ['editorial'] : ['light', 'dark'];

          let flagged = false;
          for (const themeName of themesToCheck) {
            const linkHex = resolveColorToken(classText, themeName, tokenTables);
            const proseHex = resolveColorToken(parentClassText, themeName, tokenTables);
            if (linkHex && proseHex) {
              const ratio = contrastRatio(linkHex, proseHex);
              if (Number.isFinite(ratio) && ratio < 3.0) {
                violations.push({
                  rule: 'low-contrast-inline-link',
                  file: filename,
                  line,
                  message: `Non-underlined inline prose link fails G183 (${themeName}: ${ratio.toFixed(2)}:1 < 3.0:1, link=${linkHex} vs prose=${proseHex}). Use .inline-prose-link or a resting underline.`,
                });
                flagged = true;
                break;
              }
            }
          }

          if (!flagged && (!/\bhover:underline\b/.test(classText) || !/\bfocus-visible:underline\b/.test(classText))) {
            violations.push({
              rule: 'low-contrast-inline-link',
              file: filename,
              line,
              message:
                'Non-underlined inline prose link must use .inline-prose-link or provide both hover:underline and focus-visible:underline with >= 3.0:1 link-to-prose contrast.',
            });
          }
        }
      }
    }

    const nextParent = ts.isJsxElement(node) ? node : parentJsx;
    ts.forEachChild(node, (child) => visit(child, nextParent));
  };

  visit(sourceFile, null);
  return violations;
}

function main() {
  const cssPath = path.resolve(REPO_ROOT, 'src/index.css');
  const cssText = fs.readFileSync(cssPath, 'utf8');
  const tokenTables = parseCssTokenTables(cssText);

  const cssErrors = verifyCssLinkTokens(cssText);
  const allViolations = [];

  for (const rel of REMEDIATED_TARGET_FILES) {
    const abs = path.resolve(REPO_ROOT, rel);
    const code = fs.readFileSync(abs, 'utf8');
    allViolations.push(...scanSourceForColorOnlyViolations(code, rel, tokenTables));
  }

  console.log('--- CapeWise WCAG 2.2 SC 1.4.1 / G183 Use of Color Verification ---');
  if (cssErrors.length === 0) {
    console.log('  ✔ CSS G183 link tokens & @utility inline-prose-link: PASS');
  } else {
    for (const err of cssErrors) console.log(`  ✖ ${err}`);
  }

  if (allViolations.length === 0) {
    console.log(`  ✔ Remediated target files (${REMEDIATED_TARGET_FILES.length}): 0 violations`);
  } else {
    for (const v of allViolations) {
      console.log(`  ✖ [${v.rule}] ${v.file}:${v.line} — ${v.message}`);
    }
  }

  if (cssErrors.length > 0 || allViolations.length > 0) {
    process.exit(1);
  }
  console.log('✔ All SC 1.4.1 Use of Color checks passed.');
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectRun) {
  main();
}
