/**
 * ============================================================
 * FILE: test_turf.js
 * PURPOSE:
 *   Smoke test that @turf/turf is installed and `buffer()` works. Builds a
 *   small square Polygon, buffers it 50 m, and prints whether a result was
 *   returned.
 *
 * RESPONSIBILITIES:
 *   - Require @turf/turf
 *   - Define a 1x1 unit-square Polygon and run `turf.buffer(geom, 50, { units: "meters" })`
 *   - Log `true`/`false` based on whether a buffer geometry was produced
 *
 * ARCHITECTURE ROLE:
 *   Root-level manual scratch/verification script. NOT part of the app
 *   bundle or the spatial service layer. Run via `node test_turf.js` to
 *   confirm the @turf/turf dependency is usable.
 *
 * KEY ELEMENTS:
 *   - `require("@turf/turf")`
 *   - `turf.buffer(...)` call on an inline Polygon
 *
 * DEPENDENCIES:
 *   - @turf/turf (npm dependency)
 *
 * DATA FLOW:
 *   Input:
 *     Inline Polygon geometry
 *   Output:
 *     console.log boolean (buffered != null)
 *
 * CHANGE NOTES:
 *   - The test geometry sits at [0,0] (Null Island) — acceptable ONLY in this
 *     scratch script; app-level buffers must reject Null-Island centers
 *   - No unit conversion; the raw buffer output is discarded
 *
 * AI AGENT NOTES:
 *   - Scratch file; not part of the app
 *   - The Null-Island polygon here is sample data, NOT a violation of the
 *     app's spatial guardrails in AGENTS.md
 * ============================================================
 */

const turf = require("@turf/turf");
const geom = { type: "Polygon", coordinates: [[[0,0],[0,1],[1,1],[1,0],[0,0]]] };
const buffered = turf.buffer(geom, 50, { units: "meters" });
console.log(buffered != null);
