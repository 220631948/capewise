/**
 * ============================================================
 * FILE: eslint-rules/no-dynamic-console-format.cjs
 * PURPOSE:
 *   Custom ESLint guardrail that flags multi-argument console.* calls
 *   whose first format argument is a non-static template literal (containing
 *   interpolated expressions). Prevents js/tainted-format-string (CWE-134)
 *   vulnerabilities in Node/Express logging.
 *
 * RESPONSIBILITIES:
 *   - Detect console.{log,info,warn,error,debug,trace}(`...${expr}...`, ...)
 *   - Report an actionable error directing authors to use a static format
 *     string and pass sanitized values as separate arguments
 *
 * ARCHITECTURE ROLE:
 *   Exported via eslint-rules/index.cjs and enabled in eslint.config.js
 *   across server.ts, bin/, src/server/, src/db/, src/lib/, and functions/src/.
 * ============================================================
 */

const CONSOLE_FORMAT_METHODS = new Set(['log', 'info', 'warn', 'error', 'debug', 'trace']);

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow non-static template literals as the first format argument in multi-argument console.* calls.',
      category: 'Security',
      recommended: true,
    },
    messages: {
      dynamicConsoleFormat:
        'Use a static format string as the first argument to console.{{method}}() and pass sanitized values as separate arguments to prevent format-string injection.',
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        if (node.arguments.length < 2) {
          return;
        }

        const { callee } = node;
        if (!callee || callee.type !== 'MemberExpression') {
          return;
        }

        if (!callee.object || callee.object.type !== 'Identifier' || callee.object.name !== 'console') {
          return;
        }

        let methodName = null;
        if (!callee.computed && callee.property && callee.property.type === 'Identifier') {
          methodName = callee.property.name;
        } else if (
          callee.computed &&
          callee.property &&
          callee.property.type === 'Literal' &&
          typeof callee.property.value === 'string'
        ) {
          methodName = callee.property.value;
        }

        if (!methodName || !CONSOLE_FORMAT_METHODS.has(methodName)) {
          return;
        }

        const firstArg = node.arguments[0];
        if (firstArg && firstArg.type === 'TemplateLiteral' && firstArg.expressions.length > 0) {
          context.report({
            node: firstArg,
            messageId: 'dynamicConsoleFormat',
            data: { method: methodName },
          });
        }
      },
    };
  },
};
