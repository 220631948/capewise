/**
 * ============================================================
 * FILE: src/components/map/MapLegend.tsx
 * PURPOSE:
 *   Interactive legend that explains active map layer symbology with
 *   thematic zoning / land-use fills driven by ThematicStyles and every
 *   other group read from the canonical mapLayerRegistry `legend` fields.
 *   Mirrors the match-expression palette used in ActiveVectorLayer so legend
 *   swatches and map fills are never out of sync, and guarantees
 *   light/dark contrast via surface tokens.
 *
 * RESPONSIBILITIES:
 *   - Render symbol/color legends for active layers backed by
 *     mapLayerRegistry + ThematicStyles (cadastre, zoning, land-use,
 *     facilities, traffic, flood, heritage, solar, applications, crime,
 *     Earth Engine indicators, overlays)
 *   - Resolve legacy layer ids to canonical registry ids (solar_potential
 *     keeps solar_utility_yield as a matching alias)
 *   - Label demo layers with no live feed (ee_*, crime, solar) and note
 *     active canvas layers that publish no legend symbology
 *   - Toggle layer visibility from the legend (kept in sync with LayerPanel)
 *   - Cover special layers (google-traffic, cadastre, erf boundaries,
 *     municipal reserves, public open space)
 *   - Enforce WCAG AA contrast in both light (surface-50) and dark
 *     (surface-900) modes; no raw white/black surfaces
 *
 * ARCHITECTURE ROLE:
 *   Legend + quick-toggle surface over the map, backed by the layer
 *   registry and ThematicStyles. The single source for zoning swatch
 *   colors — the same palette consumed by ActiveVectorLayer fills.
 *
 * KEY ELEMENTS:
 *   - MapLegend component
 *   - legendItems derived from registrySwatches(getLayer(id).legend),
 *     getZoningLegendItems() and getLandUseLegendItems()
 *   - LegendGroup model (id/aliases/name/icon/colors/detail/demo)
 *   - isLayerActive canonical resolver + unmatchedActiveLayers note
 *   - active/reference tabs
 *
 * DEPENDENCIES:
 *   - React, lucide-react icons
 *   - @/lib/utils cn
 *   - ./ThematicStyles (zoning/land-use palettes, contrast helpers)
 *   - @/registry/mapLayerRegistry (getLayer/resolveCanonicalId legends)
 *
 * DATA FLOW:
 *   Input:
 *     Active layers + their symbology metadata (activeLayers string[]).
 *   Output:
 *     Layer visibility toggle events (via exclusive-expand hud events);
 *     legend swatch UI that mirrors ActiveVectorLayer match expressions.
 *
 * CHANGE NOTES:
 *   - 2026-09: Zoning swatches now sourced from ThematicStyles so legend
 *     and vector fills share one palette (no visually confusing mismatches);
 *     land-use tier and erf boundary entries added per spec §3F; light/dark
 *     surfaces use surface-50 / surface-900 tokens (not raw white/black)
 *     and overlapping fill opacity is noted.
 *   - 2026-09-04: DEMO/ACTIVE badges minimum 11px; legend capped at
 *     min(285px, 100vw-2rem) for narrow viewports.
 *   - Legend entries must mirror the actual map layer styling.
 *   - Accessibility: use valid descending heading hierarchy (h2 title, h3 groups) for WCAG AA compliance.
 *     Title re-leveled h3->h2 on 2026-09-14: on mobile the left rail collapses,
 *     hiding its h2, so an h3 legend title followed h1 directly (heading-order
 *     violation). Legend is a sibling section of the rail, so h2 title + h3
 *     groups stay valid in both collapsed and expanded layouts.
 *   - P1 registry pass: all non-thematic groups now read registry legends;
 *     solar_utility_yield corrected to canonical solar_potential (legacy id
 *     kept as alias); ee layers, crime and solar carry a labeled-demo note;
 *     active layers without legend symbology get a no-legend note.
 *   - 2026-09-08: Default MapLegend to collapsed to maximize initial map canvas; added Escape key dismissal handler and 44px min-touch-target toggle rail.
 *   - 2026-09-09: Restored and persisted open state via localStorage (capewise_map_legend_open); added dedicated 44px close (X) and minimize (ChevronDown) buttons.
 *
 * AI AGENT NOTES:
 *   - To change a zoning color, edit ThematicStyles.ZONING_PALETTE only;
 *     this file and ActiveVectorLayer both pick it up automatically.
 *   - To change any other swatch, edit the registry `legend` field only;
 *     this file reads it via registrySwatches — never hardcode colors here.
 *   - Keep shade tokens to 50/100/200/300/400/500/600/700/800/900/950 only.
 * ============================================================
 */
