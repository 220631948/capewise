/**
 * ============================================================
 * FILE: src/components/layout/TenantSwitcher.tsx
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
 * FILE: src/components/layout/TenantSwitcher.tsx
 * PURPOSE:
 *   Re-export shim exposing the TenantSwitcher component from
 *   ../TenantSwitcher for the layout module namespace.
 *
 * RESPONSIBILITIES:
 *   - Provide a single-line passthrough re-export.
 *
 * ARCHITECTURE ROLE:
 *   Barrel/alias module so layout consumers can import TenantSwitcher
 *   from the layout directory.
 *
 * KEY ELEMENTS:
 *   - TenantSwitcher re-export.
 *
 * DEPENDENCIES:
 *   - ../TenantSwitcher.
 *
 * DATA FLOW:
 *   Input:
 *     None.
 *   Output:
 *     Passthrough re-export of TenantSwitcher.
 *
 * CHANGE NOTES:
 *   - One-line re-export; component logic lives in the parent module.
 *
 * AI AGENT NOTES:
 *   - Do not add logic here; keep as a pure barrel.
 * ============================================================
 */
export { TenantSwitcher } from '../TenantSwitcher';
