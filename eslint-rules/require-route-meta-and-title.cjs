/**
 * ============================================================
 * FILE: eslint-rules/require-route-meta-and-title.cjs
 * PURPOSE:
 *   Custom ESLint AST rule enforcing WCAG 2.2 SC 2.4.2 route title parity
 *   and `useRouteMeta` coverage across all routes mounted in `src/App.tsx`.
 *   Replaces brittle regex parsers in `app-route-titles.static.test.ts` and
 *   `route-meta-coverage.static.test.ts` with `@typescript-eslint/parser`
 *   AST traversal.
 *
 * RESPONSIBILITIES:
 *   - Parse `<Route>` JSX elements and manifest-driven `APP_ROUTE_COMPONENTS`
 *     in `src/App.tsx` via AST visitors (no regex text slicing)
 *   - Verify every non-redirect `/app/*` route pattern has a matching entry in
 *     `APP_ROUTE_TITLES` (`src/config/appRouteTitles.ts`)
 *   - Resolve every mounted public and `/app/*` page component (eager or
 *     `React.lazy(() => import(...))`) and verify via AST that it invokes
 *     `useRouteMeta(...)`
 *   - Verify authenticated `/app/*` page components do not pass `description`
 *     to `useRouteMeta(...)`
 *
 * ARCHITECTURE ROLE:
 *   Registered in `eslint-rules/index.cjs` and enforced at `error` severity
 *   in `eslint.config.js`. Supports optional virtual-file options for
 *   hermetic ESLint `RuleTester` tests.
 * ============================================================
 */

const fs = require('node:fs');
const path = require('node:path');
const tsParser = require('@typescript-eslint/parser');

const NON_PAGE_COMPONENTS = new Set([
  'Route',
  'PublicLayout',
  'SourcesHealthLayout',
  'AppLayout',
  'AppRouteShell',
  'TenantAuthGuard',
  'RequireAuth',
  'RequireRole',
  'Navigate',
  'Outlet',
  'IndexRedirect',
  'AppIndexRedirect',
  'Suspense',
]);

/** Generic recursive AST walker that skips parent pointers. */
function walkAst(node, visitor) {
  if (!node || typeof node !== 'object') return;
  visitor(node);
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue;
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) {
        if (item && typeof item.type === 'string') {
          walkAst(item, visitor);
        }
      }
    } else if (child && typeof child.type === 'string') {
      walkAst(child, visitor);
    }
  }
}

function parseTsAst(source, filename) {
  return tsParser.parse(source, {
    filePath: filename,
    jsx: true,
    ecmaVersion: 2022,
    sourceType: 'module',
  });
}

function getJsxTagName(openingElement) {
  if (!openingElement || !openingElement.name) return null;
  if (openingElement.name.type === 'JSXIdentifier') {
    return openingElement.name.name;
  }
  return null;
}

function getStringAttrValue(openingElement, attrName) {
  if (!openingElement || !Array.isArray(openingElement.attributes)) return null;
  for (const attr of openingElement.attributes) {
    if (
      attr.type === 'JSXAttribute' &&
      attr.name &&
      attr.name.type === 'JSXIdentifier' &&
      attr.name.name === attrName
    ) {
      if (!attr.value) return null;
      if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
        return attr.value.value;
      }
      if (
        attr.value.type === 'JSXExpressionContainer' &&
        attr.value.expression.type === 'Literal' &&
        typeof attr.value.expression.value === 'string'
      ) {
        return attr.value.expression.value;
      }
    }
  }
  return null;
}

function getElementAttrExpression(openingElement) {
  if (!openingElement || !Array.isArray(openingElement.attributes)) return null;
  for (const attr of openingElement.attributes) {
    if (
      attr.type === 'JSXAttribute' &&
      attr.name &&
      attr.name.type === 'JSXIdentifier' &&
      attr.name.name === 'element' &&
      attr.value &&
      attr.value.type === 'JSXExpressionContainer'
    ) {
      return attr.value.expression;
    }
  }
  return null;
}

function expressionContainsNavigate(expr) {
  let hasNavigate = false;
  walkAst(expr, (node) => {
    if (node.type === 'JSXOpeningElement' && getJsxTagName(node) === 'Navigate') {
      hasNavigate = true;
    }
  });
  return hasNavigate;
}

