const noRawFirestoreWrites = require('./no-raw-firestore-writes.cjs');
const noUndefinedFirestorePayload = require('./no-undefined-firestore-payload.cjs');
const requireExplicitNullForIds = require('./require-explicit-null-for-ids.cjs');
const noClickableNonSemantic = require('./no-clickable-non-semantic.cjs');
const noBareOutlineNone = require('./no-bare-outline-none.cjs');
const noRawFixedOverlay = require('./no-raw-fixed-overlay.cjs');
const noDeprecatedContextProvider = require('./no-deprecated-context-provider.cjs');
const noUndersizedCustomControls = require('./no-undersized-custom-controls.cjs');
const requireAccessibleTable = require('./require-accessible-table.cjs');

module.exports = {
  rules: {
    'no-raw-firestore-writes': noRawFirestoreWrites,
    'no-undefined-firestore-payload': noUndefinedFirestorePayload,
    'require-explicit-null-for-ids': requireExplicitNullForIds,
    'no-clickable-non-semantic': noClickableNonSemantic,
    'no-bare-outline-none': noBareOutlineNone,
    'no-raw-fixed-overlay': noRawFixedOverlay,
    'no-deprecated-context-provider': noDeprecatedContextProvider,
    'no-undersized-custom-controls': noUndersizedCustomControls,
    'require-accessible-table': requireAccessibleTable,
  },
};
