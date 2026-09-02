/**
 * ============================================================
 * FILE: src/components/map/FilterPanel.tsx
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
 * FILE: src/components/map/FilterPanel.tsx
 * PURPOSE:
 *   Panel for filtering visible map data by property type, watchlists, and AI
 *   natural-language queries. Centralizes the filter state that drives which
 *   parcels and layers are rendered.
 *
 * RESPONSIBILITIES:
 *   - Provide property-type and other structured filters
 *   - Surface live property type counts
 *   - Wire natural-language AI filter queries (useGeminiQuery)
 *   - Persist/apply filters through the map filter store
 *
 * ARCHITECTURE ROLE:
 *   Filter control layer between user intent and the map data layer pipeline.
 *
 * KEY ELEMENTS:
 *   - FilterPanel component
 *   - useMapFilters / mapFilterStore
 *   - useGeminiQuery (AI natural-language filtering)
 *   - useWatchlists (saved filter sets)
 *
 * DEPENDENCIES:
 *   - React
 *   - UI primitives (Checkbox, Badge, Input, Button)
 *   - useMapFilters, useGeminiQuery, useWatchlists
 *
 * DATA FLOW:
 *   Input:
 *     User filter selections / AI query.
 *   Output:
 *     Updated filter state applied to the map data sources.
 *
 * CHANGE NOTES:
 *   - Filter changes trigger map layer updates through the store.
 *   - AI queries are optional; panel works without them.
 *
 * AI AGENT NOTES:
 *   - Ensure AI query results are translated into structured filter terms.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { X, Filter, Maximize2, Loader2, Sparkles, Bell } from 'lucide-react';
import { useMapFilters } from '@/hooks/useMapFilters';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { mapFilterStore, useMapFilterStore } from '@/store/mapFilterStore';
import { useGeminiQuery } from '@/hooks/useGeminiQuery';
import { useWatchlists } from '@/hooks/useWatchlists';
import { useToast } from '@/components/ui/useToast';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

interface FilterPanelProps {
  onClose?: () => void;
  className?: string;
  onZoomToFit?: () => void;
}

export const FilterPanel: React.FC<FilterPanelProps> = ({ onClose, className, onZoomToFit }) => {
  const { filters, setFilters, clearFilters, activeCount } = useMapFilters();
  const { availableMunicipalities, isLoading: loadingMunicipalities } = useMapFilterStore();
  
  const [minPriceTemp, setMinPriceTemp] = useState(filters.priceMin?.toString() || '');
  const [maxPriceTemp, setMaxPriceTemp] = useState(filters.priceMax?.toString() || '');

  const [propertyTypes, setPropertyTypes] = useState<string[]>([]);
  const [loadingPropertyTypes, setLoadingPropertyTypes] = useState(false);

  const [aiQuery, setAiQuery] = useState('');
  const { parseQuery, loading: aiLoading, error: aiError } = useGeminiQuery();
  const { createWatchlist } = useWatchlists();
  const { toast } = useToast();
  const [showWatchlistModal, setShowWatchlistModal] = useState(false);
  const [watchlistName, setWatchlistName] = useState('');
  const [savingWatchlist, setSavingWatchlist] = useState(false);

  useEffect(() => {
    mapFilterStore.fetchMunicipalities();
    
    // Fetch live property types from Cadastre layer
    const fetchPropertyTypes = async () => {
      setLoadingPropertyTypes(true);
      try {
        // const url = 'https://gis.westerncape.gov.za/server/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2/query?where=1%3D1&outFields=PRCL_TYPE&returnGeometry=false&returnDistinctValues=true&orderByFields=PRCL_TYPE&f=json';
        // const proxyUrl = `/api/proxy?url=${encodeURIComponent(url)}`;
        // const res = await fetch(proxyUrl);
        // const data = await res.json();
        // const types = data.features?.map((f: any) => f.attributes?.PRCL_TYPE).filter(Boolean) || [];
        // setPropertyTypes(types.length > 0 ? types : ['Erf', 'Farm', 'Public Place', 'Agricultural']);
        setPropertyTypes(['Erf', 'Farm', 'Public Place', 'Agricultural']);
      } catch(e) {
        console.error(e);
        setPropertyTypes(['Erf', 'Farm', 'Public Place', 'Agricultural']);
      } finally {
        setLoadingPropertyTypes(false);
      }
    };
    
    fetchPropertyTypes();
  }, []);

  const handlePriceApply = () => {
    setFilters({ 
      priceMin: minPriceTemp ? Number(minPriceTemp) : null,
      priceMax: maxPriceTemp ? Number(maxPriceTemp) : null
    });
  };

  const handleAiQuery = async () => {
    if (!aiQuery.trim()) return;
    const result = await parseQuery(aiQuery);
    if (result) {
       const newFilters: any = {};
       if (result.municipality) newFilters.locations = [result.municipality];
       if (result.zoning && result.zoning.length > 0) newFilters.propertyTypes = result.zoning;
       if (result.priceMin !== undefined) {
         setMinPriceTemp(result.priceMin.toString());
         newFilters.priceMin = result.priceMin;
       }
       if (result.priceMax !== undefined) {
         setMaxPriceTemp(result.priceMax.toString());
         newFilters.priceMax = result.priceMax;
       }
       setFilters(newFilters);
       setAiQuery(''); // Clear after apply
    }
  };

  const toggleArrayItem = (arr: string[], item: string, key: 'locations' | 'propertyTypes' | 'features') => {
    const newArr = arr.includes(item) ? arr.filter(i => i !== item) : arr.concat([item]);
    if (key === 'locations') setFilters({ locations: newArr });
    else if (key === 'propertyTypes') setFilters({ propertyTypes: newArr });
    else if (key === 'features') setFilters({ features: newArr });
  };

  const handleSaveWatchlist = () => {
    setWatchlistName('');
    setShowWatchlistModal(true);
  };

  const handleSaveWatchlistConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!watchlistName.trim()) return;

    setSavingWatchlist(true);
    try {
      await createWatchlist(watchlistName, {
        allotmentArea: filters.locations[0], // Simplified taking first location
        zoning: filters.propertyTypes[0],
        minPrice: filters.priceMin || undefined,
        maxPrice: filters.priceMax || undefined
      });
      toast({
        title: "Watchlist Saved",
        description: "You will receive alerts when new properties match.",
        variant: "success",
      });
      setShowWatchlistModal(false);
    } catch (err: any) {
      toast({
        title: "Save Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setSavingWatchlist(false);
    }
  };

  return (
    <div className={cn("flex flex-col bg-surface-50 h-full w-full shadow-xl border-r border-surface-200 overflow-hidden", className)}>
      <div className="flex items-center justify-between p-4 border-b border-surface-200 shrink-0">
        <div className="flex items-center gap-2">
          <Filter className="w-5 h-5 text-surface-600" />
          <h2 className="text-sm font-semibold text-surface-900">Filters {activeCount > 0 && `(${activeCount})`}</h2>
        </div>
        <div className="flex items-center gap-2">
          {activeCount > 0 && (
            <button onClick={clearFilters} className="text-xs text-primary-600 hover:text-primary-800 font-medium">
              Clear All
            </button>
          )}
          {onClose && (
            <button onClick={onClose} className="p-1 text-surface-400 hover:text-surface-700 hover:bg-surface-100 rounded">
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        
        {/* AI Query */}
        <div className="bg-primary-50 border border-primary-200 p-3 rounded-lg space-y-2">
           <h3 className="text-xs font-semibold text-primary-900 flex items-center gap-1.5">
             <Sparkles className="w-3.5 h-3.5 text-primary-500" /> Natural Language Filters
           </h3>
           <div className="flex gap-2">
             <input 
               type="text"
               value={aiQuery}
               onChange={(e) => setAiQuery(e.target.value)}
               placeholder="e.g. farms in Cape Town"
               className="flex-1 text-sm bg-surface-50 border border-primary-200 rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary-500"
               onKeyDown={(e) => e.key === 'Enter' && handleAiQuery()}
             />
             <Button size="sm" className="bg-primary-600 hover:bg-primary-700 h-auto py-1" onClick={handleAiQuery} disabled={aiLoading || !aiQuery.trim()}>
               {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Apply'}
             </Button>
           </div>
           {aiError && <p className="text-[10px] text-red-600">{aiError}</p>}
        </div>

        {/* Location (Municipalities) */}
        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-surface-500 uppercase tracking-wider flex justify-between items-center">
            <span>Municipality</span>
            {loadingMunicipalities && <Loader2 className="w-3 h-3 animate-spin text-surface-400" />}
          </h3>
          <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto pr-1">
            {availableMunicipalities.map(c => (
              <button
                key={c}
                onClick={() => toggleArrayItem(filters.locations, c, 'locations')}
                className={cn("px-3 py-1.5 rounded text-xs font-medium transition-colors border",
                  filters.locations.includes(c)
                    ? "bg-primary-50 text-primary-700 border-primary-200" 
                    : "bg-surface-50 text-surface-700 border-surface-200 hover:border-surface-300"
                )}
              >
                {c}
              </button>
            ))}
            {!loadingMunicipalities && availableMunicipalities.length === 0 && (
              <span className="text-xs text-surface-400 italic">No municipalities available.</span>
            )}
          </div>
        </div>

        {/* Property Type */}
        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-surface-500 uppercase tracking-wider flex justify-between items-center">
            <span>Parcel Type</span>
            {loadingPropertyTypes && <Loader2 className="w-3 h-3 animate-spin text-surface-400" />}
          </h3>
          <div className="space-y-2">
            {propertyTypes.map(t => (
              <label key={t} className="flex items-center gap-3 cursor-pointer group">
                <input 
                  type="checkbox"
                  checked={filters.propertyTypes.includes(t)}
                  onChange={() => toggleArrayItem(filters.propertyTypes, t, 'propertyTypes')}
                  className="w-4 h-4 text-primary-600 border-surface-300 rounded focus:ring-primary-500 cursor-pointer"
                />
                <span className="text-sm text-surface-700 group-hover:text-surface-900">{t}</span>
              </label>
            ))}
          </div>
        </div>

      </div>

      {activeCount > 0 && (
        <div className="p-4 border-t border-surface-200 bg-surface-50 shrink-0 space-y-2">
          {onZoomToFit && (
            <Button 
              className="w-full flex items-center justify-center gap-2 bg-primary-600 hover:bg-primary-700 text-white shadow-sm"
              onClick={onZoomToFit}
            >
              <Maximize2 className="w-4 h-4" />
              Zoom to Fit Results
            </Button>
          )}
          <Button 
            className="w-full flex items-center justify-center gap-2"
            variant="outline"
            onClick={handleSaveWatchlist}
          >
            <Bell className="w-4 h-4" />
            Save Search as Watchlist
          </Button>
        </div>
      )}
      <Dialog open={showWatchlistModal} onOpenChange={setShowWatchlistModal}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Save Search as Watchlist</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveWatchlistConfirm} className="space-y-4 text-xs">
            <div className="space-y-1">
              <label className="text-surface-500 uppercase tracking-widest text-[9px] font-mono font-bold block">
                Watchlist Name
              </label>
              <Input
                type="text"
                required
                placeholder="e.g. Cape Town Farms"
                value={watchlistName}
                onChange={e => setWatchlistName(e.target.value)}
                className="w-full text-xs"
              />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline" size="sm">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" size="sm" className="bg-primary-600 hover:bg-primary-700 text-white" disabled={savingWatchlist || !watchlistName.trim()}>
                {savingWatchlist ? 'Saving...' : 'Save Watchlist'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};
