/**
 * ============================================================
 * FILE: eslint-rules/no-deprecated-context-provider.cjs
 * PURPOSE:
 *   React 19 hygiene guardrail disallowing deprecated React Context
 *   `.Provider` syntax (`<Context.Provider>`, `React.createElement(Context.Provider, ...)`,
 *   and `typeof Context.Provider`) in favor of rendering or referencing
 *   `<Context>` directly.
 *
 * RESPONSIBILITIES:
 *   - Flag `JSXMemberExpression`, `MemberExpression`, and `TSQualifiedName`
 *     nodes whose right-hand property is `Provider` when targeting a local
 *     `createContext` binding (regardless of variable name) or a non-third-party
 *     context identifier.
 *   - Automatically skip `.Provider` references on third-party/external package
 *     imports (such as `@radix-ui/react-tooltip` `TooltipPrimitive.Provider` and
 *     `@radix-ui/react-toast` `ToastPrimitives.Provider`) and `React.Provider<T>`.
 *   - Remain stateless across files and compatible with ESLint 10 and
 *     `typescript-eslint` without requiring type-aware linting.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for `src/**\/*.{ts,tsx}`.
 * ============================================================
 */

function isExternalPackage(source) {
  if (typeof source !== 'string' || source.length === 0) return false;
  return !source.startsWith('.') && !source.startsWith('/') && !source.startsWith('@/');
}

function unwrapExpression(node) {
  let current = node;
  while (
    current &&
    (current.type === 'TSAsExpression' ||
      current.type === 'TSSatisfiesExpression' ||
      current.type === 'TSNonNullExpression' ||
      current.type === 'TSTypeAssertion' ||
      current.type === 'ParenthesizedExpression')
  ) {
    current = current.expression;
  }
  return current;
}

function getRootIdentifierName(node) {
  if (!node) return null;
  if (node.type === 'Identifier' || node.type === 'JSXIdentifier') {
    return node.name;
  }
  if (node.type === 'MemberExpression' || node.type === 'JSXMemberExpression') {
    return getRootIdentifierName(node.object);
  }
  if (node.type === 'TSQualifiedName') {
    return getRootIdentifierName(node.left);
  }
  return null;
}

function getImmediateName(node) {
  if (!node) return null;
  if (node.type === 'Identifier' || node.type === 'JSXIdentifier') {
    return node.name;
  }
  if (
    (node.type === 'MemberExpression' || node.type === 'JSXMemberExpression') &&
    !node.computed &&
    node.property &&
    (node.property.type === 'Identifier' || node.property.type === 'JSXIdentifier')
  ) {
    return node.property.name;
  }
  if (node.type === 'TSQualifiedName' && node.right && node.right.type === 'Identifier') {
    return node.right.name;
  }
  return null;
}

function formatObjectName(node) {
  if (!node) return 'Context';
  if (node.type === 'Identifier' || node.type === 'JSXIdentifier') {
    return node.name;
  }
  if (
    (node.type === 'MemberExpression' || node.type === 'JSXMemberExpression') &&
    !node.computed &&
    node.property &&
    (node.property.type === 'Identifier' || node.property.type === 'JSXIdentifier')
  ) {
    return `${formatObjectName(node.object)}.${node.property.name}`;
  }
  if (node.type === 'TSQualifiedName' && node.right && node.right.type === 'Identifier') {
    return `${formatObjectName(node.left)}.${node.right.name}`;
  }
  return getRootIdentifierName(node) || 'Context';
}

function collectPatternIdentifiers(pattern, targetSet) {
  if (!pattern) return;
  if (pattern.type === 'Identifier') {
    targetSet.add(pattern.name);
    return;
  }
  if (pattern.type === 'ObjectPattern') {
    for (const prop of pattern.properties || []) {
      if (prop.type === 'Property') {
        collectPatternIdentifiers(prop.value, targetSet);
      } else if (prop.type === 'RestElement') {
        collectPatternIdentifiers(prop.argument, targetSet);
      }
    }
    return;
  }
  if (pattern.type === 'ArrayPattern') {
    for (const el of pattern.elements || []) {
      if (el) collectPatternIdentifiers(el, targetSet);
    }
    return;
  }
  if (pattern.type === 'AssignmentPattern') {
    collectPatternIdentifiers(pattern.left, targetSet);
  }
}

function isCreateContextCall(initNode, reactNamespaces, createContextAliases) {
  const expr = unwrapExpression(initNode);
  if (!expr || expr.type !== 'CallExpression') return false;

  const callee = unwrapExpression(expr.callee);
  if (!callee) return false;

  if (callee.type === 'Identifier') {
    return createContextAliases.has(callee.name);
  }

  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object &&
    callee.object.type === 'Identifier' &&
    reactNamespaces.has(callee.object.name) &&
    callee.property &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'createContext'
  ) {
    return true;
  }

  return false;
}

function getDynamicImportSource(initNode) {
  let expr = unwrapExpression(initNode);
  if (!expr) return null;
  if (expr.type === 'AwaitExpression') {
    expr = unwrapExpression(expr.argument);
  }
  if (
    expr &&
    expr.type === 'ImportExpression' &&
    expr.source &&
    expr.source.type === 'Literal' &&
    typeof expr.source.value === 'string'
  ) {
    return expr.source.value;
  }
  return null;
}

