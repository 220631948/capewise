/** * ============================================================
 * FILE: src/components/map/LayerPanel.tsx
 * PURPOSE:
 *   Draggable, sortable panel that manages the map's data layers: visibility,
 *   ordering, and composition of drawing, annotation, and external layers.
 *   Integrates layer search, municipality filtering, and capability controls.
 *
 * RESPONSIBILITIES:
 *   - Render the layer list with drag-to-reorder (dnd-kit)
 *   - Toggle layer visibility and configure per-layer capabilities
 *   - Provide layer search and municipality filtering
 *   - Coordinate verified-location layers
 *   - Display untruncated full layer names on hover via title attributes and flexible containers
 *
 * ARCHITECTURE ROLE:
 *   Primary layer-management UI driving the map's layer stack and registry.
 *
 * KEY ELEMENTS:
 *   - LayerPanel component
 *   - SortableActiveLayerItem (dnd-kit sortable layer item)
 *   - MunicipalitySelector, AddLayerDialog sub-components
 *   - mapLayerRegistry, useVerifiedLocations
 *
 * DEPENDENCIES:
 *   - React (@dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities)
 *   - UI primitives (Button, Dialog, Input)
 *   - mapLayerRegistry, useVerifiedLocations hook
 *   - lucide-react icons; @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     Layer registry + visibility state.
 *   Output:
 *     Layer ordering/visibility updates applied to the map.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Split renderLayerGroup accordion header into two rows (row 1: icon + truncated title + chevron; row 2: active-count pill + sibling batch-toggle IconButton), tightened tracking-wider to tracking-wide, and replaced line-clamp-3 with min-w-0 flex-1 truncate + title={groupName} so category headings never clip mid-word at 1280x800.
 *   - 2026-11-07: Applied Refined Spatial Studio aesthetic (glassmorphic sticky search header, tabular-nums formatting, removed dark:bg-surface-100 inversion, cleaned prohibited text-white and border-black tokens).
 *   - 2026-10-28: Standardized group helper text to text-surface-700 to ensure automatic dark mode contrast flip (>=4.5:1).
 *   - Reordering updates z-order; capabilities gate per-layer tooling.
 *   - 2026-10-28: Removed breaking dark:bg-surface-900/800 and dark:bg-surface-950 overrides
 *     that caused white-on-white 2.65:1 contrast failures on category count badges (0/3, 0/4, 0/7).
 *     Restored natural CSS variable inversion for text-surface-700 / bg-surface-100.
 *   - Added ARIA accessible labels to drag handles, toggle buttons, and inputs.
 *   - Fixed layer label truncation with flex-1 min-w-0 layout and full-name hover title (R3).
 *   - 2026-10-04: R3 extended to GROUP headers, and the row restructured. The R3 fix had been
 *     applied to layer rows only, so all 9 group labels rendered at 9-18px of a measured
 *     125-228px requirement. Root cause was arithmetic, not the flex class: icon + label +
 *     count badge + chevron + a shrink-0 "Enable All" text button (~70px) cannot fit the
 *     ~250px dock content width. The batch control is now icon-only (Eye/EyeOff, full text
 *     retained in aria-label and title) and the label now wraps via line-clamp-3 instead of
 *     truncating, since ~86px of single-line width still clamped 125-228px names and clamp-2
 *     hid a third line that a horizontal overflow check cannot detect.
 *   - Deduplicate activeLayers on sortable list render to guarantee unique React keys.
 *   - 2026-09-04: opacity sliders + drag/toggle/export/clear controls wrapped to 44px
 *     targets with focus-visible rings (WCAG 2.2 AA).
 *   - 2026-09-04 review: sortable rows keyboard-operable (role=button on
 *     title item instead of parent row to prevent nested interactive controls);
 *     opacity slider given min 24px touch target (w-12 h-6 py-2.5) for WCAG 2.5.8.
 *   - 2026-09-04: Removed redundant aria-label on sortable row title item so
 *     accessible name matches visible text, eliminating Lighthouse label-content-name-mismatch.
 *   - 2026-09-05 a11y: visibility toggle buttons expose aria-label matching
 *     their Hide/Show title (icon-only buttons named for AT).
 *   - 2026-09-11 (Lighthouse Tier 0 / R1): Per-layer slider opacity updates coalesced via requestAnimationFrame into an opacityCallbackRef — at most one flush per frame to the latest callback — eliminating main-thread churn during high-frequency slider drags.
 *   - 2026-09-13: Panel layout refactor: search bar made sticky with backdrop-blur; scroll container upgraded to overscroll-contain; container hardened for react-resizable-panels id="layer-panel".
 *   - 2026-10-03: WCAG 2.2 AA color contrast hardening: geometry badges and legend overflows updated to text-surface-600 dark:text-surface-300; section helpers updated to text-surface-600 dark:text-surface-400.
 *   - 2026-10-26: Normalized sticky header border and background tokens to surface-200/dark:surface-100 to eliminate dark-mode white inversion.
 *   - 2026-12-05: Cadastral symbology slice — per-layer palette button opens SymbologyPanel in a dialog; configs live in the shared layerSymbologyStore so ActiveVectorLayer receives them; entry gated by layerDataRights (fail closed).
 *   - 2026-12-24: Replaced JSON.parse(JSON.stringify(layerData)) deep clone and linear override scan in handleExportLayer with single-pass Map-indexed shallow cloning via prepareLayerExportGeoJSON.
 *   - 2026-12-27: Replaced color-only 8px amber data-rights dot on the symbology trigger with a shape-coded warning StatusBadge icon indicator.
 *
 * AI AGENT NOTES:
 *   - Keep layer ids stable across reorders for MapLibre layer refs.
 * ============================================================
 */
import React, { useState, useEffect, useRef, useCallback } from "react";
import { Link } from "react-router";
import {
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  Layers,
  Map as MapIcon,
  Eye,
  EyeOff,
  LayoutTemplate,
  MapPin,
  FolderOpen,
  FileStack,
  Loader2,
  WifiOff,
  Filter,
  Globe,
  Plus,
  GripVertical,
  Download,
  Building2,
  Sparkles,
  Palette,
  Trash2
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { IconButton } from "@/components/ui/IconButton";
import { Switch } from "@/components/ui/Switch";
import { cn } from "@/lib/utils";
import { AddLayerDialog } from "./AddLayerDialog";
import { buildGeoJsonSourceContract, validateHttpUrl } from "@/utils/detectOGCService";
import { useToast } from "@/components/ui/useToast";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { ReorderControls } from "@/components/ui/ReorderControls";
import { MunicipalitySelector } from "./MunicipalitySelector";
import { getLayer, getLayerCapabilities, getLayersByCategory, layerDataRights } from "@/registry/mapLayerRegistry";
import type { UnifiedBaseStyle } from "@/types/spatial";
import type { RegistryLayerCategory } from "@/registry/mapLayerRegistry";
// LayerPanel baseMap prop now uses UnifiedBaseStyle (canonical per AGENTS.md §9)
import { useProfile } from "@/contexts/useProfile";
import { useTenantData, SUPPORTED_GIS_OVERLAY_ACCEPT } from "@/hooks/useTenantData";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useVerifiedLocations } from "@/hooks/useVerifiedLocations";
import { prepareLayerExportGeoJSON } from "@/lib/verifiedOverrides";
import { SymbologyPanel, type LayerSymbologyConfig } from "./SymbologyPanel";
import { useAuth } from "@/contexts/AuthContext";
import { useLayerSymbology } from "@/hooks/useLayerSymbology";
import { useLayerSymbologyStore } from "@/store/layerSymbologyStore";

