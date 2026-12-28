/**
 * ============================================================
 * FILE: scripts/qa/verify-disclosure-toggle-aria.test.mjs
 * PURPOSE:
 *   Static TypeScript AST regression test enforcing WCAG 2.2 SC 4.1.2
 *   (Name, Role, Value) ARIA state exposure on disclosure triggers and
 *   toggle / filter / mode buttons across `src/`.
 *
 * RESPONSIBILITIES:
 *   - Parse all non-test `.tsx` files under `src/` with the TypeScript
 *     Compiler API (`ts.createSourceFile`).
 *   - Flag disclosure triggers (`<button>`, `<Button>`, `<IconButton>`)
 *     that toggle/set collapsible, expandable, or minimizable UI state
 *     without `aria-expanded`.
 *   - Flag inverted `aria-expanded={isMinimized}` or
 *     `aria-expanded={isCollapsed}` bindings that forget boolean negation.
 *   - Flag toggle, filter, and mode buttons that visually reflect active
 *     or selected state without `aria-pressed` (or an equivalent native /
 *     widget state attribute such as `aria-expanded`, `aria-current`,
 *     `aria-checked`, or `aria-selected`).
 *   - Provide synthetic AST unit tests verifying both positive (flagged)
 *     and negative (allowed) patterns.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` to prevent regressions against
 *   WCAG 2.2 SC 4.1.2 (Name, Role, Value — Level A).
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const SRC_ROOT = path.resolve(process.cwd(), 'src');
const TARGET_TAGS = new Set(['button', 'Button', 'IconButton']);
const WIDGET_ROLES = new Set([
  'tab',
  'switch',
  'checkbox',
  'radio',
  'option',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem',
  'combobox',
]);

/**
 * Recursively collect all non-test `.tsx` files under a directory.
 */
function collectTsxFiles(dir, out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') {
        continue;
      }
      collectTsxFiles(fullPath, out);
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

function getTagName(node) {
  const tag = node.tagName;
  if (ts.isIdentifier(tag)) {
    return tag.text;
  }
  return null;
}

function getJsxAttrMap(openingLike) {
  const attrs = new Map();
  let hasSpread = false;
  for (const prop of openingLike.attributes.properties) {
    if (ts.isJsxAttribute(prop)) {
      const name = ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText();
      attrs.set(name, prop);
    } else if (ts.isJsxSpreadAttribute(prop)) {
      hasSpread = true;
    }
  }
  return { attrs, hasSpread };
}

function getStringLiteralValue(attr) {
  if (!attr || !attr.initializer) return null;
  if (ts.isStringLiteral(attr.initializer)) {
    return attr.initializer.text;
  }
  if (
    ts.isJsxExpression(attr.initializer) &&
    attr.initializer.expression &&
    ts.isStringLiteral(attr.initializer.expression)
  ) {
    return attr.initializer.expression.text;
  }
  return null;
}

function getAttrExprText(attr, sourceFile) {
  if (!attr || !attr.initializer) return '';
  if (ts.isStringLiteral(attr.initializer)) {
    return attr.initializer.text;
  }
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    return attr.initializer.expression.getText(sourceFile);
  }
  return '';
}

/**
 * Check whether an `aria-expanded` expression directly binds an un-negated
 * inverted flag such as `isMinimized` or `isCollapsed`.
 */
function isInvertedExpandedBinding(attr, sourceFile) {
  if (!attr || !attr.initializer || !ts.isJsxExpression(attr.initializer)) {
    return false;
  }
  const expr = attr.initializer.expression;
  if (!expr) return false;
  // Unwrap parenthesized expressions
  let unwrapped = expr;
  while (ts.isParenthesizedExpression(unwrapped)) {
    unwrapped = unwrapped.expression;
  }
  if (ts.isIdentifier(unwrapped)) {
    return /^(is)?(Minimized|Collapsed)$|Collapsed$|Minimized$/.test(unwrapped.text);
  }
  if (ts.isPropertyAccessExpression(unwrapped)) {
    const text = unwrapped.name.getText(sourceFile);
    return /^(is)?(Minimized|Collapsed)$|Collapsed$|Minimized$/.test(text);
  }
  return false;
}

/**
 * Patterns in `onClick` that strongly indicate a disclosure trigger toggling
 * an inline panel, accordion, drawer, sidebar, legend, or minimized HUD.
 */
