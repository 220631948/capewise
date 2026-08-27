/**
 * ============================================================
 * FILE: test_urls.ts
 * PURPOSE:
 *   Probe for two CoCT EGISViewer MapServer layer endpoints (layers 57 and
 *   59). Fetches each URL, prints status and the first 100 chars of the
 *   body, and reports whether the body parses as JSON.
 *
 * RESPONSIBILITIES:
 *   - Fetch both EGISViewer layer URLs in sequence
 *   - Print URL, status, first 100 chars, and JSON-parse success/failure
 *
 * ARCHITECTURE ROLE:
 *   Root-level manual scratch/verification script. NOT part of the app
 *   bundle or server.ts. Run via `npx tsx test_urls.ts` (TypeScript, global
 *   fetch, Node 18+).
 *
 * KEY ELEMENTS:
 *   - `testUrls()` async function
 *   - urls array of the 2 EGISViewer MapServer layer endpoints
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 18+; no import)
 *   - External: CoCT EGISViewer ArcGIS MapServer (public endpoints)
 *
 * DATA FLOW:
 *   Input:
 *     HTTP responses from layers 57 & 59 of the EGISViewer service
 *   Output:
 *     console.log lines for URL, status, first 100 chars, JSON parse result
 *
 * CHANGE NOTES:
 *   - File begins with a blank first line; the header is inserted before it
 *   - Uses the newer agsext host (not agsext1 used by test_cct.js)
 *
 * AI AGENT NOTES:
 *   - Scratch file; not part of the app
 *   - Run via tsx, not node — it is TypeScript
 * ============================================================
 */


async function testUrls() {
  const urls = [
    'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/57?f=json',
    'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/59?f=json'
  ];
  
  for (const url of urls) {
    console.log(`Testing ${url}...`);
    try {
      const res = await fetch(url);
      console.log(`Status: ${res.status}`);
      const text = await res.text();
      console.log(`Response (first 100 chars): ${text.substring(0, 100)}`);
      try {
        JSON.parse(text);
        console.log('JSON parse succeeded');
      } catch (e) {
        console.log('JSON parse failed');
      }
    } catch (e) {
      console.log(`Error: ${e.message}`);
    }
  }
}

testUrls();
