import React, { useState } from 'react';
import { Layers, ChevronDown, ChevronUp, Map, Eye, Zap, ShieldAlert, FileText, Car } from 'lucide-react';
import { cn } from '@/lib/utils';

interface MapLegendProps {
  activeLayers: string[];
  className?: string;
}

export const MapLegend: React.FC<MapLegendProps> = ({ activeLayers, className }) => {
  const [isOpen, setIsOpen] = useState(true);
  const [legendTab, setLegendTab] = useState<'active' | 'reference'>('active');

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
        { label: 'Municipal Utility Reserve', color: 'bg-zinc-500/25 border-zinc-600 h-2.5 w-3.5 border inline-block rounded-sm' },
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
        { label: 'Metro Suburb Boundary', color: 'bg-zinc-100/5 border-zinc-500/50 border-dashed h-2 w-4 border inline-block' },
      ]
    },
    {
      id: 'zoning_dms',
      aliases: ['wcgp-zoning', 'zoning_overlays', 'zonation_overlay', 'zoning_intensity'],
      name: 'Property Zoning (DMS)',
      icon: Map,
      colors: [
        { label: 'Single Residential (SR)', color: 'bg-emerald-500 border-emerald-600' },
        { label: 'General Business (GB)', color: 'bg-indigo-500 border-indigo-600' },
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
        { label: 'Physical Structure Footprint', color: 'bg-zinc-600/80 border-zinc-700 h-2.5 w-3.5 border inline-block rounded-sm' },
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
      id: 'infrastructure_overlay',
      name: 'Infrastructure Grid',
      icon: Zap,
      colors: [
        { label: 'Main Substation Node', color: 'bg-fuchsia-600 border-fuchsia-700 rounded-full w-2.5 h-2.5 inline-block' },
        { label: 'Transmission Grid', color: 'bg-fuchsia-400 h-1 w-4 border-none inline-block' },
        { label: 'Water Conduit Pipeline', color: 'bg-sky-400 h-1 w-4 border-none inline-block' },
      ]
    },
    {
      id: 'solar_potential',
      name: 'Solar Utility Yield',
      icon: Zap,
      colors: [
        { label: 'Outstanding (>1800 kWh/m²)', color: 'bg-yellow-400 border-yellow-500' },
        { label: 'High (1600 - 1800 kWh/m²)', color: 'bg-amber-400 border-amber-500' },
        { label: 'Moderate (1400 - 1600 kWh/m²)', color: 'bg-orange-400 border-orange-500' },
      ]
    },
    {
      id: 'crime_heatmap',
      name: 'Crime Hotspots (SAPS)',
      icon: ShieldAlert,
      colors: [
        { label: 'High Density Alert', color: 'bg-red-500 border-red-600 rounded-full w-2.5 h-2.5 shadow-sm' },
        { label: 'Moderate Activity', color: 'bg-orange-500 border-orange-600 rounded-full w-2.5 h-2.5 shadow-sm' },
        { label: 'Low Frequency Tracked', color: 'bg-yellow-500 border-yellow-600 rounded-full w-2.5 h-2.5 shadow-sm' },
      ]
    },
    {
      id: 'development_applications',
      name: 'Development Applications',
      icon: FileText,
      colors: [
        { label: 'Zoning/Rezoning Apps', color: 'bg-amber-500 border-white border-2 rounded-full w-3.5 h-3.5' },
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
      "bg-white/95 backdrop-blur-md border border-surface-200 rounded-2xl shadow-xl transition-all duration-300 pointer-events-auto flex flex-col overflow-hidden max-w-[285px]",
      isOpen ? "w-[270px] max-h-[420px]" : "w-[130px] max-h-[44px]",
      className
    )}>
      {/* Legend Title Bar */}
      <button 
        onClick={() => setIsOpen(!isOpen)}
        className="px-4 py-3 border-b border-surface-100 flex items-center justify-between w-full hover:bg-surface-50 text-left transition-colors"
      >
        <span className="text-[10px] uppercase font-bold tracking-widest text-surface-500 flex items-center gap-1.5">
          <Layers className="h-3.5 w-3.5 text-indigo-600" />
          Map Legend
        </span>
        {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-surface-400" /> : <ChevronUp className="h-3.5 w-3.5 text-surface-400" />}
      </button>

      {isOpen && (
        <>
          {/* Tabs */}
          <div className="flex p-1 bg-surface-50 border-b border-surface-100 shrink-0">
            <button
              onClick={() => setLegendTab('active')}
              className={cn(
                "flex-1 text-[9px] font-bold uppercase tracking-wider py-1.5 rounded-lg transition-all",
                legendTab === 'active'
                  ? "bg-white text-indigo-600 shadow-sm"
                  : "text-surface-500 hover:text-surface-800"
              )}
            >
              Active ({activeLegendItems.length})
            </button>
            <button
              onClick={() => setLegendTab('reference')}
              className={cn(
                "flex-1 text-[9px] font-bold uppercase tracking-wider py-1.5 rounded-lg transition-all",
                legendTab === 'reference'
                  ? "bg-white text-indigo-600 shadow-sm"
                  : "text-surface-500 hover:text-surface-800"
              )}
            >
              Reference Guide
            </button>
          </div>

          {/* Legend Entries */}
          <div className="p-4 overflow-y-auto space-y-4 custom-scrollbar max-h-[320px] bg-white">
            {displayItems.length === 0 ? (
              <div className="text-center py-6">
                <p className="text-[10px] text-surface-400 leading-normal">
                  No spatial layers currently active on map canvas.
                </p>
                <p className="text-[9px] text-indigo-600 font-semibold mt-1">
                  Use the tabs above to view standard Reference systems.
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
                    <h5 className="text-[10px] font-bold text-surface-700 flex items-center justify-between uppercase tracking-wide">
                      <span className="flex items-center gap-1.5">
                        <Icon className="h-3 w-3 text-surface-500" />
                        {item.name}
                      </span>
                      {legendTab === 'reference' && isItemActive && (
                        <span className="text-[8px] bg-indigo-50 text-indigo-600 px-1 py-0.2 rounded-full font-bold">
                          ACTIVE
                        </span>
                      )}
                    </h5>
                    <div className="space-y-1.5 pl-4 bg-surface-50/40 p-1.5 rounded-lg border border-surface-100">
                      {item.colors.map((c, i) => (
                        <div key={i} className="flex items-center gap-2 text-[10px] text-surface-600">
                          <div className={cn(
                            "w-3 h-3 shrink-0 border border-black/5", 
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
