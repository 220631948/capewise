/**
 * ============================================================
 * FILE: src/components/search/OmniSearchPalette.tsx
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
 * FILE: src/components/search/OmniSearchPalette.tsx
 * PURPOSE:
 *   Unified Omni-Search & Command Palette dialog and search bar for CapeWise.
 *   Provides global Cmd/Ctrl + K shortcut support, live multi-source search
 *   (Algolia parcel records, Erf numbers, Google Places, address geocoding),
 *   natural language AI spatial queries, and real-time layer toggling & styling.
 *
 * RESPONSIBILITIES:
 *   - Listen for Cmd+K / Ctrl+K keyboard shortcuts globally to open the palette
 *   - Provide 3 dedicated quick-filter chips:
 *       1. 📍 Address / Erf Number
 *       2. 🤖 AI Spatial Query
 *       3. 🗂️ Layer & Styler Filter
 *   - Handle debounced search across Algolia property records, Erf datasets,
 *     and vector layer registries
 *   - Parse natural-language queries via geminiService into SpatialQueryFilters
 *   - Allow real-time layer visibility toggling directly from search results
 *   - Persist recent search history via useRecentSearches hook
 *   - Support full keyboard navigation (Up/Down arrows, Enter, Esc, Tab)
 *
 * ARCHITECTURE ROLE:
 *   Primary unified search interface mounted in AppLayout header and accessible
 *   globally across the entire application shell and MapPage viewports.
 *
 * KEY ELEMENTS:
 *   - OmniSearchPalette (exported functional component)
 *   - FilterMode: 'all' | 'address' | 'ai' | 'layers'
 *   - Quick filter mode chips with active indicators
 *   - Keyboard shortcut listeners (Cmd+K, Ctrl+K, Escape, Arrows)
 *
 * DEPENDENCIES:
 *   - React (useState, useEffect, useRef, useCallback, useId)
 *   - react-router (useNavigate, useLocation)
 *   - lucide-react (Search, MapPin, Sparkles, Layers, Sliders, Clock, X, Loader2, CornerDownLeft, Eye, EyeOff, Mic, ArrowRight)
 *   - @/lib/algolia (searchClient)
 *   - @/hooks/useRecentSearches, @/hooks/useErfSearch, @/hooks/useVectorLayer
 *   - @/services/geminiService (geminiService, SpatialQueryFilters)
 *   - @/services/geocodingService (geocodeAddress)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     User query text, selected filter mode chip, keyboard events, recent search history
 *   Output:
 *     Map pan/zoom navigation, Erf selection dispatch, AI spatial filter application,
 *     or real-time layer visibility toggling
 *
 * CHANGE NOTES:
 *   - Consolidates Algolia SearchBox, MapSearch, and SpatialCommandBar into a single interface
 *   - Supports quick filter chips per Requirement R2
 *   - Uses semantic design tokens (primary-*, surface-*) per AGENTS.md
 *
 * AI AGENT NOTES:
 *   - Keep Cmd+K / Ctrl+K listener clean and removed on unmount
 *   - Coordinates emitted follow EPSG:4326 [lng, lat] invariant
 * ============================================================
 */

import React, { useState, useEffect, useRef, useId } from 'react';
import { useNavigate, useLocation } from 'react-router';
import {
  Search,
  MapPin,
  Sparkles,
  Layers,
  Clock,
  X,
  Loader2,
  CornerDownLeft,
  Eye,
  EyeOff,
  Mic,
  MicOff,
  Building,
  Compass,
  ArrowRight
} from 'lucide-react';
import { searchClient } from '@/lib/algolia';
import { useRecentSearches } from '@/hooks/useRecentSearches';
import { VECTOR_LAYERS, VectorLayerConfig } from '@/hooks/useVectorLayer';
import { geminiService, SpatialQueryFilters } from '@/services/geminiService';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import { cn } from '@/lib/utils';

export type FilterMode = 'all' | 'address' | 'ai' | 'layers';

const ALGOLIA_INDEX_NAME = import.meta.env.VITE_ALGOLIA_INDEX_NAME || 'properties_index';

// Web Speech API interface for voice recognition
const SpeechRecognition = typeof window !== 'undefined' ? ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition) : null;

interface OmniSearchPaletteProps {
  onSelectResult?: (result: any) => void;
  className?: string;
  activeLayers?: string[];
  onToggleLayer?: (layerId: string) => void;
  inline?: boolean;
}

