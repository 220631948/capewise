/**
 * ============================================================
 * FILE: scripts/qa/verify-live-region-banners.test.mjs
 * PURPOSE:
 *   Static accessibility regression test enforcing WCAG 2.2 SC 4.1.3
 *   (Status Messages, Level AA — ARIA19 / ARIA22, preventing Failure F103)
 *   across all 13 audited interactive workflows and the shared InlineAlert
 *   and StatusPill primitives.
 *
 * RESPONSIBILITIES:
 *   - Parse TSX sources with `@typescript-eslint/parser` to inspect
 *     conditional status, success, warning, and error banners/pills without
 *     regex false positives from comments or strings.
 *   - Verify every audited conditional banner/pill across all 13 target files
 *     renders via `InlineAlert`, `StatusPill`, an approved local `InlineAlert`
 *     wrapper, or an explicit ARIA live region (`role="alert"`, `role="status"`,
 *     or `aria-live`).
 *   - Verify `PermitRightsMatrixView.tsx` renders only a single `evalError`
 *     alert banner (preventing duplicate screen reader announcements).
 *   - Verify `TenantAddUserPage.tsx` preserves `data-testid="invite-sent-banner"`
 *     and `data-testid="seat-limit-upgrade-banner"` on `InlineAlert`.
 *   - Verify `InlineAlert` and `StatusPill` are exported from `src/components/ui/index.ts`.
 *   - Self-test the AST validator against synthetic silent status/error banners
 *     so regressions fail closed.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   unannounced dynamic status or error banners from re-entering the codebase.
 *
 * KEY ELEMENTS:
 *   - findSilentConditionalBanners(): AST-based detector for unannounced
 *     conditional status/error JSX expressions
 *   - AUDITED_LIVE_REGION_FILES: manifest of the 13 audited workflow files
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @typescript-eslint/parser
 *
 * DATA FLOW:
 *   Input:  TSX source files under `src/components/` and `src/pages/`
 *   Output: TAP test assertions via `node:test`; non-zero exit on any regression
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to lock down all 37 migrated live-region banners and
 *     compact status pills across 13 interactive workflow files.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import tsParser from '@typescript-eslint/parser';

const ROOT = process.cwd();

const LIVE_REGION_COMPONENTS = new Set([
  'InlineAlert',
  'StatusPill',
  'ApiErrorBanner',
  'DataStatusBanner',
  'WorkspaceActionFeedback',
]);

const LIVE_REGION_ROLES = new Set(['alert', 'status', 'log', 'progressbar']);

const AUDITED_LIVE_REGION_FILES = [
  {
    file: 'src/components/workspace/PropertyWorkspacePanel.tsx',
    watchedIdentifiers: ['actionSuccess', 'actionError'],
  },
  {
    file: 'src/components/settings/BillingPlansTab.tsx',
    watchedIdentifiers: ['billingReturnStatus', 'pspConfigured', 'checkoutError'],
  },
  {
    file: 'src/pages/app/TenantAddUserPage.tsx',
    watchedIdentifiers: ['inviteSentMessage', 'seatLimitError', 'error'],
  },
  {
    file: 'src/components/map/ExportDataModal.tsx',
    watchedIdentifiers: ['successMsg'],
  },
  {
    file: 'src/pages/app/AnalyticsPage.tsx',
    watchedIdentifiers: ['bqFeedback', 'bqError'],
  },
  {
    file: 'src/pages/app/SuperAdminUsersPage.tsx',
    watchedIdentifiers: ['syncMessage'],
  },
  {
    file: 'src/components/planning/permitwise/PermitRightsMatrixView.tsx',
    watchedIdentifiers: ['evalError'],
  },
  {
    file: 'src/pages/app/map/MapToolsZone.tsx',
    watchedIdentifiers: ['lassoFeedback', 'isBufferPicking'],
  },
  {
    file: 'src/pages/app/HeritagePage.tsx',
    watchedIdentifiers: ['savedDossierId'],
  },
  {
    file: 'src/pages/app/ValuationAppealsPage.tsx',
    watchedIdentifiers: ['savedDossierId'],
  },
  {
    file: 'src/pages/planning/RezoningWizard.tsx',
    watchedIdentifiers: ['savedDossierId'],
  },
  {
    file: 'src/components/map/FilterPanel.tsx',
    watchedIdentifiers: ['aiError'],
  },
  {
    file: 'src/components/agent/UnifiedIntelligenceRail.tsx',
    watchedIdentifiers: ['step.error'],
  },
];

function parseTsx(source, filePath = 'TestComponent.tsx') {
  return tsParser.parse(source, {
    filePath,
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
    loc: true,
  });
}

function walkAst(node, visitor) {
  if (!node || typeof node !== 'object') return;
  visitor(node);
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) {
        if (item && typeof item === 'object' && typeof item.type === 'string') {
          walkAst(item, visitor);
        }
      }
    } else if (child && typeof child === 'object' && typeof child.type === 'string') {
      walkAst(child, visitor);
    }
  }
}

function getJsxElementName(openingElement) {
  if (!openingElement?.name) return null;
  if (openingElement.name.type === 'JSXIdentifier') {
    return openingElement.name.name;
  }
  return null;
}

function getStaticAttrValue(openingElement, attrName) {
  for (const attr of openingElement.attributes ?? []) {
    if (attr.type !== 'JSXAttribute' || attr.name?.name !== attrName) continue;
    if (!attr.value) return true;
    if (attr.value.type === 'Literal') return attr.value.value;
    if (
      attr.value.type === 'JSXExpressionContainer' &&
      attr.value.expression?.type === 'Literal'
    ) {
      return attr.value.expression.value;
    }
  }
  return null;
}

function hasLiveRegionSemantics(jsxElement) {
  if (!jsxElement || jsxElement.type !== 'JSXElement') return false;
  const opening = jsxElement.openingElement;
  const tagName = getJsxElementName(opening);
  if (tagName && LIVE_REGION_COMPONENTS.has(tagName)) {
    return true;
  }
  const role = getStaticAttrValue(opening, 'role');
  if (typeof role === 'string' && LIVE_REGION_ROLES.has(role)) {
    return true;
  }
  const ariaLive = getStaticAttrValue(opening, 'aria-live');
  if (ariaLive === 'polite' || ariaLive === 'assertive') {
    return true;
  }
  return false;
}

function expressionContainsIdentifier(expr, watchedSet) {
  let matched = null;
  walkAst(expr, (node) => {
    if (matched) return;
    if (node.type === 'Identifier' && watchedSet.has(node.name)) {
      matched = node.name;
    } else if (
      node.type === 'MemberExpression' &&
      node.object?.type === 'Identifier' &&
      node.property?.type === 'Identifier'
    ) {
      const dotted = `${node.object.name}.${node.property.name}`;
      if (watchedSet.has(dotted) || watchedSet.has(node.object.name)) {
        matched = dotted;
      }
    }
  });
  return matched;
}

/**
 * Finds JSX conditional expressions (`{cond && <Element ... />}`) where `cond`
 * references one of `watchedIdentifiers` and the rendered root JSX element is a
 * plain container (`div`, `p`, `span`, `section`, `aside`) lacking a live-region
 * role/component.
 */