function extractPageComponentsFromExpr(expr) {
  const names = new Set();
  walkAst(expr, (node) => {
    if (node.type === 'JSXOpeningElement') {
      const tagName = getJsxTagName(node);
      if (tagName && /^[A-Z]/.test(tagName) && !NON_PAGE_COMPONENTS.has(tagName)) {
        names.add(tagName);
      }
    }
  });
  return [...names];
}

function getPropertyKeyName(prop) {
  if (!prop || !prop.key) return null;
  if (prop.key.type === 'Identifier' && !prop.computed) return prop.key.name;
  if (prop.key.type === 'Literal' && typeof prop.key.value === 'string') return prop.key.value;
  return null;
}

function getStringLiteralValue(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  return null;
}

/**
 * Extracts all registered `/app/*` title patterns from `src/config/appRouteTitles.ts`
 * using `@typescript-eslint/parser` AST (no regex).
 */
function parseRegisteredAppTitlesFromAst(source, filename) {
  const ast = parseTsAst(source, filename);
  const patterns = new Set();
  walkAst(ast, (node) => {
    if (
      node.type === 'VariableDeclarator' &&
      node.id.type === 'Identifier' &&
      node.id.name === 'APP_ROUTE_TITLES' &&
      node.init
    ) {
      const arrayExpr =
        node.init.type === 'TSAsExpression' ? node.init.expression : node.init;
      if (arrayExpr.type === 'ArrayExpression') {
        for (const elem of arrayExpr.elements) {
          if (elem && elem.type === 'ObjectExpression') {
            for (const prop of elem.properties) {
              if (prop.type === 'Property' && getPropertyKeyName(prop) === 'pattern') {
                const val = getStringLiteralValue(prop.value);
                if (val) patterns.add(val);
              }
            }
          }
        }
      }
    }
  });
  return patterns;
}

/**
 * Extracts non-redirect `/app/*` routes from `src/config/appRouteTable.ts` via AST.
 */
function parseManifestRoutesFromAst(source, filename) {
  const ast = parseTsAst(source, filename);
  const routes = [];
  walkAst(ast, (node) => {
    if (
      node.type === 'VariableDeclarator' &&
      node.id.type === 'Identifier' &&
      node.id.name === 'APP_ROUTE_TABLE' &&
      node.init
    ) {
      const arrayExpr =
        node.init.type === 'TSAsExpression' ? node.init.expression : node.init;
      if (arrayExpr.type === 'ArrayExpression') {
        for (const elem of arrayExpr.elements) {
          if (elem && elem.type === 'ObjectExpression') {
            let routePath = null;
            let fullPath = null;
            let disposition = null;
            for (const prop of elem.properties) {
              if (prop.type !== 'Property') continue;
              const key = getPropertyKeyName(prop);
              const val = getStringLiteralValue(prop.value);
              if (key === 'path') routePath = val;
              else if (key === 'fullPath') fullPath = val;
              else if (key === 'disposition') disposition = val;
            }
            if (routePath && fullPath && disposition) {
              routes.push({ path: routePath, fullPath, disposition });
            }
          }
        }
      }
    }
  });
  return routes;
}

/**
 * Inspects a page component file via AST to verify:
 * 1. It invokes `useRouteMeta(...)`
 * 2. Whether any `useRouteMeta({ ... })` call passes a `description` property
 */
function inspectPageRouteMetaAst(source, filename) {
  const ast = parseTsAst(source, filename);
  let hasUseRouteMeta = false;
  let hasDescription = false;

  walkAst(ast, (node) => {
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'Identifier' &&
      node.callee.name === 'useRouteMeta'
    ) {
      hasUseRouteMeta = true;
      const firstArg = node.arguments[0];
      if (firstArg && firstArg.type === 'ObjectExpression') {
        for (const prop of firstArg.properties) {
          if (prop.type === 'Property' && getPropertyKeyName(prop) === 'description') {
            hasDescription = true;
          }
        }
      }
    }
  });

  return { hasUseRouteMeta, hasDescription };
}

