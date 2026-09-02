/**
 * ============================================================
 * FILE: functions/lib/index.js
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

"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateInviteCode = exports.gisAgent = exports.onPropertyUpdated = exports.onPropertyCreated = void 0;
var watchlistAlerts_1 = require("./watchlistAlerts");
Object.defineProperty(exports, "onPropertyCreated", { enumerable: true, get: function () { return watchlistAlerts_1.onPropertyCreated; } });
Object.defineProperty(exports, "onPropertyUpdated", { enumerable: true, get: function () { return watchlistAlerts_1.onPropertyUpdated; } });
var gisAgent_1 = require("./gisAgent");
Object.defineProperty(exports, "gisAgent", { enumerable: true, get: function () { return gisAgent_1.gisAgent; } });
var invite_1 = require("./invite");
Object.defineProperty(exports, "validateInviteCode", { enumerable: true, get: function () { return invite_1.validateInviteCode; } });
//# sourceMappingURL=index.js.map