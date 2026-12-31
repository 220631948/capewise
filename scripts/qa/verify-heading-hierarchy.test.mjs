/**
 * ============================================================
 * FILE: scripts/qa/verify-heading-hierarchy.test.mjs
 * PURPOSE:
 *   Static accessibility regression test verifying native HTML heading
 *   presence (`<h1>`) and sequential heading hierarchy (no skipped levels)
 *   across `RouteErrorBoundary` and all auto-discovered page files under
 *   `src/pages/`, including conditional and fallback branches.
 *
 * RESPONSIBILITIES:
 *   - Auto-discover all page `.tsx` files under `src/pages/` (excluding
 *     `__tests__/` and `src/pages/app/map/` subcomponent helpers).
 *   - Parse TSX component sources with `@typescript-eslint/parser` to extract
 *     JSX heading elements (`h1`..`h6`) and `InlineAlert` `titleAs` headings.
 *   - Validate early-return guards (e.g. SuperAdmin barriers, not-found views),
 *     ternary fallbacks (e.g. `!webglAvailable`), conditional banners
 *     (`cond && ...`), and `<TabsContent>` panels independently with
 *     branch-aware heading-level tracking.
 *   - Verify `RouteErrorBoundary` renders an `h1` recovery heading.
 *   - Verify `MapPage` passes full sequence + branch validation in both
 *     `#superadmin-map-restriction` and `#app-root-container`.
 *   - Verify `AnnotationCard` supports optional `headingAs` (default `'h3'`),
 *     `AnnotationsPage` passes `headingAs="h2"`, and `InlineAlert` enforces
 *     `title?: string` with optional `titleAs`.
 *   - Self-test both `validateHeadingSequence` and branch-aware validation
 *     against synthetic regressions so failures are fail-closed.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   regressions against WCAG 2.2 SC 1.3.1 (Info and Relationships, Level A,
 *   Technique G141) and SC 2.4.6 (Headings and Labels, Level AA).
 *
 * KEY ELEMENTS:
 *   - discoverPageFiles(): recursive page discovery under `src/pages/`
 *   - extractHeadingsFromNode(): AST-based extractor for `<h1..h6>` & `InlineAlert[titleAs]`
 *   - validateHeadingSequence(): asserts h1 presence and no skipped levels
 *   - validateComponentBranches(): branch-aware AST validator for early returns,
 *     ternaries, logical conditionals, and `<TabsContent>` panels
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
 *   - 2026-12-31: Added AST recognition for `ErrorState` and `PageLoadingState`,
 *     tightened `validateComponentBranches` to flag non-redirect zero-heading
 *     returns (allowing `null`, `undefined`, `<Navigate>`, same-file component
 *     delegations, and documented external `h1` shells), added `<Suspense>`
 *     fallback validation for `src/App.tsx` and `src/layouts/AppLayout.tsx`,
 *     and added negative regression tests for all three blind spots.
 *   - 2026-12-27: Replaced 7-file allowlist with recursive `src/pages/`
 *     auto-discovery, added full sequence validation on `MapPage.tsx`
 *     `#app-root-container`, and added branch-aware AST checks for early
 *     returns, `!webglAvailable` fallbacks, conditional banners, and tab panels.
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
const EXCLUDED_PAGE_DIRS = new Set(['__tests__', 'map']);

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

function clampLevel(level) {
  return Math.min(6, Math.max(1, level));
}

function readNumericHeadingProp(opening, propName) {
  if (!opening || !Array.isArray(opening.attributes)) return null;
  for (const attr of opening.attributes) {
    if (attr.type !== 'JSXAttribute' || attr.name?.name !== propName) continue;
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

function readExplicitHeadingLevel(opening) {
  return readNumericHeadingProp(opening, 'level');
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

/**
 * Resolves a JSXOpeningElement to a heading descriptor `{ level, line, tag }`
 * if it is a native `<h1..h6>`, `<CardTitle>`, context-driven `<SectionHeading>`,
 * `<PageLoadingState>`, `<ErrorState>`, `<InlineAlert titleAsHeading>`, or
 * `<InlineAlert titleAs="h2|h3|h4">`.
 */
