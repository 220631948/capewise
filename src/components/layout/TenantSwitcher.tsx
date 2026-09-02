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
