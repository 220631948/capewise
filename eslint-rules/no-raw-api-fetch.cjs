/**
 * FILE: eslint-rules/no-raw-api-fetch.cjs
 * PURPOSE:
 *   Disallow raw fetch('/api/...') calls in frontend source files outside
 *   the unified API client (src/lib/apiClient.ts) so every /api/* request
 *   gets single-flight 401/403 refresh, 5xx backoff, and ApiErrorStore wiring.
 */
'use strict';

function isFetchCallee(callee) {
  if (!callee) return false;
  if (callee.type === 'Identifier' && callee.name === 'fetch') return true;
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object &&
    callee.object.type === 'Identifier' &&
    (callee.object.name === 'window' || callee.object.name === 'globalThis') &&
    callee.property &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'fetch'
  ) {
    return true;
  }
  return false;
}

function expressionTargetsApi(node) {
  if (!node) return false;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value.includes('/api/');
  }
  if (node.type === 'TemplateLiteral') {
    return (
      node.quasis.some((q) => typeof q.value.raw === 'string' && q.value.raw.includes('/api/')) ||
      node.expressions.some((expr) => expressionTargetsApi(expr))
    );
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return expressionTargetsApi(node.left) || expressionTargetsApi(node.right);
  }
  if (node.type === 'CallExpression') {
    if (node.callee.type === 'Identifier' && node.callee.name === 'resolveApiUrl') {
      return true;
    }
    if (
      node.callee.type === 'MemberExpression' &&
      node.callee.property &&
      node.callee.property.type === 'Identifier' &&
      node.callee.property.name === 'toString'
    ) {
      return expressionTargetsApi(node.callee.object);
    }
  }
  if (node.type === 'ConditionalExpression') {
    return expressionTargetsApi(node.consequent) || expressionTargetsApi(node.alternate);
  }
  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow raw fetch() calls to /api/* endpoints outside src/lib/apiClient.ts.',
      category: 'Best Practices',
      recommended: true,
    },
    messages: {
      useApiClient:
        'Do not call raw fetch() for /api/* endpoints. Use apiFetch, apiJson, or apiClient from "@/lib/apiClient" instead.',
    },
    schema: [],
  },
  create(context) {
    const rawFilename = (context.filename || '').replace(/\\/g, '/');
    const filename = rawFilename.startsWith('/') ? rawFilename : `/${rawFilename}`;

    // Allow the unified client, legacy wrappers, backend code, and test files
    if (
      filename.endsWith('/src/lib/apiClient.ts') ||
      filename.endsWith('/src/lib/robustFetch.ts') ||
      filename.endsWith('/src/utils/apiConfig.ts') ||
      filename.includes('/src/server/') ||
      filename.includes('/src/backend/') ||
      filename.includes('/src/mcp/') ||
      filename.includes('/src/agent-core/') ||
      filename.includes('/src/db/') ||
      filename.includes('/__tests__/') ||
      /\.test\.[tj]sx?$/.test(filename) ||
      /\.spec\.[tj]sx?$/.test(filename)
    ) {
      return {};
    }

    return {
      CallExpression(node) {
        if (!isFetchCallee(node.callee)) return;
        const firstArg = node.arguments && node.arguments[0];
        if (expressionTargetsApi(firstArg)) {
          context.report({
            node,
            messageId: 'useApiClient',
          });
        }
      },
    };
  },
};
