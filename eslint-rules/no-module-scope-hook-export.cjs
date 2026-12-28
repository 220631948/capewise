/**
 * ============================================================
 * FILE: eslint-rules/no-module-scope-hook-export.cjs
 * PURPOSE:
 *   Custom ESLint AST rule forbidding React hook return values from being
 *   initialized into or assigned to module-scope `export let` bindings.
 *   Complements `react-hooks/rules-of-hooks` to guard against the AuthContext
 *   crash class where a module-scope `export let` binding receives a hook
 *   invocation (e.g., `refreshCustomClaims = useCallback(...)`).
 *
 * RESPONSIBILITIES:
 *   - Collect all module-scope `export let <name>` bindings in the file
 *   - Reject hook call initializers on module-scope `export let` declarations
 *   - Reject assignments of hook call results (`use[A-Z]*()` or `React.use[A-Z]*()`)
 *     to those module-scope bindings, while allowing shadowed local variables
 *     and plain (non-hook) function assignments
 *
 * ARCHITECTURE ROLE:
 *   Registered in `eslint-rules/index.cjs` and enforced at `error` severity
 *   in `eslint.config.js` across `src/**\/*.{ts,tsx}`.
 * ============================================================
 */

const HOOK_NAME_RE = /^use[A-Z]/;

/**
 * Returns the hook name if `node` is a React hook CallExpression
 * (e.g. `useCallback(...)`, `useCustomHook(...)`, or `React.useCallback(...)`),
 * otherwise null.
 */
function getHookCallName(node) {
  if (!node || node.type !== 'CallExpression') return null;

  const { callee } = node;
  if (callee.type === 'Identifier' && HOOK_NAME_RE.test(callee.name)) {
    return callee.name;
  }
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    callee.object.name === 'React' &&
    callee.property.type === 'Identifier' &&
    HOOK_NAME_RE.test(callee.property.name)
  ) {
    return `React.${callee.property.name}`;
  }
  return null;
}

/**
 * Checks whether an identifier reference resolves to the module-scope
 * `export let` variable rather than a shadowed inner declaration.
 */
function resolvesToModuleBinding(context, node, name, moduleExportNames) {
  if (!moduleExportNames.has(name)) return false;

  const sourceCode = context.sourceCode ?? context.getSourceCode();
  const scope = sourceCode.getScope ? sourceCode.getScope(node) : context.getScope();

  let current = scope;
  while (current) {
    const variable = current.set.get(name);
    if (variable) {
      return current.type === 'module' || current.type === 'global';
    }
    current = current.upper;
  }
  return true;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow initializing or assigning React hook return values to module-scope `export let` bindings.',
      recommended: true,
    },
    messages: {
      noModuleScopeHookExport:
        'Module-scope `export let {{binding}}` cannot be assigned the result of React hook `{{hook}}()`. Hooks only exist during component render; assign a plain function or value instead.',
    },
    schema: [],
  },
  create(context) {
    const moduleExportLetNames = new Set();

    return {
      Program(programNode) {
        for (const stmt of programNode.body) {
          if (
            stmt.type === 'ExportNamedDeclaration' &&
            stmt.declaration &&
            stmt.declaration.type === 'VariableDeclaration' &&
            stmt.declaration.kind === 'let'
          ) {
            for (const decl of stmt.declaration.declarations) {
              if (decl.id.type === 'Identifier') {
                moduleExportLetNames.add(decl.id.name);
                const hookName = getHookCallName(decl.init);
                if (hookName) {
                  context.report({
                    node: decl,
                    messageId: 'noModuleScopeHookExport',
                    data: {
                      binding: decl.id.name,
                      hook: hookName,
                    },
                  });
                }
              }
            }
          }
        }
      },

      AssignmentExpression(node) {
        if (node.left.type !== 'Identifier') return;
        const bindingName = node.left.name;
        if (!moduleExportLetNames.has(bindingName)) return;

        const hookName = getHookCallName(node.right);
        if (!hookName) return;

        if (resolvesToModuleBinding(context, node, bindingName, moduleExportLetNames)) {
          context.report({
            node,
            messageId: 'noModuleScopeHookExport',
            data: {
              binding: bindingName,
              hook: hookName,
            },
          });
        }
      },
    };
  },
};
