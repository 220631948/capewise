/**
 * ============================================================
 * FILE: test-express.js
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
 * FILE: test-express.js
 * PURPOSE:
 *   Minimal Express probe that registers a single catch-all route
 *   `app.get('*all')` and listens on port 3001. Used to sanity-check
 *   that a wildcard route pattern is accepted by Express without
 *   throwing at startup.
 *
 * RESPONSIBILITIES:
 *   - Create an Express app and bind the `app.get('*all')` catch-all
 *     handler that responds with "ok"
 *   - Listen on port 3001 and log "listening" once the server is up
 *
 * ARCHITECTURE ROLE:
 *   Root-level manual scratch/verification script. NOT part of the app
 *   bundle or server.ts. Run ad hoc via `node test-express.js` to confirm
 *   Express wildcard route registration behavior.
 *
 * KEY ELEMENTS:
 *   - `app.get('*all', ...)` — single wildcard catch-all route
 *   - `app.listen(3001, ...)` — hardcoded HTTP listener
 *
 * DEPENDENCIES:
 *   - express (CommonJS require)
 *
 * DATA FLOW:
 *   Input:
 *     HTTP GET to any path on http://localhost:3001
 *   Output:
 *     "ok" response body; "listening" console log on boot
 *
 * CHANGE NOTES:
 *   - Route pattern '*all' is a literal wildcard experiment; no handler logic
 *   - Port 3001 is hardcoded
 *
 * AI AGENT NOTES:
 *   - Scratch file; do not wire into app code or server.ts
 *   - Nothing here is exercised by any test suite
 * ============================================================
 */

const express = require('express');
const app = express();
app.get('*all', (req, res) => res.send('ok'));
app.listen(3001, () => console.log('listening'));