function getHeadingFromOpeningElement(opening, depth = 1) {
  if (!opening || opening.type !== 'JSXOpeningElement') return null;
  if (opening.name?.type !== 'JSXIdentifier') return null;
  const name = opening.name.name;

  if (/^h([1-6])$/.test(name)) {
    return {
      level: Number(name.slice(1)),
      line: opening.loc?.start?.line ?? 0,
      tag: `<${name}>`,
    };
  }

  // CardTitle (src/components/ui/Card.tsx) renders a native <h2> element.
  if (name === 'CardTitle') {
    return {
      level: 2,
      line: opening.loc?.start?.line ?? 0,
      tag: '<CardTitle (h2)>',
    };
  }

  // PageLoadingState (src/components/ui/PageLoadingState.tsx) renders a native <h1>.
  if (name === 'PageLoadingState') {
    return {
      level: 1,
      line: opening.loc?.start?.line ?? 0,
      tag: '<PageLoadingState (h1)>',
    };
  }

  // ErrorState (src/components/ui/ErrorState.tsx) resolves from explicit headingLevel
  // or active HeadingLevelContext depth (default 1 at root).
  if (name === 'ErrorState') {
    const explicit = readNumericHeadingProp(opening, 'headingLevel');
    const resolved = explicit !== null ? explicit : clampLevel(depth);
    return {
      level: resolved,
      line: opening.loc?.start?.line ?? 0,
      tag:
        explicit !== null
          ? `<ErrorState headingLevel={${resolved}} (h${resolved})>`
          : `<ErrorState (h${resolved})>`,
    };
  }

  if (name === 'SectionHeading') {
    const resolved = clampLevel(depth);
    return {
      level: resolved,
      line: opening.loc?.start?.line ?? 0,
      tag: `<SectionHeading (h${resolved})>`,
    };
  }

  if (name === 'InlineAlert') {
    if (hasTruthyTitleAsHeading(opening)) {
      const resolved = clampLevel(depth);
      return {
        level: resolved,
        line: opening.loc?.start?.line ?? 0,
        tag: `<InlineAlert titleAsHeading (h${resolved})>`,
      };
    }
    if (Array.isArray(opening.attributes)) {
      for (const attr of opening.attributes) {
        if (
          attr.type === 'JSXAttribute' &&
          attr.name?.name === 'titleAs' &&
          attr.value?.type === 'Literal' &&
          typeof attr.value.value === 'string' &&
          /^h([2-4])$/.test(attr.value.value)
        ) {
          return {
            level: Number(attr.value.value.slice(1)),
            line: opening.loc?.start?.line ?? 0,
            tag: `<InlineAlert titleAs="${attr.value.value}">`,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Extracts all native JSX heading elements (`h1`..`h6`) as well as context-driven
 * `<SectionHeading>`, `<CardTitle>`, `<InlineAlert titleAsHeading>`, and
 * `<InlineAlert titleAs>` elements from an AST node in source order.
 *
 * Raw `<h1..h6>` tags continue to report their literal hardcoded level so raw
 * skips on non-migrated pages are still caught fail-closed.
 */
function extractHeadingsFromNode(astNode, initialDepth = 1) {
  const headings = [];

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

      const heading = getHeadingFromOpeningElement(opening, depth);
      if (heading) {
        headings.push(heading);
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
        errors.push(`${label}: first heading must be <h1>, found ${h.tag ?? `<h${h.level}>`} at line ${h.line}`);
      }
      currentLevel = h.level;
      continue;
    }
    if (h.level > currentLevel + 1) {
      errors.push(
        `${label}: skipped heading level from <h${currentLevel}> to ${h.tag ?? `<h${h.level}>`} at line ${h.line}`
      );
    }
    currentLevel = h.level;
  }
  return errors;
}

/**
 * Branch-aware AST validator for a JSX subtree.
 * Walks JSX in execution order while isolating mutually exclusive and
 * conditional branches:
 * - `ConditionalExpression` (`test ? consequent : alternate`): validates both
 *   branches independently from `currentLevel`.
 * - `LogicalExpression` (`cond && expr`): validates the conditional subtree
 *   from `currentLevel` without letting its headings satisfy later siblings.
 * - `<TabsContent>`: validates each tab panel independently from the outer
 *   heading level so an earlier tab cannot mask skipped levels in a later tab.
 * - Callback functions (e.g. `.map(() => ...)`): validates from `currentLevel`
 *   without inflating outer `currentLevel`.
 */
function validateJsxBranches(astNode, label, initialLevel = 0, initialDepth = 1) {
  const errors = [];

  function visit(node, state) {
    if (!node || typeof node !== 'object') return state;

    if (node.type === 'JSXElement') {
      const opening = node.openingElement;
      const elemName = opening?.name?.type === 'JSXIdentifier' ? opening.name.name : null;

      if (elemName === 'HeadingSection') {
        const explicit = readExplicitHeadingLevel(opening);
        const nextDepth = explicit !== null ? explicit : clampLevel(state.depth + 1);
        const prevDepth = state.depth;
        state.depth = nextDepth;
        for (const child of node.children ?? []) {
          visit(child, state);
        }
        state.depth = prevDepth;
        return state;
      }

      if (elemName === 'Tabs') {
        const tabsBaseLevel = state.currentLevel;
        const tabEndLevels = [];
        let sawTabsContent = false;
        let allTabsHaveHeadings = true;

        for (const child of node.children ?? []) {
          if (
            child.type === 'JSXElement' &&
            child.openingElement?.name?.type === 'JSXIdentifier' &&
            child.openingElement.name.name === 'TabsContent'
          ) {
            sawTabsContent = true;
            const tabValueAttr = child.openingElement.attributes?.find(
              (a) => a.type === 'JSXAttribute' && a.name?.name === 'value' && a.value?.type === 'Literal'
            );
            const tabLabel = tabValueAttr
              ? `${label} (tab="${tabValueAttr.value.value}")`
              : `${label} (TabsContent)`;
            const tabState = {
              currentLevel: tabsBaseLevel,
              depth: state.depth,
              headingCount: 0,
              hasH1: state.hasH1,
              contextLabel: tabLabel,
            };
            for (const tabChild of child.children ?? []) {
              visit(tabChild, tabState);
            }
            state.headingCount += tabState.headingCount;
            if (tabState.headingCount > 0) {
              tabEndLevels.push(tabState.currentLevel);
            } else {
              allTabsHaveHeadings = false;
            }
          } else {
            visit(child, state);
          }
        }

        if (sawTabsContent && allTabsHaveHeadings && tabEndLevels.length > 0) {
          state.currentLevel = Math.min(...tabEndLevels);
        }
        return state;
      }

      if (elemName === 'TabsContent') {
        const tabValueAttr = opening.attributes?.find(
          (a) => a.type === 'JSXAttribute' && a.name?.name === 'value' && a.value?.type === 'Literal'
        );
        const tabLabel = tabValueAttr ? `${label} (tab="${tabValueAttr.value.value}")` : `${label} (TabsContent)`;
        const tabState = {
          currentLevel: state.currentLevel,
          depth: state.depth,
          headingCount: 0,
          hasH1: state.hasH1,
          contextLabel: tabLabel,
        };
        for (const child of node.children ?? []) {
          visit(child, tabState);
        }
        state.headingCount += tabState.headingCount;
        return state;
      }

      const heading = getHeadingFromOpeningElement(opening, state.depth);
      if (heading) {
        const ctx = state.contextLabel ?? label;
        state.headingCount += 1;
        if (heading.level === 1) state.hasH1 = true;

        if (state.currentLevel === 0) {
          if (heading.level !== 1) {
            errors.push(`${ctx}: first heading must be <h1>, found ${heading.tag} at line ${heading.line}`);
          }
          state.currentLevel = heading.level;
        } else {
          if (heading.level > state.currentLevel + 1) {
            errors.push(
              `${ctx}: skipped heading level from <h${state.currentLevel}> to ${heading.tag} at line ${heading.line}`
            );
          }
          state.currentLevel = heading.level;
        }
      }

      for (const attr of opening?.attributes ?? []) {
        visit(attr, state);
      }
      for (const child of node.children ?? []) {
        visit(child, state);
      }
      return state;
    }

    if (node.type === 'JSXFragment') {
      for (const child of node.children ?? []) {
        visit(child, state);
      }
      return state;
    }

    if (node.type === 'JSXExpressionContainer') {
      visit(node.expression, state);
      return state;
    }

    if (node.type === 'JSXAttribute') {
      if (node.value) visit(node.value, state);
      return state;
    }

    if (node.type === 'ConditionalExpression') {
      const consState = {
        currentLevel: state.currentLevel,
        depth: state.depth,
        headingCount: 0,
        hasH1: state.hasH1,
        contextLabel: state.contextLabel,
      };
      const altState = {
        currentLevel: state.currentLevel,
        depth: state.depth,
        headingCount: 0,
        hasH1: state.hasH1,
        contextLabel: state.contextLabel,
      };
      visit(node.consequent, consState);
      visit(node.alternate, altState);

      state.headingCount += consState.headingCount + altState.headingCount;
      if (consState.hasH1 || altState.hasH1) {
        state.hasH1 = true;
      }
      if (consState.headingCount > 0 && altState.headingCount > 0) {
        state.currentLevel = Math.min(consState.currentLevel, altState.currentLevel);
      }
      return state;
    }

    if (node.type === 'LogicalExpression') {
      visit(node.left, state);
      const branchState = {
        currentLevel: state.currentLevel,
        depth: state.depth,
        headingCount: 0,
        hasH1: state.hasH1,
        contextLabel: state.contextLabel,
      };
      visit(node.right, branchState);
      state.headingCount += branchState.headingCount;
      if (branchState.hasH1) state.hasH1 = true;
      return state;
    }

    if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') {
      const cbState = {
        currentLevel: state.currentLevel,
        depth: state.depth,
        headingCount: 0,
        hasH1: state.hasH1,
        contextLabel: state.contextLabel,
      };
      visit(node.body, cbState);
      state.headingCount += cbState.headingCount;
      if (cbState.hasH1) state.hasH1 = true;
      return state;
    }

    for (const key of Object.keys(node)) {
      if (key === 'parent' || key === 'loc' || key === 'range') continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && typeof item.type === 'string') {
            visit(item, state);
          }
        }
      } else if (child && typeof child === 'object' && typeof child.type === 'string') {
        visit(child, state);
      }
    }
    return state;
  }

  const finalState = visit(astNode, {
    currentLevel: initialLevel,
    depth: clampLevel(initialDepth),
    headingCount: 0,
    hasH1: initialLevel >= 1,
    contextLabel: label,
  });

  if (initialLevel === 0 && finalState.headingCount > 0 && !finalState.hasH1) {
    errors.push(`${label}: rendered headings without an <h1>`);
  }

  return { errors, headingCount: finalState.headingCount, hasH1: finalState.hasH1 };
}

