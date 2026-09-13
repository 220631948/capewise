/**
 * ============================================================
 * FILE: eslint.config.js
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's . layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: eslint.config.js
 * PURPOSE:
 *   Active ESLint flat config (ESLint 9, typescript-eslint flat API) for the
 *   CapeWise client source. Enforces the project's zero-unused-imports rule,
 *   blocks raw Firestore writes that bypass schema-validation wrappers, and
 *   registers the repo's custom lint rules against TypeScript source files in src.
 *
 * RESPONSIBILITIES:
 *   - Composes @eslint/js recommended + typescript-eslint recommended for src TS/TSX.
 *   - Registers the custom-rules plugin (`./eslint-rules/index.cjs`) and
 *     eslint-plugin-unused-imports.
 *   - Errors on `unused-imports/no-unused-imports` (AGENTS.md section 6 quality gate).
 *   - Restricts direct `setDoc`/`addDoc`/`updateDoc` imports from
 *     `firebase/firestore`; directs authors to the safeFirestore wrapper.
 *   - Injects @firebase/eslint-plugin-security-rules' flat recommended config.
 *   - Ignores the `dist` build output.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by ESLint 9. Run as `npx eslint --quiet "src/"` before builds
 *   (AGENTS.md section 6). Unused or stray imports are treated as compilation
 *   failures. A simpler legacy variant lives in eslint.config.ts.
 *
 * KEY ELEMENTS:
 *   - default export: tseslint.config([...]) array of flat config blocks
 *   - plugins: `custom-rules`, `unused-imports`
 *   - custom rules: no-raw-firestore-writes, no-undefined-firestore-payload,
 *     require-explicit-null-for-ids
 *
 * DEPENDENCIES:
 *   - @eslint/js, globals, typescript-eslint
 *   - @firebase/eslint-plugin-security-rules, eslint-plugin-unused-imports
 *   - ./eslint-rules/index.cjs (repo-local custom rules)
 *
 * DATA FLOW:
 *   Input:
 *     src files ({ts,tsx}), plus firebase.rules via the security-rules plugin.
 *   Output:
 *     Lint diagnostics; failures gate CI/build quality checks.
 *
 * CHANGE NOTES:
 *   - `no-unused-vars` and `@typescript-eslint/no-unused-vars` are disabled in
 *     favor of `unused-imports/no-unused-imports`.
 *   - `@typescript-eslint/no-explicit-any` is a warning only (documented
 *     technical debt in spatial services, AGENTS.md section 7).
 *   - no-restricted-imports message points at safeFirestore wrapper.
 *
 * AI AGENT NOTES:
 *   - Keep the custom-rules registration intact; do not re-enable no-unused-vars.
 *   - Any new Firestore write must use safeFirestore (src/lib/safeFirestore.ts),
 *     never raw firebase/firestore writers.
 *   - If editing, keep eslint.config.ts behavior consistent to avoid drift.
 * ============================================================
 */

import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import localRules from './eslint-rules/index.cjs';
import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';
import unusedImports from 'eslint-plugin-unused-imports';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['dist'] },
  firebaseRulesPlugin.configs['flat/recommended'],
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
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
      'custom-rules/no-undefined-firestore-payload': 'warn',
      'custom-rules/require-explicit-null-for-ids': 'warn',
    },
  }
);