const SortableActiveLayerItem = ({ id, name, layerInfo, onToggle, isSelected, onSelect, isActive = true, layerStatus, layerOpacities, onOpacityChange, onExport, symbologyConfig, onSymbologyClick, position, total, onMovePrev, onMoveNext }: any) => {
  // Rights badge driver: a dot on the palette button marks this layer as not
  // cleared for configurable symbology, so the state is visible before the
  // panel is opened rather than only inside it.
  const layerRights = layerDataRights(id);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  const caps = getLayerCapabilities(id);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-center gap-3 p-1.5 rounded-xl transition-colors",
        "bg-elevated/60 text-fg-primary border border-border-default/50",
        isSelected && "ring-2 ring-primary-500/50 bg-primary-500/10"
      )}
    >
      <div {...attributes} {...listeners} aria-label={`Drag to reorder ${name}`} className="cursor-grab hover:bg-muted rounded min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
        <GripVertical className="h-3.5 w-3.5 text-surface-400" />
      </div>
      {typeof position === 'number' && typeof total === 'number' && onMovePrev && onMoveNext && (
        <ReorderControls
          itemLabel={`${name} layer`}
          orientation="vertical"
          density="default"
          position={position}
          total={total}
          onMovePrev={onMovePrev}
          onMoveNext={onMoveNext}
        />
      )}
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onToggle(id); }}
        aria-label={`Toggle visibility for ${name}`}
        aria-pressed={Boolean(isActive)}
        title="Hide layer"
        className={cn("shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring", layerInfo?.color || "text-surface-700")}
      >
        <Eye className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => onSelect(id)}
        className="flex-1 min-w-0 text-xs font-medium flex flex-col items-start text-left cursor-pointer rounded px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring" 
        title={name}
      >
        <div className="flex items-center gap-1.5 w-full min-w-0">
          <span className="truncate flex-1 min-w-0 font-medium" title={name}>{name}</span>
          {layerStatus[id]?.loaded !== undefined && (
              <span className="text-[10px] text-fg-secondary bg-muted px-1.5 py-0.5 rounded-full shrink-0 font-mono tabular-nums ml-1">
                {layerStatus[id].loaded}{layerStatus[id].total ? ` / ${layerStatus[id].total}` : ''}
              </span>
          )}
          {layerStatus[id]?.loading && (
            <Loader2 className="h-3 w-3 animate-spin text-surface-400 shrink-0" aria-hidden="true" />
          )}
          {layerStatus[id]?.error && (
            <span className="text-[10px] text-state-error shrink-0" title={layerStatus[id]?.error || "Error"}>⚠️</span>
          )}
        </div>
      </button>
      <label htmlFor={`layer-opacity-control-${id}`} className="sr-only">{`Adjust opacity for ${name}`}</label>
      <span className="flex items-center min-h-[44px] min-w-[48px]" onClick={(e) => e.stopPropagation()}>
      <input
        id={`layer-opacity-control-${id}`}
        name={`layer-opacity-control-${id}`}
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={layerOpacities[id] ?? 1}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => { e.stopPropagation(); onOpacityChange(id, parseFloat(e.target.value)); }}
        className="w-12 h-6 py-2.5 bg-transparent rounded-full appearance-none cursor-pointer accent-primary-500 opacity-50 hover:opacity-100 focus-visible:opacity-100 transition-all duration-200 ease-in-out"
        title="Adjust opacity"
        aria-label={`Adjust opacity for ${name}`}
      />
      </span>
      {id !== 'user_drawings' && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (onExport) onExport(id, name);
          }}
          title="Export layer as GeoJSON"
          aria-label={`Export ${name} layer as GeoJSON`}
          className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded hover:bg-surface-200 text-surface-500 hover:text-surface-700 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <Download className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        onClick={(e) => {
          e.stopPropagation();
          onSymbologyClick?.(id);
        }}
        title={`Configure symbology for ${name}${layerRights === 'approved' ? '' : ' (data rights not cleared)'}`}
        aria-label={`Configure symbology for ${name}${layerRights === 'approved' ? '' : '. Data rights not cleared, symbology is read-only'}`}
        className={cn(
          "relative shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
          symbologyConfig
            ? "bg-primary-500/10 border border-primary-500/30 text-primary-500"
            : "bg-transparent text-surface-500 hover:text-surface-700 hover:bg-surface-100"
        )}
      >
        <Palette className="h-4 w-4" aria-hidden="true" />
        {layerRights !== 'approved' && (
          <StatusBadge
            state="warning"
            appearance="icon"
            size="sm"
            className="absolute top-1 right-1"
          />
        )}
      </button>
    </div>
  );
};

export interface CustomLayerSourceSummary {
  id: string;
  label?: string;
  name?: string;
  type?: string;
}

const EMPTY_CUSTOM_SOURCES: CustomLayerSourceSummary[] = [];

interface LayerPanelProps {
  className?: string;
  activeLayers: string[];
  selectedLayerId?: string | null;
  onToggleLayer: (layerId: string) => void;
  onSelectLayer: (layerId: string | null) => void;
  onReorderActiveLayers?: (layers: string[]) => void;
  baseMap?: UnifiedBaseStyle;
  setBaseMap?: (v: UnifiedBaseStyle) => void;
  // compat: callers with narrower string unions can pass Dispatch<SetStateAction<...>>
  // the implementation only calls with the 4 legacy values, so widening is safe
  is3DMap?: boolean;
  setIs3DMap?: (v: boolean) => void;
  mapTheme?: string;
  setMapTheme?: (v: any) => void;
  showHillshade?: boolean;
  setShowHillshade?: (v: boolean) => void;
  historicalYear?: number | null;
  setHistoricalYear?: (v: number | null) => void;
  layerOpacities?: Record<string, number>;
  onOpacityChange?: (layerId: string, opacity: number) => void;
  customSources?: CustomLayerSourceSummary[];
  onRemoveCustomSource?: (sourceId: string) => void;
  showProjectPulse?: boolean;
  setShowProjectPulse?: (v: boolean) => void;
  showSuburbChoropleth?: boolean;
  setShowSuburbChoropleth?: (v: boolean) => void;
  suburbChoroplethLoading?: boolean;
  suburbChoroplethError?: string | null;
  importedLayersLoading?: boolean;
  showInlineHeader?: boolean;
}