/**
 * Collects direct `ReturnStatement` nodes of a component function body,
 * without descending into nested helper functions or callbacks.
 */
function collectDirectReturnStatements(fnNode) {
  const returns = [];
  if (!fnNode?.body) return returns;

  if (fnNode.body.type !== 'BlockStatement') {
    returns.push({ type: 'ReturnStatement', argument: fnNode.body, loc: fnNode.body.loc });
    return returns;
  }

  function scan(node) {
    if (!node || typeof node !== 'object') return;
    if (
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression' ||
      node.type === 'ClassDeclaration' ||
      node.type === 'ClassExpression'
    ) {
      return;
    }
    if (node.type === 'ReturnStatement') {
      returns.push(node);
      return;
    }
    for (const key of Object.keys(node)) {
      if (key === 'parent' || key === 'loc' || key === 'range') continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && typeof item.type === 'string') {
            scan(item);
          }
        }
      } else if (child && typeof child === 'object' && typeof child.type === 'string') {
        scan(child);
      }
    }
  }

  for (const stmt of fnNode.body.body) {
    scan(stmt);
  }
  return returns;
}

/**
 * Collects top-level component declarations in a module for resolving
 * same-file helper delegations (e.g. `ParcelDetailPageContent`, `LoadingFallback`).
 */
