/**
 * ============================================================
 * FILE: eslint-rules/index.cjs
 * PURPOSE:
 *   Central plugin entry point exporting all custom repo-local ESLint rules
 *   for consumption by eslint.config.js under the `custom-rules` namespace.
 *
 * RESPONSIBILITIES:
 *   - Require every custom rule implementation in `eslint-rules/*.cjs`.
 *   - Export the complete `rules` map consumed by `eslint.config.js`.
 *
 * ARCHITECTURE ROLE:
 *   Imported by `eslint.config.js` as `localRules` and registered under the
 *   `custom-rules` plugin for `src/**\/*.{ts,tsx}`. Verified by
 *   `scripts/qa/verify-custom-eslint-rules.test.mjs`.
 *
 * KEY ELEMENTS:
 *   - `module.exports.rules`: map of rule names to ESLint rule modules
 *
 * DEPENDENCIES:
 *   - Local rule modules in `./eslint-rules/*.cjs`
 *
 * DATA FLOW:
 *   Input:  ESLint rule module definitions
 *   Output: Flat-config plugin object `{ rules: Record<string, RuleModule> }`
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Re-registered `no-nested-main-landmark` and
 *     `require-label-in-name` after merge commit 931aba63 dropped them.
 *
 * AI AGENT NOTES:
 *   - Every `.cjs` rule file in `eslint-rules/` must be exported here and
 *     enabled in `eslint.config.js` (`verify-custom-eslint-rules.test.mjs`
 *     enforces this contract).
 * ============================================================
 */

const noRawFirestoreWrites = require('./no-raw-firestore-writes.cjs');
const noUndefinedFirestorePayload = require('./no-undefined-firestore-payload.cjs');
const requireExplicitNullForIds = require('./require-explicit-null-for-ids.cjs');
const noClickableNonSemantic = require('./no-clickable-non-semantic.cjs');
const noBareOutlineNone = require('./no-bare-outline-none.cjs');
const noRawFixedOverlay = require('./no-raw-fixed-overlay.cjs');
const noUndersizedCustomControls = require('./no-undersized-custom-controls.cjs');
const requireAccessibleTable = require('./require-accessible-table.cjs');
const noNestedMainLandmark = require('./no-nested-main-landmark.cjs');
const requireLabelInName = require('./require-label-in-name.cjs');

module.exports = {
  rules: {
    'no-raw-firestore-writes': noRawFirestoreWrites,
    'no-undefined-firestore-payload': noUndefinedFirestorePayload,
    'require-explicit-null-for-ids': requireExplicitNullForIds,
    'no-clickable-non-semantic': noClickableNonSemantic,
    'no-bare-outline-none': noBareOutlineNone,
    'no-raw-fixed-overlay': noRawFixedOverlay,
    'no-undersized-custom-controls': noUndersizedCustomControls,
    'require-accessible-table': requireAccessibleTable,
    'no-nested-main-landmark': noNestedMainLandmark,
    'require-label-in-name': requireLabelInName,
  },
};
