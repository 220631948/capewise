/**
 * ============================================================
 * FILE: replace.js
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
 * FILE: replace.js
 * PURPOSE:
 *   One-off patch script that upgrades base64 decoding to URL-safe base64 in
 *   server.ts and scripts/seed.ts. Replaces `Buffer.from(key, 'base64')` with
 *   the URL-safe variant that first maps `-` -> `+` and `_` -> `/`, so keys
 *   encoded for URL contexts decode correctly.
 *
 * RESPONSIBILITIES:
 *   - Reads server.ts and swaps the exact decode expression.
 *   - Reads scripts/seed.ts and applies the same swap.
 *   - Writes both files back and logs "Replaced!".
 *
 * ARCHITECTURE ROLE:
 *   Manual/scratch developer tool, run with node. Not part of the build, test,
 *   or deployment pipeline. Exists to fix an encoding mismatch in the seed and
 *   server decryption paths.
 *
 * KEY ELEMENTS:
 *   - replaceStr: URL-safe base64 decode expression
 *   - searchStr: plain base64 decode expression
 *   - Inline main body operating on the two target files
 *
 * DEPENDENCIES:
 *   - node built-in: fs (require('fs'))
 *
 * DATA FLOW:
 *   Input:
 *     server.ts and scripts/seed.ts on disk.
 *   Output:
 *     Patched copies of both files written back in place.
 *
 * CHANGE NOTES:
 *   - String replacement is literal; if the source no longer contains
 *     searchStr the replace is a silent no-op.
 *   - Uses synchronous readFileSync/writeFileSync.
 *
 * AI AGENT NOTES:
 *   - Scratch script; only target the two hard-coded files.
 *   - If the decode logic is refactored, this script becomes obsolete.
 *   - No error handling: missing files will throw.
 * ============================================================
 */

const fs = require('fs');
const content = fs.readFileSync('server.ts', 'utf8');
const replaceStr = "const decoded = Buffer.from(key.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');";
const searchStr = "const decoded = Buffer.from(key, 'base64').toString('utf8');";

fs.writeFileSync('server.ts', content.replace(searchStr, replaceStr), 'utf8');

const seedContent = fs.readFileSync('scripts/seed.ts', 'utf8');
fs.writeFileSync('scripts/seed.ts', seedContent.replace(searchStr, replaceStr), 'utf8');

console.log("Replaced!");