const DISCLOSURE_ONCLICK_RE =
  /\b(set(?:Is)?(?:Expanded|Collapsed|Minimized|Open|Show\w+|LegendOpen|MobileMenuOpen|EvidenceExpanded|ScenarioOpen|Checklist|SchemaGuide|ComplianceDetails)|toggle(?:Expand\w*|Collapse\w*|Minimize\w*|Sidebar|Panel|Drawer|Legend|Menu|Details|Accordion|Section)|onToggle(?:Sidebar|Minimized|Collapse\w*|Expand\w*|Open|Legend|Menu))\s*\(/i;

const DISCLOSURE_CALLBACK_PROP_RE =
  /^(onToggle(?:Sidebar|Minimized|Collapse\w*|Expand\w*|Legend|Menu)|toggle(?:Expand\w*|Collapse\w*|Minimize\w*|Sidebar|Panel|Menu))$/;

/**
 * Pure modal/dialog/confirmation open/close handlers are excluded from
 * disclosure checks (they open a modal dialog rather than expanding an inline
 * disclosure region, or they are the Close/Cancel button inside a panel).
 */
const MODAL_OR_DIALOG_HANDLER_RE =
  /\bset(?:Is|Show)?\w*(?:Modal|Dialog|Palette|Confirm|Prompt|Picker|Upload|Capture|Export|Report|Delete|Create|Add|Edit|Import|Wizard|Tour|Onboarding)(?:Open)?\s*\(/i;

const CLOSE_LABEL_RE = /\b(close|dismiss|cancel|done|back|esc|collapse)\b/i;

/**
 * Patterns in `className` or `variant` that indicate stateful toggle, filter,
 * or mode selection styling.
 */
const TOGGLE_STATE_IN_STYLE_RE =
  /\b(isSelected|isActive|isPlaying|isFullScreen|isLayerActive|is3dEnvelopeActive|isScratchpadVisible|isAllActive|showBuffer|maskToProject|selectedFilter|filterType|statusFilter|priorityFilter|selectedCategory|selectedZoningCategory|selectedRole|selectedRoleFilter|selectedYear|selectedTemplateId|selectedSite|activeRoof|activeMode|analyticMode|browseMode|heightMode|formType|pythonSubTab|activeRelationalTab|themeAccent|bufferRadiusMeters|resultFilter|selectedBits|activeParcel\.erfNumber|config\.distributor)\b/;

/**
 * Non-toggle conditional styling signals (loading, disabled, copy confirmation,
 * error/warning, validation) that should NOT be treated as toggle buttons.
 */
const NON_TOGGLE_STYLE_RE =
  /\b(isLoading|loading|isSubmitting|submitting|isSaving|saving|copied|isCopied|disabled|isDisabled|hasError|error|isPending|pending|isDeleting|deleting|isExporting|exporting|isRunning|running|isSearching|searching|isRefreshing|refreshing)\b/i;

/**
 * Patterns in `onClick` that indicate a direct boolean toggle button (not a
 * one-way reset button like "Clear all filters" or "Switch to General Mode").
 */
const TOGGLE_ONCLICK_RE =
  /\b(setIsPlaying|setIsFullScreen|setShowBuffer|setMaskToProject|setIsScratchpadVisible|toggleBit|handleBatchToggleGroup|onToggleSetbacks|onToggle3DEnvelope)\b/;

function getJsxElementText(openingLike, sourceFile) {
  const parent = openingLike.parent;
  if (!parent || !ts.isJsxElement(parent)) return '';
  let text = '';
  for (const child of parent.children) {
    if (ts.isJsxText(child)) {
      text += ` ${child.getText(sourceFile).trim()}`;
    }
  }
  return text.trim();
}

/**
 * Analyze a single TSX source string and return an array of WCAG 4.1.2 findings.
 */
export function analyzeSource(sourceText, filePath = 'TestComponent.tsx') {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );

  const findings = [];

  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tagName = getTagName(node);
      if (tagName && TARGET_TAGS.has(tagName)) {
        const { attrs } = getJsxAttrMap(node);

        // Skip Radix `asChild` wrapper triggers and composite widget roles
        if (attrs.has('asChild')) {
          ts.forEachChild(node, visit);
          return;
        }
        const roleVal = getStringLiteralValue(attrs.get('role'));
        if (roleVal && WIDGET_ROLES.has(roleVal)) {
          ts.forEachChild(node, visit);
          return;
        }

        const line =
          sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

        const hasAriaExpanded = attrs.has('aria-expanded');
        const hasAriaPressed = attrs.has('aria-pressed');
        const hasAriaCurrent = attrs.has('aria-current');
        const hasAriaChecked = attrs.has('aria-checked');
        const hasAriaSelected = attrs.has('aria-selected');
        const hasAriaHasPopup = attrs.has('aria-haspopup');
        const hasAnyStateAttr =
          hasAriaExpanded ||
          hasAriaPressed ||
          hasAriaCurrent ||
          hasAriaChecked ||
          hasAriaSelected;

        // Rule 1: Inverted aria-expanded binding (e.g. aria-expanded={isMinimized})
        if (hasAriaExpanded && isInvertedExpandedBinding(attrs.get('aria-expanded'), sourceFile)) {
          findings.push({
            rule: 'inverted-aria-expanded',
            filePath,
            line,
            tagName,
            message: `Inverted aria-expanded binding (${getAttrExprText(attrs.get('aria-expanded'), sourceFile)}). Use negated boolean (e.g. !isMinimized / !isCollapsed).`,
          });
        }

        const onClickText = getAttrExprText(attrs.get('onClick'), sourceFile);
        const classNameText = getAttrExprText(attrs.get('className'), sourceFile);
        const variantText = getAttrExprText(attrs.get('variant'), sourceFile);
        const labelText = [
          getAttrExprText(attrs.get('aria-label'), sourceFile),
          getAttrExprText(attrs.get('label'), sourceFile),
          getAttrExprText(attrs.get('title'), sourceFile),
          getJsxElementText(node, sourceFile),
        ]
          .filter(Boolean)
          .join(' ');

        // Rule 2: Disclosure triggers missing aria-expanded
        const isModalOpenClose = MODAL_OR_DIALOG_HANDLER_RE.test(onClickText);
        const isPureCloseCall =
          /\bset\w*(?:Open|Expanded|Show\w*)\s*\(\s*false\s*\)/.test(onClickText) &&
          (CLOSE_LABEL_RE.test(labelText) || /\b(clear|reset)\b/i.test(labelText));
        const isPureOpenModalCall =
          /\bset(?:Is)?Open\s*\(\s*true\s*\)/.test(onClickText) && hasAriaHasPopup;

        const looksLikeDisclosure =
          onClickText &&
          !isModalOpenClose &&
          !isPureCloseCall &&
          !isPureOpenModalCall &&
          (DISCLOSURE_ONCLICK_RE.test(onClickText) ||
            DISCLOSURE_CALLBACK_PROP_RE.test(onClickText.trim()));

        if (looksLikeDisclosure && !hasAriaExpanded && !hasAriaPressed && !hasAriaHasPopup) {
          findings.push({
            rule: 'missing-aria-expanded',
            filePath,
            line,
            tagName,
            message: `Disclosure trigger <${tagName}> toggles panel/accordion visibility without aria-expanded.`,
          });
        }

        // Rule 3: Toggle / filter / mode buttons missing aria-pressed
        const styleText = `${classNameText} ${variantText}`;
        const hasConditionalStyle =
          (classNameText.includes('?') || variantText.includes('?') || classNameText.includes('&&')) &&
          !NON_TOGGLE_STYLE_RE.test(styleText);

        const looksLikeStatefulToggle =
          (hasConditionalStyle && TOGGLE_STATE_IN_STYLE_RE.test(styleText)) ||
          (onClickText && TOGGLE_ONCLICK_RE.test(onClickText));

        if (looksLikeStatefulToggle && !hasAnyStateAttr) {
          findings.push({
            rule: 'missing-aria-pressed',
            filePath,
            line,
            tagName,
            message: `Toggle/filter/mode <${tagName}> reflects active state without aria-pressed.`,
          });
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return findings;
}

test('AST check flags disclosure triggers missing aria-expanded', () => {
  const invalidCases = [
    `const A = () => <button type="button" onClick={() => setIsExpanded(!isExpanded)}>Details</button>;`,
    `const B = () => <Button type="button" onClick={() => setShowSettings((prev) => !prev)}>Settings</Button>;`,
    `const C = () => <IconButton icon={ChevronDown} label="Collapse" onClick={() => setIsMinimized(!isMinimized)} />;`,
    `const D = () => <button type="button" onClick={onToggleSidebar}>Sidebar</button>;`,
  ];

  for (const code of invalidCases) {
    const findings = analyzeSource(code);
    assert.ok(
      findings.some((f) => f.rule === 'missing-aria-expanded'),
      `Expected missing-aria-expanded finding for: ${code}, got ${JSON.stringify(findings)}`
    );
  }
});

test('AST check flags inverted aria-expanded bindings on isMinimized / isCollapsed', () => {
  const invalidCases = [
    `const A = () => <button type="button" aria-expanded={isMinimized} onClick={() => setIsMinimized(!isMinimized)}>HUD</button>;`,
    `const B = () => <button type="button" aria-expanded={isCollapsed} onClick={() => setIsCollapsed(!isCollapsed)}>Sidebar</button>;`,
    `const C = () => <IconButton icon={PanelLeft} label="Expand" aria-expanded={leftCollapsed} onClick={() => setLeftCollapsed(false)} />;`,
  ];

  for (const code of invalidCases) {
    const findings = analyzeSource(code);
    assert.ok(
      findings.some((f) => f.rule === 'inverted-aria-expanded'),
      `Expected inverted-aria-expanded finding for: ${code}, got ${JSON.stringify(findings)}`
    );
  }
});

test('AST check flags toggle, filter, and mode buttons missing aria-pressed', () => {
  const invalidCases = [
    `const A = () => <button type="button" onClick={() => setFilterType(t)} className={filterType === t ? 'active' : 'idle'}>{t}</button>;`,
    `const B = () => <Button type="button" variant={isSelected ? 'default' : 'outline'} onClick={() => select(id)}>Site</Button>;`,
    `const C = () => <button type="button" onClick={() => setIsPlaying(!isPlaying)}>Play</button>;`,
    `const D = () => <IconButton icon={Eye} label="Toggle all" onClick={handleBatchToggleGroup} />;`,
  ];

  for (const code of invalidCases) {
    const findings = analyzeSource(code);
    assert.ok(
      findings.some((f) => f.rule === 'missing-aria-pressed'),
      `Expected missing-aria-pressed finding for: ${code}, got ${JSON.stringify(findings)}`
    );
  }
});

test('AST check allows compliant disclosure, toggle, stepper, and modal buttons', () => {
  const validCases = [
    `const A = () => <button type="button" aria-expanded={isExpanded} aria-controls={panelId} onClick={() => setIsExpanded(!isExpanded)}>Details</button>;`,
    `const B = () => <button type="button" aria-expanded={!isMinimized} onClick={() => setIsMinimized(!isMinimized)}>HUD</button>;`,
    `const C = () => <button type="button" aria-pressed={filterType === t} onClick={() => setFilterType(t)} className={filterType === t ? 'active' : 'idle'}>{t}</button>;`,
    `const D = () => <button type="button" aria-current={currentStep === s ? 'step' : undefined} onClick={() => setCurrentStep(s)} className={currentStep === s ? 'active' : 'idle'}>Step</button>;`,
    `const E = () => <Button type="button" onClick={() => setCaptureDialogOpen(true)}>New Site</Button>;`,
    `const F = () => <button type="button" role="tab" aria-selected={isActive} onClick={() => setActive(id)} className={isActive ? 'a' : 'b'}>Tab</button>;`,
    `const G = () => <button type="button" aria-label="Close panel" onClick={() => setIsOpen(false)}>Close</button>;`,
  ];

  for (const code of validCases) {
    const findings = analyzeSource(code);
    assert.equal(
      findings.length,
      0,
      `Expected 0 findings for valid case: ${code}, got ${JSON.stringify(findings)}`
    );
  }
});

test('all non-test TSX files under src/ satisfy disclosure and toggle ARIA state rules', () => {
  const files = collectTsxFiles(SRC_ROOT);
  assert.ok(files.length > 0, 'Expected to scan TSX files under src/');

  const allFindings = [];
  for (const filePath of files) {
    const relPath = path.relative(process.cwd(), filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    const findings = analyzeSource(content, relPath);
    allFindings.push(...findings);
  }

  assert.equal(
    allFindings.length,
    0,
    `Found ${allFindings.length} disclosure/toggle ARIA violation(s) under src/:\n${allFindings
      .map((f) => `  - [${f.rule}] ${f.filePath}:${f.line} <${f.tagName}>: ${f.message}`)
      .join('\n')}`
  );
});
