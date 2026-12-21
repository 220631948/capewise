/**
 * ============================================================
 * FILE: test_route.js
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
 * FILE: test_route.js
 * PURPOSE:
 *   Minimal Express probe registering `app.get('/:all*')` on port 3002,
 *   then self-fetching http://localhost:3002/some/path to confirm the splat
 *   route responds and the server can close cleanly.
 *
 * RESPONSIBILITIES:
 *   - Register the `/:all*` catch-all GET handler returning "ok"
 *   - Listen on 3002, self-fetch /some/path, print status, close server
 *
 * ARCHITECTURE ROLE:
 *   Root-level manual scratch/verification script. NOT part of the app
 *   bundle or server.ts. Run via `node test_route.js` to verify Express
 *   wildcard route syntax/behavior.
 *
 * KEY ELEMENTS:
 *   - `app.get('/:all*', ...)` handler
 *   - `app.listen(3002, ...)` with an async self-check
 *   - `server.close()` cleanup
 *
 * DEPENDENCIES:
 *   - express (CommonJS require)
 *   - Global fetch (Node 18+)
 *
 * DATA FLOW:
 *   Input:
 *     Self-issued HTTP GET to /some/path on port 3002
 *   Output:
 *     console.log of res.status; server closes afterward
 *
 * CHANGE NOTES:
 *   - Port 3002 is hardcoded; conflicts if already in use
 *   - Uses global fetch, so it requires Node 18+
 *
 * AI AGENT NOTES:
 *   - Scratch file; not part of the app
 *   - Mirrors routing experiments in test-router.js and test-express.js
 * ============================================================
 */

const express = require('express');
const app = express();
app.get('/:all*', (req, res) => {
  res.send('ok');
});
const server = app.listen(3002, async () => {
  try {
    const res = await fetch('http://localhost:3002/some/path');
    console.log(res.status);
    server.close();
  } catch (e) {
    console.error(e);
    server.close();
  }
});