function collectNamedComponentDeclarations(ast) {
  const namedDecls = new Map();
  for (const stmt of ast.body ?? []) {
    if (stmt.type === 'FunctionDeclaration' && stmt.id?.name) {
      namedDecls.set(stmt.id.name, stmt);
    } else if (stmt.type === 'VariableDeclaration') {
      for (const decl of stmt.declarations) {
        if (decl.id?.type === 'Identifier' && decl.init) {
          const fn = unwrapComponentInit(decl.init);
          if (fn) namedDecls.set(decl.id.name, fn);
        }
      }
    } else if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration) {
      const decl = stmt.declaration;
      if (decl.type === 'FunctionDeclaration' && decl.id?.name) {
        namedDecls.set(decl.id.name, decl);
      } else if (decl.type === 'VariableDeclaration') {
        for (const d of decl.declarations) {
          if (d.id?.type === 'Identifier' && d.init) {
            const fn = unwrapComponentInit(d.init);
            if (fn) namedDecls.set(d.id.name, fn);
          }
        }
      }
    }
  }
  return namedDecls;
}

/**
 * Locates exported React page component function AST nodes in a TSX module.
 */
function findExportedComponentFunctions(ast, filePath) {
  const baseName = path.basename(filePath, path.extname(filePath));
  const namedDecls = collectNamedComponentDeclarations(ast);
  const exported = [];

  for (const stmt of ast.body ?? []) {
    if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration) {
      const decl = stmt.declaration;
      if (decl.type === 'FunctionDeclaration' && decl.id?.name) {
        exported.push({ name: decl.id.name, node: decl });
      } else if (decl.type === 'VariableDeclaration') {
        for (const d of decl.declarations) {
          if (d.id?.type === 'Identifier' && d.init) {
            const fn = unwrapComponentInit(d.init);
            if (fn) exported.push({ name: d.id.name, node: fn });
          }
        }
      }
    } else if (stmt.type === 'ExportDefaultDeclaration') {
      const decl = stmt.declaration;
      if (decl.type === 'FunctionDeclaration' || decl.type === 'ArrowFunctionExpression' || decl.type === 'FunctionExpression') {
        exported.push({ name: decl.id?.name ?? baseName, node: decl });
      } else if (decl.type === 'Identifier' && namedDecls.has(decl.name)) {
        exported.push({ name: decl.name, node: namedDecls.get(decl.name) });
      }
    }
  }

  // Prefer component matching filename (or `<filename>Page`, e.g. Landing.tsx -> LandingPage)
  const exact = exported.filter((e) => e.name === baseName);
  if (exact.length > 0) return exact;
  const pageMatch = exported.filter((e) => e.name === `${baseName}Page`);
  return pageMatch.length > 0 ? pageMatch : exported;
}

