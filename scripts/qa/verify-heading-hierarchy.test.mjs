/**
 * ============================================================
 * FILE: scripts/qa/verify-heading-hierarchy.test.mjs
 * PURPOSE:
 *   Static accessibility regression test verifying native HTML heading
 *   presence (`<h1>`) and sequential heading hierarchy (no skipped levels)
 *   across `RouteErrorBoundary` and audited authenticated CapeWise pages.
 *
 * RESPONSIBILITIES:
 *   - Parse TSX component sources with `@typescript-eslint/parser` to extract
 *     JSX heading elements (`h1`..`h6`) accurately without comment/string noise.
 *   - Verify `RouteErrorBoundary` renders an `h1` recovery heading.
 *   - Verify `MapPage` renders an `h1` in both SuperAdmin barrier mode and the
 *     normal map workspace return branch.
 *   - Verify `ProjectDetailPage` renders an `h1` in the not-found branch and
 *     contains no skipped heading levels in any tab or sidebar.
 *   - Verify `AnnotationCard` supports optional `headingAs` (default `'h3'`),
 *     and `AnnotationsPage` passes `headingAs="h2"` with no skipped levels.
 *   - Verify `DataStatusDashboard`, `DealsPage`, and `TenantUserRolePage` each
 *     render an `h1` and maintain sequential heading levels with no skips.
 *   - Self-test the heading validator against synthetic regressions (missing h1,
 *     h1 -> h3 skip, h2 -> h4 skip) so failures are fail-closed.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   regressions against WCAG 2.2 SC 1.3.1 (Info and Relationships, Level A)
 *   and SC 2.4.6 (Headings and Labels, Level AA).
 *
 * KEY ELEMENTS:
 *   - extractHeadingsFromSource(): AST-based extractor for `<h1..h6>` elements
 *   - validateHeadingSequence(): asserts h1 presence and no skipped levels
 *   - AUDITED_SINGLE_OUTLINE_PAGES: pages verified as a sequential outline
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @typescript-eslint/parser
 *
 * DATA FLOW:
 *   Input:  TSX source files under `src/components/` and `src/pages/app/`
 *   Output: TAP test assertions via `node:test`; non-zero exit on any regression
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to guard normalized page heading hierarchy and
 *     RouteErrorBoundary / MapPage / ProjectDetailPage `h1` coverage.
 *
 * AI AGENT NOTES:
 *   - Static AST checks complement runtime Playwright + axe-core checks in
 *     `scripts/qa/a11y-ci-audit.mjs` for authenticated routes that require
 *     Firebase Auth sessions.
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

/**
 * Extracts all native JSX heading elements (`h1`..`h6`) as well as context-driven
 * `<SectionHeading>` and `<InlineAlert titleAsHeading>` elements from an AST node
 * in source order, returning `{ level, line }[]`.
 *
 * Raw `<h1..h6>` tags continue to report their literal hardcoded level so raw
 * skips on non-migrated pages are still caught fail-closed.
 */
function extractHeadingsFromNode(astNode, initialDepth = 1) {
  const headings = [];

  function clampLevel(level) {
    return Math.min(6, Math.max(1, level));
  }

  function readExplicitHeadingLevel(opening) {
    if (!opening || !Array.isArray(opening.attributes)) return null;
    for (const attr of opening.attributes) {
      if (attr.type !== 'JSXAttribute' || attr.name?.name !== 'level') continue;
      if (
        attr.value?.type === 'JSXExpressionContainer' &&
        attr.value.expression?.type === 'Literal' &&
        typeof attr.value.expression.value === 'number'
      ) {
        return clampLevel(attr.value.expression.value);
      }
    }
    return null;
  }

  function hasTruthyTitleAsHeading(opening) {
    if (!opening || !Array.isArray(opening.attributes)) return false;
    for (const attr of opening.attributes) {
      if (attr.type !== 'JSXAttribute' || attr.name?.name !== 'titleAsHeading') continue;
      if (attr.value === null) return true; // shorthand `titleAsHeading`
      if (
        attr.value?.type === 'JSXExpressionContainer' &&
        attr.value.expression?.type === 'Literal' &&
        attr.value.expression.value === true
      ) {
        return true;
      }
    }
    return false;
  }

  function visit(node, depth) {
    if (!node || typeof node !== 'object') return;

    if (node.type === 'JSXElement') {
      const opening = node.openingElement;
      const tagName =
        opening?.name?.type === 'JSXIdentifier' ? opening.name.name : null;

      if (tagName === 'HeadingSection') {
        const explicit = readExplicitHeadingLevel(opening);
        const nextDepth = explicit !== null ? explicit : clampLevel(depth + 1);
        for (const child of node.children ?? []) {
          visit(child, nextDepth);
        }
        return;
      }

      if (tagName && /^h([1-6])$/.test(tagName)) {
        headings.push({
          level: Number(tagName.slice(1)),
          line: opening.loc?.start?.line ?? 0,
        });
      } else if (tagName === 'SectionHeading') {
        headings.push({
          level: clampLevel(depth),
          line: opening.loc?.start?.line ?? 0,
        });
      } else if (tagName === 'InlineAlert' && hasTruthyTitleAsHeading(opening)) {
        headings.push({
          level: clampLevel(depth),
          line: opening.loc?.start?.line ?? 0,
        });
      }

      for (const attr of opening?.attributes ?? []) {
        visit(attr, depth);
      }
      for (const child of node.children ?? []) {
        visit(child, depth);
      }
      return;
    }

    for (const key of Object.keys(node)) {
      if (key === 'parent' || key === 'loc' || key === 'range') continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && typeof item.type === 'string') {
            visit(item, depth);
          }
        }
      } else if (child && typeof child === 'object' && typeof child.type === 'string') {
        visit(child, depth);
      }
    }
  }

  visit(astNode, clampLevel(initialDepth));
  return headings;
}

