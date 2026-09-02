/**
 * ============================================================
 * FILE: src/components/map/SpatialQueryBuilder.tsx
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
 * FILE: src/components/map/SpatialQueryBuilder.tsx
 * PURPOSE:
 *   Standalone filter panel for composing a spatial query: a free-text
 *   location/suburb, multi-select zoning category chips, a max purchase
 *   price slider (ZAR), and a max site area slider (m²). "Apply Filters"
 *   emits the assembled SpatialFilters object to a parent consumer.
 *
 * RESPONSIBILITIES:
 *   - Maintain the SpatialFilters state (location, zoning[], priceRange,
 *     areaRange)
 *   - Toggle zoning chips in/out of the selection
 *   - Provide price and area range sliders with formatted readouts
 *   - Reset to defaults (price up to R50M, area up to 100,000 m²)
 *   - Emit the filter payload via onApply; close via onClose
 *
 * ARCHITECTURE ROLE:
 *   Mounted in map/property panels where filtering happens; the emitted
 *   SpatialFilters feeds map queries / comparable-search workflows. The
 *   SpatialFilters interface is exported for consumers to type against.
 *
 * KEY ELEMENTS:
 *   - SpatialFilters (exported interface)
 *   - SpatialQueryBuilder (exported React.FC<SpatialQueryBuilderProps>)
 *   - ZONING_OPTIONS (static list of CoCT zoning categories)
 *
 * DEPENDENCIES:
 *   - @/components/ui/Button, @/components/ui/Input
 *   - @/lib/utils (cn)
 *   - lucide-react (Search, MapPin, Building2, CircleDollarSign, Filter,
 *     ChevronRight)
 *
 * DATA FLOW:
 *   Input:
 *     optional onApply / onClose callbacks.
 *   Output:
 *     onApply(filters) with { location?, zoning?, priceRange?, areaRange? }.
 *
 * CHANGE NOTES:
 *   - Zoning chips use onMouseDown (preventDefault) to avoid blur races.
 *   - Price/area sliders only move the upper bound ([0, max]).
 *   - Reset restores hard-coded defaults - keep them in sync with the
 *     slider min/max attributes.
 *
 * AI AGENT NOTES:
 *   - No geocoding happens here; location is passed through as text.
 *   - Filter values are ZAR / m² (CoCT domain units).
 *   - Do not duplicate SpatialFilters in another file (AGENTS.md §6).
 * ============================================================
 */
import React, { useState } from 'react';
import { Search, MapPin, Building2, CircleDollarSign, Filter, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/utils';

export interface SpatialFilters {
  location?: string;
  zoning?: string[];
  priceRange?: [number, number];
  areaRange?: [number, number];
}

interface SpatialQueryBuilderProps {
  onApply?: (filters: SpatialFilters) => void;
  onClose?: () => void;
  className?: string;
}

const ZONING_OPTIONS = [
  "Residential",
  "Commercial",
  "Industrial",
  "Agricultural",
  "Open Space",
  "Transport",
  "Local Business",
  "Community Use"
];

export const SpatialQueryBuilder: React.FC<SpatialQueryBuilderProps> = ({ onApply, onClose, className }) => {
  const [filters, setFilters] = useState<SpatialFilters>({
    zoning: [],
    priceRange: [0, 50000000],
    areaRange: [0, 100000],
  });

  const toggleZoning = (zone: string) => {
    setFilters(prev => ({
      ...prev,
      zoning: prev.zoning?.includes(zone) 
        ? prev.zoning.filter(z => z !== zone)
        : [...(prev.zoning || []), zone]
    }));
  };

  const handleApply = () => {
    onApply(filters);
  };

  const resetFilters = () => {
    setFilters({
      zoning: [],
      priceRange: [0, 50000000],
      areaRange: [0, 100000],
    });
  };

  return (
    <div className={cn("bg-surface-50 rounded-xl border border-surface-200 shadow-xl overflow-hidden flex flex-col focus:outline-none", className)}>
      <div className="p-4 border-b border-surface-100 bg-surface-50 flex items-center justify-between">
        <h3 className="text-sm font-bold text-surface-900 flex items-center gap-2">
          <Filter className="w-4 h-4 text-primary-500" />
          Spatial Query Builder
        </h3>
        <Button variant="ghost" size="sm" onClick={onClose} className="h-7 text-[10px] font-bold uppercase tracking-wider text-surface-400 hover:text-surface-900">
          Close
        </Button>
        <Button variant="ghost" size="sm" onClick={resetFilters} className="h-7 text-[10px] font-bold uppercase tracking-wider text-surface-400 hover:text-surface-900">
          Reset
        </Button>
      </div>

      <div className="p-4 overflow-y-auto max-h-[60vh] space-y-6">
        {/* Location Search */}
        <div className="space-y-2">
          <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400 flex items-center gap-1.5">
            <MapPin className="w-3 h-3" /> Location / Suburb
          </label>
          <div className="relative">
            <Input 
              placeholder="e.g. Constantia, Cape Town" 
              className="pl-8 text-xs"
              value={filters.location || ''}
              onChange={(e) => setFilters(prev => ({ ...prev, location: e.target.value }))}
            />
            <Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-surface-400" />
          </div>
        </div>

        {/* Zoning Categories */}
        <div className="space-y-3">
          <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400 flex items-center gap-1.5">
            <Building2 className="w-3 h-3" /> Zoning Categories
          </label>
          <div className="flex flex-wrap gap-1.5">
            {ZONING_OPTIONS.map(zone => (
              <button
                key={zone}
                onMouseDown={(e) => { e.preventDefault(); toggleZoning(zone); }}
                className={cn(
                  "px-2.5 py-1 rounded-full text-[10px] font-bold transition-all border",
                  filters.zoning?.includes(zone)
                    ? "bg-primary-500 text-white border-primary-600 shadow-sm"
                    : "bg-surface-50 text-surface-600 border-surface-200 hover:border-surface-300"
                )}
              >
                {zone}
              </button>
            ))}
          </div>
        </div>

        {/* Price Range */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400 flex items-center gap-1.5">
              <CircleDollarSign className="w-3 h-3" /> Max Price (ZAR)
            </label>
            <span className="text-[10px] font-mono text-surface-600">
              R {(filters.priceRange?.[1] || 0) / 1000000}M
            </span>
          </div>
          <input 
            type="range"
            aria-label="Max Price Range"
            min={0} 
            max={50000000} 
            step={1000000}
            className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
            value={filters.priceRange?.[1] || 50000000}
            onChange={(e) => setFilters(prev => ({ ...prev, priceRange: [0, parseInt(e.target.value)] }))}
          />
        </div>

        {/* Area Range */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400 flex items-center gap-1.5">
              <ChevronRight className="w-3 h-3" /> Max Site Area (m²)
            </label>
            <span className="text-[10px] font-mono text-surface-600">
              {(filters.areaRange?.[1] || 100000)} m²
            </span>
          </div>
          <input 
            type="range"
            aria-label="Max Site Area"
            min={0} 
            max={100000} 
            step={500}
            className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
            value={filters.areaRange?.[1] || 100000}
            onChange={(e) => setFilters(prev => ({ ...prev, areaRange: [0, parseInt(e.target.value)] }))}
          />
        </div>
      </div>

      <div className="p-4 border-t border-surface-100 bg-surface-50">
        <Button onClick={handleApply} className="w-full gap-2">
          Apply Filters
          <ChevronRight className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
};
