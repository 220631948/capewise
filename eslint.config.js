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
 *   - Composes @eslint/js recommended + typescript-eslint recommended + eslint-plugin-jsx-a11y recommended for src TS/TSX.
 *   - Applies warning-to-error ratcheting via eslint-jsx-a11y-legacy-allowlist.mjs so new and clean files error while legacy debt files warn.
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
 *   - src client block: globals.browser, react-hooks, jsx-a11y recommended, custom-rules, unused-imports
 *   - legacy jsx-a11y ratcheting block: downgrades jsx-a11y/* to warn only for JSX_A11Y_LEGACY_ALLOWLIST
 *   - node server/bin/scripts/learning/functions blocks: globals.node, unused-imports
 *
 * DEPENDENCIES:
 *   - @eslint/js, globals, typescript-eslint, eslint-plugin-jsx-a11y
 *   - @firebase/eslint-plugin-security-rules, eslint-plugin-unused-imports, eslint-plugin-react-hooks
 *   - ./eslint-rules/index.cjs (repo-local custom rules)
 *   - ./eslint-jsx-a11y-legacy-allowlist.mjs (ratcheted legacy debt list)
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
 *   - 2026-12-21: added eslint-plugin-jsx-a11y flatConfigs.recommended for
 *     src TS/TSX files with warning-to-error ratcheting for legacy debt files.
 *   - 2026-12-24: blocked deprecated React 19 types (ElementRef, FormEvent) and
 *     their named imports via no-restricted-syntax for src/ TS/TSX files.
 *   - 2026-12-25: blocked deprecated React 19 forwardRef (React.forwardRef and
 *     named forwardRef imports from react) via no-restricted-syntax for src/ TS/TSX files.
 *   - 2026-12-28: blocked legacy fileURLToPath(import.meta.url) and raw
 *     new URL(..., import.meta.url).pathname helpers via no-restricted-syntax
 *     across linted ESM blocks (with src/services/solar/pvgisAdapter.ts exempted
 *     while it enters the CJS server bundle).
 *
 * AI AGENT NOTES:
 *   - Keep custom-rules registration intact; do not re-enable no-unused-vars.
 *   - Any new Firestore write must use safeFirestore (src/lib/safeFirestore.ts).
 *   - Do not add new files to JSX_A11Y_LEGACY_ALLOWLIST; fix jsx-a11y errors directly.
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

const react19RestrictedSyntax = [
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
  {
    selector: "MemberExpression[object.name='React'][property.name='forwardRef']",
    message:
      'React.forwardRef is deprecated in React 19. Accept ref as a regular prop on the function component instead.',
  },
  {
    selector: "ImportDeclaration[source.value='react'] ImportSpecifier[imported.name='forwardRef']",
    message:
      'forwardRef is deprecated in React 19. Accept ref as a regular prop on the function component instead.',
  },
];

const esmModulePathRestrictedSyntax = [
  {
    selector:
      "CallExpression[callee.name='fileURLToPath']:has(MemberExpression[object.type='MetaProperty'][object.meta.name='import'][object.property.name='meta'][property.name='url'])",
    message:
      'Use native import.meta.dirname or import.meta.filename instead of fileURLToPath(import.meta.url) (Node 24+ pure ESM).',
  },
  {
    selector:
      "MemberExpression[property.name='pathname'][object.type='NewExpression'][object.callee.name='URL']:has(MemberExpression[object.type='MetaProperty'][object.meta.name='import'][object.property.name='meta'][property.name='url'])",
    message:
      'Use path.resolve(import.meta.dirname, ...) instead of new URL(..., import.meta.url).pathname to avoid percent-encoding bugs on paths with spaces.',
  },
];

export default defineConfig(
  globalIgnores(['dist', 'functions/lib']),
  firebaseRulesPlugin.configs['flat/recommended'],
  {
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      jsxA11y.flatConfigs.recommended,
    ],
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
      'jsx-a11y/no-interactive-element-to-noninteractive-role': [
        'error',
        { button: ['separator'] },
      ],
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
        ...react19RestrictedSyntax,
        ...esmModulePathRestrictedSyntax,
      ],
      'custom-rules/no-raw-firestore-writes': 'error',
      'custom-rules/no-undefined-firestore-payload': 'error',
      'custom-rules/require-explicit-null-for-ids': 'error',
      'custom-rules/no-clickable-non-semantic': 'error',
      'custom-rules/no-bare-outline-none': 'error',
      'custom-rules/no-raw-fixed-overlay': 'error',
      'custom-rules/no-undersized-custom-controls': 'error',
      'custom-rules/require-accessible-table': 'error',
    },
  },
  {
    // pvgisAdapter.ts enters the CJS server bundle (dist/server.cjs) via
    // server.ts -> screeningTileService.ts where esbuild shims import.meta to {}.
    files: ['src/services/solar/pvgisAdapter.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...react19RestrictedSyntax],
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
      'no-restricted-syntax': ['error', ...esmModulePathRestrictedSyntax],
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
      'no-restricted-syntax': ['error', ...esmModulePathRestrictedSyntax],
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
