/**
 * ============================================================
 * FILE: scripts/qa/verify-focus-reveal-and-tooltips.test.mjs
 * PURPOSE:
 *   Static accessibility regression test enforcing WCAG 2.2 SC 2.4.7
 *   (Focus Visible) and SC 1.4.13 (Content on Hover or Focus) across src/.
 *
 * RESPONSIBILITIES:
 *   - Fail if any interactive element (or container wrapping interactive
 *     elements) uses `opacity-0` (or responsive `*:opacity-0`) with
 *     `group-hover:opacity-100` without a focus-reveal class.
 *   - Fail if any JSX element renders `role="tooltip"` with
 *     `pointer-events-none`.
 *   - Verify `src/index.css` defines `@utility reveal-on-hover-or-focus`
 *     and `src/components/ui/Tooltip.tsx` portals `TooltipContent`.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:unit` to prevent hover-only interactive
 *   controls and non-compliant custom tooltips from regressing into src/.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const INTERACTIVE_TAGS = new Set([
  'button',
  'Button',
  'IconButton',
  'a',
  'Link',
  'NavLink',
  'input',
  'select',
  'textarea',
]);

const FOCUS_REVEAL_PATTERN =
  /\b(?:(?:[a-z0-9-]+:)?(?:group-focus-within:opacity-100|focus-within:opacity-100|focus-visible:opacity-100|focus:opacity-100|reveal-on-hover-or-focus))\b/;

const OPACITY_ZERO_PATTERN = /(?:^|\s)(?:[a-z0-9-]+:)?opacity-0(?:\s|$)/;
const GROUP_HOVER_REVEAL_PATTERN = /(?:^|\s)(?:[a-z0-9-]+:)?group-hover:opacity-100(?:\s|$)/;
const POINTER_EVENTS_NONE_PATTERN = /(?:^|\s)pointer-events-none(?:\s|$)/;

function getTagNameText(tagName) {
  if (ts.isIdentifier(tagName)) return tagName.text;
  if (ts.isPropertyAccessExpression(tagName)) return tagName.getText();
  return '';
}

function extractStringLiterals(node) {
  const parts = [];
  function walk(n) {
    if (!n) return;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      parts.push(n.text);
      return;
    }
    if (ts.isTemplateExpression(n)) {
      parts.push(n.head.text);
      for (const span of n.templateSpans) {
        walk(span.expression);
        parts.push(span.literal.text);
      }
      return;
    }
    ts.forEachChild(n, walk);
  }
  walk(node);
  return parts.join(' ');
}

function getJsxAttributeString(openingEl, attrName) {
  for (const prop of openingEl.attributes.properties) {
    if (!ts.isJsxAttribute(prop)) continue;
    if (prop.name.getText() !== attrName) continue;
    if (!prop.initializer) return '';
    if (ts.isStringLiteral(prop.initializer)) return prop.initializer.text;
    if (ts.isJsxExpression(prop.initializer) && prop.initializer.expression) {
      return extractStringLiterals(prop.initializer.expression);
    }
  }
  return null;
}

function containsInteractiveDescendant(node) {
  let found = false;
  function walk(n) {
    if (found) return;
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = getTagNameText(n.tagName);
      if (INTERACTIVE_TAGS.has(tag)) {
        found = true;
        return;
      }
      const role = getJsxAttributeString(n, 'role');
      if (role && ['button', 'link', 'menuitem', 'tab', 'checkbox', 'switch'].includes(role)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(n, walk);
  }
  if (ts.isJsxElement(node)) {
    for (const child of node.children) {
      walk(child);
      if (found) return true;
    }
  }
  return false;
}

export function scanTsxSource(code, filePath) {
  const violations = [];
  const sourceFile = ts.createSourceFile(
    filePath,
    code,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );

  function checkElement(openingEl, fullNode) {
    const className = getJsxAttributeString(openingEl, 'className') || '';
    const role = getJsxAttributeString(openingEl, 'role') || '';
    const tag = getTagNameText(openingEl.tagName);
    const { line } = sourceFile.getLineAndCharacterOfPosition(openingEl.getStart(sourceFile));

    if (role === 'tooltip' && POINTER_EVENTS_NONE_PATTERN.test(className)) {
      violations.push({
        file: filePath,
        line: line + 1,
        rule: 'no-pointer-events-none-tooltip',
        message: `Element <${tag} role="tooltip"> uses pointer-events-none (violates WCAG 2.2 SC 1.4.13). Use Radix Tooltip from src/components/ui/Tooltip.tsx.`,
      });
    }

    if (OPACITY_ZERO_PATTERN.test(className) && GROUP_HOVER_REVEAL_PATTERN.test(className)) {
      if (!FOCUS_REVEAL_PATTERN.test(className)) {
        const isSelfInteractive = INTERACTIVE_TAGS.has(tag);
        const wrapsInteractive = fullNode ? containsInteractiveDescendant(fullNode) : false;
        if (isSelfInteractive || wrapsInteractive) {
          violations.push({
            file: filePath,
            line: line + 1,
            rule: 'require-focus-reveal',
            message: `Interactive control/container <${tag}> uses opacity-0 + group-hover:opacity-100 without focus-reveal classes (violates WCAG 2.2 SC 2.4.7). Use reveal-on-hover-or-focus or group-focus-within/focus-visible opacity-100.`,
          });
        }
      }
    }
  }

  function walk(node) {
    if (ts.isJsxElement(node)) {
      checkElement(node.openingElement, node);
    } else if (ts.isJsxSelfClosingElement(node)) {
      checkElement(node, null);
    }
    ts.forEachChild(node, walk);
  }

  walk(sourceFile);
  return violations;
}

function collectTsxFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name === 'dist') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

test('static scanner flags hover-only interactive controls and pointer-events-none tooltips', () => {
  const badButton = `
    export const BadBtn = () => (
      <div className="group">
        <button className="opacity-0 group-hover:opacity-100">Delete</button>
      </div>
    );
  `;
  const badContainer = `
    export const BadGroup = () => (
      <div className="group">
        <div className="opacity-100 sm:opacity-0 group-hover:opacity-100">
          <button type="button">Edit</button>
        </div>
      </div>
    );
  `;
  const badTooltip = `
    export const BadTip = () => (
      <span role="tooltip" className="opacity-0 group-hover:opacity-100 pointer-events-none">Help</span>
    );
  `;

  assert.equal(scanTsxSource(badButton, 'BadBtn.tsx')[0]?.rule, 'require-focus-reveal');
  assert.equal(scanTsxSource(badContainer, 'BadGroup.tsx')[0]?.rule, 'require-focus-reveal');
  assert.equal(scanTsxSource(badTooltip, 'BadTip.tsx')[0]?.rule, 'no-pointer-events-none-tooltip');
});

test('static scanner allows focus-reveal controls and decorative non-interactive overlays', () => {
  const goodUtility = `
    export const GoodUtility = () => (
      <div className="group">
        <button type="button" className="reveal-on-hover-or-focus">Remove</button>
      </div>
    );
  `;
  const goodExplicit = `
    export const GoodExplicit = () => (
      <div className="group">
        <div className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
          <button type="button">Edit</button>
        </div>
      </div>
    );
  `;
  const decorativeOverlay = `
    export const Glare = () => (
      <div className="pointer-events-none opacity-0 group-hover:opacity-100" />
    );
  `;
  const nonInteractiveCaption = `
    export const Caption = () => (
      <div className="opacity-0 group-hover:opacity-100">
        <span>Photo title</span>
      </div>
    );
  `;

  assert.deepEqual(scanTsxSource(goodUtility, 'GoodUtility.tsx'), []);
  assert.deepEqual(scanTsxSource(goodExplicit, 'GoodExplicit.tsx'), []);
  assert.deepEqual(scanTsxSource(decorativeOverlay, 'Glare.tsx'), []);
  assert.deepEqual(scanTsxSource(nonInteractiveCaption, 'Caption.tsx'), []);
});

test('zero hover-only interactive controls or pointer-events-none tooltips exist in src/', () => {
  const srcDir = path.resolve(process.cwd(), 'src');
  const files = collectTsxFiles(srcDir);
  const allViolations = [];

  for (const file of files) {
    const code = fs.readFileSync(file, 'utf8');
    const rel = path.relative(process.cwd(), file);
    allViolations.push(...scanTsxSource(code, rel));
  }

  assert.deepEqual(
    allViolations,
    [],
    `Found hover-only interactive controls or non-compliant tooltips:\n${allViolations
      .map((v) => `  - ${v.file}:${v.line} [${v.rule}] ${v.message}`)
      .join('\n')}`
  );
});

test('shared reveal-on-hover-or-focus utility and portaled Tooltip primitive are configured', () => {
  const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
  assert.match(css, /@utility\s+reveal-on-hover-or-focus\b/);

  const tooltip = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ui/Tooltip.tsx'),
    'utf8'
  );
  assert.match(tooltip, /TooltipPrimitive\.Portal/);
  assert.match(tooltip, /z-\[var\(--z-tooltip,60\)\]/);

  const shell = fs.readFileSync(
    path.resolve(process.cwd(), 'src/layouts/AppRouteShell.tsx'),
    'utf8'
  );
  assert.match(shell, /<TooltipProvider\b/);
  assert.match(shell, /delayDuration=\{200\}/);
  assert.match(shell, /disableHoverableContent=\{false\}/);
});
