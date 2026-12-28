/**
 * ============================================================
 * FILE: eslint-rules/no-direct-status-500.cjs
 * PURPOSE:
 *   Forbid direct res.status(500) calls in non-test server files
 *   outside src/server/http/sendSafeError.ts so every 500 error
 *   response routes through sendSafeError() and captures to Sentry.
 * ============================================================
 */

const TEST_DIR_RE = /(?:^|[\\/])__tests__[\\/]/;
const TEST_SUFFIX_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const SEND_SAFE_ERROR_RE = /(?:^|[\\/])src[\\/]server[\\/]http[\\/]sendSafeError\.ts$/;
const SERVER_FILE_RE = /(?:^|[\\/])(?:server\.ts|src[\\/]server[\\/].+\.ts)$/;

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow direct res.status(500) calls in server routes; use sendSafeError() so errors are captured in Sentry.',
      category: 'Best Practices',
      recommended: true,
    },
    messages: {
      useSendSafeError:
        'Do not call .status(500) directly in server routes. Use sendSafeError(res, err, opts) from src/server/http/sendSafeError.ts so 500 errors are redacted and captured by Sentry.',
    },
    schema: [],
  },
  create(context) {
    const filename = (context.filename || '').replace(/\\/g, '/');

    // Allow the sendSafeError implementation itself and test files.
    if (SEND_SAFE_ERROR_RE.test(filename) || TEST_DIR_RE.test(filename) || TEST_SUFFIX_RE.test(filename)) {
      return {};
    }

    // Only enforce on server.ts and src/server/**/*.ts (and synthetic <input> in tests).
    if (filename && filename !== '<input>' && !SERVER_FILE_RE.test(filename)) {
      return {};
    }

    return {
      CallExpression(node) {
        if (
          node.callee &&
          node.callee.type === 'MemberExpression' &&
          ((!node.callee.computed &&
            node.callee.property.type === 'Identifier' &&
            node.callee.property.name === 'status') ||
            (node.callee.computed &&
              node.callee.property.type === 'Literal' &&
              node.callee.property.value === 'status')) &&
          node.arguments.length >= 1 &&
          node.arguments[0].type === 'Literal' &&
          node.arguments[0].value === 500
        ) {
          context.report({
            node,
            messageId: 'useSendSafeError',
          });
        }
      },
    };
  },
};