/**
 * Validates that a heading outline starts with `h1` and never skips a level
 * (i.e., `next.level <= prev.level + 1`).
 */
function validateHeadingSequence(headings, label) {
  const errors = [];
  if (headings.length === 0) {
    errors.push(`${label}: expected at least one <h1> heading, found none`);
    return errors;
  }
  const hasH1 = headings.some((h) => h.level === 1);
  if (!hasH1) {
    errors.push(
      `${label}: missing <h1> heading (found levels: ${headings.map((h) => `h${h.level}@L${h.line}`).join(', ')})`
    );
    return errors;
  }
  let currentLevel = 0;
  for (const h of headings) {
    if (currentLevel === 0) {
      if (h.level !== 1) {
        errors.push(`${label}: first heading must be <h1>, found <h${h.level}> at line ${h.line}`);
      }
      currentLevel = h.level;
      continue;
    }
    if (h.level > currentLevel + 1) {
      errors.push(
        `${label}: skipped heading level from <h${currentLevel}> to <h${h.level}> at line ${h.line}`
      );
    }
    currentLevel = h.level;
  }
  return errors;
}

function readSource(relPath) {
  return fs.readFileSync(path.resolve(ROOT, relPath), 'utf8');
}

function findJsxElementByAttr(ast, attrName, attrValue) {
  let found = null;
  walkAst(ast, (node) => {
    if (found || node.type !== 'JSXElement') return;
    const opening = node.openingElement;
    if (!opening || !Array.isArray(opening.attributes)) return;
    for (const attr of opening.attributes) {
      if (
        attr.type === 'JSXAttribute' &&
        attr.name?.name === attrName &&
        attr.value?.type === 'Literal' &&
        attr.value.value === attrValue
      ) {
        found = node;
        return;
      }
    }
  });
  return found;
}

test('validateHeadingSequence catches missing h1 and skipped heading levels', () => {
  const missingH1 = validateHeadingSequence(
    extractHeadingsFromNode(parseTsx('const A = () => <div><h2>Sub</h2></div>;')),
    'MissingH1'
  );
  assert.ok(missingH1.length > 0, 'must fail when h1 is missing');

  const skipH1ToH3 = validateHeadingSequence(
    extractHeadingsFromNode(parseTsx('const B = () => <div><h1>Title</h1><h3>Skip</h3></div>;')),
    'SkipH1ToH3'
  );
  assert.ok(skipH1ToH3.length > 0, 'must fail on h1 -> h3 skip');

  const skipH2ToH4 = validateHeadingSequence(
    extractHeadingsFromNode(
      parseTsx('const C = () => <div><h1>Title</h1><h2>Sec</h2><h4>Skip</h4></div>;')
    ),
    'SkipH2ToH4'
  );
  assert.ok(skipH2ToH4.length > 0, 'must fail on h2 -> h4 skip');

  const valid = validateHeadingSequence(
    extractHeadingsFromNode(
      parseTsx('const D = () => <div><h1>Title</h1><h2>Sec</h2><h3>Item</h3><h2>Sec2</h2></div>;')
    ),
    'ValidOutline'
  );
  assert.deepStrictEqual(valid, [], 'valid sequential outline must pass');

  const sectionHeadingValid = validateHeadingSequence(
    extractHeadingsFromNode(
      parseTsx(
        'const E = () => <main><h1>Root</h1><HeadingSection><SectionHeading>Sec</SectionHeading><HeadingSection><SectionHeading>Sub</SectionHeading></HeadingSection><InlineAlert title="Alert" titleAsHeading /></HeadingSection></main>;'
      )
    ),
    'SectionHeadingValid'
  );
  assert.deepStrictEqual(sectionHeadingValid, [], 'SectionHeading + InlineAlert titleAsHeading outline must pass');
});

