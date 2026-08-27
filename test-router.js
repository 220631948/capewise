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
app.get('/:path*', (req, res) => { res.send('matched /*path'); });
app.get('/:path*', (req, res) => { res.send('matched /{path}'); });
const s = app.listen(0, () => {
  require('http').get('http://localhost:' + s.address().port + '/some-route', (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => { console.log('Response:', res.statusCode, data); process.exit(0); });
  });
});
