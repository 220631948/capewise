/**
 * ============================================================
 * FILE: src/backend/index.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's backend layer, contributing to overall system architecture.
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
 * FILE: src/backend/index.ts
 * PURPOSE:
 *   Barrel module for the CapeWise server-side backend layer
 *   (`src/backend/`). Re-exports the Firestore/Algolia foundation,
 *   the indexing trigger, vector-tile generation, and the Express
 *   search/autocomplete handlers so consumers import one module.
 *
 * RESPONSIBILITIES:
 *   - Aggregate-export backend modules (firebase, algolia, indexing
 *     trigger, vector tiles, search API)
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server-side code (cloud function triggers, Express
 *   server wiring) that needs the backend service surface; keeps
 *   import paths short and the module graph centralized.
 *
 * KEY ELEMENTS:
 *   - getAdminApp / getDb            (from ./firebase)
 *   - getAlgoliaClient, index consts (from ./algolia)
 *   - indexPropertyTrigger           (from ./indexingTrigger)
 *   - generateVectorTiles/getTilePbf (from ./vectorTiles)
 *   - searchProperties/autocomplete  (from ./searchApi)
 *
 * DEPENDENCIES:
 *   - ./firebase, ./algolia, ./indexingTrigger, ./vectorTiles, ./searchApi
 *
 * DATA FLOW:
 *   Input:
 *     N/A (barrel module; no runtime logic)
 *   Output:
 *     Re-exports consumed by server/trigger code.
 *
 * CHANGE NOTES:
 *   - New backend modules must be added here to be part of the surface.
 *
 * AI AGENT NOTES:
 *   - Keep this a pure barrel; circular imports between the exported
 *     modules will surface through this entry point.
 * ============================================================
 */
export * from './firebase';
export * from './algolia';
export * from './indexingTrigger';
export * from './vectorTiles';
export * from './searchApi';