function unwrapComponentInit(init) {
  if (!init) return null;
  if (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression') {
    return init;
  }
  if (init.type === 'CallExpression' && Array.isArray(init.arguments) && init.arguments.length > 0) {
    // Do not unwrap React.lazy(() => import(...)) loaders as local component bodies
    const calleeName =
      init.callee?.type === 'Identifier'
        ? init.callee.name
        : init.callee?.type === 'MemberExpression' && init.callee.property?.type === 'Identifier'
          ? init.callee.property.name
          : null;
    if (calleeName === 'lazy') return null;
    return unwrapComponentInit(init.arguments[0]);
  }
  return null;
}

// External page-shell child components that own the page's semantic <h1>.
const DELEGATED_H1_COMPONENTS = new Set(['SceneOverlays', 'TriPanelDashboard']);

function isNullOrRedirectReturn(arg) {
  if (!arg) return true;
  if (arg.type === 'Literal' && arg.value === null) return true;
  if (arg.type === 'Identifier' && arg.name === 'undefined') return true;
  if (
    arg.type === 'JSXElement' &&
    arg.openingElement?.name?.type === 'JSXIdentifier' &&
    arg.openingElement.name.name === 'Navigate'
  ) {
    return true;
  }
  return false;
}

function findReferencedJsxComponentNames(astNode) {
  const names = new Set();
  walkAst(astNode, (node) => {
    if (
      node.type === 'JSXOpeningElement' &&
      node.name?.type === 'JSXIdentifier' &&
      /^[A-Z]/.test(node.name.name)
    ) {
      names.add(node.name.name);
    }
  });
  return names;
}

/**
 * Validates all direct return branches of exported page component(s) in a TSX AST,
 * flagging non-redirect returns with zero headings while allowing `null`, `undefined`,
 * `<Navigate>`, same-file component delegations (recursively validated), and
 * documented external `<h1>`-owning page shells.
 */
function validateComponentBranches(ast, relPath) {
  const components = findExportedComponentFunctions(ast, relPath);
  const namedDecls = collectNamedComponentDeclarations(ast);
  const errors = [];
  let validatedBranches = 0;
  const visitedComponents = new Set();

  function validateComp(comp) {
    if (visitedComponents.has(comp.name)) return;
    visitedComponents.add(comp.name);

    const returns = collectDirectReturnStatements(comp.node);
    for (const ret of returns) {
      if (!ret.argument || isNullOrRedirectReturn(ret.argument)) continue;
      const line = ret.loc?.start?.line ?? 0;
      const branchLabel = `${relPath} (${comp.name} return@L${line})`;
      const result = validateJsxBranches(ret.argument, branchLabel, 0);
      if (result.headingCount > 0) {
        validatedBranches += 1;
        errors.push(...result.errors);
        continue;
      }

      // Allow documented external page-shell children that render the page <h1>
      const referencedNames = findReferencedJsxComponentNames(ret.argument);
      const delegatesToExternalH1 = [...referencedNames].some((name) =>
        DELEGATED_H1_COMPONENTS.has(name),
      );
      if (delegatesToExternalH1) {
        validatedBranches += 1;
        continue;
      }

      // Check if this branch delegates to a same-file component (e.g. ParcelDetailPageContent)
      const localDelegates = [...referencedNames].filter(
        (name) => name !== comp.name && namedDecls.has(name),
      );
      if (localDelegates.length > 0) {
        for (const delegateName of localDelegates) {
          validateComp({ name: delegateName, node: namedDecls.get(delegateName) });
        }
        continue;
      }

      validatedBranches += 1;
      errors.push(`${branchLabel}: rendered JSX return branch has no <h1> heading`);
    }
  }

  for (const comp of components) {
    validateComp(comp);
  }

  return { errors, validatedBranches };
}

function subtreeHasRoleStatus(astNode) {
  let found = false;
  walkAst(astNode, (node) => {
    if (found || node.type !== 'JSXOpeningElement') return;
    const elemName = node.name?.type === 'JSXIdentifier' ? node.name.name : null;
    if (elemName === 'PageLoadingState') {
      found = true;
      return;
    }
    for (const attr of node.attributes ?? []) {
      if (
        attr.type === 'JSXAttribute' &&
        attr.name?.name === 'role' &&
        attr.value?.type === 'Literal' &&
        attr.value.value === 'status'
      ) {
        found = true;
        return;
      }
    }
  });
  return found;
}

/**
 * Validates every non-null `<Suspense fallback={...}>` boundary in a TSX module
 * to verify it exposes both a semantic `<h1>` (native `<h1>` or `<PageLoadingState>`)
 * and a `role="status"` live region.
 */