function findSilentConditionalBanners(source, watchedIdentifiers, filePath = 'TestComponent.tsx') {
  const ast = parseTsx(source, filePath);
  const watchedSet = new Set(watchedIdentifiers);
  const violations = [];
  const plainTags = new Set(['div', 'p', 'span', 'section', 'aside']);

  function visit(node, insideLiveRegion) {
    if (!node || typeof node !== 'object') return;

    const nextInsideLiveRegion =
      insideLiveRegion || (node.type === 'JSXElement' && hasLiveRegionSemantics(node));

    if (!nextInsideLiveRegion && node.type === 'JSXExpressionContainer') {
      const expr = node.expression;
      if (
        expr &&
        expr.type === 'LogicalExpression' &&
        expr.operator === '&&' &&
        expr.right?.type === 'JSXElement'
      ) {
        const matchedId = expressionContainsIdentifier(expr.left, watchedSet);
        const tagName = getJsxElementName(expr.right.openingElement);
        if (
          matchedId &&
          tagName &&
          plainTags.has(tagName) &&
          !hasLiveRegionSemantics(expr.right)
        ) {
          violations.push({
            file: filePath,
            line: expr.right.loc?.start?.line ?? 0,
            tag: tagName,
            condition: matchedId,
          });
        }
      }
    }

    for (const key of Object.keys(node)) {
      if (key === 'parent' || key === 'loc' || key === 'range') continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && typeof item.type === 'string') {
            visit(item, nextInsideLiveRegion);
          }
        }
      } else if (child && typeof child === 'object' && typeof child.type === 'string') {
        visit(child, nextInsideLiveRegion);
      }
    }
  }

  visit(ast, false);
  return violations;
}

