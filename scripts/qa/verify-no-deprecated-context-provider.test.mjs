/**
 * ============================================================
 * FILE: scripts/qa/verify-no-deprecated-context-provider.test.mjs
 * PURPOSE:
 *   Unit test suite for the repo-local ESLint rule
 *   `custom-rules/no-deprecated-context-provider`.
 *
 * RESPONSIBILITIES:
 *   - Verify valid direct `<Context>`, `React.createElement(Context, ...)`,
 *     and `React.ComponentProps<typeof Context>` usages pass.
 *   - Verify invalid JSX, `React.createElement`, and `typeof` `.Provider`
 *     usages on imported contexts and arbitrary local `createContext`
 *     bindings are flagged.
 *   - Verify third-party UI primitive providers (such as `@radix-ui/*`
 *     `TooltipPrimitive.Provider` and `ToastPrimitives.Provider`),
 *     `React.Provider<T>`, and plain local objects are excluded.
 *
 * ARCHITECTURE ROLE:
 *   Automatically discovered and executed by `npm run test:discover`
 *   (`npm run test:all`) to guard React 19 context provider hygiene.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';

const require = createRequire(import.meta.url);
const rule = require('../../eslint-rules/no-deprecated-context-provider.cjs');

function lintCode(code, filename = 'src/TestComponent.tsx') {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.ts', '**/*.tsx'],
        languageOptions: {
          parser: tsParser,
          parserOptions: {
            ecmaFeatures: { jsx: filename.endsWith('.tsx') },
          },
        },
        plugins: {
          'custom-rules': {
            rules: {
              'no-deprecated-context-provider': rule,
            },
          },
        },
        rules: {
          'custom-rules/no-deprecated-context-provider': 'error',
        },
      },
    ],
    filename
  );
}

test('allows direct React 19 Context rendering, createElement, and typeof references', () => {
  const validCases = [
    `
      import React, { createContext } from 'react';
      const AuthContext = createContext<string | null>(null);
      export const App = () => <AuthContext value="ok">hi</AuthContext>;
    `,
    `
      import React from 'react';
      import { ProfileContext } from '@/contexts/useProfile';
      export const Wrap = ({ value, children }: { value: unknown; children: React.ReactNode }) =>
        React.createElement(ProfileContext, { value }, children);
    `,
    `
      import type React from 'react';
      import type { AuthContext } from '@/contexts/AuthContext';
      export type AuthVal = NonNullable<React.ComponentProps<typeof AuthContext>['value']>;
    `,
    `
      import type React from 'react';
      export type CustomProvider = React.Provider<string>;
    `,
    `
      const config = { Provider: 'aws' };
      export const providerName = config.Provider;
    `,
  ];

  for (const code of validCases) {
    const messages = lintCode(code);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for valid code, got: ${JSON.stringify(messages)}`
    );
  }
});

test('flags JSX, React.createElement, and typeof .Provider usages on imported contexts', () => {
  const invalidCases = [
    {
      name: 'JSX imported context',
      code: `
        import { AuthContext } from '@/contexts/AuthContext';
        export const A = () => <AuthContext.Provider value={null}>hi</AuthContext.Provider>;
      `,
    },
    {
      name: 'React.createElement imported context',
      code: `
        import React from 'react';
        import { ProfileContext } from '@/contexts/useProfile';
        export const A = () => React.createElement(ProfileContext.Provider, { value: null }, null);
      `,
    },
    {
      name: 'typeof imported context in type query',
      code: `
        import type React from 'react';
        import type { AuthContext } from '@/contexts/AuthContext';
        export type V = NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>;
      `,
    },
    {
      name: 'dynamic import aliased context',
      code: `
        import React from 'react';
        export async function mount() {
          const { AuthContext: AuthCtx } = await import('@/contexts/AuthContext');
          return React.createElement(AuthCtx.Provider, { value: null }, null);
        }
      `,
    },
    {
      name: 'relative import without Context suffix',
      code: `
        import { FeatureFlag } from './featureFlag';
        export const A = () => <FeatureFlag.Provider value={true}>hi</FeatureFlag.Provider>;
      `,
    },
  ];

  for (const { name, code } of invalidCases) {
    const messages = lintCode(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for ${name}, got: ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/no-deprecated-context-provider');
  }
});

test('flags local createContext bindings regardless of variable name or declaration order', () => {
  const invalidCases = [
    `
      import { createContext } from 'react';
      const FeatureFlag = createContext<boolean>(false);
      export const A = () => <FeatureFlag.Provider value={true}>hi</FeatureFlag.Provider>;
    `,
    `
      import * as React from 'react';
      const flag = React.createContext<boolean>(false);
      export const A = () => React.createElement(flag.Provider, { value: true }, null);
    `,
    `
      import { createContext as makeCtx } from 'react';
      export const A = () => <DeferredToggle.Provider value={true}>hi</DeferredToggle.Provider>;
      const DeferredToggle = makeCtx(false);
    `,
    `
      import { createContext } from 'react';
      const FeatureFlag = createContext<boolean>(false);
      export type FlagProps = React.ComponentProps<typeof FeatureFlag.Provider>;
    `,
  ];

  for (const code of invalidCases) {
    const messages = lintCode(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for local createContext binding, got: ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/no-deprecated-context-provider');
  }
});

test('skips @radix-ui/* and other third-party package .Provider primitives', () => {
  const validThirdPartyCases = [
    `
      import * as React from 'react';
      import * as TooltipPrimitive from '@radix-ui/react-tooltip';
      export const TooltipProvider: React.FC<
        React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Provider>
      > = ({ children, ...props }) => (
        <TooltipPrimitive.Provider {...props}>{children}</TooltipPrimitive.Provider>
      );
    `,
    `
      import * as ToastPrimitives from '@radix-ui/react-toast';
      export const ToastProvider = ToastPrimitives.Provider;
    `,
    `
      import { SomeThirdParty } from 'third-party-ui-kit';
      export const Wrap = () => <SomeThirdParty.Provider>ok</SomeThirdParty.Provider>;
    `,
  ];

  for (const code of validThirdPartyCases) {
    const messages = lintCode(code);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for third-party provider, got: ${JSON.stringify(messages)}`
    );
  }
});

test('mixed Tooltip.tsx pattern flags local createContext while skipping Radix TooltipPrimitive', () => {
  const code = `
    import * as React from 'react';
    import * as TooltipPrimitive from '@radix-ui/react-tooltip';

    const Presence = React.createContext(false);

    export const TooltipProvider: React.FC<
      React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Provider>
    > = ({ children, ...props }) => (
      <Presence.Provider value={true}>
        <TooltipPrimitive.Provider {...props}>{children}</TooltipPrimitive.Provider>
      </Presence.Provider>
    );
  `;

  const messages = lintCode(code);
  assert.equal(messages.length, 1, `Expected 1 lint error, got: ${JSON.stringify(messages)}`);
  assert.equal(messages[0].ruleId, 'custom-rules/no-deprecated-context-provider');
  assert.match(messages[0].message, /Presence\.Provider/);
});
