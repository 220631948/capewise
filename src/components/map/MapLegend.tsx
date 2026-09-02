/**
 * ============================================================
 * FILE: src/components/map/MapLegend.tsx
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
 * FILE: src/components/map/MapLegend.tsx
 * PURPOSE:
 *   Interactive legend that explains active map layer symbology and doubles as
 *   a visibility toggle for those layers. Includes traffic and cadastre
 *   symbology entries.
 *
 * RESPONSIBILITIES:
 *   - Render symbol/color legends for active layers
 *   - Toggle layer visibility from the legend
 *   - Cover special layers (google-traffic, cadastre)
 *
 * ARCHITECTURE ROLE:
 *   Legend + quick-toggle surface over the map, backed by the layer registry.
 *
 * KEY ELEMENTS:
 *   - MapLegend component
 *   - Symbology registry (layer symbols/colors)
 *   - Visibility toggle callbacks
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - Layer registry / visibility store
 *
 * DATA FLOW:
 *   Input:
 *     Active layers + their symbology metadata.
 *   Output:
 *     Layer visibility toggle events.
 *
 * CHANGE NOTES:
 *   - Legend entries must mirror the actual map layer styling.
 *   - Accessibility: use valid descending heading hierarchy (h3 title, h4 groups) for WCAG AA compliance
 *
 * AI AGENT NOTES:
 *   - Keep toggle state in sync with the layer panel.
 * ============================================================
 */
import React, { useState } from 'react';
import { Layers, ChevronDown, ChevronUp, Map, Eye, Zap, ShieldAlert, FileText, Car } from 'lucide-react';
import { cn } from '@/lib/utils';

interface MapLegendProps {
  activeLayers: string[];
  className?: string;
  forceMinimize?: boolean;
}

