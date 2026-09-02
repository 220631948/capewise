/**
 * ============================================================
 * FILE: src/components/map/RatesServicesScorecard.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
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
 * FILE: src/components/map/RatesServicesScorecard.tsx
 * PURPOSE:
 *   Barrel re-export shim. Forwards the RatesServicesScorecard
 *   component from the canonical location at
 *   src/components/property/RatesServicesScorecard so map-layer
 *   consumers can import it via the map components directory.
 *
 * RESPONSIBILITIES:
 *   - Re-export RatesServicesScorecard unchanged
 *   - Preserve a stable import path for existing callers
 *
 * ARCHITECTURE ROLE:
 *   Import facade; the implementation and all CoCT rates logic live in
 *   src/components/property/RatesServicesScorecard. New code should
 *   import from the canonical path directly.
 *
 * KEY ELEMENTS:
 *   - Re-export: RatesServicesScorecard (from '../property/...')
 *
 * DEPENDENCIES:
 *   - src/components/property/RatesServicesScorecard (single dependency)
 *
 * DATA FLOW:
 *   Input:
 *     Same props as the canonical RatesServicesScorecard component.
 *   Output:
 *     Pass-through rendering of the canonical component.
 *
 * CHANGE NOTES:
 *   - This file is intentionally one line; do not inline logic here.
 *   - Any prop/type changes live in the canonical property component.
 *
 * AI AGENT NOTES:
 *   - Prefer importing from '../property/RatesServicesScorecard' in new
 *     code; this shim exists for backward compatibility.
 * ============================================================
 */
export { RatesServicesScorecard } from '../property/RatesServicesScorecard';
