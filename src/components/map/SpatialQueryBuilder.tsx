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
    <div className={cn("bg-white rounded-xl border border-surface-200 shadow-xl overflow-hidden flex flex-col focus:outline-none", className)}>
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
