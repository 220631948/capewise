// CommonJS wrapper for the ESM rules-emulator-harness.mjs
// Required because firebase emulators:exec uses require() internally

import('./rules-emulator-harness.mjs').catch((err) => {
  console.error('Failed to load ESM harness:', err);
  process.exit(2);
});
