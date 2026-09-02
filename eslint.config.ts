/**
 * ============================================================
 * FILE: eslint.config.ts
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
 * FILE: eslint.config.ts
 * PURPOSE:
 *   Alternate/simpler ESLint flat config variant for CapeWise. Applies the
 *   standard @eslint/js + typescript-eslint recommended sets to all JS/TS
 *   files and uses `no-restricted-syntax` to ban direct `setDoc`/`addDoc`
 *   call expressions, enforcing the "no raw Firestore writes" invariant
 *   without the repo-local custom rules package.
 *
 * RESPONSIBILITIES:
 *   - Applies recommended configs to JS/MJS/CJS/TS/TSX source files.
 *   - Ignores dist and node_modules directories.
 *   - Registers @firebase/eslint-plugin-security-rules as plugin `firebase`.
 *   - Errors on CallExpressions whose callee property is `setDoc` or `addDoc`,
 *     instructing authors to route through the schema-validation wrapper.
 *
 * ARCHITECTURE ROLE:
 *   Parallel configuration to eslint.config.js; ESLint typically prefers the
 *   `.js` flat config. Both enforce the same core invariant: never call raw
 *   Firestore writers directly. Kept as a fallback/reference config.
 *
 * KEY ELEMENTS:
 *   - default export: array of flat config objects
 *   - rule: no-restricted-syntax (setDoc, addDoc selectors)
 *   - plugin registration: `firebase` (security-rules plugin)
 *
 * DEPENDENCIES:
 *   - globals, @eslint/js, typescript-eslint
 *   - @firebase/eslint-plugin-security-rules
 *
 * DATA FLOW:
 *   Input:
 *     JS/TS/TSX source files.
 *   Output:
 *     Lint diagnostics; flags direct Firestore writers as errors.
 *
 * CHANGE NOTES:
 *   - Does NOT include eslint-plugin-unused-imports or the repo custom-rules
 *     package, unlike eslint.config.js (duplicate enforcement point).
 *   - Selectors only match member-call forms (`obj.setDoc(...)`), not imported
 *     standalone calls.
 *
 * AI AGENT NOTES:
 *   - If both this and eslint.config.js are active, keep rule intent in sync.
 *   - Rule messages direct writers to a schema wrapper (safeFirestore).
 *   - Prefer editing eslint.config.js; treat this as the fallback config.
 * ============================================================
 */

import globals from "globals";
import pluginJs from "@eslint/js";
import tseslint from "typescript-eslint";
import firebaseRulesPlugin from "@firebase/eslint-plugin-security-rules";

export default [
  {files: ["**/*.{js,mjs,cjs,ts,tsx}"]},
  {ignores: ['dist/**/*', 'node_modules/**/*']},
  {languageOptions: { globals: globals.browser }},
  pluginJs.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: {
      firebase: firebaseRulesPlugin
    },
    rules: {
      // Enforce no raw db.collection().doc().set() without schema validation wrappers
      "no-restricted-syntax": [
        "error",
        {
          "selector": "CallExpression[callee.property.name='setDoc']",
          "message": "Direct setDoc usage without schema wrapper is restricted."
        },
        {
          "selector": "CallExpression[callee.property.name='addDoc']",
          "message": "Direct addDoc usage without schema wrapper is restricted."
        }
      ]
    }
  }
];
