/**
 * ============================================================
 * FILE: test_endpoints.js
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
