/**
 * ============================================================
 * FILE: src/components/map/AlgoliaFloatingSearch.tsx
 * PURPOSE:
 *   DEPRECATED floating Algolia widget. Consolidated into the single global
 *   facade OmniSearchPalette (Algolia → Google fallback, debounces, EPSG guards,
 *   tenantId isolation). This file is now a thin deprecated wrapper that delegates
 *   to OmniSearchPalette to avoid duplicate search bars and listeners.
 *
 * RESPONSIBILITIES:
 *   - Deprecated shim: forwards onSelectProperty to OmniSearchPalette onSelectResult
 *   - Logs one-time deprecation warning
 *   - Ensures single search bar invariant (AppLayout header only)
 *
 * ARCHITECTURE ROLE:
 *   Wrapper / alias for backwards compat only. New code must import
 *   OmniSearchPalette directly. Hybrid map stack preserved (MapLibre primary,
 *   Google only for search).
 *
 * KEY ELEMENTS:
 *   - AlgoliaFloatingSearch (deprecated wrapper around OmniSearchPalette)
 *
 * DEPENDENCIES:
 *   - @/components/search/OmniSearchPalette (single facade)
 *
 * DATA FLOW:
 *   Input:
 *     onSelectProperty callback (legacy shape)
 *   Output:
 *     Delegated to OmniSearchPalette onSelectResult with EPSG:4326 guards
 *
 * CHANGE NOTES:
 *   - Deprecated 2026-09: removed floating fixed-position widget (top-20 right-4)
 *     and duplicate Algolia client usage. Now delegates to OmniSearchPalette.
 *   - Tenant filter and index default aligned to properties_index via lib/algolia
 *   - 2026-09-21 (P0-2): dropped SR1 fabrication default for missing zoning.
 *
 * AI AGENT NOTES:
 *   - Do not mount this alongside OmniSearchPalette — use OmniSearchPalette in AppLayout only
 *   - Do not create new Algolia clients; use lib/algolia single seam
 * ============================================================
 */

import React from 'react';
import { OmniSearchPalette } from '@/components/search/OmniSearchPalette';

let warned = false;

interface AlgoliaFloatingSearchProps {
  onSelectProperty: (property: {
    id: string;
    longitude: number;
    latitude: number;
    title: string;
    suburb?: string;
    zoning?: string;
    erfNo?: string;
    officialValue?: number;
    properties?: any;
  }) => void;
}

/**
 * @deprecated Use OmniSearchPalette (single global facade). This floating widget
 * was removed to enforce ONE search bar in AppLayout header and eliminate duplicate
 * Algolia stacks. It now delegates to OmniSearchPalette for compat.
 */
export const AlgoliaFloatingSearch: React.FC<AlgoliaFloatingSearchProps> = ({
  onSelectProperty,
}) => {
  if (!warned && typeof window !== 'undefined') {
    warned = true;
    console.warn(
      '[DEPRECATED] AlgoliaFloatingSearch is deprecated. Use OmniSearchPalette in AppLayout header only.'
    );
  }
  // Delegate selection through OmniSearchPalette's normalized ParcelRecord shape
  const handleSelectResult = (hit: any) => {
    const lng = hit.center?.lng ?? hit.lng ?? hit._geoloc?.lng;
    const lat = hit.center?.lat ?? hit.lat ?? hit._geoloc?.lat;
    if (typeof lng !== 'number' || typeof lat !== 'number') return;
    onSelectProperty({
      id: hit.id || hit.objectID || `erf_${Date.now()}`,
      longitude: lng,
      latitude: lat,
      title: hit.address || hit.name || `Erf ${hit.erfNumber || hit.objectID || ''}`,
      suburb: hit.suburb || hit.allotmentArea || 'Cape Town',
      zoning: hit.zoning || hit.zoningCode || hit.properties?.ZONING,
      erfNo: hit.erfNumber || hit.properties?.ERF_NO || '',
      officialValue: hit.valuationZar || hit.lastValuation || hit.properties?.OFC_VAL || 0,
      properties: hit.properties || hit,
    });
  };

  // Render the single facade in inline wrapper mode (no fixed positioning)
  return (
    <div className="w-full max-w-md">
      <OmniSearchPalette onSelectResult={handleSelectResult} />
    </div>
  );
};

export default AlgoliaFloatingSearch;
