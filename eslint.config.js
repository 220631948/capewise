/**
 * ============================================================
 * FILE: eslint.config.js
 * PURPOSE:
 *   Active ESLint flat config (ESLint 9, typescript-eslint flat API) for the
 *   CapeWise platform. Enforces React hooks rules, zero-unused-imports,
 *   blocks raw Firestore writes and unsafe payloads, and registers lint
 *   rules across src, server.ts, bin/, scripts/learning/, scripts/qa/,
 *   scripts/data/, functions/src/, and firestore.rules.
 *
 * RESPONSIBILITIES:
 *   - Composes @eslint/js recommended + typescript-eslint recommended for src TS/TSX.
 *   - Enforces react-hooks/rules-of-hooks and react-hooks/exhaustive-deps as errors on src.
 *   - Configures node-targeted lint rules and environment globals for server.ts, bin/,
 *     scripts/learning/, scripts/qa/, scripts/data/, and functions/src/.
 *   - Registers the custom-rules plugin (./eslint-rules/index.cjs) and eslint-plugin-unused-imports.
 *   - Errors on unused-imports/no-unused-imports and custom Firestore payload/ID rules.
 *   - Restricts direct setDoc/addDoc/updateDoc imports from firebase/firestore.
 *   - Injects @firebase/eslint-plugin-security-rules flat recommended config.
 *   - Ignores dist and functions/lib build outputs.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by ESLint 9. Run as
 *   npx eslint --max-warnings=1879 src/ server.ts bin/ scripts/learning/ scripts/qa/ scripts/data/ functions/src/ firestore.rules
 *   as an automated gate before builds and test suites.
 *
 * KEY ELEMENTS:
 *   - default export: defineConfig array of flat config blocks with globalIgnores(['dist', 'functions/lib'])
 *   - src client block: globals.browser, react-hooks, custom-rules, unused-imports
 *   - node server/bin/scripts/learning/scripts/qa/scripts/data/functions blocks: globals.node, unused-imports
 *
 * DEPENDENCIES:
 *   - @eslint/js, globals, typescript-eslint
 *   - @firebase/eslint-plugin-security-rules, eslint-plugin-unused-imports, eslint-plugin-react-hooks
 *   - ./eslint-rules/index.cjs (repo-local custom rules)
 *
 * DATA FLOW:
 *   Input:
 *     src files ({ts,tsx}), server.ts, bin files ({ts,js}),
 *     scripts/learning/ TS files, scripts/qa/ and scripts/data/ ({ts,js,mjs,cjs}) files,
 *     functions/src/ TS files, and firestore.rules
 *   Output:
 *     Lint diagnostics; failures and warning-cap breaches gate CI/build quality checks.
 *
 * CHANGE NOTES:
 *   - Added server.ts and bin files targets with globals.node.
 *   - 2026-10-21: added a node-targeted block for scripts/learning so the
 *     Agent Learning System is actually linted rather than silently ignored.
 *   - Enabled react-hooks/rules-of-hooks and react-hooks/exhaustive-deps as errors,
 *     promoted custom Firestore payload/ID rules to errors, added server/ and
 *     functions/src/ blocks, and ignored functions/lib.
 *   - 2026-12-24: restored react-hooks/exhaustive-deps to error, added a node-targeted
 *     block for scripts/qa/ and scripts/data/ (with CJS require() override for .cjs),
 *     and enforced a --max-warnings ceiling across npm, Git hooks, and CI gates.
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
      'react-hooks/exhaustive-deps': 'error',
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
      'custom-rules/no-raw-firestore-writes': 'error',
      'custom-rules/no-undefined-firestore-payload': 'error',
      'custom-rules/require-explicit-null-for-ids': 'error',
      'custom-rules/no-clickable-non-semantic': 'error',
      'custom-rules/no-nested-main-landmark': 'error',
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
    files: ['scripts/qa/**/*.{ts,js,mjs,cjs}', 'scripts/data/**/*.{ts,js,mjs,cjs}'],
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
    files: ['scripts/qa/**/*.{ts,js,mjs,cjs}'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
  {
    files: ['scripts/qa/**/*.cjs', 'scripts/data/**/*.cjs'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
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