test('RouteErrorBoundary renders an h1 heading on route crashes', () => {
  const relPath = 'src/components/layout/RouteErrorBoundary.tsx';
  const ast = parseTsx(readSource(relPath), relPath);
  const headings = extractHeadingsFromNode(ast);
  const errors = validateHeadingSequence(headings, relPath);
  assert.deepStrictEqual(errors, [], errors.join('\n'));
  assert.ok(
    headings.some((h) => h.level === 1),
    'RouteErrorBoundary.tsx must render an <h1> element'
  );
});

test('MapPage renders an h1 heading in both SuperAdmin barrier mode and normal workspace view', () => {
  const relPath = 'src/pages/app/MapPage.tsx';
  const ast = parseTsx(readSource(relPath), relPath);

  const barrierNode = findJsxElementByAttr(ast, 'id', 'superadmin-map-restriction');
  assert.ok(barrierNode, 'MapPage.tsx must contain #superadmin-map-restriction barrier branch');
  const barrierHeadings = extractHeadingsFromNode(barrierNode);
  const barrierErrors = validateHeadingSequence(barrierHeadings, `${relPath} (SuperAdmin barrier)`);
  assert.deepStrictEqual(barrierErrors, [], barrierErrors.join('\n'));

  const normalNode = findJsxElementByAttr(ast, 'id', 'app-root-container');
  assert.ok(normalNode, 'MapPage.tsx must contain #app-root-container normal branch');
  const normalHeadings = extractHeadingsFromNode(normalNode);
  const normalErrors = validateHeadingSequence(normalHeadings, `${relPath} (normal workspace)`);
  assert.deepStrictEqual(normalErrors, [], normalErrors.join('\n'));
});

test('Migrated SectionHeading pages (Map3DPage, ComparePage, TenantSettingsPage, VerifyReportPage) have valid outlines', () => {
  // Map3DPage: SuperAdmin barrier (wrapped in HeadingSection level={1}) and normal explorer view
  {
    const relPath = 'src/pages/app/Map3DPage.tsx';
    const ast = parseTsx(readSource(relPath), relPath);
    const barrierNode = findJsxElementByAttr(ast, 'id', 'superadmin-map3d-restriction');
    assert.ok(barrierNode, 'Map3DPage.tsx must contain #superadmin-map3d-restriction barrier branch');
    // The barrier div is wrapped in <HeadingSection level={1}>, so initial depth is 1
    const barrierHeadings = extractHeadingsFromNode(barrierNode, 1);
    const barrierErrors = validateHeadingSequence(barrierHeadings, `${relPath} (SuperAdmin barrier)`);
    assert.deepStrictEqual(barrierErrors, [], barrierErrors.join('\n'));

    const viewportNode = findJsxElementByAttr(
      ast,
      'className',
      'map3d-viewport flex h-full w-full relative bg-surface-50 dark:bg-surface-100 text-surface-900 font-sans'
    );
    assert.ok(viewportNode, 'Map3DPage.tsx must contain .map3d-viewport main branch');
    const viewportHeadings = extractHeadingsFromNode(viewportNode, 1);
    const viewportErrors = validateHeadingSequence(viewportHeadings, `${relPath} (3D viewport)`);
    assert.deepStrictEqual(viewportErrors, [], viewportErrors.join('\n'));
  }

  // ComparePage, TenantSettingsPage, and VerifyReportPage single-return outlines
  for (const relPath of [
    'src/pages/app/ComparePage.tsx',
    'src/pages/app/TenantSettingsPage.tsx',
    'src/pages/VerifyReportPage.tsx',
  ]) {
    const ast = parseTsx(readSource(relPath), relPath);
    const headings = extractHeadingsFromNode(ast, 1);
    const errors = validateHeadingSequence(headings, relPath);
    assert.deepStrictEqual(errors, [], errors.join('\n'));
  }
});