function validateSuspenseFallbacks(ast, relPath) {
  const namedDecls = collectNamedComponentDeclarations(ast);
  const errors = [];
  let checkedCount = 0;

  walkAst(ast, (node) => {
    if (
      node.type !== 'JSXElement' ||
      node.openingElement?.name?.type !== 'JSXIdentifier' ||
      node.openingElement.name.name !== 'Suspense'
    ) {
      return;
    }

    const fallbackAttr = (node.openingElement.attributes ?? []).find(
      (a) => a.type === 'JSXAttribute' && a.name?.name === 'fallback',
    );
    if (!fallbackAttr || !fallbackAttr.value) return;
    if (fallbackAttr.value.type !== 'JSXExpressionContainer') return;

    const expr = fallbackAttr.value.expression;
    if (!expr || (expr.type === 'Literal' && expr.value === null)) {
      return;
    }

    checkedCount += 1;
    const line = node.loc?.start?.line ?? 0;
    const label = `${relPath} (<Suspense>@L${line})`;

    // Resolve local component references like `<LoadingFallback />`
    let targetNode = expr;
    if (
      expr.type === 'JSXElement' &&
      expr.openingElement?.name?.type === 'JSXIdentifier' &&
      namedDecls.has(expr.openingElement.name.name)
    ) {
      targetNode = namedDecls.get(expr.openingElement.name.name);
    }

    const headings = extractHeadingsFromNode(targetNode, 1);
    const hasH1 = headings.some((h) => h.level === 1);
    const hasStatus = subtreeHasRoleStatus(targetNode);

    if (!hasH1) {
      errors.push(`${label}: Suspense fallback must render an <h1> heading`);
    }
    if (!hasStatus) {
      errors.push(`${label}: Suspense fallback must render a role="status" live region`);
    }
  });

  return { errors, checkedCount };
}

/**
 * Recursively discovers all page `.tsx` files under `src/pages/`.
 */
function discoverPageFiles(dir = path.resolve(ROOT, 'src/pages')) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDED_PAGE_DIRS.has(entry.name)) continue;
      results.push(...discoverPageFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(path.relative(ROOT, full));
    }
  }
  return results.sort();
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