export const MapLegend: React.FC<MapLegendProps> = ({ activeLayers, className, forceMinimize }) => {
  const [isOpen, setIsOpen] = useState(true);
  const [legendTab, setLegendTab] = useState<'active' | 'reference'>('active');
  const [wasOpenBeforeMinimize, setWasOpenBeforeMinimize] = useState(false);

  // React to forceMinimize from the ActiveOverlayRegistry
  React.useEffect(() => {
    if (forceMinimize) {
      setWasOpenBeforeMinimize(isOpen);
      setIsOpen(false);
    } else if (wasOpenBeforeMinimize) {
      setIsOpen(true);
      setWasOpenBeforeMinimize(false);
    }
  }, [forceMinimize]);

  React.useEffect(() => {
    const handleExclusive = (e: any) => {
      if (e.detail?.source && e.detail.source !== 'map-legend') {
        setIsOpen(false);
      }
    };
    window.addEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
    return () => {
      window.removeEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
    };
  }, []);

  // Master definition of all symbology keys with aliases for maximum compatibility
  const legendItems = [
    {
      id: 'google-traffic',
      aliases: ['google-traffic-layer', 'google_traffic'],
      name: 'Google Maps Live Traffic',
      icon: Car,
      colors: [
        { label: 'Free Flowing Traffic', color: 'bg-emerald-500 border-emerald-600' },
        { label: 'Moderate Congestion', color: 'bg-amber-500 border-amber-600' },
        { label: 'Heavy Traffic Delays', color: 'bg-rose-500 border-rose-600' },
        { label: 'Severe Standstill Congestion', color: 'bg-rose-900 border-rose-950' },
      ]
    },
    {
      id: 'land_parcels',
      aliases: ['wcgp-cadastre-vector'],
      name: 'Land Parcels (Official Erven)',
      icon: Map,
      colors: [
        { label: 'Erf Boundary / Plot Limit', color: 'bg-amber-500/10 border-amber-600 h-2.5 w-3.5 border inline-block rounded-sm' },
        { label: 'Public Open Space (OS)', color: 'bg-emerald-500/20 border-emerald-600 h-2.5 w-3.5 border inline-block rounded-sm' },
        { label: 'Municipal Utility Reserve', color: 'bg-surface-500/25 border-surface-600 h-2.5 w-3.5 border inline-block rounded-sm' },
      ]
    },
    {
      id: 'sectional_schemes',
      aliases: ['sectional_schemes_overlay'],
      name: 'Sectional Schemes',
      icon: Layers,
      colors: [
        { label: 'Vertical Title Scheme', color: 'bg-cyan-500/20 border-cyan-600 h-2.5 w-3.5 border inline-block rounded-sm' },
        { label: 'Common Property Area', color: 'bg-teal-500/10 border-teal-500 h-2.5 w-3.5 border inline-block rounded-sm' },
      ]
    },
    {
      id: 'suburbs',
      aliases: ['suburb-borders'],
      name: 'Suburb Borders',
      icon: Layers,
      colors: [
        { label: 'Metro Suburb Boundary', color: 'bg-surface-100/5 border-surface-500/50 border-dashed h-2 w-4 border inline-block' },
      ]
    },
    {
      id: 'zoning_dms',
      aliases: ['wcgp-zoning', 'zoning_overlays', 'zonation_overlay', 'zoning_intensity'],
      name: 'Property Zoning (DMS)',
      icon: Map,
      colors: [
        { label: 'Single Residential (SR)', color: 'bg-emerald-500 border-emerald-600' },
        { label: 'General Business (GB)', color: 'bg-primary-500 border-primary-600' },
        { label: 'Mixed Use (MU)', color: 'bg-purple-500 border-purple-600' },
        { label: 'General Industrial (GI)', color: 'bg-amber-600 border-amber-700' },
      ]
    },
    {
      id: 'heritage_protection_overlay',
      aliases: ['heritage_conservation'],
      name: 'Heritage Protection Overlays',
      icon: Eye,
      colors: [
        { label: 'Protected Heritage Area (HPO)', color: 'bg-rose-100/30 border-rose-400 border-dashed border h-2.5 w-3.5 inline-block' },
        { label: 'Environmental Buffer Zone', color: 'bg-amber-100/20 border-amber-400 border-dashed border h-2.5 w-3.5 inline-block' },
      ]
    },
    {
      id: 'building_footprints',
      aliases: ['building_footprints_overlay'],
      name: 'Building Footprints',
      icon: Layers,
      colors: [
        { label: 'Physical Structure Footprint', color: 'bg-surface-600/80 border-surface-700 h-2.5 w-3.5 border inline-block rounded-sm' },
      ]
    },
    {
      id: 'market_valuations',
      aliases: ['valuations_heatmap'],
      name: 'AVM Valuations Heatmap',
      icon: Layers,
      colors: [
        { label: 'High Valuation (>R50,000/m²)', color: 'bg-red-500/70 border-red-600' },
        { label: 'Medium (R20,000 - R50,000/m²)', color: 'bg-orange-400/70 border-orange-500' },
        { label: 'Low Valuation (<R20,000/m²)', color: 'bg-green-400/70 border-green-500' },
      ]
    },
    {
      id: 'flood_hazards',
      aliases: ['flood_risk_overlay'],
      name: '100-yr Flood Hazard Risk',
      icon: ShieldAlert,
      colors: [
        { label: 'High Hazard Flood Zone', color: 'bg-blue-500 border-blue-600' },
        { label: 'Moderate Catchment Buffer', color: 'bg-cyan-400 border-cyan-500' },
      ]
    },
    {
      id: 'land_use_overlay',
      name: 'Land Use Overlays',
      icon: Eye,
      colors: [
        { label: 'High Density Residential', color: 'bg-teal-500 border-teal-600' },
        { label: 'Commercial & Retail', color: 'bg-rose-500 border-rose-600' },
        { label: 'Industrial & Manufacturing', color: 'bg-amber-600 border-amber-700' },
        { label: 'Institutional / Educational', color: 'bg-sky-500 border-sky-600' },
      ]
    },
    {
      id: 'water_conduit_pipeline',
      name: 'Water Conduit Pipeline',
      icon: Zap,
      colors: [
        { label: 'Bulk Water Pipeline', color: 'bg-cyan-500 border-cyan-600 h-1.5 w-4 inline-block' },
        { label: 'Reticulation Main Line', color: 'bg-teal-500 border-teal-600 h-1.5 w-4 inline-block' },
      ]
    },
    {
      id: 'solar_utility_yield',
      name: 'Solar Utility Yield',
      icon: Zap,
      colors: [
        { label: 'Outstanding (>1800 kWh/m²)', color: 'bg-amber-400 border-amber-500' },
        { label: 'High (1600 - 1800 kWh/m²)', color: 'bg-amber-500 border-amber-600' },
        { label: 'Moderate (1400 - 1600 kWh/m²)', color: 'bg-orange-500 border-orange-600' },
      ]
    },
    {
      id: 'crime_hotspots_saps',
      name: 'Crime Hotspots (SAPS)',
      icon: ShieldAlert,
      colors: [
        { label: 'High Density Alert', color: 'bg-rose-500 border-rose-600' },
        { label: 'Moderate Activity', color: 'bg-amber-500 border-amber-600' },
        { label: 'Low Frequency Tracked', color: 'bg-emerald-500 border-emerald-600' },
      ]
    },
    {
      id: 'development_applications',
      name: 'Development Applications',
      icon: FileText,
      colors: [
        { label: 'Zoning/Rezoning Apps', color: 'bg-amber-500 border-surface-950 dark:border-white border-2 rounded-full w-3.5 h-3.5' },
      ]
    }
  ];

  // Helper check for layer inclusion supporting aliases and substrings
  const isLayerActive = (item: typeof legendItems[0]) => {
    return activeLayers.some(l => {
      if (l === item.id) return true;
      if (item.aliases && item.aliases.includes(l)) return true;
      if (l.includes(item.id) || item.id.includes(l)) return true;
      if (item.aliases && item.aliases.some(alias => l.includes(alias) || alias.includes(l))) return true;
      return false;
    });
  };

  // Filter items in 'active' tab
  const activeLegendItems = legendItems.filter(isLayerActive);
  const displayItems = legendTab === 'active' ? activeLegendItems : legendItems;

  return (
    <div className={cn(
      "bg-surface-50/95 dark:bg-surface-950/95 backdrop-blur-md border border-surface-200 dark:border-surface-800 rounded-2xl shadow-xl transition-all duration-300 pointer-events-auto flex flex-col overflow-hidden max-w-[285px]",
      isOpen ? "w-[270px] max-h-[420px]" : "w-[130px] max-h-[44px]",
      className
    )}>
      {/* Legend Title Bar */}
      <button 
        onClick={() => {
          const next = !isOpen;
          setIsOpen(next);
          if (next) {
            window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'map-legend' } }));
          }
        }}
        aria-label="Toggle map legend panel"
        className="px-4 py-3 border-b border-surface-100 dark:border-surface-900 flex items-center justify-between w-full hover:bg-surface-100/50 dark:hover:bg-surface-900/50 text-left transition-colors cursor-pointer"
      >
        <h3 className="text-[10px] uppercase font-bold tracking-widest text-surface-500 font-mono flex items-center gap-1.5 m-0 p-0">
          <Layers className="h-3.5 w-3.5 text-primary-500" />
          Map Legend
        </h3>
        {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-surface-400" /> : <ChevronUp className="h-3.5 w-3.5 text-surface-400" />}
      </button>

      {isOpen && (
        <>
          {/* Tabs */}
          <div className="flex p-1 bg-surface-100/50 dark:bg-surface-900/50 border-b border-surface-100 dark:border-surface-900 shrink-0">
            <button
              onClick={() => setLegendTab('active')}
              className={cn(
                "flex-1 text-[9px] font-bold uppercase tracking-wider py-1.5 rounded-lg transition-all cursor-pointer font-mono",
                legendTab === 'active'
                  ? "bg-surface-50 dark:bg-surface-800 text-primary-600 dark:text-primary-400 shadow-xs"
                  : "text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
              )}
            >
              Active ({activeLegendItems.length})
            </button>
            <button
              onClick={() => setLegendTab('reference')}
              className={cn(
                "flex-1 text-[9px] font-bold uppercase tracking-wider py-1.5 rounded-lg transition-all cursor-pointer font-mono",
                legendTab === 'reference'
                  ? "bg-surface-50 dark:bg-surface-800 text-primary-600 dark:text-primary-400 shadow-xs"
                  : "text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
              )}
            >
              Reference Guide
            </button>
          </div>

          {/* Legend Entries */}
          <div className="p-4 overflow-y-auto space-y-4 custom-scrollbar max-h-[320px] bg-surface-50 dark:bg-surface-950">
            {displayItems.length === 0 ? (
              <div className="text-center py-6">
                <p className="text-[10px] text-surface-400 leading-normal">
                  No spatial layers currently active on map canvas.
                </p>
                <p className="text-[9px] text-primary-500 font-semibold mt-1">
                  Use the Reference Guide tab to view standard symbols.
                </p>
              </div>
            ) : (
              displayItems.map((item) => {
                const Icon = item.icon;
                const isItemActive = isLayerActive(item);

                return (
                  <div key={item.id} className={cn(
                    "space-y-2 transition-opacity",
                    legendTab === 'reference' && !isItemActive && "opacity-60"
                  )}>
                    <h4 className="text-[10px] font-bold text-surface-700 dark:text-surface-300 flex items-center justify-between uppercase tracking-wide">
                      <span className="flex items-center gap-1.5">
                        <Icon className="h-3 w-3 text-surface-500" />
                        {item.name}
                      </span>
                      {legendTab === 'reference' && isItemActive && (
                        <span className="text-[8px] bg-primary-500/10 text-primary-500 px-1 py-0.2 rounded-full font-bold">
                          ACTIVE
                        </span>
                      )}
                    </h4>
                    <div className="space-y-1.5 pl-4 bg-surface-100/50 dark:bg-surface-900/40 p-1.5 rounded-lg border border-surface-200/60 dark:border-surface-800/60">
                      {item.colors.map((c, i) => (
                        <div key={i} className="flex items-center gap-2 text-[10px] text-surface-600 dark:text-surface-400">
                          <div className={cn(
                            "w-3 h-3 shrink-0 border border-black/5 dark:border-white/10", 
                            c.color.includes('h-') ? '' : 'rounded-sm', 
                            c.color
                          )} />
                          <span className="truncate">{c.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
};
