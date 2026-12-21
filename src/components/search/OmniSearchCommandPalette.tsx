/**
 * ============================================================
 * FILE: src/components/search/OmniSearchCommandPalette.tsx
 * PURPOSE:
 *   DEPRECATED — Static fixture command palette. Consolidated into
 *   OmniSearchPalette as the single global facade (Cmd+K). This stub is kept
 *   for import-compat only and renders nothing. Do not mount.
 *
 * RESPONSIBILITIES:
 *   - None (deprecated wrapper). Exists to prevent import breakage.
 *   - Logs deprecation warning once.
 *
 * ARCHITECTURE ROLE:
 *   DEPRECATED alias. All search UI must use OmniSearchPalette.
 *   AlgoliaFloatingSearch and GooglePlacesAutocomplete standalone widgets are
 *   likewise deprecated in favor of OmniSearchPalette modes.
 *
 * KEY ELEMENTS:
 *   - OmniSearchCommandPalette (deprecated, no-op)
 *
 * DEPENDENCIES:
 *   - None — stub only
 *
 * DATA FLOW:
 *   Input:
 *     Props passthrough ignored
 *   Output:
 *     null (no DOM), console.warn once
 *
 * CHANGE NOTES:
 *   - Deprecated 2026-09: removed static 6 fixtures, Cmd+K listener, and
 *     duplicate search stack. Logic moved to OmniSearchPalette (Algolia →
 *     Google fallback, useErfSearch, EPSG guards, debounces)
 *   - If deletion is preferred, remove file and any barrel re-exports
 *
 * AI AGENT NOTES:
 *   - Do not restore fixtures or Cmd+K listener here — use OmniSearchPalette
 *   - Remove any imports of this file; it exists only for backwards compat
 *   - Single search bar invariant: only OmniSearchPalette in AppLayout header
 * ============================================================
 */

import React from 'react';

let warned = false;

export interface OmniSearchCommandPaletteProps {
  isOpen?: boolean;
  onClose?: () => void;
  onSelectCoordinates?: (coords: [number, number], title: string) => void;
}

/**
 * @deprecated Use OmniSearchPalette from '@/components/search/OmniSearchPalette' — single global facade.
 * This static mock palette is dead and was removed to consolidate 5-6 search stacks.
 */
export const OmniSearchCommandPalette: React.FC<OmniSearchCommandPaletteProps> = () => {
  if (!warned && typeof window !== 'undefined') {
    warned = true;
    console.warn(
      '[DEPRECATED] OmniSearchCommandPalette is removed. Use OmniSearchPalette (single facade) instead. See src/components/search/OmniSearchPalette.tsx'
    );
  }
  return null;
};

export default OmniSearchCommandPalette;
