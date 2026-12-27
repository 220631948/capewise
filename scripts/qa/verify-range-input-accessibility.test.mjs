/**
 * ============================================================
 * FILE: scripts/qa/verify-range-input-accessibility.test.mjs
 * PURPOSE:
 *   Static accessibility regression test ensuring every shipped native
 *   `<input type="range">` across `src/` exposes both a programmatic
 *   accessible name and a non-empty `aria-valuetext`.
 *
 * RESPONSIBILITIES:
 *   - Parse all non-test `.tsx` files under `src/` with `@typescript-eslint/parser`.
 *   - Verify every `<input type="range">` declares a programmatic name via
 *     `aria-label`, `aria-labelledby`, a matching `<label htmlFor>` / `<Label htmlFor>`,
 *     or an enclosing `<label>` / `<Label>` ancestor (WCAG 2.2 SC 4.1.2, F68/F111).
 *   - Verify every `<input type="range">` declares a non-empty `aria-valuetext`.
 *   - Verify all `<Slider>` wrapper call sites in `src/components/map/SymbologyPanel.tsx`
 *     supply both a programmatic name and a non-empty `aria-valuetext`.
 *   - Self-test the validator against synthetic TSX fixtures missing labels,
 *     missing `aria-valuetext`, or supplying empty attributes.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   WCAG 2.2 SC 4.1.2 (Name, Role, Value — Level A) regressions on range sliders.
 *
 * KEY ELEMENTS:
 *   - auditRangeInputsInSource(): AST-based validator for `<input type="range">`
 *   - auditSymbologySliderCallSites(): AST-based validator for `SymbologyPanel.tsx` `<Slider>` sites
 *   - collectNonTestTsxFiles(): recursive walker for `src/**\/*.tsx`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @typescript-eslint/parser
 *
 * DATA FLOW:
 *   Input:  Non-test `.tsx` source files under `src/` and synthetic TSX fixtures
 *   Output: TAP test assertions via `node:test`; non-zero exit on any regression
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to guard programmatic labels and `aria-valuetext` across
 *     all 37 `<input type="range">` controls and 13 `SymbologyPanel` `<Slider>` sites.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import tsParser from '@typescript-eslint/parser';

const ROOT = process.cwd();

function parseTsx(source, filePath = 'TestComponent.tsx') {
  return tsParser.parse(source, {
    filePath,
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
    loc: true,
    range: true,
  });
}

function walkAst(node, visitor, ancestors = []) {
  if (!node || typeof node !== 'object') return;
  visitor(node, ancestors);
  const nextAncestors = [...ancestors, node];
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) {
        if (item && typeof item === 'object' && typeof item.type === 'string') {
          walkAst(item, visitor, nextAncestors);
        }
      }
    } else if (child && typeof child === 'object' && typeof child.type === 'string') {
      walkAst(child, visitor, nextAncestors);
    }
  }
}

function getJsxAttribute(openingElement, name) {
  if (!openingElement || !Array.isArray(openingElement.attributes)) return null;
  return (
    openingElement.attributes.find(
      (attr) => attr.type === 'JSXAttribute' && attr.name?.name === name
    ) ?? null
  );
}

function getStaticStringValue(attr) {
  if (!attr || !attr.value) return null;
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return attr.value.value;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (expr?.type === 'Literal' && typeof expr.value === 'string') {
      return expr.value;
    }
    if (expr?.type === 'TemplateLiteral' && expr.expressions.length === 0) {
      return expr.quasis[0]?.value?.cooked ?? '';
    }
  }
  return null;
}

function hasNonEmptyAttributeValue(attr) {
  if (!attr || !attr.value) return false;
  if (attr.value.type === 'Literal') {
    return typeof attr.value.value === 'string' && attr.value.value.trim().length > 0;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (!expr || expr.type === 'JSXEmptyExpression') return false;
    if (expr.type === 'Identifier' && expr.name === 'undefined') return false;
    if (expr.type === 'Literal') {
      if (expr.value === null || expr.value === undefined) return false;
      if (typeof expr.value === 'string') return expr.value.trim().length > 0;
      return true;
    }
    if (expr.type === 'TemplateLiteral' && expr.expressions.length === 0) {
      return (expr.quasis[0]?.value?.cooked ?? '').trim().length > 0;
    }
    return true;
  }
  return false;
}

function getNormalizedAttrKey(attr, source) {
  if (!attr || !attr.value) return null;
  const staticStr = getStaticStringValue(attr);
  if (staticStr !== null) {
    const trimmed = staticStr.trim();
    return trimmed.length > 0 ? `lit:${trimmed}` : null;
  }
  if (attr.value.type === 'JSXExpressionContainer' && attr.value.expression?.range) {
    const [start, end] = attr.value.expression.range;
    const raw = source.slice(start, end).replace(/\s+/g, '');
    return raw.length > 0 ? `expr:${raw}` : null;
  }
  return null;
}

function isInsideLabelAncestor(ancestors) {
  return ancestors.some(
    (ancestor) =>
      ancestor.type === 'JSXElement' &&
      ancestor.openingElement?.name?.type === 'JSXIdentifier' &&
      (ancestor.openingElement.name.name === 'label' ||
        ancestor.openingElement.name.name === 'Label')
  );
}

/**
 * Audits all `<input type="range">` elements in a TSX source string.
 * Returns `{ count, violations }`.
 */