export const LayerPanel = React.memo<LayerPanelProps>(({
  className,
  activeLayers,
  selectedLayerId,
  onToggleLayer,
  onSelectLayer,
  onReorderActiveLayers,
  baseMap = "hybrid" as UnifiedBaseStyle,
  setBaseMap = (_v: UnifiedBaseStyle) => {},
  is3DMap = false,
  setIs3DMap = (v: boolean) => {},
  mapTheme = 'analyst-neutral',
  setMapTheme = (v: any) => {},
  showHillshade = false,
  setShowHillshade = (v: boolean) => {},
  showProjectPulse = true,
  setShowProjectPulse = (v: boolean) => {},
  showSuburbChoropleth = false,
  setShowSuburbChoropleth = (v: boolean) => {},
  suburbChoroplethLoading = false,
  suburbChoroplethError = null,
  importedLayersLoading = false,
  historicalYear = null,
  setHistoricalYear = (v: number | null) => {},
  layerOpacities = {},
  onOpacityChange = (layerId: string, opacity: number) => {},
  customSources = EMPTY_CUSTOM_SOURCES,
  onRemoveCustomSource,
  showInlineHeader = false
}: LayerPanelProps) => {
  const pendingOpacityRef = useRef<Map<string, number>>(new Map());
  const opacityRafRef = useRef<number | null>(null);
  const opacityCallbackRef = useRef(onOpacityChange);
  opacityCallbackRef.current = onOpacityChange;
  const [isOpen, setIsOpen] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({
    activeLayers: false,
    municipalityFilter: true,
    basemaps: true,
  });

  const toggleSection = (section: string) => {
    setCollapsedSections(prev => ({
      ...prev,
      [section]: !prev[section]
    }));
  };

  const [layerStatus, setLayerStatus] = useState<Record<string, { loading: boolean; error: string | null; loaded?: number; total?: number | null }>>({});
  const [isAddLayerOpen, setIsAddLayerOpen] = useState(false);
  const { profile } = useProfile();
  const { toast } = useToast();
  const { importGeoJSON, isImporting } = useTenantData();
  const { verifiedLocations } = useVerifiedLocations();
  const { user } = useAuth();
  const { loadSymbology, saveSymbology } = useLayerSymbology(user?.uid);

  // Symbology panel state. Configs live in the shared store so the map renderer
  // receives them; this component is only the editor. fields/sampleValues are
  // published by ActiveVectorLayer from the data it actually loaded.
  const layerSymbologyConfigs = useLayerSymbologyStore((state) => state.configs);
  const setStoredConfig = useLayerSymbologyStore((state) => state.setConfig);
  const publishedFields = useLayerSymbologyStore((state) => state.fields);
  const publishedSampleValues = useLayerSymbologyStore((state) => state.sampleValues);
  const [symbologyLayerId, setSymbologyLayerId] = useState<string | null>(null);
  const [isSymbologyOpen, setIsSymbologyOpen] = useState(false);

  const handleSymbologyChange = useCallback(async (layerId: string, config: LayerSymbologyConfig) => {
    setStoredConfig(layerId, config);
    if (user) {
      try {
        await saveSymbology(layerId, config);
      } catch {
        // Save failed locally but config is still in local state; offline sync will handle it
      }
    }
  }, [user, saveSymbology, setStoredConfig]);

  const openSymbology = useCallback(async (layerId: string) => {
    setSymbologyLayerId(layerId);
    setIsSymbologyOpen(true);
    if (user) {
      try {
        const saved = await loadSymbology(layerId);
        if (saved) {
          setStoredConfig(layerId, saved);
        }
      } catch {
        // Load failed; panel opens with empty config
      }
    }
  }, [user, loadSymbology, setStoredConfig]);

  const closeSymbology = useCallback(() => {
    setIsSymbologyOpen(false);
    setSymbologyLayerId(null);
  }, []);

  const [showUrlImportModal, setShowUrlImportModal] = useState(false);
  const [customGeoJsonUrl, setCustomGeoJsonUrl] = useState('');

  // Handle adding custom layers from URLs
  const handleAddCustomSource = (source: any) => {
    window.dispatchEvent(new CustomEvent('map:add-custom-source', { detail: source }));
  };

  const handleDeleteCustomSource = (sourceId: string) => {
    if (onRemoveCustomSource) {
      onRemoveCustomSource(sourceId);
    } else {
      window.dispatchEvent(new CustomEvent('map:remove-custom-source', { detail: { id: sourceId } }));
    }
  };

  useEffect(() => {
    const handleStatus = (e: any) => {
       const { id, loading, error, loaded, total } = e.detail;
       setLayerStatus(prev => ({
         ...prev,
         [id]: { loading, error, loaded, total }
       }));
    };
    window.addEventListener('vector-layer-status', handleStatus);
    return () => window.removeEventListener('vector-layer-status', handleStatus);
  }, []);

  const handleExportLayer = (id: string, name: string) => {
    const w = window as any;
    const layerData = w.vectorActiveLayersData?.[id];
    if (!layerData) {
      toast({
        title: "Export Failed",
        description: `No active metadata/features loaded for "${name}" in the current viewport yet. Please pan, zoom, or ensure features have loaded on screen before conducting exports.`,
        variant: "warning",
      });
      return;
    }

    try {
      const exportedData = prepareLayerExportGeoJSON(layerData, id, verifiedLocations);

      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(exportedData, null, 2));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute("href", dataStr);
      downloadAnchor.setAttribute("download", `${name.toLowerCase().replace(/\s+/g, '_')}_export.geojson`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
    } catch (err: any) {
      console.error("Export failed:", err);
      toast({
        title: "Export Failed",
        description: "Failed to compile GeoJSON export file.",
        variant: "destructive",
      });
    }
  };

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('layerPanelOpenGroups');
      if (saved) return JSON.parse(saved);
    } catch (e) { console.warn(e); }
    return {
      "Active Layers": true,
      "Cadastre Layers": true,
      "Western Cape": true
    };
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id && onReorderActiveLayers) {
      const oldIndex = activeLayers.indexOf(active.id as string);
      const newIndex = activeLayers.indexOf(over.id as string);
      const newLayers = arrayMove(activeLayers, oldIndex, newIndex);
      onReorderActiveLayers(newLayers);
    }
  };

  const handleMoveActiveLayer = (layerId: string, direction: -1 | 1) => {
    if (!onReorderActiveLayers) return;
    const uniqueLayers = Array.from(new Set(activeLayers));
    const oldIndex = uniqueLayers.indexOf(layerId);
    const newIndex = oldIndex + direction;
    if (oldIndex === -1 || newIndex < 0 || newIndex >= uniqueLayers.length) return;
    onReorderActiveLayers(arrayMove(uniqueLayers, oldIndex, newIndex));
  };

  const getLayerInfo = (id: string) => {
    const customMatch = customSources.find(s => s.id === id);
    if (customMatch) {
      return {
        id,
        name: customMatch.label || customMatch.name || id,
        color: 'text-primary-500',
      };
    }
    // Canonical registry is the single source of truth; fallback keeps legacy ids resolvable.
    try {
      const canonical = getLayer(id);
      if (canonical) {
        const colorByCategory: Record<string, string> = {
          cadastre: 'text-layer-cadastre',
          zoning: 'text-layer-zoning',
          landuse: 'text-layer-landuse',
          infrastructure: 'text-layer-infrastructure',
          environment: 'text-layer-environment',
          risk: 'text-layer-risk',
          transport: 'text-layer-transport',
        };
        return {
          id,
          name: canonical.name,
          color: colorByCategory[canonical.category] ?? 'text-surface-700',
          category: canonical.category,
          legend: canonical.legend,
          style: canonical.style,
        };
      }
    } catch {
      // fall through to hardcoded fallback
    }
    const allLayers = [
      { id: 'erf_boundaries', name: 'City of Cape Town (ERF)', color: 'text-layer-cadastre' },
      { id: 'general_plans', name: 'General Plans', color: 'text-layer-cadastre' },
      { id: 'zoning_dms', name: 'Zonal Data (DMS base)', color: 'text-layer-zoning' },
      { id: 'land_use_overlay', name: 'Land Use Overlay', color: 'text-layer-landuse' },
      { id: 'infrastructure_overlay', name: 'Infrastructure Grid', color: 'text-layer-infrastructure' },
      { id: 'zoning_overlay', name: 'Zoning Overlays', color: 'text-layer-zoning' },
      { id: 'sdf', name: 'Spatial Development Framework', color: 'text-layer-risk' },
      { id: 'contours', name: 'Topographic Contours', color: 'text-layer-environment' },
      { id: 'flood_zones', name: 'Flood Risk Zones', color: 'text-layer-risk' },
      { id: 'osm_geofabrik_sa', name: 'OSM Base (South Africa)', color: 'text-layer-landuse' },
      { id: 'wcgp-cadastre-vector', name: 'Western Cape Cadastre', color: 'text-layer-cadastre' },
      { id: 'wcgp-zoning', name: 'Western Cape Zoning', color: 'text-layer-zoning' },
      { id: 'wcgp-topo', name: 'Western Cape Topographic Map', color: 'text-layer-environment' },
      { id: 'imported_geojson', name: 'Imported GeoJSON', color: 'text-primary-500' },
      { id: 'building_heights', name: '3D Building Heights', color: 'text-layer-zoning' },
      { id: 'drone_ortho', name: 'Drone Orthophoto Mosaic', color: 'text-layer-environment' },
      { id: 'shared_annotations', name: 'Shared Annotation Layers', color: 'text-primary-500' },
      { id: 'schools', name: 'Schools', color: 'text-layer-infrastructure' },
      { id: 'health_care', name: 'Health Care', color: 'text-layer-cadastre' },
      { id: 'train_stations', name: 'Train Stations', color: 'text-layer-transport' },
      { id: 'libraries', name: 'Libraries', color: 'text-layer-infrastructure' },
      { id: 'user_drawings', name: 'My Drawings', color: 'text-layer-infrastructure' },
      { id: 'development_applications', name: 'Development Applications', color: 'text-layer-risk' },
      { id: 'crime_heatmap', name: 'Crime Heatmap', color: 'text-layer-risk' },
    ];
    return allLayers.find(l => l.id === id) || { id, name: id, color: 'text-surface-700' };
  };

  useEffect(() => {
    localStorage.setItem('layerPanelOpenGroups', JSON.stringify(openGroups));
  }, [openGroups]);

  const renderLayerGroup = (
    groupName: string,
    icon: React.ReactNode,
    helperText: string,
    layers: Array<{ id: string; name: string; color: string }>,
  ) => {
    const isGroupOpen = openGroups[groupName] ?? false;
    
    const handleToggleGroup = (e: React.MouseEvent) => {
      e.preventDefault();
      setOpenGroups(prev => ({
        ...prev,
        [groupName]: !prev[groupName]
      }));
    };

    const filteredLayers = layers.filter(layer => 
      layer.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (layer.id.toLowerCase().includes(searchTerm.toLowerCase()))
    );

    if (searchTerm && filteredLayers.length === 0) return null;

    const layersToRender = searchTerm ? filteredLayers : layers;
    
    const activeInGroupCount = layersToRender.filter(l => activeLayers.includes(l.id)).length;
    const isAllActive = activeInGroupCount === layersToRender.length && layersToRender.length > 0;

    const handleBatchToggleGroup = (e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      if (isAllActive) {
        // Deactivate all in group
        layersToRender.forEach(l => {
          if (activeLayers.includes(l.id)) {
            onToggleLayer(l.id);
          }
        });
      } else {
        // Activate all in group
        layersToRender.forEach(l => {
          if (!activeLayers.includes(l.id)) {
            onToggleLayer(l.id);
          }
        });
      }
    };

    const groupIsOpen = searchTerm ? true : isGroupOpen;

    return (
      <div className="group">
        {/*
          A11y fix (axe "nested-interactive", 8 serious nodes on /app/map): the group
          header used to be a <div role="button"> that *contained* the Enable/Disable
          All <button>. role=button may not have interactive descendants, so the inner
          control was unreachable as a distinct accessible node. The header is now a
          real <button> and the batch control is its sibling, which also removes the
          e.target!==e.currentTarget keyboard guard this structure used to need.
        */}
        <div className="mb-1 space-y-1">
          <div className="flex items-center">
            <button
              type="button"
              onClick={handleToggleGroup}
              aria-expanded={groupIsOpen}
              title={helperText}
              className="min-h-6 w-full flex items-center gap-1.5 min-w-0 text-xs font-bold uppercase tracking-wide text-surface-500 cursor-pointer select-none hover:text-fg-secondary transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded py-0.5 [&>svg]:shrink-0"
            >
              {icon}
              <span
                data-layer-group-heading="true"
                title={groupName}
                className="min-w-0 flex-1 whitespace-normal break-words leading-tight"
              >
                {groupName}
              </span>
              <ChevronRight className={cn("h-3.5 w-3.5 transition-transform shrink-0 text-surface-400 ml-auto", groupIsOpen && "rotate-90")} />
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 pl-5 pr-0.5">
            <span className={cn(
              "text-[10px] font-semibold px-1.5 py-0.5 rounded-full font-mono tabular-nums shrink-0",
              activeInGroupCount > 0 ? "bg-primary-500/10 text-primary-600 dark:text-primary-400 font-bold" : "text-fg-secondary bg-muted"
            )}>
              {activeInGroupCount}/{layersToRender.length}
            </span>
            <IconButton
              type="button"
              size="compact"
              icon={isAllActive ? EyeOff : Eye}
              label={`${isAllActive ? "Disable All" : "Enable All"} layers in ${groupName}`}
              title={isAllActive ? `Disable All layers in ${groupName}` : `Enable All layers in ${groupName}`}
              onClick={handleBatchToggleGroup}
              className="rounded border border-surface-200 hover:border-primary-300 text-surface-600 hover:text-primary-600 bg-surface-50 shadow-2xs"
            />
          </div>
        </div>
        {!searchTerm && (
          <p className="text-[10px] text-surface-700 mb-2 leading-tight px-1 ml-5 font-medium">
            {helperText}
          </p>
        )}
        {groupIsOpen && (
        <div className="space-y-0.5 ml-1">
          {layersToRender.map((layer) => {
            const isActive = activeLayers.includes(layer.id);
            const isSelected = selectedLayerId === layer.id;
            const caps = getLayerCapabilities(layer.id);
            return (
              <div
                key={layer.id}
                className={cn(
                  "flex items-center gap-3 p-1.5 rounded-md transition-all duration-300 ease-in-out border border-transparent hover:translate-x-0.5",
                  isActive
                    ? "bg-surface-50 text-surface-900 border-surface-200/50"
                    : "hover:bg-surface-50 text-surface-700",
                  isSelected && "ring-2 ring-primary-500/50 bg-primary-500/10"
                )}
              >
                <button
                  type="button"
                  onClick={() => onToggleLayer(layer.id)}
                  title={isActive ? "Hide layer" : "Show layer"}
                  aria-label={isActive ? `Hide ${layer.name}` : `Show ${layer.name}`}
                  aria-pressed={isActive}
                  className={cn(
                    "shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-sm transition-all duration-300 ease-in-out transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    isActive
                      ? layer.color
                      : "text-surface-300 hover:text-surface-500",
                  )}
                >
                  <span className={cn("inline-block transition-transform duration-300", isActive ? "rotate-0 scale-100" : "rotate-45 scale-95")} aria-hidden="true">
                    {isActive ? (
                      <Eye className="h-4 w-4" />
                    ) : (
                      <EyeOff className="h-4 w-4" />
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectLayer(layer.id)}
                  aria-pressed={isSelected}
                  className="flex-1 min-w-0 text-xs font-medium flex flex-col items-start text-left cursor-pointer rounded px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title={layer.name}
                >
                  <div className="flex items-center gap-1.5 w-full min-w-0">
                    <span className="truncate flex-1 min-w-0 font-medium" title={layer.name}>
                      {layer.name}
                    </span>
                    {isActive && layerStatus[layer.id]?.loaded !== undefined && (
                       <span className="text-[10px] text-fg-secondary bg-muted px-1.5 py-0.5 rounded-full shrink-0 font-mono tabular-nums ml-1">
                         {layerStatus[layer.id].loaded}{layerStatus[layer.id].total ? ` / ${layerStatus[layer.id].total}` : ''}
                       </span>
                    )}
                    {isActive && layerStatus[layer.id]?.loading && (
                      <Loader2 className="h-3 w-3 animate-spin text-surface-400 shrink-0" />
                    )}
                    {isActive && layerStatus[layer.id]?.error && (
                      <span className="text-[10px] text-state-error shrink-0" title={layerStatus[layer.id]?.error || "Error"}>⚠️</span>
                    )}
                  </div>
                  {caps && (
                    <div className="flex items-center gap-1 mt-0.5">
                      {caps.supportsOffline && <span title="Supports Offline Cache"><WifiOff className="h-2.5 w-2.5 text-surface-400" /></span>}
                      {caps.supportsFiltering && <span title="Supports Municipality Filtering"><Filter className="h-2.5 w-2.5 text-surface-400" /></span>}
                      {caps.geometryType && <span className="text-[11px] text-surface-700 px-1 border border-surface-300 rounded font-medium">{caps.geometryType}</span>}
                    </div>
                  )}
                  {isSelected && (() => {
                    const lg = getLayer(layer.id)?.legend as any;
                    if (!lg || typeof lg === 'string') return null;
                    if (!lg.items || lg.items.length === 0) return null;
                    return (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {lg.items.slice(0, 4).map((it: any, idx: number) => (
                          <span key={idx} className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-full border border-surface-200 bg-surface-50 text-surface-700">
                            {it.color && <span className="w-2 h-2 rounded-sm shrink-0 border border-surface-900/10 dark:border-surface-100/10" style={{ backgroundColor: it.color }} />}
                            {it.label}
                          </span>
                        ))}
                        {lg.items.length > 4 && <span className="text-[11px] text-fg-secondary font-medium">+{lg.items.length - 4}</span>}
                      </div>
                    );
                  })()}
                </button>
                {/* Opacity slider */}
                {isActive && (
                  <>
                    <label htmlFor={`layer-active-opacity-${layer.id}`} className="sr-only">{`Adjust opacity for ${layer.name || layer.id}`}</label>
                    <span className="flex items-center min-h-[44px]" onClick={(e) => e.stopPropagation()}>
                    <input
                      id={`layer-active-opacity-${layer.id}`}
                      name={`layer-active-opacity-${layer.id}`}
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={layerOpacities[layer.id] ?? 1}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        e.stopPropagation();
                        pendingOpacityRef.current.set(layer.id, parseFloat(e.target.value));
                        if (opacityRafRef.current !== null) {
                          return;
                        }
                        opacityRafRef.current = requestAnimationFrame(() => {
                          opacityRafRef.current = null;
                          if (pendingOpacityRef.current.size === 0) {
                            return;
                          }
                          const pending = new Map(pendingOpacityRef.current);
                          pendingOpacityRef.current.clear();
                          pending.forEach((opacity, layerId) => opacityCallbackRef.current(layerId, opacity));
                        });
                      }}
                      className="w-12 h-1 bg-surface-200 rounded-full appearance-none cursor-pointer accent-primary-500 opacity-50 hover:opacity-100 focus-visible:opacity-100 transition-all duration-200 ease-in-out"
                      title="Adjust opacity"
                      aria-label={`Adjust opacity for ${layer.id}`}
                    />
                    </span>
                  </>
                )}
              </div>
            );
          })}
        </div>
        )}
      </div>
    );
  };

  if (showInlineHeader && !isOpen) {
    return (
      <div
        className={cn(
          "bg-surface-50 border-r border-surface-200 shadow-sm flex flex-col p-2",
          className,
        )}
      >
        <IconButton
          type="button"
          variant="ghost"
          size="md"
          icon={ChevronRight}
          label="Expand layers panel"
          title="Expand layers"
          aria-expanded={isOpen}
          aria-controls="layer-panel-body"
          onClick={() => setIsOpen(true)}
          className="text-surface-500 hover:text-surface-900"
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "w-full bg-surface-50 flex flex-col h-full z-status transition-all",
        className,
      )}
    >
      {showInlineHeader && (
        <div className="h-14 flex items-center justify-between px-4 border-b border-surface-200 shrink-0">
          <div className="flex items-center gap-2 font-semibold text-surface-900">
            <Layers className="h-4 w-4 text-surface-500" />
            <span>Workspace Layers</span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setIsAddLayerOpen(true)}
            className="text-surface-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
            aria-label="Add custom layer"
            title="Add custom layer"
          >
            <Plus className="h-5 w-5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setIsOpen(false)}
            aria-label="Collapse layer panel"
            aria-expanded={isOpen}
            aria-controls="layer-panel-body"
            className="-mr-2 text-surface-400 hover:text-surface-900"
          >
            <ChevronLeft className="h-5 w-5" />
          </Button>
        </div>
      )}

      {isAddLayerOpen && (
        <AddLayerDialog 
          onClose={() => setIsAddLayerOpen(false)} 
          onAdd={handleAddCustomSource} 
        />
      )}


      <div className="sticky top-0 z-controls px-2.5 py-2 border-b border-border-default/70 flex items-center gap-2 bg-elevated/90 backdrop-blur-md">
        <div className="relative flex-1 group">
          <label htmlFor="layer-panel-search" className="sr-only">Search layers</label>
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-surface-400 group-focus-within:text-primary-500 transition-colors" />
          <input
            id="layer-panel-search"
            name="layer-panel-search"
            type="text"
            placeholder="Search layers..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-8 pr-8 py-2 min-h-[44px] bg-elevated border border-border-control/70 rounded-xl text-xs outline-none focus:ring-1 focus:ring-primary-500/30 focus:border-primary-500/50 transition-all font-medium placeholder:text-fg-placeholder placeholder:opacity-100 text-fg-primary"
            aria-label="Search layers"
          />
          {searchTerm && (
            <button 
              onClick={() => setSearchTerm("")}
              aria-label="Clear search query"
              className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center hover:bg-muted/60 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <X className="h-3 w-3 text-surface-400 hover:text-fg-secondary" />
            </button>
          )}
        </div>
      </div>

      <div id="layer-panel-body" className="flex-1 overflow-y-auto overscroll-contain px-2.5 py-4 space-y-6">
        {/* Active Layers Section (Drag to Reorder) */}
        {!searchTerm && activeLayers.length > 0 && (
          <section className="bg-surface-50 -mx-2.5 px-2.5 py-3 border-y border-surface-200">
             <button
               type="button"
               onClick={() => toggleSection('activeLayers')}
               aria-expanded={!collapsedSections.activeLayers}
               aria-controls="layer-panel-section-active-layers"
               className="min-h-6 w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-surface-500 mb-1 hover:text-surface-700 transition-colors"
             >
               <span className="flex items-center gap-2">
                 <Layers className="h-3.5 w-3.5" />
                 Active Layers
               </span>
               <ChevronRight className={cn("h-4 w-4 transition-transform text-surface-400", !collapsedSections.activeLayers && "rotate-90")} />
             </button>
             {!collapsedSections.activeLayers && (
               <div id="layer-panel-section-active-layers" className="mt-2 animate-fadeIn">
                 <p className="text-[10px] text-fg-secondary mb-2 leading-tight px-1">
                   Drag layers to reorder them on the map. Top layers render above bottom layers.
                 </p>
                 <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                   <SortableContext items={Array.from(new Set(activeLayers))} strategy={verticalListSortingStrategy}>
                     <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2 p-2 mb-1 bg-primary-50 border border-primary-100 rounded-lg">
                           <div className="flex items-center gap-2 min-w-0">
                              <div className="w-2 h-2 rounded-full bg-primary-500 animate-ping shrink-0" />
                              <label htmlFor="layer-panel-project-pulse" className="text-[10px] font-bold text-primary-700 uppercase tracking-tight cursor-pointer">Spatial Project Pulse</label>
                           </div>
                           <Switch
                             id="layer-panel-project-pulse"
                             checked={showProjectPulse}
                             onCheckedChange={setShowProjectPulse}
                             aria-label="Toggle Spatial Project Pulse"
                           />
                        </div>
                        <div className="flex items-center justify-between gap-2 p-2 mb-1 bg-primary-50 dark:bg-primary-950 border border-primary-100 dark:border-primary-800 rounded-lg">
                           <div className="flex flex-col gap-0.5 min-w-0">
                              <label htmlFor="layer-panel-suburb-choropleth" className="text-[10px] font-bold text-primary-700 dark:text-primary-300 uppercase tracking-tight cursor-pointer">
                                Suburb Valuation Choropleth
                              </label>
                              <span className={cn(
                                "text-[11px] leading-tight",
                                suburbChoroplethError
                                  ? "text-state-error"
                                  : "text-primary-600/80 dark:text-primary-400/80"
                              )}>
                                {suburbChoroplethLoading
                                  ? 'Loading boundaries...'
                                  : suburbChoroplethError
                                    ? `Unavailable: ${suburbChoroplethError}`
                                    : 'GV2025 municipal roll - indicative'}
                              </span>
                           </div>
                           <Switch
                             id="layer-panel-suburb-choropleth"
                             checked={showSuburbChoropleth}
                             onCheckedChange={setShowSuburbChoropleth}
                             aria-label="Toggle Suburb Valuation Choropleth"
                           />
                        </div>
                       {Array.from(new Set(activeLayers)).map((id, idx, arr) => {
                         const layerInfo = getLayerInfo(id);
                         return (
                           <SortableActiveLayerItem 
                             key={id}
                             id={id}
                             name={layerInfo.name}
                             layerInfo={layerInfo}
                             onToggle={onToggleLayer}
                             isSelected={selectedLayerId === id}
                             onSelect={onSelectLayer}
                             isActive={true}
                             layerStatus={layerStatus}
                             layerOpacities={layerOpacities}
                             onOpacityChange={onOpacityChange}
                             onExport={handleExportLayer}
                             symbologyConfig={layerSymbologyConfigs[id]}
                             onSymbologyClick={openSymbology}
                             position={idx + 1}
                             total={arr.length}
                             onMovePrev={() => handleMoveActiveLayer(id, -1)}
                             onMoveNext={() => handleMoveActiveLayer(id, 1)}
                           />
                         );
                       })}
                     </div>
                   </SortableContext>
                 </DndContext>
               </div>
             )}
          </section>
        )}

        {/* Municipality Filter Section */}
        {!searchTerm && (
          <section className="border-b border-surface-100 pb-2">
             <button
               type="button"
               onClick={() => toggleSection('municipalityFilter')}
               aria-expanded={!collapsedSections.municipalityFilter}
               aria-controls="layer-panel-section-municipality-filter"
               className="min-h-6 w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-surface-500 mb-1 hover:text-surface-700 transition-colors"
             >
               <span className="flex items-center gap-2">
                 <MapPin className="h-3.5 w-3.5" />
                 Municipality Filter
               </span>
               <ChevronRight className={cn("h-4 w-4 transition-transform text-surface-400", !collapsedSections.municipalityFilter && "rotate-90")} />
             </button>
             {!collapsedSections.municipalityFilter && (
               <div id="layer-panel-section-municipality-filter" className="mt-2 animate-fadeIn">
                 <p className="text-[10px] text-fg-secondary mb-2 leading-tight px-1 font-medium">
                   Isolate features by municipality boundary.
                 </p>
                 <MunicipalitySelector />
               </div>
             )}
          </section>
        )}

        {/* Basemap Section */}
        {!searchTerm && (
          <section className="border-b border-surface-100 pb-2">
             <button
               type="button"
               onClick={() => toggleSection('basemaps')}
               aria-expanded={!collapsedSections.basemaps}
               aria-controls="layer-panel-section-basemaps"
               className="min-h-6 w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-surface-500 mb-1 hover:text-surface-700 transition-colors"
             >
               <span className="flex items-center gap-2">
                 <LayoutTemplate className="h-3.5 w-3.5" />
                 Basemap & layout options
               </span>
               <ChevronRight className={cn("h-4 w-4 transition-transform text-surface-400", !collapsedSections.basemaps && "rotate-90")} />
             </button>
             {!collapsedSections.basemaps && (
               <div id="layer-panel-section-basemaps" className="mt-3 space-y-4 animate-fadeIn">
                 <p className="text-[10px] text-fg-secondary mb-2 leading-tight px-1 font-medium">
                   Base contextual map style.
                 </p>
                 <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                   <button 
                     type="button"
                     onClick={() => setBaseMap('roadmap')}
                     aria-pressed={baseMap === 'roadmap'}
                     className={cn("border-2 rounded-md overflow-hidden relative group", baseMap === 'roadmap' ? "border-primary-500" : "border-transparent hover:border-surface-300")}
                   >
                     <div className="aspect-video bg-surface-100 flex items-center justify-center bg-[url('https://www.transparenttextures.com/patterns/cubes.png')]">
                       <LayoutTemplate className="h-4 w-4 text-surface-400" />
                     </div>
                     <div className="absolute inset-x-0 bottom-0 bg-surface-50/90 text-[10px] font-medium py-1 px-1 border-t border-surface-200">
                       Roadmap
                     </div>
                   </button>
                   <button
                     type="button"
                     onClick={() => setBaseMap('terrain')}
                     aria-pressed={baseMap === 'terrain'}
                     className={cn("border-2 rounded-md overflow-hidden relative group transition-colors", baseMap === 'terrain' ? "border-primary-500" : "border-transparent hover:border-surface-300 opacity-80 hover:opacity-100")}
                     title="Topographic terrain map"
                   >
                     <div className="aspect-video flex items-center justify-center relative bg-state-success-bg">
                       <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/clean-textile.png')] opacity-30"></div>
                       <LayoutTemplate className="h-4 w-4 text-state-success relative z-status" />
                     </div>
                     <div className="absolute inset-x-0 bottom-0 bg-surface-50/90 text-surface-900 text-[10px] font-medium py-1 px-1 border-t border-surface-200">
                       Terrain
                     </div>
                   </button>
                   <button
                     type="button"
                     onClick={() => setBaseMap('hybrid')}
                     aria-pressed={baseMap === 'hybrid'}
                     className={cn("border-2 rounded-md overflow-hidden relative group transition-colors", baseMap === 'hybrid' ? "border-primary-500" : "border-transparent hover:border-surface-300 opacity-80 hover:opacity-100")}
                     title="Satellite imagery with labels"
                   >
                     <div className="aspect-video bg-overlay-scrim flex items-center justify-center relative">
                       <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] opacity-30"></div>
                       <Eye className="h-4 w-4 text-overlay-fg/80 relative z-status" />
                     </div>
                     <div className="absolute inset-x-0 bottom-0 bg-overlay-scrim/90 text-overlay-fg text-[10px] font-medium py-1 px-1 border-t border-overlay-fg/15">
                       Hybrid
                     </div>
                   </button>
                   <button
                     type="button"
                     onClick={() => setBaseMap('satellite')}
                     aria-pressed={baseMap === 'satellite'}
                     className={cn("border-2 rounded-md overflow-hidden relative group transition-colors", baseMap === 'satellite' ? "border-primary-500" : "border-transparent hover:border-surface-300 opacity-80 hover:opacity-100")}
                     title="Satellite imagery (no labels)"
                   >
                     <div className="aspect-video bg-overlay-scrim flex items-center justify-center relative">
                       <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] opacity-40"></div>
                       <EyeOff className="h-4 w-4 text-overlay-fg/75 relative z-status" />
                     </div>
                     <div className="absolute inset-x-0 bottom-0 bg-overlay-scrim/90 text-overlay-fg text-[10px] font-medium py-1 px-1 border-t border-overlay-fg/15">
                       Satellite
                     </div>
                   </button>
                 </div>
                 
                 <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 px-1">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <label htmlFor="layer-panel-terrain-hillshade" className="text-xs font-semibold text-surface-700 cursor-pointer truncate">Terrain Hillshade</label>
                      <Switch
                        id="layer-panel-terrain-hillshade"
                        checked={showHillshade}
                        onCheckedChange={setShowHillshade}
                        aria-label="Terrain hillshade"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <label htmlFor="layer-panel-3d-mode" className="text-xs font-semibold text-surface-700 font-medium cursor-pointer truncate">3D Mode</label>
                      <Switch
                        id="layer-panel-3d-mode"
                        checked={is3DMap}
                        onCheckedChange={setIs3DMap}
                        aria-label="3D map mode"
                      />
                    </div>
                 </div>
                 
                 <div className="mt-3 px-1 flex flex-col gap-1.5">
                    <span className="text-xs font-semibold text-surface-700">Vector Theme</span>
                    <div className="flex gap-1.5">
                       {[
                          { id: 'analyst-neutral', label: 'Neutral' },
                          { id: 'dark-intelligence', label: 'Dark' },
                          { id: 'high-contrast-review', label: 'High Contrast' }
                       ].map(t => (
                          <button
                             key={t.id}
                             type="button"
                             onClick={() => setMapTheme(t.id)}
                             aria-pressed={mapTheme === t.id}
                             className={cn(
                                "min-h-6 flex-1 py-1 px-2 text-[10px] font-bold rounded-md transition-all border",
                                mapTheme === t.id ? "bg-surface-800 text-surface-100 border-surface-800 shadow-sm" : "bg-surface-50 text-surface-600 border-surface-200 hover:bg-surface-100"
                             )}
                          >
                             {t.label}
                          </button>
                       ))}
                    </div>
                 </div>
                 
                 <div className="mt-4 flex flex-col px-1 pt-3 border-t border-surface-200">
                    <div className="flex items-center justify-between gap-2 pointer-events-auto">
                      <label htmlFor="layer-panel-historical-imagery" className="text-xs font-semibold text-surface-700 flex items-center gap-1.5 cursor-pointer min-w-0">
                        <Globe className="h-3.5 w-3.5 text-primary-500 shrink-0" /> Historical Imagery (EE)
                      </label>
                      <Switch
                        id="layer-panel-historical-imagery"
                        checked={historicalYear !== null}
                        onCheckedChange={(checked) => setHistoricalYear(checked ? 2020 : null)}
                        aria-label="Historical imagery"
                      />
                    </div>
                    {historicalYear && (
                      <div className="mt-3 text-xs">
                        <label htmlFor="historical-imagery-year" className="sr-only">Historical imagery year</label>
                        <input 
                          id="historical-imagery-year"
                          type="range" 
                          aria-label="Historical imagery year"
                          min="1984" 
                          max="2023"
                          step="1" 
                          value={historicalYear}
                          onChange={(e) => setHistoricalYear(parseInt(e.target.value, 10))}
                          className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
                        />
                        <div className="flex justify-between mt-1 text-[10px] text-surface-500 font-medium font-mono">
                          <span>1984</span>
                          <span className="text-primary-600 font-bold bg-primary-50 px-1.5 py-0.5 rounded">{historicalYear}</span>
                          <span>2023</span>
                        </div>
                      </div>
                    )}
                 </div>
               </div>
             )}
          </section>
        )}

        {/* External & Custom URL Layers */}
        {(() => {
          const filteredCustomSources = customSources.filter((src) => {
            if (!searchTerm) return true;
            const displayName = (src.label || src.name || src.id).toLowerCase();
            return (
              displayName.includes(searchTerm.toLowerCase()) ||
              src.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
              (src.type?.toLowerCase().includes(searchTerm.toLowerCase()) ?? false)
            );
          });
          if (searchTerm && filteredCustomSources.length === 0) return null;

          return (
            <section className="border-b border-border-subtle pb-3" aria-label="External URL Layers">
              <div className="flex items-center justify-between gap-2 mb-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-fg-secondary flex items-center gap-1.5">
                  <Globe className="h-3.5 w-3.5 text-primary-500 shrink-0" />
                  <span>External URL Layers</span>
                  {customSources.length > 0 && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full font-mono tabular-nums bg-primary-500/10 text-primary-600 dark:text-primary-400">
                      {customSources.length}
                    </span>
                  )}
                </h3>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsAddLayerOpen(true)}
                  className="min-h-[44px] text-[11px] font-semibold px-2.5 border-border-control text-fg-primary hover:bg-muted"
                  aria-label="Add URL layer"
                >
                  <Plus className="h-3.5 w-3.5 mr-1" aria-hidden="true" /> Add URL
                </Button>
              </div>
              {filteredCustomSources.length === 0 ? (
                <p className="text-[10px] text-fg-secondary px-1 leading-relaxed">
                  Add external WMS, WMTS, XYZ tile, VectorTile, or ArcGIS FeatureServer services.
                </p>
              ) : (
                <div className="space-y-1">
                  {filteredCustomSources.map((source) => {
                    const displayName = source.label || source.name || source.id;
                    const isActive = activeLayers.includes(source.id);
                    const isSelected = selectedLayerId === source.id;
                    return (
                      <div
                        key={source.id}
                        className={cn(
                          "flex items-center gap-2 p-1.5 rounded-md transition-colors border border-transparent",
                          isActive
                            ? "bg-muted text-fg-primary border-border-subtle"
                            : "hover:bg-muted text-fg-secondary",
                          isSelected && "ring-2 ring-primary-500/50 bg-primary-500/10"
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => onToggleLayer(source.id)}
                          title={isActive ? "Hide layer" : "Show layer"}
                          aria-label={isActive ? `Hide ${displayName}` : `Show ${displayName}`}
                          aria-pressed={isActive}
                          className={cn(
                            "shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                            isActive ? "text-primary-500" : "text-fg-muted hover:text-fg-primary"
                          )}
                        >
                          {isActive ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectLayer(source.id)}
                          aria-pressed={isSelected}
                          title={displayName}
                          className="flex-1 min-w-0 text-xs font-medium flex flex-col items-start text-left cursor-pointer rounded px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <span className="truncate w-full font-medium" title={displayName}>
                            {displayName}
                          </span>
                          {source.type && (
                            <span className="text-[10px] font-mono uppercase text-fg-secondary">
                              {source.type}
                            </span>
                          )}
                        </button>
                        <label htmlFor={`custom-layer-opacity-${source.id}`} className="sr-only">
                          {`Adjust opacity for ${displayName}`}
                        </label>
                        <span className="flex items-center min-h-[44px]" onClick={(e) => e.stopPropagation()}>
                          <input
                            id={`custom-layer-opacity-${source.id}`}
                            name={`custom-layer-opacity-${source.id}`}
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={layerOpacities[source.id] ?? 1}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              e.stopPropagation();
                              onOpacityChange(source.id, parseFloat(e.target.value));
                            }}
                            className="w-12 h-6 py-2.5 bg-transparent rounded-full appearance-none cursor-pointer accent-primary-500 opacity-60 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                            title={`Adjust opacity for ${displayName}`}
                            aria-label={`Adjust opacity for ${displayName}`}
                          />
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteCustomSource(source.id);
                          }}
                          title={`Remove ${displayName}`}
                          aria-label={`Remove ${displayName}`}
                          className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded text-fg-muted hover:text-state-error hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })()}

        {/* Featured: CapeWise Planning Intelligence Suite Overlays */}
        {renderLayerGroup(
          "Planning Intelligence Overlays",
          <Sparkles className="h-3.5 w-3.5 text-primary-500 animate-pulse" />,
          "15-minute accessibility isochrones, statutory catchment floodlines, and municipal C3 maintenance hotspots.",
          [
            { id: "planning_isochrones", name: "15-Minute City Isochrones", color: "text-layer-transport" },
            { id: "planning_floodlines", name: "Catchment Floodlines (1:100yr)", color: "text-layer-environment" },
            { id: "planning_hotspots", name: "C3 Service Request Hotspots", color: "text-layer-risk" },
          ]
        )}

        {/* Registry-driven category groups — single source per mapLayerRegistry (AGENTS.md §6) */}
        {([
          { id: 'cadastre' as const, label: 'Cadastre & Parcels', icon: <MapPin className="h-3.5 w-3.5 text-layer-cadastre" />, helper: 'Primary erf / land parcel and statutory general plan datasets (EPSG:4326). Includes land parcels (erf_boundaries).' },
          { id: 'zoning' as const, label: 'Zoning Schemes', icon: <FileStack className="h-3.5 w-3.5 text-layer-zoning" />, helper: 'DMS base zoning (zoning_dms) and overlay controls with thematic fills.' },
          { id: 'landuse' as const, label: 'Land Use Tiers', icon: <Layers className="h-3.5 w-3.5 text-layer-landuse" />, helper: 'Single residential, general business, mixed use, POS, private business/property and land-use overlays.' },
          { id: 'infrastructure' as const, label: 'Infrastructure & Amenities', icon: <Building2 className="h-3.5 w-3.5 text-layer-infrastructure" />, helper: 'Municipal utility reserves, schools, clinics, libraries, parks and bulk services.' },
          { id: 'environment' as const, label: 'Environment & Topography', icon: <MapIcon className="h-3.5 w-3.5 text-layer-environment" />, helper: 'Contours, flood risk, NDVI, EE layers and base topography.' },
          { id: 'risk' as const, label: 'Risk & Compliance', icon: <Globe className="h-3.5 w-3.5 text-layer-risk" />, helper: 'Flood hazard, zoning compliance, crime heatmap and solar potential.' },
          { id: 'transport' as const, label: 'Transport & Mobility', icon: <MapPin className="h-3.5 w-3.5 text-layer-transport" />, helper: 'Taxi routes, MyCiTi, train stations and transit corridors.' },
        ] as Array<{ id: RegistryLayerCategory; label: string; icon: React.ReactNode; helper: string }>).map(cat => {
          const catLayers = getLayersByCategory(cat.id);
          const layers = catLayers.map(l => {
            const colorByCat: Record<string, string> = {
              cadastre: 'text-layer-cadastre',
              zoning: 'text-layer-zoning',
              landuse: 'text-layer-landuse',
              infrastructure: 'text-layer-infrastructure',
              environment: 'text-layer-environment',
              risk: 'text-layer-risk',
              transport: 'text-layer-transport',
            };
            return { id: l.id, name: l.name, color: colorByCat[l.category] ?? 'text-surface-700' };
          });
          return <div key={cat.id}>{renderLayerGroup(cat.label, cat.icon, cat.helper, layers)}</div>;
        })}

        {/* Private Data Import Section (Tenant Only) */}
        {profile?.tenantId && (
          <section className="bg-primary-500/10 -mx-2.5 px-2.5 py-4 border-y border-primary-500/20">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[10px] font-bold uppercase tracking-widest text-primary-700 dark:text-primary-300 flex items-center gap-2 font-mono">
                <FileStack className="h-3.5 w-3.5" />
                Private Tenant Data
              </h3>
              <div className="px-1.5 py-0.5 rounded-full bg-primary-500/20 text-primary-700 dark:text-primary-300 text-[11px] font-bold font-mono">
                TENANT SCOPED
              </div>
            </div>
            
            <div className="space-y-3">
              <div className="text-[11px] text-primary-700/80 dark:text-primary-300/80 leading-relaxed font-sans">
                Imported GeoJSON layers are isolated to <strong>{profile.fullName || 'Organization'}</strong>.
              </div>

              {renderLayerGroup(
                "Custom Overlays",
                <FolderOpen className="h-3.5 w-3.5" />,
                importedLayersLoading
                  ? "Loading imported GeoJSON datasets..."
                  : "Your imported GeoJSON datasets.",
                [
                  {
                    id: "imported_geojson",
                    name: importedLayersLoading ? "Imported GeoJSON (Loading...)" : "Imported GeoJSON",
                    color: "text-primary-500",
                  },
                ],
              )}
              
              <div className="grid grid-cols-2 gap-2 mt-4">
                 <Button 
                   variant="outline" 
                   size="sm" 
                   className="w-full text-[10px] h-8 border-primary-500/30 bg-surface-50 hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 font-bold border-dashed cursor-pointer font-mono"
                   onClick={() => document.getElementById('geojson-import-input')?.click()}
                 >
                   <Plus className="w-3 h-3 mr-1" /> File
                 </Button>
                 <Button 
                   variant="outline" 
                   size="sm" 
                   className="w-full text-[10px] h-8 border-primary-500/30 bg-surface-50 hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 font-bold border-dashed cursor-pointer font-mono"
                   onClick={() => {
                      setCustomGeoJsonUrl('');
                      setShowUrlImportModal(true);
                   }}
                 >
                   <Globe className="w-3 h-3 mr-1" /> URL
                 </Button>
                  <label htmlFor="geojson-import-input" className="sr-only">
                    Import GIS layer file (GeoJSON, KML, KMZ, or zipped Shapefile)
                    <input 
                      id="geojson-import-input"
                      name="geojson-import"
                      type="file" 
                      accept={SUPPORTED_GIS_OVERLAY_ACCEPT}
                      aria-label="Import GIS layer file (GeoJSON, KML, KMZ, or zipped Shapefile)"
                      className="hidden"
                      onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file && profile.tenantId) {
                         try {
                           const result = await importGeoJSON(file, profile.tenantId);
                           const crsNote = result.crs.reprojected ? ` (reprojected from ${result.crs.name})` : '';
                           window.dispatchEvent(new CustomEvent('map:notify', { 
                              detail: { message: `Layer imported (${result.validFeatureCount} features)${crsNote}.`, type: 'success' } 
                           }));
                         } catch (err: unknown) {
                           const message = err instanceof Error ? err.message : 'Unable to import layer.';
                           window.dispatchEvent(new CustomEvent('map:notify', { 
                              detail: { message: 'Import failed: ' + message, type: 'error' } 
                           }));
                         }
                      }
                   }}
                 />
                 </label>
              </div>
              <div className="mt-2 flex items-center justify-between text-[10px] text-surface-500">
                <span>.geojson, .kml, .kmz, Shapefile (.zip)</span>
                <Link
                  to="/app/import"
                  className="font-semibold text-primary-600 hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                >
                  Enrich on Import
                </Link>
              </div>

              {isImporting && (
                <div className="flex items-center gap-2 text-[10px] text-primary-600 dark:text-primary-400 animate-pulse font-medium">
                  <Loader2 className="w-3 h-3 animate-spin" /> Processing geometry...
                </div>
              )}
            </div>
          </section>
        )}
      </div>

      {isSymbologyOpen && symbologyLayerId && (
        <Dialog open={isSymbologyOpen} onOpenChange={closeSymbology}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Symbology — {getLayer(symbologyLayerId)?.name || symbologyLayerId}</DialogTitle>
            </DialogHeader>
            <SymbologyPanel
              layerId={symbologyLayerId}
              fields={publishedFields[symbologyLayerId] ?? []}
              sampleValues={publishedSampleValues[symbologyLayerId] ?? []}
              config={layerSymbologyConfigs[symbologyLayerId]}
              onConfigChange={(config) => handleSymbologyChange(symbologyLayerId, config)}
            />
          </DialogContent>
        </Dialog>
      )}

      <Dialog open={showUrlImportModal} onOpenChange={setShowUrlImportModal}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Import GeoJSON from URL</DialogTitle>
          </DialogHeader>
          <form 
            onSubmit={(e) => {
              e.preventDefault();
              if (customGeoJsonUrl.trim()) {
                try {
                  validateHttpUrl(customGeoJsonUrl);
                  const contract = buildGeoJsonSourceContract(customGeoJsonUrl);
                  handleAddCustomSource(contract);
                  setShowUrlImportModal(false);
                } catch (err: unknown) {
                  toast({
                    title: "Invalid URL",
                    description: err instanceof Error ? err.message : "Only http:// and https:// URLs are supported.",
                    variant: "destructive",
                  });
                }
              }
            }} 
            className="space-y-4 text-xs"
          >
            <div className="space-y-1">
              <label className="text-surface-500 uppercase tracking-widest text-[11px] font-mono font-bold block">
                GeoJSON URL
              </label>
              <Input
                type="url"
                required
                placeholder="https://example.com/data.geojson"
                value={customGeoJsonUrl}
                onChange={e => setCustomGeoJsonUrl(e.target.value)}
                className="w-full text-xs"
              />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline" size="sm">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" size="sm" className="bg-primary-600 hover:bg-primary-700 text-surface-50" disabled={!customGeoJsonUrl.trim()}>
                Import URL
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
});

LayerPanel.displayName = 'LayerPanel';
