/**
 * ============================================================
 * FILE: src/components/map/ComparableSalesPanel.tsx
 * PURPOSE:
 *   Re-export module for the comparable sales panel. Delegates to the canonical
 *   implementation in the valuation components directory so map-side consumers
 *   can import it from a single, stable path.
 *
 * RESPONSIBILITIES:
 *   - Re-export ComparableSalesPanel from its canonical valuation definition
 *   - Preserve a stable public import path for map components
 *
 * ARCHITECTURE ROLE:
 *   Barrel/re-export shim bridging the valuation domain to the map component set.
 *
 * KEY ELEMENTS:
 *   - ComparableSalesPanel (re-exported)
 *   - ComparableSalesPanelProps (re-exported)
 *
 * DEPENDENCIES:
 *   - @/components/valuation/ComparableSalesPanel
 *
 * DATA FLOW:
 *   Input:
 *     Passthrough — no logic in this module.
 *   Output:
 *     Passthrough — re-exports the source component unchanged.
 *
 * CHANGE NOTES:
 *   - 2026-09-22: Re-routed export directly to canonical src/components/valuation/ComparableSalesPanel.
 *
 * AI AGENT NOTES:
 *   - Implementations live under src/components/valuation; edit there.
 * ============================================================
 */

export { ComparableSalesPanel } from '../valuation/ComparableSalesPanel';
export type { ComparableSalesPanelProps } from '../valuation/ComparableSalesPanel';
