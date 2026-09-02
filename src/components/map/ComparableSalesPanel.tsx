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
