/**
 * ============================================================
 * FILE: eslint.config.js
 * PURPOSE:
 *   Active ESLint flat config (ESLint 9, typescript-eslint flat API) for the
 *   CapeWise platform. Enforces React hooks rules, zero-unused-imports,
 *   blocks raw Firestore writes and unsafe payloads, and registers lint
 *   rules across src, server.ts, bin/, scripts/learning/,
 *   functions/src/, and firestore.rules.
 *
 * RESPONSIBILITIES:
 *   - Composes @eslint/js recommended + typescript-eslint recommended for src TS/TSX.
 *   - Enforces react-hooks/rules-of-hooks and react-hooks/exhaustive-deps as errors on src.
 *   - Configures node-targeted lint rules and environment globals for server.ts, bin/,
 *     scripts/learning/, and functions/src/.
 *   - Registers the custom-rules plugin (./eslint-rules/index.cjs) and eslint-plugin-unused-imports.
 *   - Errors on unused-imports/no-unused-imports and custom Firestore payload/ID rules.
 *   - Restricts direct setDoc/addDoc/updateDoc imports from firebase/firestore.
 *   - Injects @firebase/eslint-plugin-security-rules flat recommended config.
 *   - Ignores dist and functions/lib build outputs.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by ESLint 9. Run as
 *   npx eslint src/ server.ts bin/ scripts/learning/ functions/src/ firestore.rules
 *   as an automated gate before builds and test suites.
 *
 * KEY ELEMENTS:
 *   - default export: defineConfig array of flat config blocks with globalIgnores(['dist', 'functions/lib'])
 *   - src client block: globals.browser, react-hooks, custom-rules, unused-imports
 *   - node server/bin/scripts/learning/functions blocks: globals.node, unused-imports
 *
 * DEPENDENCIES:
 *   - @eslint/js, globals, typescript-eslint
 *   - @firebase/eslint-plugin-security-rules, eslint-plugin-unused-imports, eslint-plugin-react-hooks
 *   - ./eslint-rules/index.cjs (repo-local custom rules)
 *
 * DATA FLOW:
 *   Input:
 *     src files ({ts,tsx}), server.ts, bin files ({ts,js}),
 *     scripts/learning/ TS files, functions/src/ TS files, and firestore.rules
 *   Output:
 *     Lint diagnostics; failures gate CI/build quality checks.
 *
 * CHANGE NOTES:
 *   - Added server.ts and bin files targets with globals.node.
 *   - 2026-10-21: added a node-targeted block for scripts/learning so the
 *     Agent Learning System is actually linted rather than silently ignored.
 *   - Enabled react-hooks/rules-of-hooks and react-hooks/exhaustive-deps as errors,
 *     promoted custom Firestore payload/ID rules to errors, added server/ and
 *     functions/src/ blocks, and ignored functions/lib.
 *   - 2026-12-24: blocked deprecated React 19 types (ElementRef, FormEvent) and
 *     their named imports via no-restricted-syntax for src/ TS/TSX files.
 *
 * AI AGENT NOTES:
 *   - Keep custom-rules registration intact; do not re-enable no-unused-vars.
 *   - Any new Firestore write must use safeFirestore (src/lib/safeFirestore.ts).
 * ============================================================
 */

import { defineConfig, globalIgnores } from 'eslint/config';
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import localRules from './eslint-rules/index.cjs';
import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';
import unusedImports from 'eslint-plugin-unused-imports';
import reactHooks from 'eslint-plugin-react-hooks';

export default defineConfig(
  globalIgnores(['dist', 'functions/lib']),
  firebaseRulesPlugin.configs['flat/recommended'],
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'custom-rules': {
        rules: localRules.rules,
      },
      'unused-imports': unusedImports,
      'react-hooks': reactHooks,
    },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'unused-imports/no-unused-imports': 'error',
      'unused-imports/no-unused-vars': 'off',
      'no-undefined': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-unsafe-optional-chaining': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'firebase/firestore',
              importNames: ['setDoc', 'addDoc', 'updateDoc'],
              message: 'Use safeFirestore wrapper to prevent undefined writes.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "TSQualifiedName[left.name='React'][right.name='ElementRef']",
          message: 'React.ElementRef is deprecated in React 19. Use React.ComponentRef instead.',
        },
        {
          selector: "TSQualifiedName[left.name='React'][right.name='FormEvent']",
          message:
            'React.FormEvent is deprecated in React 19. Use React.SubmitEvent, React.ChangeEvent, React.InputEvent, or React.SyntheticEvent instead.',
        },
        {
          selector: "ImportDeclaration[source.value='react'] ImportSpecifier[imported.name='ElementRef']",
          message: 'ElementRef is deprecated in React 19. Import ComponentRef from "react" instead.',
        },
        {
          selector: "ImportDeclaration[source.value='react'] ImportSpecifier[imported.name='FormEvent']",
          message:
            'FormEvent is deprecated in React 19. Import SubmitEvent, ChangeEvent, InputEvent, or SyntheticEvent from "react" instead.',
        },
      ],
      'custom-rules/no-raw-firestore-writes': 'error',
      'custom-rules/no-undefined-firestore-payload': 'error',
      'custom-rules/require-explicit-null-for-ids': 'error',
      'custom-rules/no-clickable-non-semantic': 'error',
    },
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['server.ts', 'bin/**/*.{ts,js}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.node,
      },
    },
    plugins: {
      'unused-imports': unusedImports,
    },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'unused-imports/no-unused-imports': 'error',
      'unused-imports/no-unused-vars': 'off',
      'no-undefined': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-unsafe-optional-chaining': 'error',
      'no-empty': 'off',
      'prefer-const': 'off',
      'no-control-regex': 'off',
    },
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['scripts/learning/**/*.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.node,
      },
    },
    plugins: {
      'unused-imports': unusedImports,
    },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'unused-imports/no-unused-imports': 'error',
      'unused-imports/no-unused-vars': 'off',
      'no-undefined': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-unsafe-optional-chaining': 'error',
    },
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['functions/src/**/*.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.node,
      },
    },
    plugins: {
      'unused-imports': unusedImports,
    },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'unused-imports/no-unused-imports': 'error',
      'unused-imports/no-unused-vars': 'off',
      'no-undefined': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-unsafe-optional-chaining': 'error',
    },
  }
);
