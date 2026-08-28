'use client';
/**
 * ============================================================
 * FILE: src/components/layout/FloatingLayerRegistry.tsx
 * PURPOSE:
 *   Floating "GIS Layer Register" panel for toggling spatial data layers
 *   (cadastre, planning, intelligence) and adjusting per-layer opacity.
 *   Provides search, category tabs, and collapsible category accordions.
 *
 * RESPONSIBILITIES:
 *   - Maintain a preset list of Cape Town GIS layers (parcels, zoning, traffic, valuations, flood, solar, etc.).
 *   - Support search filtering and category tab filtering.
 *   - Toggle layer visibility and opacity, forwarding to optional outer callbacks.
 *   - Render the advisory disclaimer footer.
 *
 * ARCHITECTURE ROLE:
 *   Floating map overlay widget in the workspace; interfaces with the map
 *   via onToggleLayer/onOpacityChange callbacks.
 *
 * KEY ELEMENTS:
 *   - FloatingLayerRegistry (exported React.FC).
 *   - GisLayer interface (exported) describing layer metadata.
 *   - Preset layers state, search/tab/accordion/slider state.
 *
 * DEPENDENCIES:
 *   - motion/react (motion, AnimatePresence); lucide-react; @/lib/utils (cn).
 *
 * DATA FLOW:
 *   Input:
 *     optional customLayers, onToggleLayer, onOpacityChange, className props.
 *   Output:
 *     Emits layer toggle/opacity events to the map integration.
 *
 * CHANGE NOTES:
 *   - Begins with a 'use client'; directive (must stay line 1).
 *   - Defaults to built-in layer presets when customLayers is not provided.
 *
 * AI AGENT NOTES:
 *   - Local layers state; keep in sync with the actual map store if refactored.
 * ============================================================
 */
import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Layers, 
  Search, 
  SlidersHorizontal,
  ChevronDown,
  EyeOff,
  Check,
  X,
  Info
} from 'lucide-react';
import { cn } from '@/lib/utils';

export interface GisLayer {
  id: string;
  name: string;
  description: string;
  category: 'cadastre' | 'planning' | 'intelligence';
  opacity: number;
  visible: boolean;
  status: 'ok' | 'unavailable' | 'unchecked';
}

interface FloatingLayerRegistryProps {
  onToggleLayer?: (layerId: string) => void;
  onOpacityChange?: (layerId: string, opacity: number) => void;
  customLayers?: GisLayer[];
  className?: string;
}

