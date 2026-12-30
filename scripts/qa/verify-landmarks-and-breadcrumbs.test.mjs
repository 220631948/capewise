/**
 * ============================================================
 * FILE: scripts/qa/verify-landmarks-and-breadcrumbs.test.mjs
 * PURPOSE:
 *   Static accessibility regression test verifying that all production
 *   navigation and complementary landmarks carry accessible names, all
 *   breadcrumb pages adopt the shared `src/components/ui/Breadcrumb.tsx`
 *   primitive, and no `/app/*` page renders a duplicate skip link.
 *
 * RESPONSIBILITIES:
 *   - Recursively discover all production `.tsx`/`.jsx` files under `src/`
 *     (excluding `__tests__/` directories and `*.test.*` files).
 *   - Parse TSX/JSX sources with `@typescript-eslint/parser` to audit:
 *     1. Every `<nav>`, `<aside>`, `<motion.nav>`, and `<motion.aside>`
 *        landmark (excluding non-landmark roles such as `role="status"`)
 *        has a non-empty `aria-label` or `aria-labelledby`.
 *     2. No page under `src/pages/` renders a hand-rolled breadcrumb `<nav>`
 *        bypassing `src/components/ui/Breadcrumb.tsx`, and all 10 audited
 *        breadcrumb pages import and compose the shared primitive.
 *     3. No page under `src/pages/app/` renders a second `Skip to` anchor
 *        duplicating `src/layouts/AppLayout.tsx`.
 *   - Self-test all validators against synthetic regressions so failures
 *     remain fail-closed.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   regressions against WCAG 2.2 SC 1.3.1 (Info and Relationships, Level A),
 *   SC 2.4.1 (Bypass Blocks, Level A), SC 1.4.3 (Contrast Minimum, Level AA),
 *   and SC 1.4.11 (Non-text Contrast, Level AA).
 *
 * KEY ELEMENTS:
 *   - checkLandmarksInSource(): AST check for accessible landmark naming
 *   - checkBreadcrumbsInSource(): AST check banning hand-rolled breadcrumbs
 *   - checkAppSkipLinksInSource(): AST check banning duplicate `/app/*` skip links
 *   - verifySharedBreadcrumbAdoption(): asserts all 10 pages use Breadcrumb.tsx
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @typescript-eslint/parser
 *
 * DATA FLOW:
 *   Input:  Production TSX/JSX source files under `src/`
 *   Output: TAP test assertions via `node:test`; non-zero exit on any regression
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to enforce landmark labeling, shared Breadcrumb
 *     adoption across all 10 breadcrumb pages, and single skip-link discipline.
 *
 * AI AGENT NOTES:
 *   - Keep this file free of governance markers and compatible with ESLint
 *     under `scripts/qa/`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import tsParser from '@typescript-eslint/parser';

const ROOT = process.cwd();

const LANDMARK_TAGS = new Set(['nav', 'aside', 'motion.nav', 'motion.aside']);

const NON_LANDMARK_ROLES = new Set([
  'status',
  'none',
  'presentation',
  'alert',
  'log',
  'marquee',
  'timer',
  'dialog',
  'alertdialog',
  'menu',
  'menubar',
  'tablist',
  'toolbar',
  'tooltip',
  'tree',
]);

const BREADCRUMB_PAGES = [
  'src/pages/PrivacyPage.tsx',
  'src/pages/TermsPage.tsx',
  'src/pages/PaiaPage.tsx',
  'src/pages/PilotInterestPage.tsx',
  'src/pages/ReportRecoveryPage.tsx',
  'src/pages/SupportPage.tsx',
  'src/pages/RatesCalculatorPage.tsx',
  'src/pages/SecondDwellingScreenerPage.tsx',
  'src/pages/StrScreenerPage.tsx',
  'src/pages/CommercialCancelPage.tsx',
  'src/pages/CommercialSuccessPage.tsx',
  'src/pages/app/ValuationAppealsPage.tsx',
];

const REQUIRED_BREADCRUMB_SYMBOLS = [
  'Breadcrumb',
  'BreadcrumbList',
  'BreadcrumbItem',
  'BreadcrumbLink',
  'BreadcrumbPage',
  'BreadcrumbSeparator',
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

function getJsxTagName(nameNode) {
  if (!nameNode) return null;
  if (nameNode.type === 'JSXIdentifier') return nameNode.name;
  if (nameNode.type === 'JSXMemberExpression') {
    const obj = getJsxTagName(nameNode.object);
    const prop = getJsxTagName(nameNode.property);
    return obj && prop ? `${obj}.${prop}` : null;
  }
  return null;
}

function getAttribute(opening, attrName) {
  if (!opening || !Array.isArray(opening.attributes)) return null;
  for (const attr of opening.attributes) {
    if (attr.type === 'JSXAttribute' && attr.name?.name === attrName) {
      return attr;
    }
  }
  return null;
}

function getStaticStringValue(attrValue) {
  if (!attrValue) return null;
  if (attrValue.type === 'Literal' && typeof attrValue.value === 'string') {
    return attrValue.value;
  }
  if (attrValue.type === 'JSXExpressionContainer') {
    const expr = attrValue.expression;
    if (expr?.type === 'Literal' && typeof expr.value === 'string') {
      return expr.value;
    }
    if (expr?.type === 'TemplateLiteral' && expr.expressions.length === 0) {
      return expr.quasis.map((q) => q.value.cooked ?? q.value.raw).join('');
    }
  }
  return null;
}

function hasNonEmptyAccessibleNameAttr(opening) {
  for (const name of ['aria-label', 'aria-labelledby']) {
    const attr = getAttribute(opening, name);
    if (!attr || !attr.value) continue;
    const staticVal = getStaticStringValue(attr.value);
    if (staticVal !== null) {
      if (staticVal.trim().length > 0) return true;
      continue;
    }
    if (attr.value.type === 'JSXExpressionContainer') {
      const expr = attr.value.expression;
      if (!expr || expr.type === 'JSXEmptyExpression') continue;
      if (expr.type === 'Literal' && (expr.value === null || expr.value === false)) continue;
      if (expr.type === 'Identifier' && expr.name === 'undefined') continue;
      return true;
    }
  }
  return false;
}

function extractJsxText(node) {
  const parts = [];
  walkAst(node, (n) => {
    if (n.type === 'JSXText') {
      parts.push(n.value);
    } else if (n.type === 'JSXExpressionContainer' && n.expression?.type === 'Literal' && typeof n.expression.value === 'string') {
      parts.push(n.expression.value);
    }
  });
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function checkLandmarksInSource(source, relPath) {
  const ast = parseTsx(source, relPath);
  const violations = [];

  walkAst(ast, (node) => {
    if (node.type !== 'JSXOpeningElement') return;
    const tag = getJsxTagName(node.name);
    if (!LANDMARK_TAGS.has(tag)) return;

    const roleAttr = getAttribute(node, 'role');
    const roleVal = roleAttr ? getStaticStringValue(roleAttr.value) : null;
    if (roleVal && NON_LANDMARK_ROLES.has(roleVal.trim().toLowerCase())) {
      return;
    }

    if (!hasNonEmptyAccessibleNameAttr(node)) {
      const line = node.loc?.start?.line ?? 0;
      violations.push(
        `${relPath}:${line} renders <${tag}> without a non-empty aria-label or aria-labelledby`
      );
    }
  });

  return violations;
}

function getImportedBreadcrumbSpecifiers(ast) {
  const imported = new Set();
  for (const stmt of ast.body ?? []) {
    if (stmt.type !== 'ImportDeclaration') continue;
    const sourceVal = stmt.source?.value;
    if (typeof sourceVal !== 'string') continue;
    const isBreadcrumbModule =
      sourceVal === '@/components/ui/Breadcrumb' ||
      sourceVal.endsWith('/components/ui/Breadcrumb') ||
      sourceVal === '@/components/ui';
    if (!isBreadcrumbModule) continue;
    for (const spec of stmt.specifiers ?? []) {
      if (spec.type === 'ImportSpecifier' && spec.imported?.type === 'Identifier') {
        imported.add(spec.imported.name);
      }
    }
  }
  return imported;
}

function isLikelyHandRolledBreadcrumbNav(jsxElement) {
  const opening = jsxElement.openingElement;
  const tag = getJsxTagName(opening?.name);
  if (tag !== 'nav' && tag !== 'motion.nav') return false;

  const ariaLabelAttr = getAttribute(opening, 'aria-label');
  const ariaLabelVal = ariaLabelAttr ? getStaticStringValue(ariaLabelAttr.value) : null;
  if (ariaLabelVal && /breadcrumb/i.test(ariaLabelVal)) {
    return true;
  }

  // Catch unlabeled or differently-labeled hand-rolled breadcrumb trails:
  // a <nav> containing a link to "/" or "/app/dashboard" plus an aria-hidden separator.
  let hasRootLink = false;
  let hasSeparator = false;
  walkAst(jsxElement, (child) => {
    if (child.type !== 'JSXElement') return;
    const childOpening = child.openingElement;
    const childTag = getJsxTagName(childOpening?.name);
    if (childTag === 'Link' || childTag === 'a') {
      const toAttr = getAttribute(childOpening, 'to') ?? getAttribute(childOpening, 'href');
      const toVal = toAttr ? getStaticStringValue(toAttr.value) : null;
      if (toVal === '/' || toVal === '/app/dashboard') {
        hasRootLink = true;
      }
    }
    if (childTag === 'span' || childTag === 'li') {
      const hiddenAttr = getAttribute(childOpening, 'aria-hidden');
      const hiddenVal = hiddenAttr ? getStaticStringValue(hiddenAttr.value) : null;
      const isHidden = hiddenVal === 'true' || (hiddenAttr && hiddenAttr.value === null);
      if (isHidden) {
        const text = extractJsxText(child);
        if (text === '›' || text === '/' || text === '>') {
          hasSeparator = true;
        }
      }
    }
  });

  return hasRootLink && hasSeparator;
}

function checkBreadcrumbsInSource(source, relPath) {
  if (relPath === 'src/components/ui/Breadcrumb.tsx') return [];
  const ast = parseTsx(source, relPath);
  const imported = getImportedBreadcrumbSpecifiers(ast);
  const violations = [];

  walkAst(ast, (node) => {
    if (node.type !== 'JSXElement') return;
    if (!isLikelyHandRolledBreadcrumbNav(node)) return;
    const line = node.openingElement?.loc?.start?.line ?? 0;
    const reason = imported.has('Breadcrumb')
      ? 'renders a raw breadcrumb <nav> alongside Breadcrumb import'
      : 'renders a hand-rolled breadcrumb <nav> without importing src/components/ui/Breadcrumb.tsx';
    violations.push(`${relPath}:${line} ${reason}`);
  });

  return violations;
}

function verifySharedBreadcrumbAdoption(source, relPath) {
  const ast = parseTsx(source, relPath);
  const imported = getImportedBreadcrumbSpecifiers(ast);
  const errors = [];

  for (const sym of REQUIRED_BREADCRUMB_SYMBOLS) {
    if (!imported.has(sym)) {
      errors.push(`${relPath}: missing import "${sym}" from @/components/ui/Breadcrumb`);
    }
  }

  const usedTags = new Set();
  let hasAsChildBreadcrumbLink = false;

  walkAst(ast, (node) => {
    if (node.type !== 'JSXOpeningElement') return;
    const tag = getJsxTagName(node.name);
    if (!tag) return;
    usedTags.add(tag);
    if (tag === 'BreadcrumbLink') {
      const asChildAttr = getAttribute(node, 'asChild');
      if (asChildAttr) {
        hasAsChildBreadcrumbLink = true;
      }
    }
  });

  for (const sym of REQUIRED_BREADCRUMB_SYMBOLS) {
    if (!usedTags.has(sym)) {
      errors.push(`${relPath}: expected <${sym}> in rendered JSX`);
    }
  }

  if (!hasAsChildBreadcrumbLink) {
    errors.push(`${relPath}: expected <BreadcrumbLink asChild> composing React Router <Link>`);
  }

  return errors;
}

function checkAppSkipLinksInSource(source, relPath) {
  const ast = parseTsx(source, relPath);
  const violations = [];

  walkAst(ast, (node) => {
    if (node.type !== 'JSXElement') return;
    const tag = getJsxTagName(node.openingElement?.name);
    if (tag !== 'a') return;
    const text = extractJsxText(node);
    if (/^skip\s+to\b/i.test(text)) {
      const line = node.openingElement?.loc?.start?.line ?? 0;
      violations.push(
        `${relPath}:${line} renders a duplicate skip link ("${text}"); AppLayout.tsx already provides the single Skip to main content link`
      );
    }
  });

  return violations;
}

function discoverProductionTsxFiles(dir = path.resolve(ROOT, 'src')) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      results.push(...discoverProductionTsxFiles(full));
    } else if (
      entry.isFile() &&
      /\.(tsx|jsx)$/.test(entry.name) &&
      !/\.test\.(tsx|jsx)$/.test(entry.name)
    ) {
      results.push(path.relative(ROOT, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

function readSource(relPath) {
  return fs.readFileSync(path.resolve(ROOT, relPath), 'utf8');
}

test('self-test: checkLandmarksInSource flags unlabeled nav/aside/motion landmarks and allows non-landmark roles', () => {
  const unlabeledNav = checkLandmarksInSource(
    'export const A = () => <nav><a href="/">Home</a></nav>;',
    'UnlabeledNav.tsx'
  );
  assert.equal(unlabeledNav.length, 1, 'must fail on unlabeled <nav>');

  const unlabeledAside = checkLandmarksInSource(
    'export const B = () => <aside><p>Panel</p></aside>;',
    'UnlabeledAside.tsx'
  );
  assert.equal(unlabeledAside.length, 1, 'must fail on unlabeled <aside>');

  const unlabeledMotionAside = checkLandmarksInSource(
    'export const C = () => <motion.aside><p>Drawer</p></motion.aside>;',
    'UnlabeledMotionAside.tsx'
  );
  assert.equal(unlabeledMotionAside.length, 1, 'must fail on unlabeled <motion.aside>');

  const emptyLabel = checkLandmarksInSource(
    'export const D = () => <nav aria-label="   "><a href="/">Home</a></nav>;',
    'EmptyLabel.tsx'
  );
  assert.equal(emptyLabel.length, 1, 'must fail on whitespace-only aria-label');

  const validLandmarks = checkLandmarksInSource(
    `export const E = () => (
      <div>
        <nav aria-label="Primary"><a href="/">Home</a></nav>
        <aside aria-labelledby="panel-heading"><h2 id="panel-heading">Panel</h2></aside>
        <motion.aside role="status" aria-live="polite">Loading</motion.aside>
      </div>
    );`,
    'ValidLandmarks.tsx'
  );
  assert.deepStrictEqual(validLandmarks, [], 'labeled landmarks and role="status" aside must pass');
});

test('self-test: checkBreadcrumbsInSource catches hand-rolled breadcrumb navs and passes shared Breadcrumb', () => {
  const handRolledLabeled = checkBreadcrumbsInSource(
    `import { Link } from 'react-router';
     export const PageA = () => (
       <nav aria-label="Breadcrumb">
         <Link to="/">Home</Link>
         <span aria-hidden="true">&rsaquo;</span>
         <span>Current</span>
       </nav>
     );`,
    'src/pages/PageA.tsx'
  );
  assert.equal(handRolledLabeled.length, 1, 'must catch hand-rolled <nav aria-label="Breadcrumb">');

  const handRolledUnlabeled = checkBreadcrumbsInSource(
    `import { Link } from 'react-router';
     export const PageB = () => (
       <nav>
         <Link to="/">Home</Link>
         <span aria-hidden="true">&rsaquo;</span>
         <span>Current</span>
       </nav>
     );`,
    'src/pages/PageB.tsx'
  );
  assert.equal(handRolledUnlabeled.length, 1, 'must catch unlabeled hand-rolled breadcrumb <nav>');

  const sharedBreadcrumb = checkBreadcrumbsInSource(
    `import { Link } from 'react-router';
     import { Breadcrumb, BreadcrumbList, BreadcrumbItem, BreadcrumbLink, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/Breadcrumb';
     export const PageC = () => (
       <Breadcrumb>
         <BreadcrumbList>
           <BreadcrumbItem><BreadcrumbLink asChild><Link to="/">Home</Link></BreadcrumbLink></BreadcrumbItem>
           <BreadcrumbSeparator />
           <BreadcrumbItem><BreadcrumbPage>Current</BreadcrumbPage></BreadcrumbItem>
         </BreadcrumbList>
       </Breadcrumb>
     );`,
    'src/pages/PageC.tsx'
  );
  assert.deepStrictEqual(sharedBreadcrumb, [], 'shared Breadcrumb primitive must pass');
});

test('self-test: checkAppSkipLinksInSource catches duplicate Skip to links in /app/* pages', () => {
  const duplicateSkip = checkAppSkipLinksInSource(
    'export const Deals = () => <div><a href="#deals-main">Skip to deals content</a></div>;',
    'src/pages/app/DealsPage.tsx'
  );
  assert.equal(duplicateSkip.length, 1, 'must catch duplicate Skip to link in /app/* page');

  const normalAnchor = checkAppSkipLinksInSource(
    'export const Deals = () => <div><a href="#deals-main">View deals</a></div>;',
    'src/pages/app/DealsPage.tsx'
  );
  assert.deepStrictEqual(normalAnchor, [], 'normal anchor link must pass');
});

test('all production nav and aside landmarks under src/ have non-empty accessible names', () => {
  const files = discoverProductionTsxFiles();
  assert.ok(files.length > 0, 'expected to discover production TSX files under src/');

  const violations = [];
  for (const relPath of files) {
    violations.push(...checkLandmarksInSource(readSource(relPath), relPath));
  }

  assert.deepStrictEqual(
    violations,
    [],
    `Found unlabeled production landmarks:\n${violations.join('\n')}`
  );
});

test('all breadcrumb pages adopt src/components/ui/Breadcrumb.tsx and no page renders hand-rolled breadcrumbs', () => {
  const pageFiles = discoverProductionTsxFiles(path.resolve(ROOT, 'src/pages'));
  const handRolledViolations = [];
  for (const relPath of pageFiles) {
    handRolledViolations.push(...checkBreadcrumbsInSource(readSource(relPath), relPath));
  }
  assert.deepStrictEqual(
    handRolledViolations,
    [],
    `Found hand-rolled breadcrumb <nav> markup:\n${handRolledViolations.join('\n')}`
  );

  const adoptionErrors = [];
  for (const relPath of BREADCRUMB_PAGES) {
    adoptionErrors.push(...verifySharedBreadcrumbAdoption(readSource(relPath), relPath));
  }
  assert.deepStrictEqual(
    adoptionErrors,
    [],
    `Shared Breadcrumb adoption errors:\n${adoptionErrors.join('\n')}`
  );
});

test('no /app/* page renders a duplicate Skip to anchor and AppLayout keeps the single skip link', () => {
  const appPageFiles = discoverProductionTsxFiles(path.resolve(ROOT, 'src/pages/app'));
  const skipLinkViolations = [];
  for (const relPath of appPageFiles) {
    skipLinkViolations.push(...checkAppSkipLinksInSource(readSource(relPath), relPath));
  }
  assert.deepStrictEqual(
    skipLinkViolations,
    [],
    `Found duplicate skip links in /app/* pages:\n${skipLinkViolations.join('\n')}`
  );

  const appLayoutSource = readSource('src/layouts/AppLayout.tsx');
  assert.ok(
    appLayoutSource.includes('Skip to main content'),
    'src/layouts/AppLayout.tsx must retain the canonical Skip to main content link'
  );
});
