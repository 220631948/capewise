/**
 * ============================================================
 * FILE: functions/src/index.ts
 * PURPOSE:
 *   Barrel entry point for the `functions` Firebase Cloud Functions
 *   package. Re-exports every deployed trigger so the Functions
 *   runtime (main: lib/index.js, built by `tsc`) sees all handlers.
 *
 * RESPONSIBILITIES:
 *   - Aggregate-export the callable/HTTP/trigger functions from the
 *     sibling modules in this directory
 *
 * ARCHITECTURE ROLE:
 *   Consumed by the Firebase Functions deployment pipeline as the
 *   package entry (package.json `main`). Each re-exported function
 *   is deployed as its own Cloud Function.
 *
 * KEY ELEMENTS:
 *   - onPropertyCreated, onPropertyUpdated  (from ./watchlistAlerts)
 *   - gisAgent                              (from ./gisAgent)
 *   - validateInviteCode                    (from ./invite)
 *
 * DEPENDENCIES:
 *   - ./watchlistAlerts, ./gisAgent, ./invite
 *
 * DATA FLOW:
 *   Input:
 *     N/A (barrel module; no runtime logic)
 *   Output:
 *     Re-exports used by the Functions runtime to register triggers
 *     (Firestore events, HTTPS, and onCall endpoints).
 *
 * CHANGE NOTES:
 *   - Adding a new Cloud Function file requires a new export line here
 *     for it to be deployed.
 *
 * AI AGENT NOTES:
 *   - Keep this file a pure barrel; never add logic here.
 *   - Do not edit `functions/lib/index.js` — it is compiled output.
 * ============================================================
 */
export { onPropertyCreated, onPropertyUpdated } from './watchlistAlerts';
export { gisAgent } from './gisAgent';
export { validateInviteCode } from './invite';