export const FloatingLayerRegistry: React.FC<FloatingLayerRegistryProps> = ({
  onToggleLayer,
  onOpacityChange,
  customLayers,
  className
}) => {
  // Preset Default GIS layers for Cape Town Property Intelligence
  const [layers, setLayers] = useState<GisLayer[]>(customLayers || [
    {
      id: 'land_parcels',
      name: 'Land Parcels (Official Erven)',
      description: 'Official municipal cadastral boundaries & Erf land tags.',
      category: 'cadastre',
      opacity: 0.9,
      visible: true,
      status: 'ok'
    },
    {
      id: 'sectional_schemes',
      name: 'Sectional Schemes',
      description: 'Delineation of horizontal property titles.',
      category: 'cadastre',
      opacity: 0.7,
      visible: false,
      status: 'ok'
    },
    {
      id: 'suburbs',
      name: 'Suburb Borders',
      description: 'Cape Town Metro planning boundaries.',
      category: 'cadastre',
      opacity: 0.5,
      visible: true,
      status: 'ok'
    },
    {
      id: 'zoning_overlays',
      name: 'Zoning Overlays',
      description: 'Standard zoning rules (SR, GR, GB, MU and GI classes).',
      category: 'planning',
      opacity: 0.75,
      visible: false,
      status: 'ok'
    },
    {
      id: 'heritage_conservation',
      name: 'Heritage Overlays',
      description: 'Protected building constraints & environmental buffer zones.',
      category: 'planning',
      opacity: 0.6,
      visible: false,
      status: 'ok'
    },
    {
      id: 'building_footprints',
      name: 'Building Footprints',
      description: 'Active physical structures & height constraints massing.',
      category: 'planning',
      opacity: 0.8,
      visible: false,
      status: 'ok'
    },
    {
      id: 'google-traffic',
      name: 'Google Maps Live Traffic',
      description: 'Real-time regional traffic congestion, flow speeds, and urban road bottleneck overlays.',
      category: 'intelligence',
      opacity: 0.85,
      visible: false,
      status: 'ok'
    },
    {
      id: 'market_valuations',
      name: 'AVM Valuations Heatmap',
      description: 'Estimated market price value gradient per sqm land check.',
      category: 'intelligence',
      opacity: 0.7,
      visible: false,
      status: 'ok'
    },
    {
      id: 'flood_hazards',
      name: '100-yr Flood Hazard Risk',
      description: 'Catchment risk index detailing water runoffs & marsh levels.',
      category: 'intelligence',
      opacity: 0.65,
      visible: false,
      status: 'ok'
    },
    {
      id: 'solar_potential',
      name: 'Solar Suitability Index',
      description: 'Irradiance capacity estimation of building roof polygons.',
      category: 'intelligence',
      opacity: 0.6,
      visible: false,
      status: 'ok'
    }
  ]);

  const [searchTerm, setSearchTerm] = useState('');
  const [activeCategoryTab, setActiveCategoryTab] = useState<'all' | 'cadastre' | 'planning' | 'intelligence'>('all');
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({
    cadastre: false,
    planning: false,
    intelligence: false
  });
  const [showSlidersForLayer, setShowSlidersForLayer] = useState<string | null>(null);

  // Toggle category group accordion
  const toggleCategorySection = (cat: string) => {
    setCollapsedCategories(prev => ({
      ...prev,
      [cat]: !prev[cat]
    }));
  };

  // Toggle Visibility of Individual Layer
  const toggleLayerVisibility = (layerId: string) => {
    setLayers(prev => prev.map(layer => {
      if (layer.id === layerId) {
        const nextVisible = !layer.visible;
        // Invoke outer callback if provided
        if (onToggleLayer) onToggleLayer(layerId);
        return { ...layer, visible: nextVisible };
      }
      return layer;
    }));
  };

  // Toggle Opacity level
  const handleOpacitySliderChange = (layerId: string, value: number) => {
    setLayers(prev => prev.map(layer => {
      if (layer.id === layerId) {
        if (onOpacityChange) onOpacityChange(layerId, value);
        return { ...layer, opacity: value };
      }
      return layer;
    }));
  };

  // Filtered Layer List
  const filteredAndCategorizedLayers = useMemo(() => {
    return layers.filter(layer => {
      const matchesSearch = layer.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
                            layer.description.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesCategory = activeCategoryTab === 'all' || layer.category === activeCategoryTab;
      return matchesSearch && matchesCategory;
    });
  }, [layers, searchTerm, activeCategoryTab]);

  // Dynamic status tags
  const activeCount = useMemo(() => layers.filter(l => l.visible).length, [layers]);

  return (
    <div 
      id="floating-layer-registry"
      className={cn(
        "flex flex-col w-80 max-h-[85vh] bg-surface-950/95 border border-surface-900 rounded-xl overflow-hidden shadow-2xl backdrop-blur-md select-none font-sans text-xs text-surface-300",
        className
      )}
    >
      {/* Header Panel */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-surface-900 bg-surface-900/40">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-md bg-emerald-500/10 flex items-center justify-center text-emerald-400">
            <Layers className="w-3.5 h-3.5" />
          </div>
          <div>
            <h3 className="font-semibold text-surface-100 text-sm">GIS Layer Register</h3>
            <p className="text-[10px] text-surface-500 font-mono text-surface-500">Spatial data sources</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 bg-surface-900 border border-surface-800 px-2 py-0.5 rounded-full text-[10px] font-semibold text-emerald-400 font-mono">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
          </span>
          <span>{activeCount} Active</span>
        </div>
      </div>

      {/* Internal Search Bar */}
      <div className="px-3 pt-3">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-surface-500" />
          <input
            type="text"
            id="layer-search-input"
            placeholder="Search spatial layers..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-surface-900 border border-surface-900 rounded-lg pl-8 pr-8 py-2 text-surface-200 placeholder-surface-500 focus:outline-none focus:border-surface-800 font-medium text-xs"
          />
          {searchTerm && (
            <button 
              onClick={() => setSearchTerm('')}
              aria-label="Clear spatial layers search terms"
              className="absolute right-2.5 top-2.5 text-surface-500 hover:text-surface-300 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Tabs Filter Bar (Cadastre/Planning/Intelligence) */}
      <div className="flex gap-1 border-b border-surface-950 px-3 py-2 pt-2 text-[10px] font-mono uppercase tracking-wider text-surface-400">
        {(['all', 'cadastre', 'planning', 'intelligence'] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveCategoryTab(tab)}
            className={cn(
              "px-2 py-1 rounded transition-all cursor-pointer font-semibold",
              activeCategoryTab === tab 
                ? "bg-surface-800 text-emerald-400 border-b border-emerald-500" 
                : "hover:bg-surface-900 text-surface-500 hover:text-surface-300"
            )}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Layer List Scroll Container */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 Scrollbar-thin max-h-[480px]">
        {/* Render clean categories under Miller's Law validation */}
        {(['cadastre', 'planning', 'intelligence'] as const).map(category => {
          const categoryLayers = filteredAndCategorizedLayers.filter(l => l.category === category);
          if (categoryLayers.length === 0) return null;

          const isCollapsed = collapsedCategories[category];

          return (
            <div key={category} className="border border-surface-900 rounded-lg bg-surface-950 overflow-hidden">
              {/* Accordion Trigger */}
              <button
                onClick={() => toggleCategorySection(category)}
                className="w-full flex items-center justify-between px-3 py-2.5 bg-surface-900/20 hover:bg-surface-900/40 text-left font-semibold text-surface-200 transition-colors cursor-pointer border-b border-surface-900/40"
              >
                <div className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  <span className="capitalize font-medium text-xs tracking-wide">
                    {category === 'cadastre' ? 'Cadastre Registers' : category === 'planning' ? 'Planning Contours' : 'Spatial Intelligence'}
                  </span>
                  <span className="text-[10px] font-normal text-surface-500">({categoryLayers.length})</span>
                </div>
                <ChevronDown className={cn("w-3.5 h-3.5 text-surface-500 transition-transform duration-200", isCollapsed ? "rotate-180" : "")} />
              </button>

              {/* Accordion Content */}
              <AnimatePresence initial={false}>
                {!isCollapsed && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden"
                  >
                    <div className="divide-y divide-surface-900 px-1">
                      {categoryLayers.map(layer => (
                        <div key={layer.id} className="p-2 hover:bg-surface-900/20 transition-all flex flex-col gap-2">
                          <div className="flex items-start justify-between gap-2">
                            {/* Layer Toggle Label */}
                            <button
                              onClick={() => toggleLayerVisibility(layer.id)}
                              className="flex items-center gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
                            >
                              <div className={cn(
                                "w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-all",
                                layer.visible 
                                  ? "bg-emerald-600/20 border-emerald-500 text-emerald-400" 
                                  : "bg-surface-900 border-surface-800 text-surface-600"
                              )}>
                                {layer.visible && <Check className="w-3 h-3 stroke-[3]" />}
                              </div>
                              <div className="min-w-0 flex flex-col">
                                <span className={cn(
                                  "font-medium truncate transition-colors text-xs",
                                  layer.visible ? "text-surface-100" : "text-surface-400"
                                )}>
                                  {layer.name}
                                </span>
                                <span className="text-[10px] text-surface-500 line-clamp-1 mt-0.5 font-normal leading-tight">
                                  {layer.description}
                                </span>
                              </div>
                            </button>

                            {/* Slider Settings Toggle Button */}
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() => setShowSlidersForLayer(showSlidersForLayer === layer.id ? null : layer.id)}
                                aria-label="Toggle layer settings slider"
                                className={cn(
                                  "p-1 rounded cursor-pointer transition-colors",
                                  showSlidersForLayer === layer.id 
                                    ? "bg-surface-800 text-cyan-400" 
                                    : "text-surface-500 hover:text-surface-300 hover:bg-surface-900"
                                )}
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Dynamic slider dropdown with opacity selector */}
                          <AnimatePresence>
                            {showSlidersForLayer === layer.id && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                exit={{ opacity: 0, height: 0 }}
                                transition={{ duration: 0.15 }}
                                className="pl-6.5 pr-2 pt-1 pb-2 flex flex-col gap-1.5 border-t border-surface-900/30 overflow-hidden bg-surface-900/10 rounded"
                              >
                                <div className="flex items-center justify-between text-[10px] text-surface-400 font-mono">
                                  <span>Opacity Mapping</span>
                                  <span className="font-semibold text-cyan-400">{Math.round(layer.opacity * 100)}%</span>
                                </div>
                                <input
                                  type="range"
                                  min="0"
                                  max="1"
                                  step="0.05"
                                  id={`layer-opacity-slider-${layer.id}`}
                                  aria-label={`Opacity for ${layer.name}`}
                                  value={layer.opacity}
                                  onChange={(e) => handleOpacitySliderChange(layer.id, parseFloat(e.target.value))}
                                  className="w-full h-1 bg-surface-800 rounded-lg appearance-none cursor-pointer accent-cyan-400"
                                />
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}

        {filteredAndCategorizedLayers.length === 0 && (
          <div className="text-center py-8 px-4 text-surface-500 flex flex-col items-center gap-2">
            <EyeOff className="w-8 h-8 text-surface-700 stroke-[1.5]" />
            <p className="font-medium text-[11px]">No matching spatial layers found.</p>
          </div>
        )}
      </div>

      {/* Advisory Notice Disclaimer Footer */}
      <div className="p-3 border-t border-surface-900 bg-surface-950/90 text-[10px] text-surface-500 shrink-0 select-none">
        <div className="flex gap-2">
          <Info className="w-3.5 h-3.5 text-surface-600 shrink-0 mt-0.5" />
          <p className="leading-normal">
            Advisory Only. Core data corresponds with live City of Cape Town GIS registries. Exact compliance boundaries require onsite verification.
          </p>
        </div>
      </div>
    </div>
  );
};