function isCreateElementFirstArg(memberNode, reactNamespaces, createElementAliases) {
  const parent = memberNode.parent;
  if (!parent || parent.type !== 'CallExpression' || !parent.arguments || parent.arguments[0] !== memberNode) {
    return false;
  }
  const callee = unwrapExpression(parent.callee);
  if (!callee) return false;
  if (callee.type === 'Identifier') {
    return createElementAliases.has(callee.name);
  }
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object &&
    callee.object.type === 'Identifier' &&
    reactNamespaces.has(callee.object.name) &&
    callee.property &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'createElement'
  ) {
    return true;
  }
  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow deprecated React 19 Context.Provider syntax in favor of rendering or referencing Context directly.',
      category: 'Best Practices',
      recommended: true,
    },
    messages: {
      deprecatedContextProvider:
        '{{name}}.Provider is deprecated in React 19. Render <{{name}}> (or reference {{name}}) directly instead.',
    },
    schema: [],
  },
  create(context) {
    const reactNamespaces = new Set(['React']);
    const createContextAliases = new Set(['createContext']);
    const createElementAliases = new Set(['createElement']);
    const localCreateContextBindings = new Set();
    const externalImportBindings = new Set();
    const internalImportBindings = new Set();
    const candidates = [];

    return {
      ImportDeclaration(node) {
        const source = node.source && typeof node.source.value === 'string' ? node.source.value : null;
        if (!source) return;

        if (source === 'react') {
          for (const spec of node.specifiers || []) {
            if (!spec.local || spec.local.type !== 'Identifier') continue;
            externalImportBindings.add(spec.local.name);
            if (spec.type === 'ImportDefaultSpecifier' || spec.type === 'ImportNamespaceSpecifier') {
              reactNamespaces.add(spec.local.name);
            } else if (spec.type === 'ImportSpecifier' && spec.imported && spec.imported.type === 'Identifier') {
              if (spec.imported.name === 'createContext') {
                createContextAliases.add(spec.local.name);
              } else if (spec.imported.name === 'createElement') {
                createElementAliases.add(spec.local.name);
              }
            }
          }
          return;
        }

        const targetSet = isExternalPackage(source) ? externalImportBindings : internalImportBindings;
        for (const spec of node.specifiers || []) {
          if (spec.local && spec.local.type === 'Identifier') {
            targetSet.add(spec.local.name);
          }
        }
      },

      VariableDeclarator(node) {
        if (!node.init) return;

        const dynamicSource = getDynamicImportSource(node.init);
        if (dynamicSource) {
          if (dynamicSource === 'react') {
            if (node.id.type === 'Identifier') {
              reactNamespaces.add(node.id.name);
            }
            collectPatternIdentifiers(node.id, externalImportBindings);
          } else if (isExternalPackage(dynamicSource)) {
            collectPatternIdentifiers(node.id, externalImportBindings);
          } else {
            collectPatternIdentifiers(node.id, internalImportBindings);
          }
          return;
        }

        if (
          node.id &&
          node.id.type === 'Identifier' &&
          isCreateContextCall(node.init, reactNamespaces, createContextAliases)
        ) {
          localCreateContextBindings.add(node.id.name);
        }
      },

      JSXMemberExpression(node) {
        if (node.parent && node.parent.type === 'JSXClosingElement') {
          return;
        }
        if (node.property && node.property.type === 'JSXIdentifier' && node.property.name === 'Provider') {
          candidates.push({ node, kind: 'jsx', objectNode: node.object });
        }
      },

      MemberExpression(node) {
        const isProviderProp =
          (!node.computed && node.property && node.property.type === 'Identifier' && node.property.name === 'Provider') ||
          (node.computed && node.property && node.property.type === 'Literal' && node.property.value === 'Provider');
        if (isProviderProp) {
          candidates.push({ node, kind: 'member', objectNode: node.object });
        }
      },

      TSQualifiedName(node) {
        if (node.right && node.right.type === 'Identifier' && node.right.name === 'Provider') {
          candidates.push({ node, kind: 'type', objectNode: node.left });
        }
      },

      'Program:exit'() {
        for (const { node, kind, objectNode } of candidates) {
          const rootName = getRootIdentifierName(objectNode);
          if (!rootName) continue;

          if (localCreateContextBindings.has(rootName)) {
            context.report({
              node,
              messageId: 'deprecatedContextProvider',
              data: { name: formatObjectName(objectNode) },
            });
            continue;
          }

          if (externalImportBindings.has(rootName) || rootName === 'React') {
            continue;
          }

          if (internalImportBindings.has(rootName)) {
            context.report({
              node,
              messageId: 'deprecatedContextProvider',
              data: { name: formatObjectName(objectNode) },
            });
            continue;
          }

          const immediateName = getImmediateName(objectNode) || rootName;
          const isContextLikeIdentifier =
            kind === 'jsx' ||
            /(?:Context|Ctx)$/i.test(immediateName) ||
            (kind === 'member' && isCreateElementFirstArg(node, reactNamespaces, createElementAliases));

          if (isContextLikeIdentifier) {
            context.report({
              node,
              messageId: 'deprecatedContextProvider',
              data: { name: formatObjectName(objectNode) },
            });
          }
        }
      },
    };
  },
};
