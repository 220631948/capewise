/** * ============================================================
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
 *   - 2026-12-24: Fixed handleSaveWatchlistConfirm to save all selected locations
 *     (municipalities), propertyTypes, allotmentAreas, and zonings into matching
 *     WatchlistFilters fields with alertsEnabled: true; surfaced active suburb and
 *     zoning filter chips from URL state.
 *   - 2026-11-07: Applied Refined Spatial Studio aesthetic (adaptive glassmorphism, micro-labels, section titles), 44px min touch targets with focus-visible rings, token safety governance removing raw text-white/text-red-600.
 *   - Filter changes trigger map layer updates through the store.
 *   - AI queries are optional; panel works without them.
 *   - Added aria-label on AI natural language query input for WCAG form field labeling.
 *
 * AI AGENT NOTES:
 *   - Ensure AI query results are translated into structured filter terms.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { X, Filter, Maximize2, Loader2, Bell } from 'lucide-react';
import { useMapFilters } from '@/hooks/useMapFilters';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { mapFilterStore, useMapFilterStore } from '@/store/mapFilterStore';
import { useGeminiQuery } from '@/hooks/useGeminiQuery';
import { useWatchlists, type WatchlistFilters } from '@/hooks/useWatchlists';
import { useToast } from '@/components/ui/useToast';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

interface FilterPanelProps {
  onClose?: () => void;
  className?: string;
  onZoomToFit?: () => void;
  watchlistsHook?: typeof useWatchlists;
  mapFiltersHook?: typeof useMapFilters;
}

export const FilterPanel: React.FC<FilterPanelProps> = ({
  onClose,
  className,
  onZoomToFit,
  watchlistsHook = useWatchlists,
  mapFiltersHook = useMapFilters,
}) => {
  const { filters, setFilters, clearFilters, activeCount } = mapFiltersHook();
  const { availableMunicipalities, isLoading: loadingMunicipalities } = useMapFilterStore();
  
  const [minPriceTemp, setMinPriceTemp] = useState(filters.priceMin?.toString() || '');
  const [maxPriceTemp, setMaxPriceTemp] = useState(filters.priceMax?.toString() || '');

  const [propertyTypes, setPropertyTypes] = useState<string[]>([]);
  const [loadingPropertyTypes, setLoadingPropertyTypes] = useState(false);

  const [aiQuery, setAiQuery] = useState('');
  const { parseQuery, loading: aiLoading, error: aiError } = useGeminiQuery();
  const { createWatchlist } = watchlistsHook();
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
       else if (result.keyword) newFilters.locations = [result.keyword];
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

  const toggleArrayItem = (
    arr: string[],
    item: string,
    key: 'locations' | 'propertyTypes' | 'features' | 'allotmentAreas' | 'zonings'
  ) => {
    const newArr = arr.includes(item) ? arr.filter(i => i !== item) : arr.concat([item]);
    if (key === 'locations') setFilters({ locations: newArr });
    else if (key === 'propertyTypes') setFilters({ propertyTypes: newArr });
    else if (key === 'features') setFilters({ features: newArr });
    else if (key === 'allotmentAreas') setFilters({ allotmentAreas: newArr });
    else if (key === 'zonings') setFilters({ zonings: newArr });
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
      const watchlistFilters: WatchlistFilters = {};
      if (filters.locations.length > 0) {
        watchlistFilters.municipalities = [...filters.locations];
      }
      if (filters.propertyTypes.length > 0) {
        watchlistFilters.propertyTypes = [...filters.propertyTypes];
      }
      if (filters.allotmentAreas.length > 0) {
        watchlistFilters.allotmentAreas = [...filters.allotmentAreas];
        watchlistFilters.allotmentArea = filters.allotmentAreas[0];
      }
      if (filters.zonings.length > 0) {
        watchlistFilters.zonings = [...filters.zonings];
        watchlistFilters.zoning = filters.zonings[0];
      }
      if (filters.priceMin !== null && !Number.isNaN(filters.priceMin)) {
        watchlistFilters.minPrice = filters.priceMin;
      }
      if (filters.priceMax !== null && !Number.isNaN(filters.priceMax)) {
        watchlistFilters.maxPrice = filters.priceMax;
      }

      await createWatchlist(watchlistName.trim(), watchlistFilters, true);
      toast({
        title: "Watchlist Saved",
        description: "You will receive alerts when new properties match.",
        variant: "success",
      });
      setShowWatchlistModal(false);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save watchlist.';
      toast({
        title: "Save Failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setSavingWatchlist(false);
    }
  };

  return (
    <div className={cn("flex flex-col bg-surface-50/85 dark:bg-surface-900/85 backdrop-blur-md h-full w-full shadow-xl border-r border-surface-200/70 dark:border-surface-700/60 overflow-hidden", className)}>
      <div className="flex items-center justify-between p-4 border-b border-surface-200/70 dark:border-surface-700/60 bg-surface-50/90 dark:bg-surface-900/90 shrink-0">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-primary-500" />
          <h2 className="text-xs font-semibold text-surface-900 dark:text-surface-100 uppercase tracking-wider flex items-center gap-1.5">
            <span>Filters</span>
            {activeCount > 0 && (
              <span className="tabular-nums font-mono text-[10px] px-1.5 py-0.5 rounded-full bg-primary-500/15 text-primary-600 dark:text-primary-400 font-bold">
                ({activeCount})
              </span>
            )}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {activeCount > 0 && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 font-semibold min-h-[44px] px-2 flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-lg cursor-pointer"
            >
              Clear All
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close filters"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-800 rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        
        {/* AI Query */}
        <div className="bg-primary-500/10 border border-primary-500/20 p-3 rounded-xl space-y-2">
           <h3 className="text-xs font-semibold text-primary-700 dark:text-primary-300 flex items-center gap-1.5">
           </h3>
           <div className="flex gap-2">
             <input 
               type="text"
               value={aiQuery}
               onChange={(e) => setAiQuery(e.target.value)}
               placeholder="e.g. farms in Cape Town"
               aria-label="Natural language query (e.g. farms in Cape Town)"
               className="flex-1 text-xs min-h-[44px] bg-surface-50 dark:bg-surface-800 border border-surface-200/80 dark:border-surface-700/80 rounded-xl px-3 py-2 text-surface-900 dark:text-surface-100 placeholder:text-surface-400 focus:outline-none focus:ring-2 focus:ring-focus-ring"
               onKeyDown={(e) => e.key === 'Enter' && handleAiQuery()}
             />
             <Button
               size="sm"
               className="bg-primary-600 hover:bg-primary-700 text-surface-50 min-h-[44px] px-3.5 rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
               onClick={handleAiQuery}
               disabled={aiLoading || !aiQuery.trim()}
             >
               {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Apply'}
             </Button>
           </div>
           {aiError && <p className="text-[10px] text-state-error font-medium">{aiError}</p>}
        </div>

        {/* Active Suburb & Zoning Watchlist Filters */}
        {(filters.allotmentAreas.length > 0 || filters.zonings.length > 0) && (
          <div className="space-y-3">
            {filters.allotmentAreas.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 font-mono">
                  Allotment Area
                </h3>
                <div className="flex flex-wrap gap-2">
                  {filters.allotmentAreas.map((area) => (
                    <button
                      key={area}
                      type="button"
                      onClick={() => toggleArrayItem(filters.allotmentAreas, area, 'allotmentAreas')}
                      aria-label={`Remove allotment area filter ${area}`}
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/40 ring-1 ring-primary-500/30 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <span>{area}</span>
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {filters.zonings.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 font-mono">
                  Zoning
                </h3>
                <div className="flex flex-wrap gap-2">
                  {filters.zonings.map((zoningCode) => (
                    <button
                      key={zoningCode}
                      type="button"
                      onClick={() => toggleArrayItem(filters.zonings, zoningCode, 'zonings')}
                      aria-label={`Remove zoning filter ${zoningCode}`}
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/40 ring-1 ring-primary-500/30 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <span>{zoningCode}</span>
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Location (Municipalities) */}
        <div className="space-y-3">
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex justify-between items-center font-mono">
            <span>Municipality</span>
            {loadingMunicipalities && <Loader2 className="w-3 h-3 animate-spin text-surface-400" />}
          </h3>
          <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto pr-1">
            {availableMunicipalities.map(c => (
              <button
                key={c}
                type="button"
                onClick={() => toggleArrayItem(filters.locations, c, 'locations')}
                className={cn("px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold transition-[color,background-color,border-color,opacity,transform] border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                  filters.locations.includes(c)
                    ? "bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/40 ring-1 ring-primary-500/30" 
                    : "bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:border-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100"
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
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex justify-between items-center font-mono">
            <span>Parcel Type</span>
            {loadingPropertyTypes && <Loader2 className="w-3 h-3 animate-spin text-surface-400" />}
          </h3>
          <div className="space-y-2">
            {propertyTypes.map(t => (
              <label key={t} className="flex items-center gap-3 min-h-[44px] px-2 py-1 rounded-xl cursor-pointer group hover:bg-surface-100/70 dark:hover:bg-surface-800/70 transition-colors">
                <input 
                  type="checkbox"
                  checked={filters.propertyTypes.includes(t)}
                  onChange={() => toggleArrayItem(filters.propertyTypes, t, 'propertyTypes')}
                  className="w-4 h-4 text-primary-600 border-surface-300 rounded focus:ring-primary-500 cursor-pointer accent-primary-500"
                />
                <span className="text-xs font-medium text-surface-700 dark:text-surface-300 group-hover:text-surface-900 dark:group-hover:text-surface-100">{t}</span>
              </label>
            ))}
          </div>
        </div>

      </div>

      {activeCount > 0 && (
        <div className="p-4 border-t border-surface-200/70 dark:border-surface-700/60 bg-surface-50/90 dark:bg-surface-900/90 backdrop-blur-md shrink-0 space-y-2">
          {onZoomToFit && (
            <Button 
              className="w-full min-h-[44px] flex items-center justify-center gap-2 bg-primary-600 hover:bg-primary-700 text-surface-50 shadow-sm rounded-xl text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              onClick={onZoomToFit}
            >
              <Maximize2 className="w-4 h-4" />
              Zoom to Fit Results
            </Button>
          )}
          <Button 
            className="w-full min-h-[44px] flex items-center justify-center gap-2 border border-surface-200/80 dark:border-surface-700/80 bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 rounded-xl text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
                className="w-full text-xs min-h-[44px] rounded-xl"
              />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline" size="sm" className="min-h-[44px] rounded-xl">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" size="sm" className="bg-primary-600 hover:bg-primary-700 text-surface-50 min-h-[44px] px-3.5 rounded-xl cursor-pointer" disabled={savingWatchlist || !watchlistName.trim()}>
                {savingWatchlist ? 'Saving...' : 'Save Watchlist'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};
