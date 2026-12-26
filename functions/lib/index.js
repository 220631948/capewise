"use strict";
/**
 * ============================================================
 * FILE: functions/src/index.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's functions layer, contributing to overall system architecture.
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.onTileRecomputeJobCreated = exports.validateInviteCode = exports.gisAgent = exports.onPropertyUpdated = exports.onPropertyCreated = void 0;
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
var watchlistAlerts_1 = require("./watchlistAlerts");
Object.defineProperty(exports, "onPropertyCreated", { enumerable: true, get: function () { return watchlistAlerts_1.onPropertyCreated; } });
Object.defineProperty(exports, "onPropertyUpdated", { enumerable: true, get: function () { return watchlistAlerts_1.onPropertyUpdated; } });
var gisAgent_1 = require("./gisAgent");
Object.defineProperty(exports, "gisAgent", { enumerable: true, get: function () { return gisAgent_1.gisAgent; } });
var invite_1 = require("./invite");
Object.defineProperty(exports, "validateInviteCode", { enumerable: true, get: function () { return invite_1.validateInviteCode; } });
var tenantOverlayWorker_1 = require("./tenantOverlayWorker");
Object.defineProperty(exports, "onTileRecomputeJobCreated", { enumerable: true, get: function () { return tenantOverlayWorker_1.onTileRecomputeJobCreated; } });
//# sourceMappingURL=index.js.map