test('InlineAlert and StatusPill primitives are exported from src/components/ui/index.ts with live-region roles', () => {
  const barrel = fs.readFileSync(path.resolve(ROOT, 'src/components/ui/index.ts'), 'utf8');
  assert.match(barrel, /\bInlineAlert\b/);
  assert.match(barrel, /\bInlineAlertDensity\b/);
  assert.match(barrel, /\bStatusPill\b/);

  const inlineAlertSrc = fs.readFileSync(path.resolve(ROOT, 'src/components/ui/InlineAlert.tsx'), 'utf8');
  assert.match(inlineAlertSrc, /variant === 'error' \? 'alert' : 'status'/);
  assert.match(inlineAlertSrc, /density/);
  assert.match(inlineAlertSrc, /action/);

  const statusPillSrc = fs.readFileSync(path.resolve(ROOT, 'src/components/ui/StatusPill.tsx'), 'utf8');
  assert.match(statusPillSrc, /variant === 'error' \? 'alert' : 'status'/);
  assert.match(statusPillSrc, /bg-state-info-bg/);
  assert.match(statusPillSrc, /bg-state-success-bg/);
  assert.match(statusPillSrc, /bg-state-warning-bg/);
  assert.match(statusPillSrc, /bg-state-error-bg/);
});

test('all 13 audited interactive workflow files have zero silent status or error banners', () => {
  const allViolations = [];

  for (const { file, watchedIdentifiers } of AUDITED_LIVE_REGION_FILES) {
    const absPath = path.resolve(ROOT, file);
    const source = fs.readFileSync(absPath, 'utf8');
    const violations = findSilentConditionalBanners(source, watchedIdentifiers, file);
    allViolations.push(...violations);
  }

  assert.deepEqual(
    allViolations,
    [],
    `Found silent dynamic banners lacking live-region semantics: ${JSON.stringify(allViolations, null, 2)}`
  );
});

test('PermitRightsMatrixView renders only one evalError alert banner to prevent duplicate announcements', () => {
  const file = 'src/components/planning/permitwise/PermitRightsMatrixView.tsx';
  const source = fs.readFileSync(path.resolve(ROOT, file), 'utf8');
  const ast = parseTsx(source, file);
  let evalErrorBranches = 0;

  walkAst(ast, (node) => {
    if (node.type !== 'JSXExpressionContainer') return;
    const expr = node.expression;
    if (
      expr?.type === 'LogicalExpression' &&
      expr.operator === '&&' &&
      expr.left?.type === 'Identifier' &&
      expr.left.name === 'evalError' &&
      expr.right?.type === 'JSXElement'
    ) {
      evalErrorBranches += 1;
      const opening = expr.right.openingElement;
      assert.equal(getJsxElementName(opening), 'InlineAlert');
      assert.equal(getStaticAttrValue(opening, 'variant'), 'warning');
      assert.equal(getStaticAttrValue(opening, 'role'), 'alert');
    }
  });

  assert.equal(
    evalErrorBranches,
    1,
    `Expected exactly 1 evalError alert branch in PermitRightsMatrixView.tsx, found ${evalErrorBranches}`
  );
});

test('TenantAddUserPage preserves invite-sent-banner and seat-limit-upgrade-banner testids on InlineAlert', () => {
  const file = 'src/pages/app/TenantAddUserPage.tsx';
  const source = fs.readFileSync(path.resolve(ROOT, file), 'utf8');
  const ast = parseTsx(source, file);
  const foundTestIds = new Set();

  walkAst(ast, (node) => {
    if (node.type !== 'JSXOpeningElement') return;
    if (getJsxElementName(node) !== 'InlineAlert') return;
    const testId = getStaticAttrValue(node, 'data-testid');
    if (typeof testId === 'string') {
      foundTestIds.add(testId);
    }
  });

  assert.ok(foundTestIds.has('invite-sent-banner'), 'invite-sent-banner must be on InlineAlert');
  assert.ok(foundTestIds.has('seat-limit-upgrade-banner'), 'seat-limit-upgrade-banner must be on InlineAlert');
});

test('live-region guardrail fails closed on synthetic silent status and error banners', () => {
  const silentSnippet = `
    const Demo = ({ aiError, savedDossierId, syncMessage }: any) => (
      <div>
        {aiError && <p className="text-state-error">{aiError}</p>}
        {savedDossierId && <span className="rounded-full">Saved</span>}
        {syncMessage && <div className="p-3">{syncMessage}</div>}
      </div>
    );
  `;
  const violations = findSilentConditionalBanners(silentSnippet, [
    'aiError',
    'savedDossierId',
    'syncMessage',
  ]);
  assert.equal(violations.length, 3, 'Must detect all 3 synthetic silent banners');

  const accessibleSnippet = `
    const Demo = ({ aiError, savedDossierId, syncMessage }: any) => (
      <div>
        {aiError && <InlineAlert variant="error" density="compact" icon={false}>{aiError}</InlineAlert>}
        {savedDossierId && <StatusPill variant="success">Saved</StatusPill>}
        {syncMessage && <div role="status">{syncMessage}</div>}
      </div>
    );
  `;
  const cleanViolations = findSilentConditionalBanners(accessibleSnippet, [
    'aiError',
    'savedDossierId',
    'syncMessage',
  ]);
  assert.equal(cleanViolations.length, 0, 'Must pass when live-region primitives or roles are used');
});
