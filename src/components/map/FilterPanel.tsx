/**
 * ============================================================
 * FILE: src/components/map/FilterPanel.tsx
 * PURPOSE:
 *   Primary map filter drawer for filtering rendered parcels in real time by
 *   municipality, zoning category, parcel type, site area bounds (m²), optional
 *   valuation bounds (ZAR), and natural-language AI queries.
 *
 * RESPONSIBILITIES:
 *   - Provide unified municipality, zoning category, parcel type, site area,
 *     and optional valuation controls wired to URL-backed mapFilterStore
 *   - Surface inline indicators when a selected filter criterion (such as
 *     valuation bounds) is unavailable on currently loaded map layers
 *   - Wire natural-language AI filter queries (useGeminiQuery) into the same
 *     structured filter fields
 *   - Trigger dynamic Zoom to Fit Results and Save Search as Watchlist
 *
 * ARCHITECTURE ROLE:
 *   Primary filter control layer between analyst intent, URL search state,
 *   mapFilterStore, and the live MapLibre filter engine.
 *
 * KEY ELEMENTS:
 *   - FilterPanel component
 *   - useMapFilters / useMapFilterStore / ZONING_OPTIONS / PARCEL_TYPE_OPTIONS
 *   - useGeminiQuery (AI natural-language filtering)
 *   - useWatchlists (saved search alerts)
 *
 * DEPENDENCIES:
 *   - React
 *   - UI primitives (Button, Dialog, Input, useToast)
 *   - useMapFilters, mapFilterStore, useGeminiQuery, useWatchlists
 *
 * DATA FLOW:
 *   Input:
 *     User filter selections / AI natural-language query / URL params.
 *   Output:
 *     Unified filter mutations in mapFilterStore + URL search params that
 *     immediately drive live MapLibre layer filters and Zoom to Fit Results.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Defaulted watchlistsHook and mapFiltersHook props, merged
 *     filters.zoning with filters.zonings, and persisted areaMin/areaMax on
 *     watchlist save.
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
 *   - Ensure AI query results normalize municipality names and zoning labels
 *     so structured controls highlight immediately on first submit.
 *   - Zero-PII: never accept or persist owner personal data in filter fields.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import {
  X,
  Filter,
  Maximize2,
  Loader2,
  Bell,
  Sparkles,
  Building2,
  Ruler,
  CircleDollarSign,
} from 'lucide-react';
import { useMapFilters } from '@/hooks/useMapFilters';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import {
  mapFilterStore,
  useMapFilterStore,
  ZONING_OPTIONS,
  PARCEL_TYPE_OPTIONS,
} from '@/store/mapFilterStore';
import { useGeminiQuery } from '@/hooks/useGeminiQuery';
import { useWatchlists, type WatchlistFilters } from '@/hooks/useWatchlists';
import { useToast } from '@/components/ui/useToast';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

interface FilterPanelProps {
  onClose?: () => void;
  className?: string;
  onZoomToFit?: () => void;
  watchlistsHook?: typeof useWatchlists;
  mapFiltersHook?: typeof useMapFilters;
}

  
function normalizeMunicipalitySelection(
  raw: string,
  availableMunicipalities: string[],
): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'cape town' || lower === 'coct' || lower === 'city of cape town') {
    return 'City of Cape Town';
  }
  const exact = availableMunicipalities.find((m) => m.toLowerCase() === lower);
  if (exact) return exact;
  const partial = availableMunicipalities.find((m) => m.toLowerCase().includes(lower));
  return partial ?? trimmed;
}

function normalizeZoningSelections(rawZones: string[]): string[] {
  const out = new Set<string>();
  for (const raw of rawZones) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    const matchedChip = ZONING_OPTIONS.find((opt) => opt.toLowerCase() === lower);
    if (matchedChip) {
      out.add(matchedChip);
      continue;
    }
    if (/^(gb\d*|mu\d*|commercial|business)/i.test(lower)) out.add('Commercial');
    else if (/^(gi\d*|ri\d*|industrial)/i.test(lower)) out.add('Industrial');
    else if (/^(sr\d*|gr\d*|residential)/i.test(lower)) out.add('Residential');
    else if (/^(ag|ru|agricultur)/i.test(lower)) out.add('Agricultural');
    else if (/^(os\d*|open\s*space)/i.test(lower)) out.add('Open Space');
    else if (/^(tr\d*|transport)/i.test(lower)) out.add('Transport');
    else if (/^(lb\d*|local\s*business)/i.test(lower)) out.add('Local Business');
    else if (/^(co\d*|community)/i.test(lower)) out.add('Community Use');
    else out.add(trimmed);
  }
  return Array.from(out);
}

function parseNumericInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function formatZarCompact(value: number): string {
  if (value >= 1_000_000) {
    const millions = value / 1_000_000;
    return `R ${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (value >= 1_000) {
    return `R ${Math.round(value / 1_000)}k`;
  }
  return `R ${value.toLocaleString()}`;
}

const MAX_AREA_SLIDER_M2 = 1_000_000;
const MAX_VALUATION_SLIDER_ZAR = 100_000_000;

export const FilterPanel: React.FC<FilterPanelProps> = ({
  onClose,
  className,
  onZoomToFit,
  watchlistsHook = useWatchlists,
  mapFiltersHook = useMapFilters,
}) => {
  const { filters, setFilters, clearFilters, activeCount } = mapFiltersHook();

  const {
    availableMunicipalities,
    isLoading: loadingMunicipalities,
    unavailableCriteria,
  } = useMapFilterStore();

  const [aiQuery, setAiQuery] = useState('');
  const { parseQuery, loading: aiLoading, error: aiError } = useGeminiQuery();
  const { createWatchlist } = watchlistsHook();
  const { toast } = useToast();
  const [showWatchlistModal, setShowWatchlistModal] = useState(false);
  const [watchlistName, setWatchlistName] = useState('');
  const [savingWatchlist, setSavingWatchlist] = useState(false);

  useEffect(() => {
    mapFilterStore.fetchMunicipalities();
  }, []);

  const handleAiQuery = async () => {
    if (!aiQuery.trim()) return;
    const result = await parseQuery(aiQuery);
    if (!result) return;

    const nextFilters: Partial<typeof filters> = {};
    if (result.municipality) {
      nextFilters.locations = [
        normalizeMunicipalitySelection(result.municipality, availableMunicipalities),
      ];
    }
    if (result.zoning && result.zoning.length > 0) {
      nextFilters.zoning = normalizeZoningSelections(result.zoning);
    }
    if (result.keyword) {
      const kwLower = result.keyword.toLowerCase();
      const inferredParcelTypes: string[] = [];
      if (/\bfarms?\b/.test(kwLower)) inferredParcelTypes.push('Farm');
      if (/\berf\b|\berven\b/.test(kwLower)) inferredParcelTypes.push('Erf');
      if (/\bpublic\s+place\b/.test(kwLower)) inferredParcelTypes.push('Public Place');
      if (/\bagricultur/.test(kwLower)) inferredParcelTypes.push('Agricultural');
      if (inferredParcelTypes.length > 0) {
        nextFilters.propertyTypes = inferredParcelTypes;
      }
      if (!nextFilters.locations) {
        const matchedMuni = availableMunicipalities.find((m) =>
          kwLower.includes(m.toLowerCase()),
        );
        if (matchedMuni) {
          nextFilters.locations = [matchedMuni];
        } else if (/\bcape\s+town\b/.test(kwLower)) {
          nextFilters.locations = ['City of Cape Town'];
        }
      }
    }
    if (result.propertyExtentsMin !== undefined) {
      nextFilters.areaMin = result.propertyExtentsMin;
    }
    if (result.propertyExtentsMax !== undefined) {
      nextFilters.areaMax = result.propertyExtentsMax;
    }
    if (result.priceMin !== undefined) {
      nextFilters.priceMin = result.priceMin;
    }
    if (result.priceMax !== undefined) {
      nextFilters.priceMax = result.priceMax;
    }

    setFilters(nextFilters);
    setAiQuery('');
  };

  const toggleArrayItem = (
    arr: string[],
    item: string,
    key: 'locations' | 'propertyTypes' | 'features' | 'allotmentAreas' | 'zonings' | 'zoning'
  ) => {
    const isRemoving = arr.includes(item);
    const newArr = isRemoving ? arr.filter(i => i !== item) : arr.concat([item]);
    if (key === 'locations') setFilters({ locations: newArr });
    else if (key === 'zoning') {
      setFilters(
        isRemoving
          ? { zoning: newArr, zonings: filters.zonings.filter((z) => z !== item) }
          : { zoning: newArr },
      );
    }
    else if (key === 'propertyTypes') setFilters({ propertyTypes: newArr });
    else if (key === 'features') setFilters({ features: newArr });
    else if (key === 'allotmentAreas') setFilters({ allotmentAreas: newArr });
    else if (key === 'zonings') {
      setFilters(
        isRemoving
          ? { zonings: newArr, zoning: filters.zoning.filter((z) => z !== item) }
          : { zonings: newArr },
      );
    }
  };

  const handleSaveWatchlist = () => {
    setWatchlistName('');
    setShowWatchlistModal(true);
  };

  const handleSaveWatchlistConfirm = async (e: React.SubmitEvent<HTMLFormElement>) => {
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
      const mergedZonings = Array.from(
        new Set(
          [...filters.zonings, ...filters.zoning]
            .map((z) => z.trim())
            .filter(Boolean),
        ),
      );
      if (mergedZonings.length > 0) {
        watchlistFilters.zonings = mergedZonings;
        watchlistFilters.zoning = mergedZonings[0];
      }
      if (filters.areaMin !== null && Number.isFinite(filters.areaMin) && filters.areaMin >= 0) {
        watchlistFilters.areaMin = filters.areaMin;
      }
      if (filters.areaMax !== null && Number.isFinite(filters.areaMax) && filters.areaMax >= 0) {
        watchlistFilters.areaMax = filters.areaMax;
      }
      if (filters.priceMin !== null && Number.isFinite(filters.priceMin) && filters.priceMin >= 0) {
        watchlistFilters.minPrice = filters.priceMin;
      }
      if (filters.priceMax !== null && Number.isFinite(filters.priceMax) && filters.priceMax >= 0) {
        watchlistFilters.maxPrice = filters.priceMax;
      }

      await createWatchlist(watchlistName.trim(), watchlistFilters, true);
      toast({
        title: 'Watchlist Saved',
        description: 'You will receive alerts when new properties match.',
        variant: 'success',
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

  const areaSliderValue = filters.areaMax ?? MAX_AREA_SLIDER_M2;
  const valuationSliderValue = filters.priceMax ?? MAX_VALUATION_SLIDER_ZAR;

  return (
    <div
      className={cn(
        'flex flex-col bg-surface-50/85 dark:bg-surface-900/85 backdrop-blur-md h-full w-full shadow-xl border-r border-surface-200/70 dark:border-surface-700/60 overflow-hidden',
        className,
      )}
    >
      <div className="flex items-center justify-between p-4 border-b border-surface-200/70 dark:border-surface-700/60 bg-surface-50/90 dark:bg-surface-900/90 shrink-0">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-primary-500" aria-hidden="true" />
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
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        {/* AI Natural-Language Filter */}
        <div className="bg-primary-500/10 border border-primary-500/20 p-3 rounded-xl space-y-2">
          <h3 className="text-xs font-semibold text-primary-700 dark:text-primary-300 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Natural Language Filter</span>
          </h3>
          <div className="flex gap-2 min-w-0">
            <input
              type="text"
              value={aiQuery}
              onChange={(e) => setAiQuery(e.target.value)}
              placeholder="e.g. commercial in Cape Town"
              aria-label="Natural language filter query"
              className="flex-1 min-w-0 text-xs min-h-[44px] bg-surface-50 dark:bg-surface-800 border border-surface-200/80 dark:border-surface-700/80 rounded-xl px-2.5 py-2 text-surface-900 dark:text-surface-100 placeholder:text-surface-400 focus:outline-none focus:ring-2 focus:ring-focus-ring"
              onKeyDown={(e) => e.key === 'Enter' && handleAiQuery()}
            />
            <Button
              size="sm"
              className="shrink-0 bg-primary-600 hover:bg-primary-700 text-surface-50 min-h-[44px] px-3 rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
            {loadingMunicipalities && (
              <Loader2 className="w-3 h-3 animate-spin text-surface-400" />
            )}
          </h3>
          <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto pr-1">
            {availableMunicipalities.map((c) => {
              const selected = filters.locations.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleArrayItem(filters.locations, c, 'locations')}
                  className={cn(
                    'px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold transition-[color,background-color,border-color,opacity,transform] border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    selected
                      ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/40 ring-1 ring-primary-500/30'
                      : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:border-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100',
                  )}
                >
                  {c}
                </button>
              );
            })}
            {!loadingMunicipalities && availableMunicipalities.length === 0 && (
              <span className="text-xs text-surface-400 italic">
                No municipalities available.
              </span>
            )}
          </div>
        </div>

        {/* Zoning Categories */}
        <div className="space-y-3">
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1.5 font-mono">
            <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Zoning Categories</span>
          </h3>
          <div className="flex flex-wrap gap-2">
            {ZONING_OPTIONS.map((zone) => {
              const selected = filters.zoning.includes(zone);
              return (
                <button
                  key={zone}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleArrayItem(filters.zoning, zone, 'zoning')}
                  className={cn(
                    'px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold transition-[color,background-color,border-color,opacity,transform] border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    selected
                      ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/40 ring-1 ring-primary-500/30'
                      : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:border-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100',
                  )}
                >
                  {zone}
                </button>
              );
            })}
          </div>
        </div>

        {/* Parcel Type */}
        <div className="space-y-3">
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex justify-between items-center font-mono">
            <span>Parcel Type</span>
          </h3>
          <div className="space-y-2">
            {PARCEL_TYPE_OPTIONS.map((t) => (
              <label
                key={t}
                className="flex items-center gap-3 min-h-[44px] px-2 py-1 rounded-xl cursor-pointer group hover:bg-surface-100/70 dark:hover:bg-surface-800/70 transition-colors"
              >
                <input
                  type="checkbox"
                  checked={filters.propertyTypes.includes(t)}
                  onChange={() =>
                    toggleArrayItem(filters.propertyTypes, t, 'propertyTypes')
                  }
                  className="w-4 h-4 text-primary-600 border-surface-300 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer accent-primary-500"
                />
                <span className="text-xs font-medium text-surface-700 dark:text-surface-300 group-hover:text-surface-900 dark:group-hover:text-surface-100">
                  {t}
                </span>
              </label>
            ))}
          </div>
        </div>

        {/* Site Area (m²) */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1.5 font-mono">
              <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Site Area (m²)</span>
            </h3>
            <span className="text-[11px] font-mono tabular-nums text-surface-600 dark:text-surface-300">
              {filters.areaMax !== null
                ? `≤ ${filters.areaMax.toLocaleString()} m²`
                : 'Any size'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label
                htmlFor="filter-area-min"
                className="text-[10px] font-mono uppercase tracking-wider text-surface-500 block"
              >
                Min m²
              </label>
              <input
                id="filter-area-min"
                type="number"
                min={0}
                step={100}
                placeholder="0"
                value={filters.areaMin ?? ''}
                onChange={(e) =>
                  setFilters({ areaMin: parseNumericInput(e.target.value) })
                }
                className="w-full min-h-[44px] rounded-xl border border-surface-200/80 dark:border-surface-700/80 bg-surface-50 dark:bg-surface-800 px-3 py-2 text-xs text-surface-900 dark:text-surface-100 placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="filter-area-max"
                className="text-[10px] font-mono uppercase tracking-wider text-surface-500 block"
              >
                Max m²
              </label>
              <input
                id="filter-area-max"
                type="number"
                min={0}
                step={500}
                placeholder="100000"
                value={filters.areaMax ?? ''}
                onChange={(e) =>
                  setFilters({ areaMax: parseNumericInput(e.target.value) })
                }
                className="w-full min-h-[44px] rounded-xl border border-surface-200/80 dark:border-surface-700/80 bg-surface-50 dark:bg-surface-800 px-3 py-2 text-xs text-surface-900 dark:text-surface-100 placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>
          <div className="min-h-[44px] flex items-center">
            <input
              type="range"
              aria-label="Maximum site area in square meters"
              min={500}
              max={MAX_AREA_SLIDER_M2}
              step={500}
              value={Math.min(areaSliderValue, MAX_AREA_SLIDER_M2)}
              onChange={(e) => {
                const next = parseInt(e.target.value, 10);
                setFilters({
                  areaMax: next >= MAX_AREA_SLIDER_M2 ? null : next,
                });
              }}
              className="w-full h-2 bg-surface-200 dark:bg-surface-700 rounded-lg appearance-none cursor-pointer accent-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
        </div>

        {/* Optional Valuation Bounds (ZAR) */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1.5 font-mono">
              <CircleDollarSign className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Valuation (ZAR, Optional)</span>
            </h3>
            <span className="text-[11px] font-mono tabular-nums text-surface-600 dark:text-surface-300">
              {filters.priceMax !== null
                ? `≤ ${formatZarCompact(filters.priceMax)}`
                : 'Any value'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label
                htmlFor="filter-valuation-min"
                className="text-[10px] font-mono uppercase tracking-wider text-surface-500 block"
              >
                Min ZAR
              </label>
              <input
                id="filter-valuation-min"
                type="number"
                min={0}
                step={250000}
                placeholder="0"
                value={filters.priceMin ?? ''}
                onChange={(e) =>
                  setFilters({ priceMin: parseNumericInput(e.target.value) })
                }
                className="w-full min-h-[44px] rounded-xl border border-surface-200/80 dark:border-surface-700/80 bg-surface-50 dark:bg-surface-800 px-3 py-2 text-xs text-surface-900 dark:text-surface-100 placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="filter-valuation-max"
                className="text-[10px] font-mono uppercase tracking-wider text-surface-500 block"
              >
                Max ZAR
              </label>
              <input
                id="filter-valuation-max"
                type="number"
                min={0}
                step={500000}
                placeholder="50000000"
                value={filters.priceMax ?? ''}
                onChange={(e) =>
                  setFilters({ priceMax: parseNumericInput(e.target.value) })
                }
                className="w-full min-h-[44px] rounded-xl border border-surface-200/80 dark:border-surface-700/80 bg-surface-50 dark:bg-surface-800 px-3 py-2 text-xs text-surface-900 dark:text-surface-100 placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>
          <div className="min-h-[44px] flex items-center">
            <input
              type="range"
              aria-label="Maximum valuation in South African Rand"
              min={500000}
              max={MAX_VALUATION_SLIDER_ZAR}
              step={500000}
              value={Math.min(valuationSliderValue, MAX_VALUATION_SLIDER_ZAR)}
              onChange={(e) => {
                const next = parseInt(e.target.value, 10);
                setFilters({
                  priceMax: next >= MAX_VALUATION_SLIDER_ZAR ? null : next,
                });
              }}
              className="w-full h-2 bg-surface-200 dark:bg-surface-700 rounded-lg appearance-none cursor-pointer accent-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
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
              <Maximize2 className="w-4 h-4" aria-hidden="true" />
              Zoom to Fit Results
            </Button>
          )}
          <Button
            className="w-full min-h-[44px] flex items-center justify-center gap-2 border border-surface-200/80 dark:border-surface-700/80 bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 rounded-xl text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            variant="outline"
            onClick={handleSaveWatchlist}
          >
            <Bell className="w-4 h-4" aria-hidden="true" />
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
                placeholder="e.g. Cape Town Commercial"
                value={watchlistName}
                onChange={(e) => setWatchlistName(e.target.value)}
                className="w-full text-xs min-h-[44px] rounded-xl"
              />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-[44px] rounded-xl"
                >
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="submit"
                size="sm"
                className="bg-primary-600 hover:bg-primary-700 text-surface-50 min-h-[44px] px-3.5 rounded-xl cursor-pointer"
                disabled={savingWatchlist || !watchlistName.trim()}
              >
                {savingWatchlist ? 'Saving...' : 'Save Watchlist'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