test('validateComponentBranches catches conditional, early-return, tab, and InlineAlert regressions', () => {
  const earlyReturnMissingH1 = validateComponentBranches(
    parseTsx(`
      export function BarrierPage({ restricted }: { restricted: boolean }) {
        if (restricted) {
          return <div><h2>Restricted</h2></div>;
        }
        return <div><h1>Workspace</h1></div>;
      }
    `),
    'BarrierPage.tsx'
  );
  assert.ok(
    earlyReturnMissingH1.errors.length > 0,
    'must fail when an early-return guard renders h2 without h1'
  );

  const webglFallbackSkip = validateComponentBranches(
    parseTsx(`
      export function MapFallbackPage({ webgl }: { webgl: boolean }) {
        return (
          <div>
            <h1>Map</h1>
            {!webgl ? <div><h3>WebGL Missing</h3><h4>Steps</h4></div> : <div><h2>Controls</h2></div>}
          </div>
        );
      }
    `),
    'MapFallbackPage.tsx'
  );
  assert.ok(
    webglFallbackSkip.errors.length > 0,
    'must fail when !webgl ternary fallback skips h1 -> h3'
  );

  const conditionalBannerSkip = validateComponentBranches(
    parseTsx(`
      export function BannerPage({ hasBookmarks }: { hasBookmarks: boolean }) {
        return (
          <div>
            <h1>Compare</h1>
            {hasBookmarks && <div><h3>Synced</h3></div>}
            <h2>Results</h2>
          </div>
        );
      }
    `),
    'BannerPage.tsx'
  );
  assert.ok(
    conditionalBannerSkip.errors.length > 0,
    'must fail when a conditional banner skips h1 -> h3'
  );

  const inlineAlertTitleAsSkip = validateComponentBranches(
    parseTsx(`
      export function AlertPage({ error }: { error: string | null }) {
        return (
          <div>
            <h1>Verify</h1>
            {error && <InlineAlert variant="error" title="Error" titleAs="h3" />}
          </div>
        );
      }
    `),
    'AlertPage.tsx'
  );
  assert.ok(
    inlineAlertTitleAsSkip.errors.length > 0,
    'must fail when InlineAlert titleAs skips h1 -> h3'
  );

  const tabPanelSkip = validateComponentBranches(
    parseTsx(`
      export function SettingsTabPage() {
        return (
          <div>
            <h1>Settings</h1>
            <TabsContent value="general"><h2>General</h2><h3>Details</h3></TabsContent>
            <TabsContent value="security"><h2>Security</h2><h4>Isolation</h4></TabsContent>
          </div>
        );
      }
    `),
    'SettingsTabPage.tsx'
  );
  assert.ok(
    tabPanelSkip.errors.length > 0,
    'must fail when a TabsContent panel skips h2 -> h4 even if an earlier tab rendered h3'
  );

  const validConditional = validateComponentBranches(
    parseTsx(`
      export function ValidPage({ restricted, webgl, hasBanner }: { restricted: boolean; webgl: boolean; hasBanner: boolean }) {
        if (restricted) {
          return <div><h1>Restricted</h1></div>;
        }
        return (
          <div>
            <h1>Main</h1>
            {hasBanner && <InlineAlert title="Notice" titleAs="h2" />}
            {!webgl ? <div><h2>Fallback</h2><h3>Steps</h3></div> : <div><h2>Canvas</h2></div>}
            <TabsContent value="a"><h2>Tab A</h2><h3>Sub A</h3></TabsContent>
            <TabsContent value="b"><h2>Tab B</h2><h3>Sub B</h3></TabsContent>
          </div>
        );
      }
    `),
    'ValidPage.tsx'
  );
  assert.deepStrictEqual(validConditional.errors, [], 'valid conditional branches must pass');

  // Negative test: zero-heading loading return must fail, while null/undefined/<Navigate> pass
  const zeroHeadingLoadingReturn = validateComponentBranches(
    parseTsx(`
      export function LoadingPage({ loading }: { loading: boolean }) {
        if (loading) {
          return <div><Skeleton className="h-8 w-48" /></div>;
        }
        return <div><h1>Loaded</h1></div>;
      }
    `),
    'LoadingPage.tsx'
  );
  assert.ok(
    zeroHeadingLoadingReturn.errors.length > 0,
    'must fail when a non-redirect early return renders zero headings'
  );

  const allowedRedirectAndNull = validateComponentBranches(
    parseTsx(`
      export function RedirectPage({ mode }: { mode: string }) {
        if (mode === 'none') return null;
        if (mode === 'undef') return undefined;
        if (mode === 'go') return <Navigate to="/app/map" replace />;
        if (mode === 'loading') return <PageLoadingState heading="Loading page" />;
        return <div><h1>Ready</h1></div>;
      }
    `),
    'RedirectPage.tsx'
  );
  assert.deepStrictEqual(
    allowedRedirectAndNull.errors,
    [],
    'null, undefined, <Navigate>, and <PageLoadingState> returns must pass'
  );

  // Negative test: ErrorState skipping a heading rank must fail
  const errorStateInlineSkip = validateComponentBranches(
    parseTsx(`
      export function InlineErrorSkipPage({ error }: { error: string | null }) {
        return (
          <div>
            <h1>Settings</h1>
            {error && <ErrorState headingLevel={3} title="Failed" onRetry={() => {}} />}
          </div>
        );
      }
    `),
    'InlineErrorSkipPage.tsx'
  );
  assert.ok(
    errorStateInlineSkip.errors.length > 0,
    'must fail when inline <ErrorState headingLevel={3} /> skips h1 -> h3'
  );

  const errorStateEarlySkip = validateComponentBranches(
    parseTsx(`
      export function EarlyErrorSkipPage({ error }: { error: string | null }) {
        if (error) {
          return <div><ErrorState headingLevel={3} title="Failed" onRetry={() => {}} /></div>;
        }
        return <div><h1>Settings</h1></div>;
      }
    `),
    'EarlyErrorSkipPage.tsx'
  );
  assert.ok(
    errorStateEarlySkip.errors.length > 0,
    'must fail when early-return <ErrorState headingLevel={3} /> omits h1'
  );

  const errorStateValid = validateComponentBranches(
    parseTsx(`
      export function ValidErrorPage({ fatal, error }: { fatal: boolean; error: string | null }) {
        if (fatal) {
          return <div><ErrorState headingLevel={1} title="Fatal" onRetry={() => {}} /></div>;
        }
        return (
          <div>
            <h1>Workspace</h1>
            {error && <ErrorState headingLevel={2} title="Inline" onRetry={() => {}} />}
          </div>
        );
      }
    `),
    'ValidErrorPage.tsx'
  );
  assert.deepStrictEqual(errorStateValid.errors, [], 'valid ErrorState headingLevel={1} and {2} must pass');
});

