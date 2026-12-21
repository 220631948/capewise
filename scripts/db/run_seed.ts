/**
 * ============================================================
 * FILE: run_seed.ts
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
  const res = await fetch('http://localhost:3000/api/seed', { method: 'POST' });
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
}
run();
