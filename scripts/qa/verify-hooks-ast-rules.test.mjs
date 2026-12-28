/**
 * ============================================================
 * FILE: scripts/qa/verify-hooks-ast-rules.test.mjs
 * PURPOSE:
 *   ESLint RuleTester and Linter verification for hook-safety AST rules:
 *   - `custom-rules/no-module-scope-hook-export` (forbids module-scope
 *     `export let` bindings assigned hook results)
 *   - `react-hooks/rules-of-hooks` (active error rule in eslint.config.js,
 *     verified against the pre-fix AuthContext and AppLayout crash fixtures
 *     plus custom hook violations inside callbacks and conditional branches)
 *
 * RESPONSIBILITIES:
 *   - Verify `no-module-scope-hook-export` passes valid refactors and
 *     rejects pre-fix bad fixtures via ESLint `RuleTester`
 *   - Verify `react-hooks/rules-of-hooks` rejects built-in and custom hooks
 *     inside `onIdTokenChanged`, stranded module-scope component tails, and
 *     conditional hook branches after early returns
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe test suite (`npm run test:discover`). Replaces
 *   the regex guards formerly in `scripts/auth-context-hooks.static.test.ts`
 *   and `scripts/app-layout-hooks.static.test.ts`.
 * ============================================================
 */

import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Linter, RuleTester } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';

const require = createRequire(import.meta.url);
const noModuleScopeHookExport = require('../../eslint-rules/no-module-scope-hook-export.cjs');

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    parser: tsParser,
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
});

ruleTester.run('no-module-scope-hook-export', noModuleScopeHookExport, {
  valid: [
    {
      name: 'plain async function assigned to module-scope export let',
      code: `
        export let refreshCustomClaims: () => Promise<void> = async () => {};
        export function AuthProvider() {
          refreshCustomClaims = async () => {
            await Promise.resolve();
          };
          return null;
        }
      `,
    },
    {
      name: 'non-hook function call assigned to export let',
      code: `
        export let authHelper = createHelper();
        export function init() {
          authHelper = useAppStore.getState();
        }
      `,
    },
    {
      name: 'shadowed local variable assigned hook inside component render',
      code: `
        export let refreshCustomClaims: () => void = () => {};
        export function AuthProvider() {
          let refreshCustomClaims = () => {};
          refreshCustomClaims = useCallback(() => {}, []);
          return refreshCustomClaims;
        }
      `,
    },
  ],
  invalid: [
    {
      name: 'pre-fix AuthContext fixture: export let assigned useCallback inside listener',
      code: `
        export let refreshCustomClaims: () => Promise<void> = async () => {};
        export function AuthProvider() {
          const unsubscribe = onIdTokenChanged(auth, async (currentUser) => {
            if (currentUser) {
              await currentUser.getIdTokenResult(true);
            }
            refreshCustomClaims = useCallback(async () => {
              const u = auth.currentUser;
              if (!u) return;
              await u.getIdTokenResult(true);
            }, [auth]);
          });
          return unsubscribe;
        }
      `,
      errors: [{ messageId: 'noModuleScopeHookExport' }],
    },
    {
      name: 'module-scope export let initialized directly from a built-in hook',
      code: `
        export let count = useState(0);
      `,
      errors: [{ messageId: 'noModuleScopeHookExport' }],
    },
    {
      name: 'module-scope export let assigned a React-namespaced hook',
      code: `
        import React from 'react';
        export let refreshCustomClaims: () => void = () => {};
        refreshCustomClaims = React.useCallback(() => {}, []);
      `,
      errors: [{ messageId: 'noModuleScopeHookExport' }],
    },
    {
      name: 'module-scope export let assigned a custom hook',
      code: `
        export let activeProfile: unknown = null;
        export function setup() {
          activeProfile = useProfile();
        }
      `,
      errors: [{ messageId: 'noModuleScopeHookExport' }],
    },
  ],
});

function lintWithActiveHookRules(code, filename = 'src/contexts/TestHooks.tsx') {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.{ts,tsx}'],
        languageOptions: {
          ecmaVersion: 2022,
          sourceType: 'module',
          parser: tsParser,
          parserOptions: {
            ecmaFeatures: { jsx: true },
          },
        },
        plugins: {
          'react-hooks': reactHooks,
          'custom-rules': {
            rules: {
              'no-module-scope-hook-export': noModuleScopeHookExport,
            },
          },
        },
        rules: {
          'react-hooks/rules-of-hooks': 'error',
          'custom-rules/no-module-scope-hook-export': 'error',
        },
      },
    ],
    filename,
  );
}

test('active ESLint hook rules reject custom and built-in hooks inside onIdTokenChanged', () => {
  const preFixWithCustomHook = `
    export let refreshCustomClaims = async () => {};
    export function AuthProvider() {
      onIdTokenChanged(auth, async () => {
        const claims = useCustomClaimsSync();
        refreshCustomClaims = useCallback(async () => {
          return claims;
        }, [claims]);
      });
      return null;
    }
  `;

  const messages = lintWithActiveHookRules(preFixWithCustomHook, 'src/contexts/AuthContext.tsx');
  const ruleIds = new Set(messages.map((m) => m.ruleId));
  assert.ok(
    ruleIds.has('react-hooks/rules-of-hooks'),
    `Expected react-hooks/rules-of-hooks to flag custom & built-in hooks inside onIdTokenChanged, got ${JSON.stringify(messages)}`,
  );
  assert.ok(
    ruleIds.has('custom-rules/no-module-scope-hook-export'),
    `Expected custom-rules/no-module-scope-hook-export to flag module-scope export let hook assignment, got ${JSON.stringify(messages)}`,
  );
  assert.ok(
    messages.some((m) => m.message.includes('useCustomClaimsSync')),
    `Expected custom hook useCustomClaimsSync to be flagged, got ${JSON.stringify(messages)}`,
  );
});

test('active ESLint hook rules reject stranded module-scope AppLayout hooks and conditional hooks', () => {
  const preFixStrandedAppLayout = `
    export const AppLayout = () => {
      const { profile } = useProfile();
      return profile ? <div /> : null;
    };  const { profile } = useProfile();
      const { toast } = useToast();
  `;
  const strandedMessages = lintWithActiveHookRules(preFixStrandedAppLayout, 'src/layouts/AppLayout.tsx');
  assert.ok(
    strandedMessages.filter((m) => m.ruleId === 'react-hooks/rules-of-hooks').length >= 2,
    `Expected react-hooks/rules-of-hooks to flag both stranded module-scope hooks, got ${JSON.stringify(strandedMessages)}`,
  );

  const conditionalHookFixture = `
    export const AppLayout = ({ isAuthReady }: { isAuthReady: boolean }) => {
      if (!isAuthReady) {
        return null;
      }
      useAppRouteTitle();
      return <div />;
    };
  `;
  const conditionalMessages = lintWithActiveHookRules(conditionalHookFixture, 'src/layouts/AppLayout.tsx');
  assert.ok(
    conditionalMessages.some((m) => m.ruleId === 'react-hooks/rules-of-hooks'),
    `Expected react-hooks/rules-of-hooks to flag hook after early return, got ${JSON.stringify(conditionalMessages)}`,
  );
});
