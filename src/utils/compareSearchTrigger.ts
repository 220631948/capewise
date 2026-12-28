/**
 * ============================================================
 * FILE: src/utils/compareSearchTrigger.ts
 * PURPOSE:
 *   Lightweight, zero-dependency event trigger that opens the global
 *   OmniSearchPalette modal in compare-selection mode from ComparePage,
 *   CompareTray, or other workspace controls without coupling lazy route
 *   chunks to OmniSearchPalette.
 *
 * RESPONSIBILITIES:
 *   - Export the canonical window custom event name for compare-search mode
 *   - Capture the triggering HTMLElement for deterministic focus restoration
 *     when the modal closes
 *   - Dispatch the compare-search open event safely in browser and test environments
 *
 * ARCHITECTURE ROLE:
 *   Decoupled event bridge between ComparePage/CompareTray and the single
 *   global OmniSearchPalette mounted in AppLayout.
 *
 * KEY ELEMENTS:
 *   - OMNI_SEARCH_OPEN_COMPARE_EVENT
 *   - OpenCompareSearchDetail
 *   - openCompareSearchPalette
 *
 * DEPENDENCIES:
 *   - Browser Window / CustomEvent globals only (zero runtime imports)
 *
 * DATA FLOW:
 *   Input:
 *     Optional triggering HTMLElement (defaults to document.activeElement)
 *   Output:
 *     Dispatches `omni:open-compare-search` CustomEvent on window
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created shared compare-search trigger helper for
 *     OmniSearchPalette compare-selection mode.
 *
 * AI AGENT NOTES:
 *   - Keep this module dependency-free so lazy chunks like ComparePage never
 *     pull OmniSearchPalette or search providers into their bundle.
 * ============================================================
 */

export const OMNI_SEARCH_OPEN_COMPARE_EVENT = 'omni:open-compare-search' as const;

export interface OpenCompareSearchDetail {
  triggerElement: HTMLElement | null;
}

/**
 * Opens the global OmniSearchPalette modal in compare-selection mode so
 * analysts can search and append parcels or suburbs directly to CompareContext.
 */
export function openCompareSearchPalette(triggerElement?: HTMLElement | null): void {
  if (typeof window === 'undefined') return;
  const resolvedTrigger =
    triggerElement !== undefined
      ? triggerElement
      : typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

  window.dispatchEvent(
    new CustomEvent<OpenCompareSearchDetail>(OMNI_SEARCH_OPEN_COMPARE_EVENT, {
      detail: { triggerElement: resolvedTrigger },
    })
  );
}