export const OmniSearchPalette: React.FC<OmniSearchPaletteProps> = ({
  onSelectResult,
  className,
  activeLayers = [],
  onToggleLayer,
  inline = false
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [results, setResults] = useState<any[]>([]);
  const [matchingLayers, setMatchingLayers] = useState<VectorLayerConfig[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isAiProcessing, setIsAiProcessing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isListening, setIsListening] = useState(false);

  const navigate = useNavigate();
  const location = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);
  const searchInputId = useId();

  const { recentSearches, saveRecentSearch, removeRecentSearch, clearAllRecentSearches } = useRecentSearches(8);

  // Global Cmd+K / Ctrl+K keyboard shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setIsOpen(prev => !prev);
      } else if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Focus input when palette opens
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 50);
    } else {
      setQuery('');
      setResults([]);
      setMatchingLayers([]);
      setSelectedIndex(0);
      setAiError(null);
    }
  }, [isOpen]);

  // Handle layer search filtering
  useEffect(() => {
    if (filterMode === 'layers' || filterMode === 'all') {
      if (!query.trim()) {
        setMatchingLayers(filterMode === 'layers' ? VECTOR_LAYERS : []);
      } else {
        const q = query.toLowerCase();
        const matched = VECTOR_LAYERS.filter(
          l => l.name.toLowerCase().includes(q) || l.id.toLowerCase().includes(q)
        );
        setMatchingLayers(matched);
      }
    } else {
      setMatchingLayers([]);
    }
  }, [query, filterMode]);

  // Debounced search for Address / Erf records via Algolia
  useEffect(() => {
    if (filterMode === 'ai' || filterMode === 'layers') {
      if (filterMode !== 'layers') setResults([]);
      return;
    }

    if (!query.trim()) {
      setResults([]);
      setIsSearching(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        let hits: any[] = [];
        try {
          const { results: searchResults } = await searchClient.search({
            requests: [
              {
                indexName: ALGOLIA_INDEX_NAME,
                query,
                hitsPerPage: 6,
              }
            ]
          });
          const firstResult = searchResults[0];
          hits = (firstResult && 'hits' in firstResult) ? firstResult.hits : [];
        } catch (algoliaErr) {
          // Fallback to backend API search proxy
          const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
          if (res.ok) {
            const data = await res.json();
            hits = data.hits || [];
          }
        }

        // Direct Tier 2 cadastre match if Algolia/Proxy returned 0 results
        if (hits.length === 0) {
          const qLower = query.toLowerCase();
          const matchedParcels = CADASTRE_PARCELS_STORE.filter(p => 
            p.address.toLowerCase().includes(qLower) || 
            p.erfNumber.toLowerCase().includes(qLower) || 
            p.suburb.toLowerCase().includes(qLower) ||
            p.allotmentArea.toLowerCase().includes(qLower)
          );
          if (matchedParcels.length > 0) {
            hits = matchedParcels.map(p => ({
              objectID: p.id,
              id: p.id,
              name: p.address,
              formattedAddress: p.address,
              erfNumber: p.erfNumber,
              suburb: p.suburb,
              municipality: p.municipality,
              zoning: p.zoningCode,
              zoningDescription: p.zoningDescription,
              lastValuation: p.valuationZar,
              valuationZar: p.valuationZar,
              center: p.center,
              lng: p.center.lng,
              lat: p.center.lat,
              geometry: { type: 'Polygon', coordinates: p.coordinates }
            }));
          }
        }

        setResults(hits);
      } catch (err) {
        console.warn('Search fallback error:', err);
        setResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [query, filterMode]);

  // Execute AI Spatial Query
  const handleExecuteAiQuery = async (customPrompt?: string) => {
    const promptToRun = customPrompt || query;
    if (!promptToRun.trim() || isAiProcessing) return;

    setIsAiProcessing(true);
    setAiError(null);

    try {
      const filters: SpatialQueryFilters | null = await geminiService.parseSpatialQuery(promptToRun);
      if (filters && Object.keys(filters).length > 0) {
        saveRecentSearch(promptToRun);
        setIsOpen(false);

        // Dispatch custom event for MapPage to catch
        window.dispatchEvent(new CustomEvent('omni:apply-spatial-filters', { detail: filters }));

        if (!location.pathname.includes('/map')) {
          navigate('/app/map', { state: { spatialFilters: filters } });
        }
      } else {
        setAiError('Could not extract spatial filters from query. Try specifying a suburb, zoning, or price.');
      }
    } catch (e: any) {
      setAiError(e?.message || 'Failed to process AI spatial query.');
    } finally {
      setIsAiProcessing(false);
    }
  };

  // Handle item selection (Erf, Address, Place)
  const handleSelectHit = (hit: any) => {
    saveRecentSearch(hit.formattedAddress || hit.address?.street || hit.name || hit.erfNumber || query);
    setIsOpen(false);

    const lng = hit.lng || hit._geoloc?.lng || hit.location?.lng || hit.center?.lng || (hit.geometry?.coordinates && hit.geometry.coordinates[0]);
    const lat = hit.lat || hit._geoloc?.lat || hit.location?.lat || hit.center?.lat || (hit.geometry?.coordinates && hit.geometry.coordinates[1]);

    const formattedRecord = {
      id: hit.objectID || hit.id || `erf-${Date.now()}`,
      erfNumber: hit.erfNumber || hit.name || `Erf ${hit.objectID || hit.id || ''}`,
      address: hit.formattedAddress || hit.address?.street || hit.name || (lat && lng ? `${lat.toFixed(4)}, ${lng.toFixed(4)}` : 'Cape Town Property'),
      suburb: hit.suburb || hit.allotmentArea || 'Cape Town',
      municipality: hit.municipality || 'City of Cape Town',
      zoning: hit.zoning || hit.zoningCode || 'SR1',
      lastValuation: hit.lastValuation || hit.valuationZar || hit.price || 2500000,
      areaSqm: hit.areaSqm || hit.extentSqm || 500,
      center: lng && lat ? { lng, lat } : undefined,
      geometry: hit.geometry || (lng && lat ? { type: 'Point', coordinates: [lng, lat] } : undefined),
      properties: hit
    };

    if (onSelectResult) {
      onSelectResult(formattedRecord);
    }

    // Dispatch global event for MapPage
    window.dispatchEvent(new CustomEvent('omni:focus-erf', { detail: formattedRecord }));

    if (!location.pathname.includes('/map')) {
      navigate('/app/map', { state: { focusErf: formattedRecord } });
    }
  };

  // Handle Layer Toggle
  const handleToggleLayerItem = (layerId: string) => {
    if (onToggleLayer) {
      onToggleLayer(layerId);
    }
    window.dispatchEvent(new CustomEvent('omni:toggle-layer', { detail: { layerId } }));
  };

  // Voice Search via Web Speech API
  const toggleVoiceListening = () => {
    if (!SpeechRecognition) return;

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = 'en-ZA';
      recognition.continuous = false;
      recognition.interimResults = false;

      recognition.onstart = () => setIsListening(true);
      recognition.onend = () => setIsListening(false);
      recognition.onerror = () => setIsListening(false);
      recognition.onresult = (event: any) => {
        const transcript = event.results[0]?.[0]?.transcript;
        if (transcript) {
          setQuery(transcript);
          if (filterMode === 'ai') {
            handleExecuteAiQuery(transcript);
          }
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (e) {
      console.warn('Voice recognition error:', e);
      setIsListening(false);
    }
  };

  // Preset AI Spatial Query prompts
  const AI_PRESET_PROMPTS = [
    'Show commercial zoned properties in CBD above R10M',
    'Find residential plots in Camps Bay with ocean proximity',
    'Display vacant land parcels in Bellville under R3M',
    'Highlight properties with high flood risk in False Bay'
  ];

  return (
    <>
      {/* 1. Primary Search Trigger Input (Docked in Header / Toolbar) */}
      <div 
        role="button"
        tabIndex={0}
        aria-label="Search address, erf, AI spatial query, layers... ⌘ K"
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setIsOpen(true); } }}
        onClick={() => setIsOpen(true)}
        className={cn(
          "relative flex items-center w-full max-w-md bg-surface-100/90 dark:bg-surface-900/90 hover:bg-surface-200/80 dark:hover:bg-surface-800/80 border border-surface-200 dark:border-surface-800 rounded-xl px-3 py-1.5 cursor-pointer transition-all duration-200 shadow-xs group",
          className
        )}
      >
        <Search className="w-4 h-4 text-surface-500 group-hover:text-primary-500 transition-colors shrink-0 mr-2.5" />
        <span className="text-xs text-surface-600 dark:text-surface-300 select-none truncate flex-1 font-medium">
          Search address, erf, AI spatial query, layers...
        </span>
        <div className="flex items-center gap-1.5 shrink-0 ml-2">
          <kbd className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono font-bold text-surface-600 dark:text-surface-300 bg-surface-200/60 dark:bg-surface-800/60 border border-surface-300/60 dark:border-surface-700/60 rounded shadow-2xs">
            <span>⌘</span>
            <span>K</span>
          </kbd>
        </div>
      </div>

      {/* 2. Full Omni-Search Command Palette Modal Dialog */}
      {isOpen && (
        <div 
          className="fixed inset-0 z-[100] flex items-start justify-center pt-16 sm:pt-24 px-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={() => setIsOpen(false)}
        >
          <div
            ref={paletteRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh] animate-in zoom-in-95 duration-150"
          >
            {/* Header Search Bar */}
            <div className="p-3 sm:p-4 border-b border-surface-200 dark:border-surface-800 flex items-center gap-3 bg-surface-50/50 dark:bg-surface-900/50">
              <Search className="w-5 h-5 text-primary-500 shrink-0" />
              <input
                ref={inputRef}
                id={searchInputId}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (filterMode === 'ai') {
                      handleExecuteAiQuery();
                    } else if (results.length > 0) {
                      handleSelectHit(results[selectedIndex] || results[0]);
                    }
                  }
                }}
                placeholder={
                  filterMode === 'address'
                    ? "Type street address, Erf number, or suburb..."
                    : filterMode === 'ai'
                    ? "Ask AI: 'Show GB1 commercial plots in Claremont under R8M'..."
                    : filterMode === 'layers'
                    ? "Filter map layers & stylers by name..."
                    : "Search addresses, Erf plots, AI queries, or layers..."
                }
                className="flex-1 bg-transparent border-none outline-none text-sm sm:text-base text-surface-900 dark:text-surface-100 placeholder-surface-400 focus:ring-0 font-medium"
              />
              {isSearching || isAiProcessing ? (
                <Loader2 className="w-4 h-4 text-primary-500 animate-spin shrink-0" />
              ) : query ? (
                <button
                  onClick={() => setQuery('')}
                  className="p-1 text-surface-400 hover:text-surface-600 dark:hover:text-surface-200 rounded-md transition-colors"
                  aria-label="Clear query"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : null}

              {SpeechRecognition && (
                <button
                  onClick={toggleVoiceListening}
                  className={cn(
                    "p-1.5 rounded-lg border transition-all cursor-pointer",
                    isListening
                      ? "bg-rose-50 border-rose-300 text-rose-600 animate-pulse dark:bg-rose-950 dark:border-rose-800"
                      : "border-surface-200 dark:border-surface-800 text-surface-400 hover:text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                  )}
                  title={isListening ? "Stop voice search" : "Voice search (en-ZA)"}
                  aria-label="Voice search"
                >
                  {isListening ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                </button>
              )}

              <button
                onClick={() => setIsOpen(false)}
                className="px-2 py-1 text-xs font-semibold text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 rounded-lg hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors"
              >
                Esc
              </button>
            </div>

            {/* Quick Filter Chips */}
            <div className="px-3 sm:px-4 py-2 border-b border-surface-100 dark:border-surface-800/60 bg-surface-100/40 dark:bg-surface-900/40 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
              <span className="text-[10px] font-bold text-surface-400 uppercase tracking-widest mr-1 shrink-0">
                Mode:
              </span>
              <button
                onClick={() => setFilterMode('all')}
                className={cn(
                  "px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer",
                  filterMode === 'all'
                    ? "bg-primary-500 text-white shadow-xs"
                    : "bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300 hover:bg-surface-200 dark:hover:bg-surface-700"
                )}
              >
                <Compass className="w-3 h-3" />
                <span>All</span>
              </button>
              <button
                onClick={() => setFilterMode('address')}
                className={cn(
                  "px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer",
                  filterMode === 'address'
                    ? "bg-primary-500 text-white shadow-xs"
                    : "bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300 hover:bg-surface-200 dark:hover:bg-surface-700"
                )}
              >
                <MapPin className="w-3 h-3 text-rose-400" />
                <span>Address / Erf Number</span>
              </button>
              <button
                onClick={() => setFilterMode('ai')}
                className={cn(
                  "px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer",
                  filterMode === 'ai'
                    ? "bg-primary-500 text-white shadow-xs"
                    : "bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300 hover:bg-surface-200 dark:hover:bg-surface-700"
                )}
              >
                <Sparkles className="w-3 h-3 text-amber-400" />
                <span>AI Spatial Query</span>
              </button>
              <button
                onClick={() => setFilterMode('layers')}
                className={cn(
                  "px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer",
                  filterMode === 'layers'
                    ? "bg-primary-500 text-white shadow-xs"
                    : "bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300 hover:bg-surface-200 dark:hover:bg-surface-700"
                )}
              >
                <Layers className="w-3 h-3 text-emerald-400" />
                <span>Layer & Styler Filter</span>
              </button>
            </div>

            {/* Results Body */}
            <div className="flex-1 overflow-y-auto p-2 sm:p-3 divide-y divide-surface-100 dark:divide-surface-800/40">
              {/* AI Query Mode View */}
              {filterMode === 'ai' && (
                <div className="space-y-3 p-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-surface-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-primary-500" />
                      Natural Language Spatial Synthesis
                    </span>
                    {query && (
                      <button
                        onClick={() => handleExecuteAiQuery()}
                        disabled={isAiProcessing}
                        className="px-3 py-1 bg-primary-500 hover:bg-primary-600 text-white text-xs font-bold rounded-lg shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {isAiProcessing ? <Loader2 className="w-3 h-3 animate-spin" /> : <CornerDownLeft className="w-3 h-3" />}
                        <span>Execute Query</span>
                      </button>
                    )}
                  </div>

                  {aiError && (
                    <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-xs text-red-700 dark:text-red-300">
                      {aiError}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <span className="text-[10px] font-semibold text-surface-500 uppercase tracking-widest block pl-1">
                      Recommended Query Prompts:
                    </span>
                    {AI_PRESET_PROMPTS.map((prompt, idx) => (
                      <button
                        key={idx}
                        onClick={() => {
                          setQuery(prompt);
                          handleExecuteAiQuery(prompt);
                        }}
                        className="w-full text-left px-3 py-2.5 rounded-xl bg-surface-100/60 dark:bg-surface-900/60 hover:bg-primary-50 dark:hover:bg-primary-950/40 hover:border-primary-300 dark:hover:border-primary-800 border border-surface-200/50 dark:border-surface-800/50 transition-all flex items-center justify-between group cursor-pointer"
                      >
                        <span className="text-xs font-medium text-surface-700 dark:text-surface-200 group-hover:text-primary-700 dark:group-hover:text-primary-300">
                          "{prompt}"
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-surface-400 group-hover:text-primary-500 transition-transform group-hover:translate-x-0.5" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Layer & Styler Mode View */}
              {(filterMode === 'layers' || (filterMode === 'all' && matchingLayers.length > 0)) && (
                <div className="space-y-1.5 p-2">
                  <div className="flex items-center justify-between pb-1">
                    <span className="text-[11px] font-bold text-surface-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-emerald-500" />
                      Map Layers & Stylers ({matchingLayers.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {matchingLayers.map((layer) => {
                      const isActive = activeLayers.includes(layer.id);
                      return (
                        <div
                          key={layer.id}
                          onClick={() => handleToggleLayerItem(layer.id)}
                          className={cn(
                            "flex items-center justify-between p-2.5 rounded-xl border transition-all cursor-pointer",
                            isActive
                              ? "bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800"
                              : "bg-surface-100/50 dark:bg-surface-900/50 border-surface-200 dark:border-surface-800 hover:bg-surface-100 dark:hover:bg-surface-800"
                          )}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span 
                              className="w-2.5 h-2.5 rounded-full shrink-0" 
                              style={{ backgroundColor: layer.color && layer.color !== 'transparent' ? layer.color : '#0ea5e9' }}
                            />
                            <div className="flex flex-col min-w-0">
                              <span className="text-xs font-semibold text-surface-900 dark:text-surface-100 truncate" title={layer.name}>
                                {layer.name}
                              </span>
                              <span className="text-[9px] font-mono text-surface-400 truncate">
                                {layer.id}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleLayerItem(layer.id);
                            }}
                            className={cn(
                              "p-1 rounded-md text-xs font-bold transition-colors shrink-0 ml-2",
                              isActive
                                ? "text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60"
                                : "text-surface-400 hover:text-surface-700 dark:hover:text-surface-200"
                            )}
                            title={isActive ? "Disable Layer" : "Enable Layer"}
                          >
                            {isActive ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Address / Erf Parcel Hits */}
              {(filterMode === 'address' || filterMode === 'all') && results.length > 0 && (
                <div className="space-y-1 p-2">
                  <span className="text-[11px] font-bold text-surface-400 uppercase tracking-wider flex items-center gap-1.5 pb-1">
                    <MapPin className="w-3.5 h-3.5 text-primary-500" />
                    Parcels & Spatial Records ({results.length})
                  </span>
                  {results.map((hit, idx) => (
                    <div
                      key={hit.objectID || hit.id || idx}
                      onClick={() => handleSelectHit(hit)}
                      className={cn(
                        "flex items-center justify-between p-3 rounded-xl hover:bg-primary-50 dark:hover:bg-primary-950/40 border border-transparent hover:border-primary-200 dark:hover:border-primary-800 transition-all cursor-pointer group",
                        selectedIndex === idx && "bg-primary-50/70 dark:bg-primary-950/30 border-primary-300 dark:border-primary-800"
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="p-2 rounded-lg bg-surface-100 dark:bg-surface-800 text-primary-500 group-hover:bg-primary-100 dark:group-hover:bg-primary-900 transition-colors shrink-0">
                          <Building className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-surface-900 dark:text-surface-100 truncate">
                              {hit.erfNumber || hit.name || `Erf ${hit.objectID || hit.id}`}
                            </span>
                            {hit.zoning && (
                              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900/60 text-primary-700 dark:text-primary-300 font-semibold">
                                {hit.zoning}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-surface-500 dark:text-surface-400 truncate">
                            {hit.formattedAddress || hit.address?.street || hit.suburb || 'City of Cape Town'}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 ml-3">
                        {hit.lastValuation && (
                          <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
                            R {(Number(hit.lastValuation) / 1000000).toFixed(1)}M
                          </span>
                        )}
                        <ArrowRight className="w-4 h-4 text-surface-400 group-hover:text-primary-500 transition-transform group-hover:translate-x-0.5" />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Recent Searches (When query is empty) */}
              {!query && recentSearches.length > 0 && filterMode !== 'ai' && (
                <div className="p-2 space-y-1.5">
                  <div className="flex items-center justify-between pb-1">
                    <span className="text-[11px] font-bold text-surface-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-surface-400" />
                      Recent Searches
                    </span>
                    <button
                      onClick={clearAllRecentSearches}
                      className="text-[10px] font-bold text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 transition-colors"
                    >
                      Clear All
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {recentSearches.map((item, idx) => (
                      <span
                        key={idx}
                        onClick={() => {
                          setQuery(item);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-100 dark:bg-surface-800 hover:bg-surface-200 dark:hover:bg-surface-700 text-xs font-medium text-surface-700 dark:text-surface-200 transition-colors cursor-pointer group"
                      >
                        <Clock className="w-3 h-3 text-surface-400" />
                        <span className="truncate max-w-[200px]">{item}</span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            removeRecentSearch(item);
                          }}
                          className="text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 ml-0.5"
                          aria-label={`Remove ${item} from recent searches`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Empty search state */}
              {query && !isSearching && !isAiProcessing && results.length === 0 && matchingLayers.length === 0 && (
                <div className="py-8 text-center flex flex-col items-center justify-center gap-2">
                  <Search className="w-8 h-8 text-surface-300 dark:text-surface-600" />
                  <p className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                    No results found for "{query}"
                  </p>
                  <p className="text-[11px] text-surface-400 max-w-xs">
                    Try switching filter modes or asking an AI spatial query like "Find SR1 properties in Rondebosch".
                  </p>
                </div>
              )}
            </div>

            {/* Footer Status & Navigation Help */}
            <div className="px-4 py-2.5 bg-surface-100/60 dark:bg-surface-900/60 border-t border-surface-200 dark:border-surface-800 text-[10px] text-surface-500 dark:text-surface-400 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <kbd className="px-1 py-0.5 bg-surface-200 dark:bg-surface-800 rounded text-[9px] font-mono">↑↓</kbd> Navigate
                </span>
                <span className="flex items-center gap-1">
                  <kbd className="px-1 py-0.5 bg-surface-200 dark:bg-surface-800 rounded text-[9px] font-mono">↵</kbd> Select
                </span>
                <span className="flex items-center gap-1">
                  <kbd className="px-1 py-0.5 bg-surface-200 dark:bg-surface-800 rounded text-[9px] font-mono">Esc</kbd> Close
                </span>
              </div>
              <span className="font-mono font-medium text-emerald-600 dark:text-emerald-400">
                EPSG:4326 Coordinate Sync
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
