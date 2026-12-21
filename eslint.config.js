/**
 * ============================================================
 * FILE: eslint.config.js
 * PURPOSE:
 *   Active ESLint flat config (ESLint 9, typescript-eslint flat API) for the
 *   CapeWise platform. Enforces the project's zero-unused-imports rule,
 *   blocks raw Firestore writes that bypass schema-validation wrappers, and
 *   registers the repo's custom lint rules across src, server.ts, and bin CLI tools.
 *
 * RESPONSIBILITIES:
 *   - Composes @eslint/js recommended + typescript-eslint recommended + eslint-plugin-jsx-a11y recommended for src TS/TSX.
 *   - Applies warning-to-error ratcheting via eslint-jsx-a11y-legacy-allowlist.mjs so new and clean files error while legacy debt files warn.
 *   - Configures node-targeted lint rules and environment globals for server.ts and bin.
 *   - Configures the same node-targeted rule set for scripts/learning TypeScript.
 *   - Registers the custom-rules plugin (./eslint-rules/index.cjs) and eslint-plugin-unused-imports.
 *   - Errors on unused-imports/no-unused-imports (AGENTS.md → "Quality gates").
 *   - Restricts direct setDoc/addDoc/updateDoc imports from firebase/firestore.
 *   - Injects @firebase/eslint-plugin-security-rules flat recommended config.
 *   - Ignores the dist build output and test logs.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by ESLint 9. Run as npx eslint --quiet "src/" server.ts bin/
 *   as an automated gate before builds and test suites.
 *
 * KEY ELEMENTS:
 *   - default export: tseslint.config array of flat config blocks
 *   - src client block: globals.browser, reactHooks, jsx-a11y recommended, custom-rules, unused-imports
 *   - legacy jsx-a11y ratcheting block: downgrades jsx-a11y/* to warn only for JSX_A11Y_LEGACY_ALLOWLIST
 *   - node server/bin block: globals.node, unused-imports
 *   - node scripts/learning block: globals.node, unused-imports
 *
 * DEPENDENCIES:
 *   - @eslint/js, globals, typescript-eslint, eslint-plugin-jsx-a11y
 *   - @firebase/eslint-plugin-security-rules, eslint-plugin-unused-imports
 *   - ./eslint-rules/index.cjs (repo-local custom rules)
 *   - ./eslint-jsx-a11y-legacy-allowlist.mjs (ratcheted legacy debt list)
 *
 * DATA FLOW:
 *   Input:
 *     src files ({ts,tsx}), server.ts, bin files ({ts,js}), scripts/learning/*.ts,
 *     and firebase.rules
 *   Output:
 *     Lint diagnostics; failures gate CI/build quality checks.
 *
 * CHANGE NOTES:
 *   - Added server.ts and bin files targets to ensure npx eslint --quiet "src/" server.ts bin/ passes cleanly.
 *   - Configured globals.node for backend and CLI scripts.
 *   - 2026-10-21: added a node-targeted block for scripts/learning so the
 *     Agent Learning System is actually linted rather than silently ignored.
 *   - 2026-12-21: added eslint-plugin-jsx-a11y flatConfigs.recommended for
 *     src TS/TSX files with warning-to-error ratcheting for legacy debt files.
 *
 * AI AGENT NOTES:
 *   - Keep custom-rules registration intact; do not re-enable no-unused-vars.
 *   - Any new Firestore write must use safeFirestore (src/lib/safeFirestore.ts).
 *   - Do not add new files to JSX_A11Y_LEGACY_ALLOWLIST; fix jsx-a11y errors directly.
 * ============================================================
 */

import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import localRules from './eslint-rules/index.cjs';
import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';
import unusedImports from 'eslint-plugin-unused-imports';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import { JSX_A11Y_LEGACY_ALLOWLIST } from './eslint-jsx-a11y-legacy-allowlist.mjs';

const jsxA11yLegacyWarnRules = Object.fromEntries(
  Object.entries(jsxA11y.flatConfigs.recommended.rules ?? {}).map(([rule, setting]) => {
    if (setting === 'off' || setting === 0) return [rule, 'off'];
    if (Array.isArray(setting)) {
      return setting[0] === 'off' || setting[0] === 0 ? [rule, 'off'] : [rule, ['warn', ...setting.slice(1)]];
    }
    return [rule, 'warn'];
  })
);

export default tseslint.config(
  { ignores: ['dist'] },
  firebaseRulesPlugin.configs['flat/recommended'],
  {
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      jsxA11y.flatConfigs.recommended,
    ],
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
  },
  {
    files: JSX_A11Y_LEGACY_ALLOWLIST,
    rules: jsxA11yLegacyWarnRules,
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
  }
);