function resolveModuleSource(specifier, repoRoot, virtualFiles) {
  if (virtualFiles && Object.prototype.hasOwnProperty.call(virtualFiles, specifier)) {
    return { filePath: specifier, source: virtualFiles[specifier] };
  }
  const rel = specifier.startsWith('@/')
    ? path.join('src', specifier.slice(2))
    : path.join('src', specifier.replace(/^\.\//, ''));

  for (const ext of ['.tsx', '.ts', '/index.tsx', '/index.ts']) {
    const candidate = path.resolve(repoRoot, rel + ext);
    if (fs.existsSync(candidate)) {
      return {
        filePath: path.relative(repoRoot, candidate),
        source: fs.readFileSync(candidate, 'utf8'),
      };
    }
  }
  return null;
}

function isInsideAppShellRoute(jsxElement) {
  let parent = jsxElement.parent;
  while (parent) {
    if (
      parent.type === 'JSXElement' &&
      getJsxTagName(parent.openingElement) === 'Route' &&
      getStringAttrValue(parent.openingElement, 'path') === '/app'
    ) {
      return true;
    }
    parent = parent.parent;
  }
  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Enforce APP_ROUTE_TITLES parity and useRouteMeta usage for all routes mounted in src/App.tsx via AST analysis.',
      recommended: true,
    },
    messages: {
      missingAppRouteTitle:
        'Non-redirect route "{{pattern}}" under /app is missing from APP_ROUTE_TITLES in src/config/appRouteTitles.ts (WCAG 2.2 SC 2.4.2).',
      missingUseRouteMeta:
        'Mounted page component "{{component}}" ({{file}}) must invoke useRouteMeta() to set document.title (WCAG 2.2 SC 2.4.2).',
      forbiddenAppRouteDescription:
        'Authenticated /app/* page component "{{component}}" ({{file}}) must pass { title } only to useRouteMeta() without a meta description.',
      unresolvedRouteImport:
        'Mounted page component "{{component}}" has no resolvable import in src/App.tsx.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          virtualFiles: { type: 'object' },
          titles: { type: 'array', items: { type: 'string' } },
          manifestRoutes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                fullPath: { type: 'string' },
                disposition: { type: 'string' },
              },
              required: ['path', 'fullPath', 'disposition'],
            },
          },
        },
        additionalProperties: false,
      },
    ],
  },

  create(context) {
    const filename = context.filename ?? context.getFilename();
    const normalized = filename.replace(/\\/g, '/');
    const options = context.options[0] || {};
    const hasVirtualOptions =
      Boolean(options.virtualFiles) || Boolean(options.titles) || Boolean(options.manifestRoutes);

    if (!hasVirtualOptions && !normalized.endsWith('/src/App.tsx') && normalized !== 'src/App.tsx') {
      return {};
    }

    const repoRoot = normalized.endsWith('/src/App.tsx')
      ? path.resolve(path.dirname(filename), '..')
      : process.cwd();

    const importMap = new Map();
    const manifestComponentNodes = new Map();
    const checkedComponents = new Set();
    let usesManifestMapping = false;
    let appShellRouteNode = null;

    let registeredTitles = null;
    function getRegisteredTitles() {
      if (registeredTitles) return registeredTitles;
      if (Array.isArray(options.titles)) {
        registeredTitles = new Set(options.titles);
        return registeredTitles;
      }
      const titlesPath = path.resolve(repoRoot, 'src/config/appRouteTitles.ts');
      if (fs.existsSync(titlesPath)) {
        registeredTitles = parseRegisteredAppTitlesFromAst(
          fs.readFileSync(titlesPath, 'utf8'),
          titlesPath,
        );
      } else {
        registeredTitles = new Set();
      }
      return registeredTitles;
    }

    function getManifestRoutes() {
      if (Array.isArray(options.manifestRoutes)) {
        return options.manifestRoutes;
      }
      const tablePath = path.resolve(repoRoot, 'src/config/appRouteTable.ts');
      if (fs.existsSync(tablePath)) {
        return parseManifestRoutesFromAst(fs.readFileSync(tablePath, 'utf8'), tablePath);
      }
      return [];
    }

    function checkMountedComponent(componentName, reportNode, isAppRoute) {
      const checkKey = `${componentName}:${isAppRoute ? 'app' : 'public'}`;
      if (checkedComponents.has(checkKey)) return;
      checkedComponents.add(checkKey);

      const specifier = importMap.get(componentName);
      if (!specifier) {
        context.report({
          node: reportNode,
          messageId: 'unresolvedRouteImport',
          data: { component: componentName },
        });
        return;
      }

      const resolved = resolveModuleSource(specifier, repoRoot, options.virtualFiles);
      if (!resolved) {
        context.report({
          node: reportNode,
          messageId: 'unresolvedRouteImport',
          data: { component: componentName },
        });
        return;
      }

      const { hasUseRouteMeta, hasDescription } = inspectPageRouteMetaAst(
        resolved.source,
        resolved.filePath,
      );

      if (!hasUseRouteMeta) {
        context.report({
          node: reportNode,
          messageId: 'missingUseRouteMeta',
          data: { component: componentName, file: resolved.filePath },
        });
      } else if (isAppRoute && hasDescription) {
        context.report({
          node: reportNode,
          messageId: 'forbiddenAppRouteDescription',
          data: { component: componentName, file: resolved.filePath },
        });
      }
    }

    const pendingRouteChecks = [];

    return {
      ImportDeclaration(node) {
        const sourceValue = getStringLiteralValue(node.source);
        if (!sourceValue) return;
        for (const spec of node.specifiers) {
          if (spec.local && spec.local.type === 'Identifier') {
            importMap.set(spec.local.name, sourceValue);
          }
        }
      },

      VariableDeclarator(node) {
        if (node.id.type !== 'Identifier' || !node.init) return;

        // Track React.lazy(() => import('...'))
        if (
          node.init.type === 'CallExpression' &&
          ((node.init.callee.type === 'Identifier' && node.init.callee.name === 'lazy') ||
            (node.init.callee.type === 'MemberExpression' &&
              node.init.callee.property.type === 'Identifier' &&
              node.init.callee.property.name === 'lazy'))
        ) {
          let importSource = null;
          walkAst(node.init, (inner) => {
            if (inner.type === 'ImportExpression') {
              const val = getStringLiteralValue(inner.source);
              if (val) importSource = val;
            }
          });
          if (importSource) {
            importMap.set(node.id.name, importSource);
          }
        }

        // Track APP_ROUTE_COMPONENTS map
        if (node.id.name === 'APP_ROUTE_COMPONENTS') {
          const objExpr =
            node.init.type === 'TSAsExpression' ? node.init.expression : node.init;
          if (objExpr.type === 'ObjectExpression') {
            for (const prop of objExpr.properties) {
              if (prop.type === 'Property' && prop.value.type === 'Identifier') {
                const compName = prop.value.name;
                if (!NON_PAGE_COMPONENTS.has(compName)) {
                  manifestComponentNodes.set(compName, prop);
                }
              }
            }
          }
        }
      },

      CallExpression(node) {
        if (
          node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier' &&
          (node.callee.object.name === 'PUBLIC_APP_ROUTES' ||
            node.callee.object.name === 'PROTECTED_APP_ROUTES') &&
          node.callee.property.type === 'Identifier' &&
          node.callee.property.name === 'map'
        ) {
          usesManifestMapping = true;
        }
      },

      JSXElement(node) {
        if (getJsxTagName(node.openingElement) !== 'Route') return;

        const routePath = getStringAttrValue(node.openingElement, 'path');
        const elementExpr = getElementAttrExpression(node.openingElement);

        if (routePath === '/app') {
          appShellRouteNode = node;
          return;
        }

        const underAppShell = isInsideAppShellRoute(node);
        if (!elementExpr || expressionContainsNavigate(elementExpr)) {
          return;
        }

        const components = extractPageComponentsFromExpr(elementExpr);
        pendingRouteChecks.push({
          node,
          routePath,
          underAppShell,
          components,
        });
      },

      'Program:exit'() {
        const titles = getRegisteredTitles();

        for (const item of pendingRouteChecks) {
          if (item.underAppShell && item.routePath) {
            const fullPattern = `/app/${item.routePath.replace(/^\/+/, '')}`;
            if (!titles.has(fullPattern)) {
              context.report({
                node: item.node,
                messageId: 'missingAppRouteTitle',
                data: { pattern: fullPattern },
              });
            }
          }

          for (const compName of item.components) {
            checkMountedComponent(compName, item.node, item.underAppShell);
          }
        }

        if (usesManifestMapping && appShellRouteNode) {
          const manifestRoutes = getManifestRoutes();
          for (const entry of manifestRoutes) {
            if (entry.disposition !== 'redirect' && !titles.has(entry.fullPath)) {
              context.report({
                node: appShellRouteNode,
                messageId: 'missingAppRouteTitle',
                data: { pattern: entry.fullPath },
              });
            }
          }

          for (const [compName, propNode] of manifestComponentNodes.entries()) {
            checkMountedComponent(compName, propNode, true);
          }
        }
      },
    };
  },
};