test('validateSuspenseFallbacks flags missing h1 or role="status" and passes on App.tsx and AppLayout.tsx', () => {
  const missingH1Suspense = validateSuspenseFallbacks(
    parseTsx(`
      export function BadShell() {
        return (
          <Suspense fallback={<div role="status"><span>Loading...</span></div>}>
            <Child />
          </Suspense>
        );
      }
    `),
    'BadShell.tsx'
  );
  assert.ok(
    missingH1Suspense.errors.some((e) => e.includes('<h1>')),
    'must fail when a <Suspense> fallback omits <h1>'
  );

  const missingStatusSuspense = validateSuspenseFallbacks(
    parseTsx(`
      export function NoStatusShell() {
        return (
          <Suspense fallback={<div><h1>Loading...</h1></div>}>
            <Child />
          </Suspense>
        );
      }
    `),
    'NoStatusShell.tsx'
  );
  assert.ok(
    missingStatusSuspense.errors.some((e) => e.includes('role="status"')),
    'must fail when a <Suspense> fallback omits role="status"'
  );

  const appRelPath = 'src/App.tsx';
  const appResult = validateSuspenseFallbacks(parseTsx(readSource(appRelPath), appRelPath), appRelPath);
  assert.ok(
    appResult.checkedCount >= 2,
    `expected at least 2 non-null <Suspense> fallbacks in ${appRelPath}, found ${appResult.checkedCount}`
  );
  assert.deepStrictEqual(appResult.errors, [], appResult.errors.join('\n'));

  const layoutRelPath = 'src/layouts/AppLayout.tsx';
  const layoutResult = validateSuspenseFallbacks(
    parseTsx(readSource(layoutRelPath), layoutRelPath),
    layoutRelPath
  );
  assert.ok(
    layoutResult.checkedCount >= 1,
    `expected at least 1 non-null <Suspense> fallback in ${layoutRelPath}, found ${layoutResult.checkedCount}`
  );
  assert.deepStrictEqual(layoutResult.errors, [], layoutResult.errors.join('\n'));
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

test('MapPage passes sequential and branch-aware heading validation in both barrier and normal workspace views', () => {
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
  const normalSeqErrors = validateHeadingSequence(normalHeadings, `${relPath} (#app-root-container)`);
  assert.deepStrictEqual(normalSeqErrors, [], normalSeqErrors.join('\n'));

  const normalBranchResult = validateJsxBranches(normalNode, `${relPath} (#app-root-container branches)`, 0, 1);
  assert.deepStrictEqual(normalBranchResult.errors, [], normalBranchResult.errors.join('\n'));
});

test('InlineAlert narrows title to string and supports titleAs heading tags and titleAsHeading', () => {
  const alertPath = 'src/components/ui/InlineAlert.tsx';
  const alertSource = readSource(alertPath);
  assert.match(
    alertSource,
    /title\?:\s*string;/,
    'InlineAlertProps must narrow title to string so callers cannot inject arbitrary JSX headings'
  );
  assert.match(
    alertSource,
    /type InlineAlertTitleTag\s*=\s*'div'\s*\|\s*'h2'\s*\|\s*'h3'\s*\|\s*'h4'/,
    'InlineAlert must declare InlineAlertTitleTag union'
  );
  assert.match(
    alertSource,
    /titleAs\s*=\s*'div'/,
    'InlineAlert must default titleAs to "div"'
  );
  assert.match(
    alertSource,
    /titleAsHeading\s*=\s*false/,
    'InlineAlert must default titleAsHeading to false'
  );
});

test('Migrated SectionHeading pages (Map3DPage, ComparePage, TenantSettingsPage, VerifyReportPage) have valid outlines', () => {
  // Map3DPage: SuperAdmin barrier (wrapped in HeadingSection level={1}); non-SuperAdmin redirects to /app/map?view=3d
  {
    const relPath = 'src/pages/app/Map3DPage.tsx';
    const ast = parseTsx(readSource(relPath), relPath);
    const barrierNode = findJsxElementByAttr(ast, 'id', 'superadmin-map3d-restriction');
    assert.ok(barrierNode, 'Map3DPage.tsx must contain #superadmin-map3d-restriction barrier branch');
    // The barrier div is wrapped in <HeadingSection level={1}>, so initial depth is 1
    const barrierHeadings = extractHeadingsFromNode(barrierNode, 1);
    const barrierErrors = validateHeadingSequence(barrierHeadings, `${relPath} (SuperAdmin barrier)`);
    assert.deepStrictEqual(barrierErrors, [], barrierErrors.join('\n'));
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

test('All auto-discovered page files under src/pages/ maintain valid branch-aware heading outlines', () => {
  const discoveredPages = discoverPageFiles();
  assert.ok(
    discoveredPages.length >= 40,
    `expected auto-discovery to find at least 40 pages under src/pages/, found ${discoveredPages.length}`
  );

  const requiredPages = [
    'src/pages/app/Map3DPage.tsx',
    'src/pages/app/MapPage.tsx',
    'src/pages/app/ComparePage.tsx',
    'src/pages/app/TenantSettingsPage.tsx',
    'src/pages/VerifyReportPage.tsx',
    'src/pages/app/ProjectDetailPage.tsx',
    'src/pages/app/DataStatusDashboard.tsx',
    'src/pages/app/DealsPage.tsx',
    'src/pages/app/TenantUserRolePage.tsx',
  ];
  for (const required of requiredPages) {
    assert.ok(
      discoveredPages.includes(required),
      `auto-discovery must include ${required}`
    );
  }

  const allErrors = [];
  let totalValidatedBranches = 0;

  for (const relPath of discoveredPages) {
    const ast = parseTsx(readSource(relPath), relPath);
    const { errors, validatedBranches } = validateComponentBranches(ast, relPath);
    totalValidatedBranches += validatedBranches;
    allErrors.push(...errors);
  }

  assert.ok(
    totalValidatedBranches >= 40,
    `expected at least 40 validated page return branches, validated ${totalValidatedBranches}`
  );
  assert.deepStrictEqual(allErrors, [], allErrors.join('\n'));
});
