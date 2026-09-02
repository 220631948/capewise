/**
 * ============================================================
 * FILE: src/components/map/ComparableSalesPanel.tsx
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
 * FILE: src/components/map/ComparableSalesPanel.tsx
 * PURPOSE:
 *   Re-export module for the comparable sales panel. Delegates to the canonical
 *   implementation in the property components directory so map-side consumers
 *   can import it from a single, stable path.
 *
 * RESPONSIBILITIES:
 *   - Re-export ComparableSalesPanel from its canonical definition
 *   - Preserve a stable public import path for map components
 *
 * ARCHITECTURE ROLE:
 *   Barrel/re-export shim bridging the property domain to the map component set.
 *
 * KEY ELEMENTS:
 *   - ComparableSalesPanel (re-exported)
 *
 * DEPENDENCIES:
 *   - Parent property component module (ComparableSalesPanel source)
 *
 * DATA FLOW:
 *   Input:
 *     Passthrough — no logic in this module.
 *   Output:
 *     Passthrough — re-exports the source component unchanged.
 *
 * CHANGE NOTES:
 *   - 1-line re-export file; do not add logic here.
 *
 * AI AGENT NOTES:
 *   - Implementations live under src/components/property; edit there.
 * ============================================================
 */
export { ComparableSalesPanel } from '../property/ComparableSalesPanel';