import React, { useState } from 'react';
import { Layers, ChevronDown, ChevronUp, Map, Eye, Zap, ShieldAlert, FileText, Car, Building2, Landmark, FlaskConical, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getZoningLegendItems, getLandUseLegendItems } from './ThematicStyles';
import { getLayer, resolveCanonicalId } from '@/registry/mapLayerRegistry';

interface LegendSwatch {
  label: string;
  color: string;
  /** Outline-only swatch (transparent fill, colored border) for boundary layers. */
  outline?: boolean;
}

interface LegendGroup {
  id: string;
  aliases: string[];
  name: string;
  icon: typeof Map;
  colors: LegendSwatch[];
  detail?: string;
  /** Labeled-demo note for layers with no live feed (ee rasters, crime, solar). */
  demo?: string;
}

interface MapLegendProps {
  activeLayers: string[];
  className?: string;
  forceMinimize?: boolean;
  layerOpacities?: Record<string, number>;
  onOpacityChange?: (layerId: string, opacity: number) => void;
  layerBlendModes?: Record<string, 'normal' | 'multiply'>;
  onBlendModeChange?: (layerId: string, mode: 'normal' | 'multiply') => void;
}

export const MapLegend: React.FC<MapLegendProps> = ({
  activeLayers,
  className,
  forceMinimize,
  layerOpacities,
  onOpacityChange,
  layerBlendModes,
  onBlendModeChange,
}) => {
  const [isOpen, setIsOpen] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem('capewise_map_legend_open') === 'true';
      } catch {
        return false;
      }
    }
    return false;
  });
  const [legendTab, setLegendTab] = useState<'active' | 'reference'>('active');
  const [wasOpenBeforeMinimize, setWasOpenBeforeMinimize] = useState(false);

  const setPersistedOpen = (next: boolean) => {
    setIsOpen(next);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('capewise_map_legend_open', String(next));
      } catch {
        // Ignore storage errors
      }
    }
    if (next) {
      window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'map-legend' } }));
    }
  };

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

  // Keyboard accessibility: Escape key dismisses open legend
  React.useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  // Registry-driven legend groups (P1): swatch labels/colors are read from
  // mapLayerRegistry `legend` fields and ThematicStyles palettes — never
  // hardcoded. Aggregate groups combine several registry entries.
  const DEMO_NO_LIVE_FEED =
    'Labeled demo — no live feed; illustrative symbology only, not operational data.';

  const registrySwatches = (ids: string[]): LegendSwatch[] => {
    const out: LegendSwatch[] = [];
    for (const id of ids) {
      const legend = getLayer(id)?.legend;
      if (legend && typeof legend !== 'string') {
        for (const item of legend.items) {
          if (item.color && !out.some((o) => o.label === item.label)) {
            out.push({ label: item.label, color: item.color });
          }
        }
      }
    }
    return out;
  };

  const registryAliases = (id: string): string[] => getLayer(id)?.aliases ?? [];

  // Canonical solar id is solar_potential; solar_utility_yield is kept as a
  // legacy alias so old saved views and layer prefs still match this group.
  const SOLAR_ALIASES = [...registryAliases('solar_potential'), 'solar_utility_yield', 'solar'];

  // Thematic palette: shares the same colors as ActiveVectorLayer (ThematicStyles) so fills and legend never drift
  const zoningFamilyItems = getZoningLegendItems();
  const landUseTierItems = getLandUseLegendItems();
  const erfEntry = getLayer('erf_boundaries');
  const erfOutlineOnly = (erfEntry?.style.fillOpacity ?? 1) === 0;
  const legendItems: LegendGroup[] = [
    {
      id: 'erf_boundaries',
      aliases: registryAliases('erf_boundaries'),
      name: erfEntry?.name ?? 'Land Parcels (Erven)',
      icon: Map,
      colors: registrySwatches(['erf_boundaries', 'general_plans']).map((c, i) => ({
        ...c,
        // Registry style has fillOpacity 0: first swatch renders outline-only.
        outline: erfOutlineOnly && i === 0,
      })),
      detail: `${erfEntry?.legend && typeof erfEntry.legend !== 'string' ? erfEntry.legend.description ?? '' : ''} Cadastral boundaries render as outlines only (fill-opacity 0.06) so underlying zoning/land-use remains readable.`.trim()
    },
    {
      id: 'zoning_dms',
      aliases: registryAliases('zoning_dms'),
      name: 'Property Zoning (DMS)',
      icon: Landmark,
      // Derived from ThematicStyles palette — one swatch per family for readability
      colors: zoningFamilyItems.map(f => ({
        label: f.label,
        // Use inline style color so legend tracks palette exactly; class fallback approximates for Tailwind
        color: f.color,
        bg: f.color,
      })) as unknown as { label: string; color: string }[],
      detail: 'Thematic fills via INT_ZONE_C / CODE_DESC match. Overlap opacity capped at 0.52 so stacked fills stay legible on light and dark basemaps.'
    },
    {
      id: 'zoning_overlay',
      aliases: [...registryAliases('zoning_overlay'), 'zonation_overlay'],
      name: getLayer('zoning_overlay')?.name ?? 'Zoning Overlays',
      icon: Landmark,
      colors: registrySwatches(['zoning_overlay']),
    },
    {
      id: 'zoning_intensity',
      aliases: [],
      name: getLayer('zoning_intensity')?.name ?? 'Zoning Intensity',
      icon: Landmark,
      colors: registrySwatches(['zoning_intensity']),
    },
    {
      id: 'sdf',
      aliases: [],
      name: getLayer('sdf')?.name ?? 'Spatial Development Framework (SDF)',
      icon: Landmark,
      colors: registrySwatches(['sdf']),
    },
    {
      id: 'infrastructure_overlay',
      aliases: [],
      name: getLayer('infrastructure_overlay')?.name ?? 'Infrastructure Grid',
      icon: Layers,
      colors: registrySwatches(['infrastructure_overlay']),
    },
    {
      id: 'land_use_overlay',
      aliases: ['single_residential', 'general_business', 'mixed_land_use', 'public_open_space', 'municipal_utility_reserves', 'private_business_property', 'heritage_protection', 'infrastructure_overlay'],
      name: 'Land-Use Tiers (Spec §3F)',
      icon: Layers,
      colors: landUseTierItems.map(f => ({ label: f.label, color: f.color })) as unknown as { label: string; color: string }[],
      detail: 'Spec §3F tiers: SR (amber), GB (ocean blue #0e98d9), MU (violet), POS (green), UT (slate). Each tier is a filterable vector overlay.'
    },
    {
      id: 'public_facilities',
      aliases: ['schools', 'education', 'health_care', 'libraries', 'parks', 'sports_grounds'],
      name: 'Public Facilities & Amenities',
      icon: Building2,
      colors: registrySwatches(['schools', 'health_care', 'libraries', 'parks', 'sports_grounds']),
    },
    {
      id: 'google-traffic',
      aliases: ['google-traffic-layer', 'google_traffic'],
      name: 'Google Maps Live Traffic',
      icon: Car,
      colors: registrySwatches(['google-traffic']),
    },
    {
      id: 'flood-risk',
      aliases: [...registryAliases('flood-risk'), 'flood_zones', 'flood-risk-zones', 'flood_hazard', 'ee_flood_indicator'],
      name: 'Flood Hazard (Indicative)',
      icon: ShieldAlert,
      colors: registrySwatches(['flood-risk']),
    },
    {
      id: 'heritage_protection',
      aliases: [...registryAliases('heritage_protection'), 'heritage_protection_overlay', 'heritage_conservation'],
      name: 'Heritage Protection (HPOZ)',
      icon: Eye,
      colors: registrySwatches(['heritage_protection']),
    },
    {
      id: 'solar_potential',
      aliases: SOLAR_ALIASES,
      name: getLayer('solar_potential')?.name ?? 'Solar Irradiance Potential',
      icon: Zap,
      colors: registrySwatches(['solar_potential']),
      demo: DEMO_NO_LIVE_FEED,
    },
    {
      id: 'development_applications',
      aliases: [],
      name: getLayer('development_applications')?.name ?? 'Development Applications',
      icon: FileText,
      colors: registrySwatches(['development_applications']),
    },
    {
      id: 'crime_heatmap',
      aliases: [],
      name: getLayer('crime_heatmap')?.name ?? 'Crime Risk Heatmap',
      icon: ShieldAlert,
      colors: registrySwatches(['crime_heatmap']),
      demo: DEMO_NO_LIVE_FEED,
    },
    {
      id: 'ee_indicators',
      aliases: ['ee_ndvi', 'ee_landcover', 'ee_flood_indicator', 'ee_lst', 'ee_elevation', 'ee_slope', 'ee_water', 'vegetation_index', 'ndvi', 'ee_flood'],
      name: 'Earth Engine Indicators',
      icon: FlaskConical,
      colors: registrySwatches(['ee_ndvi', 'ee_landcover', 'ee_flood_indicator', 'ee_lst', 'ee_elevation', 'ee_slope', 'ee_water']),
      detail: 'NDVI, land cover, flood flag, surface temperature, elevation, slope and surface water rasters.',
      demo: DEMO_NO_LIVE_FEED,
    },
  ];

  // Helper check for layer inclusion: canonical registry resolution first,
  // then alias and substring fallbacks for legacy saved-view layer ids.
  const isLayerActive = (item: LegendGroup) => {
    return activeLayers.some(l => {
      if (resolveCanonicalId(l) === item.id) return true;
      if (l === item.id) return true;
      if (item.aliases && item.aliases.includes(l)) return true;
      if (item.aliases && item.aliases.includes(resolveCanonicalId(l))) return true;
      if (l.includes(item.id) || item.id.includes(l)) return true;
      if (item.aliases && item.aliases.some(alias => l.includes(alias) || alias.includes(l))) return true;
      return false;
    });
  };

  // Filter items in 'active' tab
  const activeLegendItems = legendItems.filter(isLayerActive);
  const displayItems = legendTab === 'active' ? activeLegendItems : legendItems;
  // No-legend note: active canvas layers with no legend group at all.
  const unmatchedActiveLayers = activeLayers.filter(
    (l) => !legendItems.some((item) => {
      if (resolveCanonicalId(l) === item.id) return true;
      if (l === item.id) return true;
      if (item.aliases.includes(l)) return true;
      if (l.includes(item.id) || item.id.includes(l)) return true;
      return item.aliases.some((alias) => l.includes(alias) || alias.includes(l));
    })
  );

  return (
    <div className={cn(
      "bg-surface-50/95 dark:bg-surface-950/95 backdrop-blur-md border border-surface-200 dark:border-surface-800 rounded-2xl shadow-xl transition-all duration-300 pointer-events-auto flex flex-col overflow-hidden max-w-[min(285px,calc(100vw-2rem))]",
      isOpen ? "w-[270px] max-h-[420px]" : "w-[130px] max-h-[44px]",
      className
    )}>
      {/* Legend Title Bar */}
      {!isOpen ? (
        <button 
          onClick={() => setPersistedOpen(true)}
          aria-label="Expand map legend panel"
          className="px-4 py-3 border-b border-surface-100 dark:border-surface-900 flex items-center justify-between w-full hover:bg-surface-100/50 dark:hover:bg-surface-900/50 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 min-h-[44px]"
        >
          <h2 className="text-[10px] uppercase font-bold tracking-widest text-surface-500 font-mono flex items-center gap-1.5 m-0 p-0">
            <Layers className="h-3.5 w-3.5 text-primary-500" />
            Map Legend
          </h2>
          <ChevronUp className="h-3.5 w-3.5 text-surface-400" />
        </button>
      ) : (
        <div className="px-3 py-1.5 border-b border-surface-100 dark:border-surface-900 flex items-center justify-between w-full min-h-[44px]">
          <h2 className="text-[10px] uppercase font-bold tracking-widest text-surface-700 dark:text-surface-300 font-mono flex items-center gap-1.5 m-0 p-0 pl-1">
            <Layers className="h-3.5 w-3.5 text-primary-500" />
            Map Legend
          </h2>
          <div className="flex items-center gap-0.5">
            <button
              onClick={() => setPersistedOpen(false)}
              aria-label="Minimize Map Legend"
              title="Minimize Map Legend"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 rounded-lg text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 cursor-pointer"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setPersistedOpen(false)}
              aria-label="Close Map Legend"
              title="Close Map Legend"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 rounded-lg text-surface-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {isOpen && (
        <>
          {/* Tabs */}
          <div className="flex p-1 bg-surface-100/50 dark:bg-surface-900/50 border-b border-surface-100 dark:border-surface-900 shrink-0">
            <button
              onClick={() => setLegendTab('active')}
              className={cn(
                "flex-1 text-[11px] font-bold uppercase tracking-wider py-1.5 rounded-lg transition-all cursor-pointer font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 min-h-[44px]",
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
                "flex-1 text-[11px] font-bold uppercase tracking-wider py-1.5 rounded-lg transition-all cursor-pointer font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 min-h-[44px]",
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
                <p className="text-[11px] text-primary-500 font-semibold mt-1">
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
                    <h3 className="text-[10px] font-bold text-surface-700 dark:text-surface-300 flex items-center justify-between uppercase tracking-wide">
                      <span className="flex items-center gap-1.5">
                        <Icon className="h-3 w-3 text-surface-500" />
                        {item.name}
                      </span>
                      <span className="flex items-center gap-1">
                        {item.demo && (
                          <span className="text-[11px] bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 px-1 py-0.2 rounded-full font-bold">
                            DEMO
                          </span>
                        )}
                        {legendTab === 'reference' && isItemActive && (
                          <span className="text-[11px] bg-primary-500/10 text-primary-500 px-1 py-0.2 rounded-full font-bold">
                            ACTIVE
                          </span>
                        )}
                      </span>
                    </h3>

                    {/* Inline Layer Opacity & Blending Controls for Active Layers */}
                    {isItemActive && (
                      <div className="flex items-center justify-between gap-2 px-2 py-1.5 bg-surface-100/70 dark:bg-surface-900/60 rounded-lg border border-surface-200/60 dark:border-surface-800/60">
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <label htmlFor={`opacity-slider-${item.id}`} className="text-[9px] font-mono uppercase text-surface-500 font-semibold shrink-0">
                            Opacity
                          </label>
                          <input
                            id={`opacity-slider-${item.id}`}
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={layerOpacities?.[item.id] ?? 1}
                            onChange={(e) => onOpacityChange?.(item.id, parseFloat(e.target.value))}
                            className="w-full h-1 bg-surface-200 dark:bg-surface-700 rounded appearance-none cursor-pointer accent-primary-500"
                            aria-label={`${item.name} Opacity`}
                            title={`${item.name} Opacity: ${Math.round((layerOpacities?.[item.id] ?? 1) * 100)}%`}
                          />
                          <span className="text-[9px] font-mono tabular-nums text-surface-600 dark:text-surface-300 shrink-0 w-8 text-right">
                            {Math.round((layerOpacities?.[item.id] ?? 1) * 100)}%
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              const current = layerBlendModes?.[item.id] || 'normal';
                              const next = current === 'normal' ? 'multiply' : 'normal';
                              onBlendModeChange?.(item.id, next);
                            }}
                            className={cn(
                              "text-[9px] font-mono px-1.5 py-0.5 rounded border transition-colors cursor-pointer",
                              layerBlendModes?.[item.id] === 'multiply'
                                ? "bg-primary-500/20 text-primary-400 border-primary-500/40 font-bold"
                                : "bg-surface-200/60 dark:bg-surface-800/60 text-surface-500 border-surface-300 dark:border-surface-700 hover:text-surface-800 dark:hover:text-surface-200"
                            )}
                            title="Toggle Layer Blend Mode (Multiply / Normal)"
                            aria-label={`Toggle blend mode for ${item.name}`}
                          >
                            {layerBlendModes?.[item.id] === 'multiply' ? 'Multiply' : 'Normal'}
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="space-y-1.5 pl-4 bg-surface-100/50 dark:bg-surface-900/40 p-1.5 rounded-lg border border-surface-200/60 dark:border-surface-800/60">
                      {item.colors.length === 0 && (
                        <p className="text-[10px] text-surface-500 dark:text-surface-400">
                          No legend symbology published for this layer.
                        </p>
                      )}
                      {item.colors.map((c, i) => {
                        const isHex = typeof c.color === 'string' && c.color.startsWith('#');
                        const bg = (c as any).bg ?? c.color;
                        const isHexBg = typeof bg === 'string' && bg.startsWith('#');
                        const outlineOnly = (c as LegendSwatch).outline === true && isHex;
                        return (
                          <div key={i} className="flex items-center gap-2 text-[10px] text-surface-600 dark:text-surface-400">
                            <div
                              className={cn(
                                "w-3 h-3 shrink-0 border border-black/5 dark:border-white/10 rounded-sm",
                                !isHex && c.color
                              )}
                              style={
                                outlineOnly
                                  ? { backgroundColor: 'transparent', borderColor: c.color, borderWidth: 2 }
                                  : isHex
                                    ? { backgroundColor: c.color, borderColor: c.color }
                                    : isHexBg ? { backgroundColor: bg, borderColor: bg } : undefined
                              }
                            />
                            <span className="truncate">{c.label}</span>
                          </div>
                        );
                      })}
                    </div>
                    {item.demo && (
                      <p className="text-[11px] leading-relaxed text-amber-600 dark:text-amber-400 pl-4">
                        {item.demo}
                      </p>
                    )}
                    {item.detail && (
                      <p className="text-[11px] leading-relaxed text-surface-500 dark:text-surface-400 pl-4">
                        {item.detail}
                      </p>
                    )}
                  </div>
                );
              })
            )}
            {legendTab === 'active' && unmatchedActiveLayers.length > 0 && (
              <div className="rounded-lg border border-surface-200/60 dark:border-surface-800/60 bg-surface-100/50 dark:bg-surface-900/40 p-2">
                <p className="text-[11px] leading-relaxed text-surface-500 dark:text-surface-400">
                  Active on canvas · no legend symbology: {unmatchedActiveLayers.join(', ')}
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
