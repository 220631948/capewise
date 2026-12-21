/**
 * ============================================================
 * FILE: test-router.js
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
 * FILE: test-router.js
 * PURPOSE:
 *   Express experiment that registers TWO overlapping `app.get('/:path*')`
 *   handlers on an ephemeral port, then self-requests `/some-route` over
 *   plain http to observe which handler matches first.
 *
 * RESPONSIBILITIES:
 *   - Register two identical-pattern `/:path*` GET handlers with distinct
 *     response bodies
 *   - Listen on port 0 (ephemeral), self-fetch /some-route, print status
 *     code + matched body, then exit
 *
 * ARCHITECTURE ROLE:
 *   Root-level manual scratch/verification script. NOT part of the app
 *   bundle or server.ts. Run via `node test-router.js` to check Express
 *   route resolution/ordering for overlapping splat params.
 *
 * KEY ELEMENTS:
 *   - Two `app.get('/:path*', ...)` handlers with different bodies
 *   - `app.listen(0, ...)` ephemeral-port listener
 *   - Self-GET via inline `require('http').get`
 *
 * DEPENDENCIES:
 *   - express (CommonJS require)
 *   - http (Node built-in, required inline)
 *
 * DATA FLOW:
 *   Input:
 *     Self-issued HTTP GET to http://localhost:<ephemeral>/some-route
 *   Output:
 *     console.log of response status code + matched body; process.exit(0)
 *
 * CHANGE NOTES:
 *   - Express matches the first-registered handler for identical patterns
 *   - Uses port 0 so no fixed port is required
 *
 * AI AGENT NOTES:
 *   - Scratch file; not part of the app
 *   - The duplicate-handler setup intentionally tests Express routing semantics
 * ============================================================
 */

const express = require('express');
const app = express();
app.get('/:path*', (req, res) => {
  res.send('matched /*path');
});
app.get('/:path*', (req, res) => {
  res.send('matched /{path}');
});
const s = app.listen(0, () => {
  require('http').get('http://localhost:' + s.address().port + '/some-route', (res) => {
    let data = '';
    res.on('data', (chunk) => (data += chunk));
    res.on('end', () => {
      console.log('Response:', res.statusCode, data);
      process.exit(0);
    });
  });
});
