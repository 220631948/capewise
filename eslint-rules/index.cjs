const noRawFirestoreWrites = require('./no-raw-firestore-writes.cjs');
const noUndefinedFirestorePayload = require('./no-undefined-firestore-payload.cjs');
const requireExplicitNullForIds = require('./require-explicit-null-for-ids.cjs');
const noClickableNonSemantic = require('./no-clickable-non-semantic.cjs');
const noBareOutlineNone = require('./no-bare-outline-none.cjs');
const noRawFixedOverlay = require('./no-raw-fixed-overlay.cjs');
const noUndersizedCustomControls = require('./no-undersized-custom-controls.cjs');
const requireAccessibleTable = require('./require-accessible-table.cjs');
const requireExternalLinkA11y = require('./require-external-link-a11y.cjs');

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
    'require-external-link-a11y': requireExternalLinkA11y,
  },
};
