/**
 * ============================================================
 * FILE: test_endpoints.js
 * PURPOSE:
 *   Connectivity probe for three CoCT spatial endpoint roots (two ArcGIS
 *   REST services plus the opendata API). Uses global fetch (Node 18+) and
 *   prints the HTTP status per URL, plus the folder listing for arcgis roots.
 *
 * RESPONSIBILITIES:
 *   - Fetch each of the three URLs in sequence
 *   - Log the status code; for reachable arcgis URLs, parse JSON and log `.folders`
 *   - Swallow per-URL and top-level errors quietly
 *
 * ARCHITECTURE ROLE:
 *   Root-level manual scratch/verification script. NOT part of the app
 *   bundle or server.ts. Run via `node test_endpoints.js` to check which
 *   CoCT endpoints are reachable and their service structure.
 *
 * KEY ELEMENTS:
 *   - `run()` async function using global `fetch`
 *   - urls array of the 3 endpoint roots
 *
 * DEPENDENCIES:
 *   - fs/promises (imported but unused in current logic)
 *   - Global fetch (Node 18+; no import)
 *
 * DATA FLOW:
 *   Input:
 *     HTTP responses from the three endpoints
 *   Output:
 *     console.log per URL with `res.status` and `j.folders` for reachable arcgis roots
 *
 * CHANGE NOTES:
 *   - The fs/promises import is vestigial/unused — leave it as-is
 *   - Errors are intentionally swallowed; only status codes are printed
 *
 * AI AGENT NOTES:
 *   - Scratch file; not part of the app
 *   - Do not "fix" the unused fs import — this is a throwaway probe
 * ============================================================
 */

import fs from 'fs/promises';
async function run() {
  try {
    const urls = [
        'https://cgis.capetown.gov.za/arcgis/rest/services?f=json',
        'https://citymaps.capetown.gov.za/arcgis/rest/services?f=json',
        'https://opendata.capetown.gov.za/api/v2'
    ];
    for (let u of urls) {
        try {
            let res = await fetch(u);
            console.log(u, res.status);
            if (res.ok && u.includes('arcgis')) {
                let j = await res.json();
                console.log(j.folders);
            }
        } catch(e) {
            console.log(u, "failed");
        }
    }
  } catch (e) {}
}
run();