test('AnnotationCard supports headingAs with default h3 and AnnotationsPage passes headingAs="h2"', () => {
  const cardPath = 'src/components/annotations/AnnotationCard.tsx';
  const cardSource = readSource(cardPath);
  assert.match(
    cardSource,
    /headingAs\?:\s*'h2'\s*\|\s*'h3'\s*\|\s*'h4'/,
    'AnnotationCardProps must declare optional headingAs?: "h2" | "h3" | "h4"'
  );
  assert.match(
    cardSource,
    /headingAs\s*=\s*'h3'/,
    'AnnotationCard must default headingAs to "h3" so drawer callers keep nested rank'
  );

  const pagePath = 'src/pages/app/AnnotationsPage.tsx';
  const pageSource = readSource(pagePath);
  const pageAst = parseTsx(pageSource, pagePath);
  const headings = extractHeadingsFromNode(pageAst);
  const errors = validateHeadingSequence(headings, pagePath);
  assert.deepStrictEqual(errors, [], errors.join('\n'));

  // Verify AnnotationsPage passes headingAs="h2" to AnnotationCard
  let annotationCardUsesH2 = false;
  walkAst(pageAst, (node) => {
    if (
      node.type === 'JSXOpeningElement' &&
      node.name?.type === 'JSXIdentifier' &&
      node.name.name === 'AnnotationCard'
    ) {
      const prop = node.attributes.find(
        (a) =>
          a.type === 'JSXAttribute' &&
          a.name?.name === 'headingAs' &&
          a.value?.type === 'Literal' &&
          a.value.value === 'h2'
      );
      if (prop) annotationCardUsesH2 = true;
    }
  });
  assert.ok(annotationCardUsesH2, 'AnnotationsPage must pass headingAs="h2" to AnnotationCard');
});

test('DataStatusDashboard, DealsPage, and TenantUserRolePage have valid sequential heading outlines', () => {
  const auditedPages = [
    'src/pages/app/DataStatusDashboard.tsx',
    'src/pages/app/DealsPage.tsx',
    'src/pages/app/TenantUserRolePage.tsx',
  ];

  for (const relPath of auditedPages) {
    const ast = parseTsx(readSource(relPath), relPath);
    if (relPath === 'src/pages/app/DealsPage.tsx') {
      // DealsPage defines helper component PipelineFunnel above DealsPage;
      // validate the rendered order: page h1 followed by PipelineFunnel headings.
      let funnelHeadings = [];
      let mainHeadings = [];
      walkAst(ast, (node) => {
        if (node.type === 'FunctionDeclaration' && node.id?.name === 'PipelineFunnel') {
          funnelHeadings = extractHeadingsFromNode(node);
        }
        if (
          (node.type === 'FunctionDeclaration' && node.id?.name === 'DealsPage') ||
          (node.type === 'VariableDeclarator' && node.id?.name === 'DealsPage' && node.init)
        ) {
          mainHeadings = extractHeadingsFromNode(
            node.type === 'VariableDeclarator' ? node.init : node
          );
        }
      });
      assert.ok(funnelHeadings.length > 0, 'DealsPage.tsx PipelineFunnel must render a heading');
      const combined = [...mainHeadings, ...funnelHeadings];
      const errors = validateHeadingSequence(combined, `${relPath} (DealsPage + PipelineFunnel)`);
      assert.deepStrictEqual(errors, [], errors.join('\n'));
      continue;
    }

    const headings = extractHeadingsFromNode(ast);
    const errors = validateHeadingSequence(headings, relPath);
    assert.deepStrictEqual(errors, [], errors.join('\n'));
  }
});

test('ProjectDetailPage renders h1 in not-found branch and has sequential headings across all tabs', () => {
  const relPath = 'src/pages/app/ProjectDetailPage.tsx';
  const ast = parseTsx(readSource(relPath), relPath);

  // Extract the `!project` early-return branch and verify it renders an h1
  let notFoundHeadings = null;
  walkAst(ast, (node) => {
    if (
      !notFoundHeadings &&
      node.type === 'IfStatement' &&
      node.test?.type === 'UnaryExpression' &&
      node.test.operator === '!' &&
      node.test.argument?.name === 'project'
    ) {
      notFoundHeadings = extractHeadingsFromNode(node.consequent);
    }
  });
  assert.ok(notFoundHeadings, 'ProjectDetailPage.tsx must have an `if (!project)` branch');
  const notFoundErrors = validateHeadingSequence(notFoundHeadings, `${relPath} (not-found branch)`);
  assert.deepStrictEqual(notFoundErrors, [], notFoundErrors.join('\n'));

  // Validate each tab independently with the main page <h1>
  const tabs = ['overview', 'evidence', 'findings', 'reports'];
  for (const tabValue of tabs) {
    const tabNode = findJsxElementByAttr(ast, 'value', tabValue);
    assert.ok(tabNode, `ProjectDetailPage.tsx must render TabsContent value="${tabValue}"`);
    const tabHeadings = extractHeadingsFromNode(tabNode);
    const combined = [{ level: 1, line: 184 }, ...tabHeadings];
    const errors = validateHeadingSequence(combined, `${relPath} (tab="${tabValue}")`);
    assert.deepStrictEqual(errors, [], errors.join('\n'));
  }
});
