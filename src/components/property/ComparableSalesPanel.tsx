/**
 * ============================================================
 * FILE: src/components/property/ComparableSalesPanel.tsx
 * PURPOSE:
 *   Re-export shim for the canonical Comparable Market Analysis (CMA) panel.
 *   Redirects consumers in the property directory to the consolidated
 *   implementation under src/components/valuation/ComparableSalesPanel.
 *
 * RESPONSIBILITIES:
 *   - Re-export ComparableSalesPanel from src/components/valuation/
 *   - Re-export ComparableSalesPanelProps type interface
 *   - Maintain backward compatibility for property domain callers
 *
 * ARCHITECTURE ROLE:
 *   Backward-compatibility shim in the property components namespace.
 *   Prevents duplicate component logic across property and valuation modules.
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
 *     Passthrough props to canonical ComparableSalesPanel.
 *   Output:
 *     Render of canonical ComparableSalesPanel.
 *
 * CHANGE NOTES:
 *   - 2026-09-22: Consolidated to re-export canonical CMA panel from valuation domain.
 *
 * AI AGENT NOTES:
 *   - Do not re-implement CMA logic here; edit src/components/valuation/ComparableSalesPanel.tsx.
 * ============================================================
 */

export { ComparableSalesPanel } from '../valuation/ComparableSalesPanel';
export type { ComparableSalesPanelProps } from '../valuation/ComparableSalesPanel';