function auditRangeInputsInSource(source, filePath = 'TestComponent.tsx') {
  const ast = parseTsx(source, filePath);
  const labelHtmlForKeys = new Set();

  walkAst(ast, (node) => {
    if (
      node.type === 'JSXOpeningElement' &&
      node.name?.type === 'JSXIdentifier' &&
      (node.name.name === 'label' || node.name.name === 'Label')
    ) {
      const htmlForAttr = getJsxAttribute(node, 'htmlFor');
      const key = getNormalizedAttrKey(htmlForAttr, source);
      if (key) labelHtmlForKeys.add(key);
    }
  });

  let count = 0;
  const violations = [];

  walkAst(ast, (node, ancestors) => {
    if (
      node.type !== 'JSXOpeningElement' ||
      node.name?.type !== 'JSXIdentifier' ||
      node.name.name !== 'input'
    ) {
      return;
    }

    const typeAttr = getJsxAttribute(node, 'type');
    if (getStaticStringValue(typeAttr) !== 'range') return;

    count += 1;
    const line = node.loc?.start?.line ?? 0;

    const ariaLabelAttr = getJsxAttribute(node, 'aria-label');
    const ariaLabelledByAttr = getJsxAttribute(node, 'aria-labelledby');
    const idAttr = getJsxAttribute(node, 'id');
    const idKey = getNormalizedAttrKey(idAttr, source);

    const hasProgrammaticName =
      hasNonEmptyAttributeValue(ariaLabelAttr) ||
      hasNonEmptyAttributeValue(ariaLabelledByAttr) ||
      (idKey !== null && labelHtmlForKeys.has(idKey)) ||
      isInsideLabelAncestor(ancestors);

    if (!hasProgrammaticName) {
      violations.push(
        `${filePath}:${line}: <input type="range"> is missing a programmatic accessible name (aria-label, aria-labelledby, matching <label htmlFor>, or enclosing <label>)`
      );
    }

    const ariaValueTextAttr = getJsxAttribute(node, 'aria-valuetext');
    if (!hasNonEmptyAttributeValue(ariaValueTextAttr)) {
      violations.push(
        `${filePath}:${line}: <input type="range"> is missing a non-empty aria-valuetext attribute`
      );
    }
  });

  return { count, violations };
}

/**
 * Audits all `<Slider ... />` wrapper call sites in SymbologyPanel.tsx.
 */
function auditSymbologySliderCallSites(source, filePath) {
  const ast = parseTsx(source, filePath);
  const fieldRowHtmlForKeys = new Set();

  walkAst(ast, (node) => {
    if (
      node.type === 'JSXOpeningElement' &&
      node.name?.type === 'JSXIdentifier' &&
      node.name.name === 'FieldRow'
    ) {
      const htmlForAttr = getJsxAttribute(node, 'htmlFor');
      const key = getNormalizedAttrKey(htmlForAttr, source);
      if (key) fieldRowHtmlForKeys.add(key);
    }
  });

  let count = 0;
  const violations = [];

  walkAst(ast, (node) => {
    if (
      node.type !== 'JSXOpeningElement' ||
      node.name?.type !== 'JSXIdentifier' ||
      node.name.name !== 'Slider'
    ) {
      return;
    }

    count += 1;
    const line = node.loc?.start?.line ?? 0;
    const ariaLabelAttr = getJsxAttribute(node, 'aria-label');
    const ariaLabelledByAttr = getJsxAttribute(node, 'aria-labelledby');
    const idAttr = getJsxAttribute(node, 'id');
    const idKey = getNormalizedAttrKey(idAttr, source);
    const ariaValueTextAttr = getJsxAttribute(node, 'aria-valuetext');

    const hasName =
      hasNonEmptyAttributeValue(ariaLabelAttr) ||
      hasNonEmptyAttributeValue(ariaLabelledByAttr) ||
      (idKey !== null && fieldRowHtmlForKeys.has(idKey));

    if (!hasName) {
      violations.push(
        `${filePath}:${line}: <Slider> call site is missing a programmatic name (aria-label, aria-labelledby, or id linked to FieldRow htmlFor)`
      );
    }
    if (!hasNonEmptyAttributeValue(ariaValueTextAttr)) {
      violations.push(
        `${filePath}:${line}: <Slider> call site is missing a non-empty aria-valuetext prop`
      );
    }
  });

  return { count, violations };
}

