/**
 * ============================================================
 * FILE: src/components/map/GooglePlacesAutocomplete.tsx
 * PURPOSE:
 *   DEPRECATED standalone Google Places autocomplete. Logic has been integrated
 *   as mode:'places' inside OmniSearchPalette (debounce 300ms, sessionToken,
 *   mapCenter bias, EPSG guards). This file remains as a deprecated wrapper
 *   for import compat only.
 *
 * RESPONSIBILITIES:
 *   - Deprecated shim delegating to OmniSearchPalette mode='places'
 *   - Preserves original props (onSelect, className, placeholder) via adapter
 *
 * ARCHITECTURE ROLE:
 *   Wrapper / alias for backwards compat. New code must use OmniSearchPalette.
 *   Hybrid map stack preserved: MapLibre primary, Google only for search.
 *
 * KEY ELEMENTS:
 *   - GooglePlacesAutocomplete (deprecated wrapper around OmniSearchPalette)
 *
 * DEPENDENCIES:
 *   - @/components/search/OmniSearchPalette (single facade, contains Google logic)
 *
 * DATA FLOW:
 *   Input:
 *     query via OmniSearchPalette places mode
 *   Output:
 *     onSelect callback with place details (EPSG:4326 validated)
 *
 * CHANGE NOTES:
 *   - Deprecated 2026-09: standalone widget removed, logic moved to
 *     OmniSearchPalette with proper debounces (Algolia 250ms, Google 300ms),
 *     sessionToken lifecycle, and tenant-agnostic EPSG guards
 *   - No second search bar should be mounted; AppLayout hosts sole palette
 *
 * AI AGENT NOTES:
 *   - Do not mount standalone alongside OmniSearchPalette — use AppLayout header only
 *   - No API key exposure; Google proxy via /api/maps/autocomplete with locationBias
 * ============================================================
 */

import React from 'react';
import { OmniSearchPalette } from '@/components/search/OmniSearchPalette';

let warned = false;

interface GooglePlacesAutocompleteProps {
  onSelect: (place: any) => void;
  className?: string;
  placeholder?: string;
}

/**
 * @deprecated Use OmniSearchPalette with mode 'places'. Standalone GooglePlacesAutocomplete
 * was consolidated to eliminate duplicate stacks and ensure single debounced Google flow.
 */
export const GooglePlacesAutocomplete: React.FC<GooglePlacesAutocompleteProps> = ({
  onSelect,
  className,
  placeholder,
}) => {
  if (!warned && typeof window !== 'undefined') {
    warned = true;
    console.warn(
      '[DEPRECATED] GooglePlacesAutocomplete standalone is deprecated. Use OmniSearchPalette (mode:places) instead.'
    );
  }
  // Delegate selection: OmniSearchPalette already handles Google Places with sessionToken + bias
  const handleSelectResult = (hit: any) => {
    // hit may already be normalized ParcelRecord-like or raw Google place detail
    const detail = hit.properties || hit;
    // Ensure we forward something GooglePlaces-shaped for legacy callers
    onSelect(detail);
  };
  return (
    <div className={className}>
      {/* Delegates to single facade; placeholder preserved via aria, actual input is inside palette */}
      <OmniSearchPalette onSelectResult={handleSelectResult} />
      {placeholder ? <span className="sr-only">{placeholder}</span> : null}
    </div>
  );
};

export default GooglePlacesAutocomplete;
