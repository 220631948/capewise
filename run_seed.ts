/**
 * ============================================================
 * FILE: run_seed.ts
 * PURPOSE:
 *   Minimal manual helper that triggers the local dev server's seed endpoint
 *   (`POST /api/seed`) and prints the JSON response, letting a developer
 *   re-seed the local datastore with one command.
 *
 * RESPONSIBILITIES:
 *   - POSTs to http://localhost:3000/api/seed.
 *   - Parses the response as JSON and pretty-prints it to the console.
 *
 * ARCHITECTURE ROLE:
 *   Manual/scratch dev tool. Assumes the backend is running locally
 *   (`npm run dev` -> `tsx server.ts`, port 3000). Pairs with the seed
 *   implementation in scripts/seed.ts and src/server/functions/seedDatabase.ts.
 *
 * KEY ELEMENTS:
 *   - async function run()
 *   - Inline invocation `run();`
 *
 * DEPENDENCIES:
 *   - None (uses the global fetch API).
 *
 * DATA FLOW:
 *   Input:
 *     Trigger: POST /api/seed on the local server.
 *   Output:
 *     JSON seed response printed via console.log.
 *
 * CHANGE NOTES:
 *   - Hard-codes localhost:3000; will fail if the server runs elsewhere.
 *   - No error handling around the fetch or JSON parsing.
 *
 * AI AGENT NOTES:
 *   - Dev-only; never point at a production endpoint.
 *   - If the seed route moves, update the URL.
 * ============================================================
 */

async function run() {
  const res = await fetch("http://localhost:3000/api/seed", { method: "POST" });
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
}
run();
