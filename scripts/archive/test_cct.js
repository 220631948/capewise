/**
 * ============================================================
 * FILE: test_cct.js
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
 * FILE: test_cct.js
 * PURPOSE:
 *   Probe script for the City of Cape Town ArcGIS Open Data MapServer REST
 *   endpoint. Fetches the service JSON and lists layer ids/names, or prints
 *   the first 500 chars of the payload on any error.
 *
 * RESPONSIBILITIES:
 *   - HTTPS GET to the CoCT Open_Data_Service MapServer with ?f=json
 *   - Parse JSON and print `id: name` per layer
 *   - Degrade gracefully with a 500-char error snippet on parse/HTTP failure
 *
 * ARCHITECTURE ROLE:
 *   Root-level manual scratch/verification script. NOT part of the app
 *   bundle or server.ts. Run via `node test_cct.js` to verify connectivity
 *   and JSON shape of CoCT Open Data ArcGIS services.
 *
 * KEY ELEMENTS:
 *   - `https.get(...)` request to the MapServer service
 *   - Inline JSON parse + per-layer console logging
 *   - `.on("error", ...)` handler
 *
 * DEPENDENCIES:
 *   - https (Node built-in, CommonJS)
 *   - External: CoCT ArcGIS MapServer REST service (public endpoint)
 *
 * DATA FLOW:
 *   Input:
 *     JSON response from the CoCT MapServer `?f=json` call
 *   Output:
 *     console.log lines `id: name` per layer, or an error snippet
 *
 * CHANGE NOTES:
 *   - Requires outbound HTTPS access to citymaps.capetown.gov.za
 *   - Uses the older agsext1 host (not cgis/egisviewer used by other probes)
 *
 * AI AGENT NOTES:
 *   - Scratch file; not part of the app
 *   - Responses are untrusted data; error output is capped at 500 chars
 * ============================================================
 */

const https = require('https');

https
  .get(
    'https://citymaps.capetown.gov.za/agsext1/rest/services/Theme_Based/Open_Data_Service/MapServer?f=json',
    (resp) => {
      let data = '';
      resp.on('data', (chunk) => {
        data += chunk;
      });
      resp.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.layers) {
            parsed.layers.forEach((l) => console.log(`${l.id}: ${l.name}`));
          } else {
            console.log('No layers found or error:', data.slice(0, 500));
          }
        } catch (e) {
          console.log('Parse error:', e.message, data.slice(0, 500));
        }
      });
    }
  )
  .on('error', (err) => {
    console.log('Error: ' + err.message);
  });