function collectNonTestTsxFiles(dirPath, out = []) {
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      collectNonTestTsxFiles(fullPath, out);
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.tsx') &&
      !entry.name.endsWith('.test.tsx') &&
      !entry.name.endsWith('.spec.tsx') &&
      !entry.name.endsWith('.stories.tsx')
    ) {
      out.push(fullPath);
    }
  }
  return out;
}

test('auditRangeInputsInSource catches missing programmatic labels, missing aria-valuetext, and empty attributes', () => {
  const missingLabel = auditRangeInputsInSource(
    'const A = ({ v }: { v: number }) => <input type="range" value={v} aria-valuetext={`${v}%`} />;',
    'MissingLabel.tsx'
  );
  assert.equal(missingLabel.count, 1);
  assert.equal(missingLabel.violations.length, 1);
  assert.match(missingLabel.violations[0], /missing a programmatic accessible name/);

  const missingValueText = auditRangeInputsInSource(
    'const B = ({ v }: { v: number }) => <input type="range" value={v} aria-label="Opacity" />;',
    'MissingValueText.tsx'
  );
  assert.equal(missingValueText.count, 1);
  assert.equal(missingValueText.violations.length, 1);
  assert.match(missingValueText.violations[0], /missing a non-empty aria-valuetext/);

  const emptyAttrs = auditRangeInputsInSource(
    'const C = ({ v }: { v: number }) => <input type="range" value={v} aria-label="   " aria-valuetext="" />;',
    'EmptyAttrs.tsx'
  );
  assert.equal(emptyAttrs.count, 1);
  assert.equal(emptyAttrs.violations.length, 2);

  const validPatterns = auditRangeInputsInSource(
    `
      const Valid = ({ v, id }: { v: number; id: string }) => (
        <div>
          <input type="range" value={v} aria-label="Opacity" aria-valuetext={\`\${v}%\`} />
          <span id="lbl">Weight</span>
          <input type="range" value={v} aria-labelledby="lbl" aria-valuetext={\`\${v} out of 10\`} />
          <label htmlFor="fixed-id">Height</label>
          <input id="fixed-id" type="range" value={v} aria-valuetext={\`\${v} metres\`} />
          <label htmlFor={id}>Value</label>
          <input id={id} type="range" value={v} aria-valuetext={\`R \${v}\`} />
          <label>
            Score
            <input type="range" value={v} aria-valuetext={\`\${v} out of 5\`} />
          </label>
        </div>
      );
    `,
    'ValidPatterns.tsx'
  );
  assert.equal(validPatterns.count, 5);
  assert.deepStrictEqual(validPatterns.violations, []);
});

test('every shipped <input type="range"> under src/ declares a programmatic name and aria-valuetext', () => {
  const srcDir = path.resolve(ROOT, 'src');
  const files = collectNonTestTsxFiles(srcDir);
  let totalInputs = 0;
  let filesWithRangeInputs = 0;
  const allViolations = [];

  for (const absPath of files) {
    const relPath = path.relative(ROOT, absPath);
    const source = fs.readFileSync(absPath, 'utf8');
    if (!source.includes('range')) continue;

    const { count, violations } = auditRangeInputsInSource(source, relPath);
    if (count > 0) {
      filesWithRangeInputs += 1;
      totalInputs += count;
    }
    allViolations.push(...violations);
  }

  assert.ok(
    totalInputs >= 37,
    `Expected at least 37 <input type="range"> controls across src/, found ${totalInputs}`
  );
  assert.ok(
    filesWithRangeInputs >= 20,
    `Expected at least 20 files with <input type="range"> controls, found ${filesWithRangeInputs}`
  );
  assert.deepStrictEqual(allViolations, [], allViolations.join('\n'));
});

test('all 13 <Slider> call sites in SymbologyPanel.tsx pass a programmatic name and aria-valuetext', () => {
  const relPath = 'src/components/map/SymbologyPanel.tsx';
  const source = fs.readFileSync(path.resolve(ROOT, relPath), 'utf8');
  const { count, violations } = auditSymbologySliderCallSites(source, relPath);

  assert.equal(count, 13, `Expected 13 <Slider> call sites in ${relPath}, found ${count}`);
  assert.deepStrictEqual(violations, [], violations.join('\n'));
});
