/**
 * ============================================================
 * FILE: src/components/search/OmniSearchCommandPalette.tsx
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
 * FILE: src/components/search/OmniSearchCommandPalette.tsx
 * PURPOSE:
 *   Global Omni-Search Command Palette (Cmd/Ctrl + K) for GeoVerity / CapeWise.
 *   Consolidates fragmented search inputs into a single unified search modal
 *   spanning Geocoded Places, Cadastre Erf Lookups, Map Layers, and Spatial AI Queries.
 *
 * RESPONSIBILITIES:
 *   - Listen for global keyboard shortcut (Cmd+K / Ctrl+K)
 *   - Filter across multi-modal categories (Places, Cadastre, Layers, AI Agent)
 *   - Handle arrow-key navigation and Enter execution
 *   - Route selected items to map viewport or project context
 *
 * ARCHITECTURE ROLE:
 *   Global modal component mounted in AppLayout / MapPage (ADR-0007).
 *
 * KEY ELEMENTS:
 *   - OmniSearchCommandPalette component
 *   - SearchCategoryPill, ResultRowItem
 *
 * DEPENDENCIES:
 *   - @/components/ui (Dialog, Button, Input)
 *   - lucide-react icons; react-router
 *
 * DATA FLOW:
 *   Input:
 *     isOpen, onClose, onSelectResult callback
 *   Output:
 *     Dispatched spatial navigation event or route redirect
 *
 * CHANGE NOTES:
 *   - Initial implementation of the Omni-Search Palette (ADR-0007)
 *
 * AI AGENT NOTES:
 *   - Ensure focus trap and full WCAG keyboard navigation support
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { 
  Search, 
  MapPin, 
  Layers, 
  Bot, 
  ArrowRight, 
  ShieldCheck, 
  X
} from 'lucide-react';

interface SearchResultItem {
  id: string;
  category: 'place' | 'cadastre' | 'layer' | 'ai';
  title: string;
  subtitle: string;
  coordinates?: [number, number];
  actionUrl?: string;
  tag?: string;
}

interface OmniSearchCommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectCoordinates?: (coords: [number, number], title: string) => void;
}

export const OmniSearchCommandPalette: React.FC<OmniSearchCommandPaletteProps> = ({
  isOpen,
  onClose,
  onSelectCoordinates
}) => {
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  // Static indexed data fixtures for Cape Town GIS & statutory entities
  const sampleResults: SearchResultItem[] = [
    {
      id: 'res-01',
      category: 'cadastre',
      title: 'Erf 1029, Cafda Village (Retreat)',
      subtitle: 'Official Municipal Cadastre • SR1 Single Residential • R1,450,000 GV2025',
      coordinates: [18.4721, -34.0531],
      tag: 'Statutory Roll'
    },
    {
      id: 'res-02',
      category: 'cadastre',
      title: 'Erf 842, Camps Bay',
      subtitle: 'Surveyor-General Cadastre • GR2 General Residential • Coastal Zone',
      coordinates: [18.3789, -33.9512],
      tag: 'High Demand'
    },
    {
      id: 'res-03',
      category: 'place',
      title: '5 Retreat Road, Cafda Village, Cape Town',
      subtitle: 'Standardized Street Address • Western Cape 7945',
      coordinates: [18.4721, -34.0531],
      tag: 'Geocoded'
    },
    {
      id: 'res-04',
      category: 'layer',
      title: 'City of Cape Town Zoning Scheme (DMS)',
      subtitle: 'Development Management Scheme Overlay • Statutory Building Envelopes',
      actionUrl: '/app/map?layer=cct-zoning',
      tag: 'Active Layer'
    },
    {
      id: 'res-05',
      category: 'layer',
      title: 'SAPS Crime Density & Precincts (Western Cape)',
      subtitle: 'Spatial Crime Incident Buffer & Station Precinct Polygons',
      actionUrl: '/app/map?layer=saps-crime',
      tag: 'Vector Layer'
    },
    {
      id: 'res-06',
      category: 'ai',
      title: 'Run 500m Transit & Amenity Catchment Analysis',
      subtitle: 'Compute geodesic walkability score around current viewport with Turf.js',
      tag: 'Agent Action'
    }
  ];

  // Filter results by category and text query
  const filteredResults = sampleResults.filter(item => {
    const matchesCat = activeCategory === 'all' || item.category === activeCategory;
    const matchesQuery = !query.trim() || 
      item.title.toLowerCase().includes(query.toLowerCase()) || 
      item.subtitle.toLowerCase().includes(query.toLowerCase());
    return matchesCat && matchesQuery;
  });

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 50);
      setSelectedIndex(0);
    }
  }, [isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => (prev + 1) % (filteredResults.length || 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => (prev - 1 + filteredResults.length) % (filteredResults.length || 1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (filteredResults[selectedIndex]) {
          handleExecuteResult(filteredResults[selectedIndex]);
        }
      } else if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, filteredResults, selectedIndex]);

  const handleExecuteResult = (item: SearchResultItem) => {
    onClose();
    if (item.coordinates && onSelectCoordinates) {
      onSelectCoordinates(item.coordinates, item.title);
    } else if (item.actionUrl) {
      navigate(item.actionUrl);
    } else {
      navigate('/app/map');
    }
  };

  if (!isOpen) return null;

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'cadastre': return <ShieldCheck className="w-4 h-4 text-emerald-500" />;
      case 'place': return <MapPin className="w-4 h-4 text-primary-500" />;
      case 'layer': return <Layers className="w-4 h-4 text-cyan-500" />;
      case 'ai': return <Bot className="w-4 h-4 text-purple-500" />;
      default: return <Search className="w-4 h-4 text-surface-400" />;
    }
  };

  return (
    <div 
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div 
        className="bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Bar */}
        <div className="p-4 border-b border-surface-200 dark:border-surface-800 flex items-center gap-3">
          <Search className="w-5 h-5 text-surface-400 shrink-0" />
          <input 
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Search address, Erf number, layer, or spatial prompt..."
            className="flex-1 bg-transparent text-sm text-surface-900 dark:text-surface-100 placeholder:text-surface-400 focus:outline-hidden"
          />
          {query && (
            <button onClick={() => setQuery('')} className="text-surface-400 hover:text-surface-600">
              <X className="w-4 h-4" />
            </button>
          )}
          <span className="text-[10px] font-mono bg-surface-200 dark:bg-surface-800 text-surface-500 px-2 py-0.5 rounded">
            ESC to close
          </span>
        </div>

        {/* Category Filter Pills */}
        <div className="flex items-center gap-1 px-4 py-2 bg-surface-100 dark:bg-surface-800/50 border-b border-surface-200 dark:border-surface-800 overflow-x-auto text-xs">
          {[
            { id: 'all', label: 'All Results' },
            { id: 'cadastre', label: 'Cadastre Erf' },
            { id: 'place', label: 'Places & Addresses' },
            { id: 'layer', label: 'Map Layers' },
            { id: 'ai', label: 'Spatial AI' }
          ].map((cat) => (
            <button
              key={cat.id}
              onClick={() => {
                setActiveCategory(cat.id);
                setSelectedIndex(0);
              }}
              className={`px-2.5 py-1 rounded-lg font-medium transition-all ${
                activeCategory === cat.id
                  ? 'bg-primary-500 text-white'
                  : 'text-surface-600 dark:text-surface-400 hover:bg-surface-200 dark:hover:bg-surface-700'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Results List */}
        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          {filteredResults.length === 0 ? (
            <div className="py-8 text-center text-surface-500 text-xs">
              No spatial records or layers matching "{query}"
            </div>
          ) : (
            filteredResults.map((item, idx) => (
              <div
                key={item.id}
                onClick={() => handleExecuteResult(item)}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={`group p-3 rounded-xl flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                  selectedIndex === idx
                    ? 'bg-primary-500/10 dark:bg-primary-500/20 text-primary-900 dark:text-primary-100 border border-primary-500/30'
                    : 'hover:bg-surface-100 dark:hover:bg-surface-800 text-surface-800 dark:text-surface-200 border border-transparent'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2 bg-surface-100 dark:bg-surface-800 rounded-lg shrink-0">
                    {getCategoryIcon(item.category)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-xs text-surface-900 dark:text-surface-100 truncate">
                        {item.title}
                      </span>
                      {item.tag && (
                        <span className="text-[9px] font-bold uppercase tracking-wider bg-surface-200 dark:bg-surface-800 text-surface-500 px-1.5 py-0.5 rounded shrink-0">
                          {item.tag}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-surface-500 dark:text-surface-400 truncate">
                      {item.subtitle}
                    </p>
                  </div>
                </div>

                <ArrowRight className="w-4 h-4 text-surface-400 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>
            ))
          )}
        </div>

        {/* Footer Navigation Hints */}
        <div className="p-2.5 bg-surface-100 dark:bg-surface-800/80 border-t border-surface-200 dark:border-surface-800 flex items-center justify-between text-[11px] text-surface-500">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Select</span>
          </div>
          <span className="font-mono text-[10px]">EPSG:4326 Datum</span>
        </div>
      </div>
    </div>
  );
};
