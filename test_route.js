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
app.get('/:all*', (req, res) => { res.send('ok'); });
const server = app.listen(3002, async () => {
  try {
    const res = await fetch('http://localhost:3002/some/path');
    console.log(res.status);
    server.close();
  } catch(e) { console.error(e); server.close(); }
});
