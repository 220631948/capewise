/**
 * ============================================================
 * FILE: src/components/map/LayerPanel.tsx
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
 *   - layerCapabilityRegistry, useVerifiedLocations
 *
 * DEPENDENCIES:
 *   - React (@dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities)
 *   - UI primitives (Button, Dialog, Input)
 *   - layerCapabilityRegistry, useVerifiedLocations hook
 *   - lucide-react icons; @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     Layer registry + visibility state.
 *   Output:
 *     Layer ordering/visibility updates applied to the map.
 *
 * CHANGE NOTES:
 *   - Reordering updates z-order; capabilities gate per-layer tooling.
 *   - Added ARIA accessible labels to drag handles, toggle buttons, and inputs.
 *   - Fixed layer label truncation with flex-1 min-w-0 layout and full-name hover title (R3).
 *
 * AI AGENT NOTES:
 *   - Keep layer ids stable across reorders for MapLibre layer refs.
 * ============================================================
 */
import React, { useState, useEffect } from "react";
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
  Building2
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { AddLayerDialog } from "./AddLayerDialog";
import { useToast } from "@/components/ui/useToast";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { MunicipalitySelector } from "./MunicipalitySelector";
import { getLayerCapabilities } from "@/registry/layerCapabilityRegistry";
import { useProfile } from "@/contexts/useProfile";
import { useTenantData } from "@/hooks/useTenantData";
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

const SortableActiveLayerItem = ({ id, name, layerInfo, onToggle, isSelected, onSelect, layerStatus, layerOpacities, onOpacityChange, onExport }: any) => {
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
        "flex items-center gap-3 p-1.5 rounded-md transition-colors cursor-pointer",
        "bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100",
        isSelected && "ring-2 ring-primary-500/50 bg-primary-500/10"
      )}
      onClick={() => onSelect(id)}
    >
      <div {...attributes} {...listeners} aria-label={`Drag to reorder ${name}`} className="cursor-grab hover:bg-surface-200 p-1 rounded">
        <GripVertical className="h-3.5 w-3.5 text-surface-400" />
      </div>
      <button
        onClick={(e) => { e.stopPropagation(); onToggle(id); }}
        aria-label={`Toggle visibility for ${name}`}
        title="Hide layer"
        className={cn("shrink-0 p-1 rounded-sm transition-colors", layerInfo?.color || "text-surface-700")}
      >
        <Eye className="h-4 w-4" />
      </button>
      <div className="flex-1 min-w-0 text-xs font-medium flex flex-col items-start" title={name}>
        <div className="flex items-center gap-1.5 w-full min-w-0">
          <span className="truncate flex-1 min-w-0 font-medium" title={name}>{name}</span>
          {layerStatus[id]?.loaded !== undefined && (
              <span className="text-[10px] text-surface-500 bg-surface-100 dark:bg-surface-800 px-1.5 py-0.5 rounded-full shrink-0 font-mono ml-1">
                {layerStatus[id].loaded}{layerStatus[id].total ? ` / ${layerStatus[id].total}` : ''}
              </span>
          )}
          {layerStatus[id]?.loading && (
            <Loader2 className="h-3 w-3 animate-spin text-surface-400 shrink-0" />
          )}
          {layerStatus[id]?.error && (
            <span className="text-[10px] text-rose-500 shrink-0" title={layerStatus[id]?.error || "Error"}>⚠️</span>
          )}
        </div>
      </div>
      <label htmlFor={`layer-opacity-control-${id}`} className="sr-only">{`Adjust opacity for ${name}`}</label>
      <input
        id={`layer-opacity-control-${id}`}
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={layerOpacities[id] ?? 1}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => { e.stopPropagation(); onOpacityChange(id, parseFloat(e.target.value)); }}
        className="w-12 h-1 bg-surface-200 rounded-full appearance-none cursor-pointer accent-surface-500 opacity-50 hover:opacity-100 transition-all duration-200 ease-in-out"
        title="Adjust opacity"
        aria-label={`Adjust opacity for ${name}`}
      />
      {id !== 'user_drawings' && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (onExport) onExport(id, name);
          }}
          title="Export layer as GeoJSON"
          aria-label={`Export ${name} layer as GeoJSON`}
          className="shrink-0 p-1 rounded hover:bg-surface-200 text-surface-500 hover:text-surface-700 transition cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};

interface LayerPanelProps {
  className?: string;
  activeLayers: string[];
  selectedLayerId?: string | null;
  onToggleLayer: (layerId: string) => void;
  onSelectLayer: (layerId: string | null) => void;
  onReorderActiveLayers?: (layers: string[]) => void;
  baseMap?: "satellite" | "hybrid" | "terrain" | "roadmap";
  setBaseMap?: (v: "satellite" | "hybrid" | "terrain" | "roadmap") => void;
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
  showProjectPulse?: boolean;
  setShowProjectPulse?: (v: boolean) => void;
  showInlineHeader?: boolean;
}

export const LayerPanel: React.FC<LayerPanelProps> = ({
  className,
  activeLayers,
  selectedLayerId,
  onToggleLayer,
  onSelectLayer,
  onReorderActiveLayers,
  baseMap = "hybrid",
  setBaseMap = (v: "satellite" | "hybrid" | "terrain" | "roadmap") => {},
  is3DMap = false,
  setIs3DMap = (v: boolean) => {},
  mapTheme = 'analyst-neutral',
  setMapTheme = (v: any) => {},
  showHillshade = false,
  setShowHillshade = (v: boolean) => {},
  showProjectPulse = true,
  setShowProjectPulse = (v: boolean) => {},
  historicalYear = null,
  setHistoricalYear = (v: number | null) => {},
  layerOpacities = {},
  onOpacityChange = (layerId: string, opacity: number) => {},
  showInlineHeader = false
}: LayerPanelProps) => {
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
  const [showUrlImportModal, setShowUrlImportModal] = useState(false);
  const [customGeoJsonUrl, setCustomGeoJsonUrl] = useState('');

  // Handle adding custom layers from URLs
  const handleAddCustomSource = (source: any) => {
    // This will be handled by a global custom sources hook or MapPage state
    // For now, we'll dispatch a custom event that MapPage listens to
    window.dispatchEvent(new CustomEvent('map:add-custom-source', { detail: source }));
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
      // Deep clone layerData to avoid modifying the active map state
      const clonedData = JSON.parse(JSON.stringify(layerData));
      
      // Ensure features collection exists
      if (clonedData && Array.isArray(clonedData.features)) {
        const overrides = (verifiedLocations || []).filter((v: any) => v.layerId === id);
        
        // Filter out helper features like transient override lines and ghost/original points
        clonedData.features = clonedData.features.filter((f: any) => {
          if (!f || !f.properties) return false;
          if (f.properties.isOverrideLine || f.properties.isGhostPoint) {
            return false;
          }
          return true;
        });

        // Apply overrides and serialize flattened attributes for enterprise GIS ingestion
        clonedData.features = clonedData.features.map((f: any) => {
          const fId = f.properties.OBJECTID?.toString() || f.properties.id?.toString();
          const expectedDocId = `${id}_${fId}`;
          const override = overrides.find((o: any) => o.id === expectedDocId);

          f.properties = f.properties || {};

          // Parse and expand OSINT metadata to flat, queryable attributes for QGIS or ArcGIS Desktop
          if (f.properties._osint) {
            try {
              const parsedOsint = typeof f.properties._osint === 'string' 
                ? JSON.parse(f.properties._osint) 
                : f.properties._osint;
              
              if (parsedOsint && typeof parsedOsint === 'object') {
                Object.entries(parsedOsint).forEach(([key, value]) => {
                  if (typeof value === 'object' && value !== null) {
                    f.properties[`osint_${key}`] = JSON.stringify(value);
                  } else {
                    f.properties[`osint_${key}`] = value;
                  }
                });
              }
            } catch (err) {
              console.warn("Failed to parse OSINT prefix for serialization:", err);
            }
          }

          if (id === 'imported_geojson' || id.includes('imported_geojson')) {
            // Flatten OSINT properties specifically for imported_geojson layer
            const osintKeys = ['osint', '_osint', 'provenance'];
            osintKeys.forEach(ok => {
              if (f.properties[ok]) {
                try {
                  const val = typeof f.properties[ok] === 'string'
                    ? JSON.parse(f.properties[ok])
                    : f.properties[ok];
                  if (val && typeof val === 'object') {
                    Object.entries(val).forEach(([k, v]) => {
                      if (v !== undefined && v !== null) {
                        f.properties[k] = typeof v === 'object' ? JSON.stringify(v) : v;
                      }
                    });
                  }
                } catch (e) {
                  console.warn(`Error flattening ${ok}:`, e);
                }
              }
            });
            
            // Explicitly ensure verificationStatus and verifiedBy are populated nicely
            if (!f.properties.verificationStatus && f.properties.isVerified) {
              f.properties.verificationStatus = 'verified-source-record';
            }
            if (!f.properties.verificationStatus) {
              f.properties.verificationStatus = 'live-open-context-layer';
            }
            if (!f.properties.verifiedBy) {
              f.properties.verifiedBy = f.properties.osint_verifiedBy || f.properties.verified_by || 'analyst-system';
            }
          }

          if (override) {
            // Apply coordinates override correction
            if (f.geometry && f.geometry.type === 'Point') {
              f.geometry.coordinates = override.newCoords;
            }

            // Standardize verification status fields
            f.properties.isVerified = true;
            f.properties.verifiedReason = override.reason;
            f.properties.verifiedBy = override.verifiedBy;
            
            let verifiedAtStr = new Date().toISOString();
            if (override.verifiedAt) {
              if (typeof override.verifiedAt.toDate === 'function') {
                verifiedAtStr = override.verifiedAt.toDate().toISOString();
              } else if (override.verifiedAt.seconds) {
                verifiedAtStr = new Date(override.verifiedAt.seconds * 1000).toISOString();
              } else {
                verifiedAtStr = String(override.verifiedAt);
              }
            }
            f.properties.verifiedAt = verifiedAtStr;
            f.properties.coordinate_correction_applied = "verified_analyst_override";
          }

          return f;
        });
      }

      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(clonedData, null, 2));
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

  const getLayerInfo = (id: string) => {
    const allLayers = [
      { id: "erf_boundaries", name: "City of Cape Town (ERF)", color: "text-rose-500" },
      { id: "general_plans", name: "General Plans", color: "text-rose-500" },
      { id: "zoning_dms", name: "Zonal Data (DMS base)", color: "text-blue-500" },
      { id: "land_use_overlay", name: "Land Use Overlay", color: "text-emerald-500" },
      { id: "infrastructure_overlay", name: "Infrastructure Grid", color: "text-purple-500" },
      { id: "zoning_overlay", name: "Zoning Overlays", color: "text-blue-500" },
      { id: "sdf", name: "Spatial Development Framework", color: "text-amber-500" },
      { id: "contours", name: "Topographic Contours", color: "text-emerald-500" },
      { id: "flood_zones", name: "Flood Risk Zones", color: "text-emerald-500" },
      { id: "osm_geofabrik_sa", name: "OSM Base (South Africa)", color: "text-emerald-500" },
      { id: "wcgp-cadastre-vector", name: "Western Cape Cadastre", color: "text-rose-500" },
      { id: "wcgp-zoning", name: "Western Cape Zoning", color: "text-blue-500" },
      { id: "wcgp-topo", name: "Western Cape Topographic Map", color: "text-emerald-500" },
      { id: "imported_geojson", name: "Imported GeoJSON", color: "text-primary-500" },
      { id: "building_heights", name: "3D Building Heights", color: "text-cyan-500" },
      { id: "drone_ortho", name: "Drone Orthophoto Mosaic", color: "text-teal-500" },
      { id: "shared_annotations", name: "Shared Annotation Layers", color: "text-primary-500" },
      { id: "schools", name: "Schools", color: "text-blue-500" },
      { id: "health_care", name: "Health Care", color: "text-red-500" },
      { id: "train_stations", name: "Train Stations", color: "text-orange-500" },
      { id: "libraries", name: "Libraries", color: "text-violet-500" },
      { id: "user_drawings", name: "My Drawings", color: "text-purple-500" },
      { id: "development_applications", name: "Development Applications", color: "text-amber-500" },
      { id: "crime_heatmap", name: "Crime Heatmap", color: "text-red-500" },
      { id: "shared_annotations", name: "Shared Annotation Layers", color: "text-primary-500" }
    ];
    return allLayers.find(l => l.id === id) || { id, name: id, color: "text-surface-700" };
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
        <div
          role="button"
          tabIndex={0}
          onClick={handleToggleGroup}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleToggleGroup(e as unknown as React.MouseEvent);
            }
          }}
          aria-expanded={groupIsOpen}
          title={helperText}
          className="text-xs font-bold uppercase tracking-wider text-surface-500 mb-1 flex items-center gap-2 cursor-pointer select-none hover:text-surface-700 transition-colors"
        >
          <div className="flex items-center gap-2 flex-1">
            {icon}
            <span>{groupName}</span>
            <span className={cn(
              "text-[10px] font-semibold px-1.5 py-0.2 rounded-full font-mono",
              activeInGroupCount > 0 ? "bg-primary-500/10 text-primary-600 dark:text-primary-400 font-bold" : "text-surface-400 bg-surface-100 dark:bg-surface-800"
            )}>
              {activeInGroupCount}/{layersToRender.length}
            </span>
          </div>
          <button
            type="button"
            onClick={handleBatchToggleGroup}
            title={isAllActive ? `Disable All layers in ${groupName}` : `Enable All layers in ${groupName}`}
            aria-label={`${isAllActive ? "Disable All" : "Enable All"} layers in ${groupName}`}
            className="text-[10px] font-bold px-1.5 py-0.5 rounded border border-surface-200 dark:border-surface-800 hover:border-primary-300 dark:hover:border-primary-700 hover:text-primary-600 dark:text-primary-400 bg-surface-50 dark:bg-surface-900 shadow-2xs transition-colors shrink-0 cursor-pointer font-mono"
          >
            {isAllActive ? "Disable All" : "Enable All"}
          </button>
          <ChevronRight className={cn("h-4 w-4 transition-transform shrink-0 text-surface-400 ml-1", groupIsOpen && "rotate-90")} />
        </div>
        {!searchTerm && (
          <p className="text-[10px] text-surface-400 mb-2 leading-tight px-1 ml-5">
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
                  "flex items-center gap-3 p-1.5 rounded-md transition-all duration-300 ease-in-out border border-transparent cursor-pointer hover:translate-x-0.5",
                  isActive
                    ? "bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 border-surface-200/50 dark:border-surface-800/50"
                    : "hover:bg-surface-50 dark:hover:bg-surface-900 text-surface-600 dark:text-surface-400",
                  isSelected && "ring-2 ring-primary-500/50 bg-primary-500/10"
                )}
                onClick={() => onSelectLayer(layer.id)}
              >
                <button
                  onClick={(e) => { e.stopPropagation(); onToggleLayer(layer.id); }}
                  title={isActive ? "Hide layer" : "Show layer"}
                  className={cn(
                    "shrink-0 p-1 rounded-sm transition-all duration-300 ease-in-out transform hover:scale-110",
                    isActive
                      ? layer.color
                      : "text-surface-300 hover:text-surface-500",
                  )}
                >
                  <span className={cn("inline-block transition-transform duration-300", isActive ? "rotate-0 scale-100" : "rotate-45 scale-95")}>
                    {isActive ? (
                      <Eye className="h-4 w-4" />
                    ) : (
                      <EyeOff className="h-4 w-4" />
                    )}
                  </span>
                </button>
                <div
                  className="flex-1 min-w-0 text-xs font-medium flex flex-col items-start"
                  title={layer.name}
                >
                  <div className="flex items-center gap-1.5 w-full min-w-0">
                    <span className="truncate flex-1 min-w-0 font-medium" title={layer.name}>
                      {layer.name}
                    </span>
                    {isActive && layerStatus[layer.id]?.loaded !== undefined && (
                       <span className="text-[10px] text-surface-500 bg-surface-100 dark:bg-surface-800 px-1.5 py-0.5 rounded-full shrink-0 font-mono ml-1">
                         {layerStatus[layer.id].loaded}{layerStatus[layer.id].total ? ` / ${layerStatus[layer.id].total}` : ''}
                       </span>
                    )}
                    {isActive && layerStatus[layer.id]?.loading && (
                      <Loader2 className="h-3 w-3 animate-spin text-surface-400 shrink-0" />
                    )}
                    {isActive && layerStatus[layer.id]?.error && (
                      <span className="text-[10px] text-rose-500 shrink-0" title={layerStatus[layer.id]?.error || "Error"}>⚠️</span>
                    )}
                  </div>
                  {caps && (
                    <div className="flex items-center gap-1 mt-0.5">
                      {caps.supportsOffline && <span title="Supports Offline Cache"><WifiOff className="h-2.5 w-2.5 text-surface-400" /></span>}
                      {caps.supportsFiltering && <span title="Supports Municipality Filtering"><Filter className="h-2.5 w-2.5 text-surface-400" /></span>}
                      {caps.geometryType && <span className="text-[9px] text-surface-400 px-1 border rounded">{caps.geometryType}</span>}
                    </div>
                  )}
                </div>
                {/* Opacity slider */}
                {isActive && (
                  <>
                    <label htmlFor={`layer-active-opacity-${layer.id}`} className="sr-only">{`Adjust opacity for ${layer.name || layer.id}`}</label>
                    <input
                      id={`layer-active-opacity-${layer.id}`}
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={layerOpacities[layer.id] ?? 1}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => { e.stopPropagation(); onOpacityChange(layer.id, parseFloat(e.target.value));}}
                      className="w-12 h-1 bg-surface-200 rounded-full appearance-none cursor-pointer accent-surface-500 opacity-50 hover:opacity-100 transition-all duration-200 ease-in-out"
                      title="Adjust opacity"
                      aria-label={`Adjust opacity for ${layer.id}`}
                    />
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
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setIsOpen(true)}
          title="Expand layers"
          className="text-surface-500 hover:text-surface-900"
        >
          <ChevronRight className="h-5 w-5" />
        </Button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "w-full bg-surface-50 flex flex-col h-full z-10 transition-all",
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


      <div className="px-4 py-2 border-b border-surface-100 dark:border-surface-900 flex items-center gap-2 bg-surface-50 dark:bg-surface-950">
        <div className="relative flex-1 group">
          <label htmlFor="layer-panel-search" className="sr-only">Search layers</label>
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-surface-400 group-focus-within:text-primary-500 transition-colors" />
          <input
            id="layer-panel-search"
            type="text"
            placeholder="Search layers..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-8 pr-8 py-1.5 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-lg text-xs outline-none focus:ring-1 focus:ring-primary-500/30 focus:border-primary-500/50 transition-all font-medium placeholder:text-surface-400 text-surface-900 dark:text-surface-100"
            aria-label="Search layers"
          />
          {searchTerm && (
            <button 
              onClick={() => setSearchTerm("")}
              aria-label="Clear search query"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 hover:bg-surface-100 rounded-full transition-colors"
            >
              <X className="h-3 w-3 text-surface-400 hover:text-surface-600" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        {/* Active Layers Section (Drag to Reorder) */}
        {!searchTerm && activeLayers.length > 0 && (
          <section className="bg-surface-50 -mx-4 px-4 py-3 border-y border-surface-200">
             <button
               type="button"
               onClick={() => toggleSection('activeLayers')}
               className="w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-surface-500 mb-1 hover:text-surface-700 transition-colors"
             >
               <span className="flex items-center gap-2">
                 <Layers className="h-3.5 w-3.5" />
                 Active Layers
               </span>
               <ChevronRight className={cn("h-4 w-4 transition-transform text-surface-400", !collapsedSections.activeLayers && "rotate-90")} />
             </button>
             {!collapsedSections.activeLayers && (
               <div className="mt-2 animate-fadeIn">
                 <p className="text-[10px] text-surface-600 dark:text-surface-300 mb-2 leading-tight px-1">
                   Drag layers to reorder them on the map. Top layers render above bottom layers.
                 </p>
                 <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                   <SortableContext items={activeLayers} strategy={verticalListSortingStrategy}>
                     <div className="space-y-1">
                        <div className="flex items-center justify-between p-2 mb-1 bg-primary-50 border border-primary-100 rounded-lg">
                           <div className="flex items-center gap-2">
                              <div className="w-2 h-2 rounded-full bg-primary-500 animate-ping" />
                              <span className="text-[10px] font-bold text-primary-700 uppercase tracking-tight">Spatial Project Pulse</span>
                           </div>
                           <button
                             onClick={() => setShowProjectPulse(!showProjectPulse)}
                             aria-label="Toggle Spatial Project Pulse"
                             className={cn("w-8 h-4 rounded-full flex items-center px-0.5 transition-colors", showProjectPulse ? "bg-primary-500" : "bg-surface-300")}
                           >
                             <div className={cn("w-3 h-3 rounded-full bg-surface-50 shadow-sm transition-transform", showProjectPulse ? "translate-x-4" : "translate-x-0")} />
                           </button>
                        </div>
                       {activeLayers.map((id) => {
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
               className="w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-surface-500 mb-1 hover:text-surface-700 transition-colors"
             >
               <span className="flex items-center gap-2">
                 <MapPin className="h-3.5 w-3.5" />
                 Municipality Filter
               </span>
               <ChevronRight className={cn("h-4 w-4 transition-transform text-surface-400", !collapsedSections.municipalityFilter && "rotate-90")} />
             </button>
             {!collapsedSections.municipalityFilter && (
               <div className="mt-2 animate-fadeIn">
                 <p className="text-[10px] text-surface-400 mb-2 leading-tight px-1">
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
               className="w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-surface-500 mb-1 hover:text-surface-700 transition-colors"
             >
               <span className="flex items-center gap-2">
                 <LayoutTemplate className="h-3.5 w-3.5" />
                 Basemap & layout options
               </span>
               <ChevronRight className={cn("h-4 w-4 transition-transform text-surface-400", !collapsedSections.basemaps && "rotate-90")} />
             </button>
             {!collapsedSections.basemaps && (
               <div className="mt-3 space-y-4 animate-fadeIn">
                 <p className="text-[10px] text-surface-400 mb-2 leading-tight px-1">
                   Base contextual map style.
                 </p>
                 <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                   <button 
                     onClick={() => setBaseMap('roadmap')}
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
                     onClick={() => setBaseMap('terrain')}
                     className={cn("border-2 rounded-md overflow-hidden relative group transition-colors", baseMap === 'terrain' ? "border-primary-500" : "border-transparent hover:border-surface-300 opacity-80 hover:opacity-100")}
                     title="Topographic terrain map"
                   >
                     <div className="aspect-video flex items-center justify-center relative bg-emerald-50">
                       <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/clean-textile.png')] opacity-30"></div>
                       <LayoutTemplate className="h-4 w-4 text-emerald-600 relative z-10" />
                     </div>
                     <div className="absolute inset-x-0 bottom-0 bg-surface-50/90 text-surface-900 text-[10px] font-medium py-1 px-1 border-t border-surface-200">
                       Terrain
                     </div>
                   </button>
                   <button
                     onClick={() => setBaseMap('hybrid')}
                     className={cn("border-2 rounded-md overflow-hidden relative group transition-colors", baseMap === 'hybrid' ? "border-primary-500" : "border-transparent hover:border-surface-300 opacity-80 hover:opacity-100")}
                     title="Satellite imagery with labels"
                   >
                     <div className="aspect-video bg-surface-800 flex items-center justify-center relative">
                       <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] opacity-30"></div>
                       <Eye className="h-4 w-4 text-surface-300 relative z-10" />
                     </div>
                     <div className="absolute inset-x-0 bottom-0 bg-surface-900/90 text-white text-[10px] font-medium py-1 px-1 border-t border-surface-700">
                       Hybrid
                     </div>
                   </button>
                   <button
                     onClick={() => setBaseMap('satellite')}
                     className={cn("border-2 rounded-md overflow-hidden relative group transition-colors", baseMap === 'satellite' ? "border-primary-500" : "border-transparent hover:border-surface-300 opacity-80 hover:opacity-100")}
                     title="Satellite imagery (no labels)"
                   >
                     <div className="aspect-video bg-surface-900 flex items-center justify-center relative">
                       <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] opacity-40"></div>
                       <EyeOff className="h-4 w-4 text-surface-400 relative z-10" />
                     </div>
                     <div className="absolute inset-x-0 bottom-0 bg-surface-900/90 text-white text-[10px] font-medium py-1 px-1 border-t border-surface-700">
                       Satellite
                     </div>
                   </button>
                 </div>
                 
                 <div className="mt-3 grid grid-cols-2 gap-2 px-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-surface-700">Terrain Hillshade</span>
                      <button
                        onClick={() => setShowHillshade(!showHillshade)}
                        className={cn("w-9 h-5 rounded-full flex items-center px-0.5 transition-colors", showHillshade ? "bg-primary-500" : "bg-surface-300")}
                      >
                        <div className={cn("w-4 h-4 rounded-full bg-surface-50 shadow-sm transition-transform", showHillshade ? "translate-x-4" : "translate-x-0")} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-surface-700 font-medium">3D Mode</span>
                      <button
                        onClick={() => setIs3DMap(!is3DMap)}
                        className={cn("w-9 h-5 rounded-full flex items-center px-0.5 transition-colors", is3DMap ? "bg-purple-500" : "bg-surface-300")}
                      >
                        <div className={cn("w-4 h-4 rounded-full bg-surface-50 shadow-sm transition-transform", is3DMap ? "translate-x-4" : "translate-x-0")} />
                      </button>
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
                             onClick={() => setMapTheme(t.id)}
                             className={cn(
                                "flex-1 py-1 px-2 text-[10px] font-bold rounded-md transition-all border",
                                mapTheme === t.id ? "bg-surface-800 text-white border-surface-800 shadow-sm" : "bg-surface-50 text-surface-600 border-surface-200 hover:bg-surface-100"
                             )}
                          >
                             {t.label}
                          </button>
                       ))}
                    </div>
                 </div>
                 
                 <div className="mt-4 flex flex-col px-1 pt-3 border-t border-surface-200">
                    <div className="flex items-center justify-between pointer-events-auto">
                      <span className="text-xs font-semibold text-surface-700 flex items-center gap-1.5"><Globe className="h-3.5 w-3.5 text-blue-500" /> Historical Imagery (EE)</span>
                      <button
                        onClick={() => setHistoricalYear(historicalYear ? null : 2020)}
                        className={cn("w-9 h-5 rounded-full flex items-center px-0.5 transition-colors", historicalYear ? "bg-primary-500" : "bg-surface-300")}
                      >
                        <div className={cn("w-4 h-4 rounded-full bg-surface-50 shadow-sm transition-transform", historicalYear ? "translate-x-4" : "translate-x-0")} />
                      </button>
                    </div>
                    {historicalYear && (
                      <div className="mt-3 text-xs">
                        <input 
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

        {/* Removed Supplemental Imagery group */}

        {renderLayerGroup(
          "Cadastral Boundaries",
          <MapPin className="h-3.5 w-3.5 text-rose-500" />,
          "Primary property boundary, Erf land parcel, and general plan datasets.",
          [
            {
              id: "erf_boundaries",
              name: "City of Cape Town (ERF Parcels)",
              color: "text-rose-500",
            },
            {
              id: "general_plans",
              name: "Statutory General Plans",
              color: "text-rose-500",
            },
            {
              id: "wcgp-cadastre-vector",
              name: "Western Cape Cadastre Vector",
              color: "text-rose-600",
            },
          ],
        )}

        {renderLayerGroup(
          "Zoning Schemes & Land Use",
          <FileStack className="h-3.5 w-3.5 text-blue-500" />,
          "Development Management Scheme (DMS), land use, and zoning overlays.",
          [
            {
              id: "zoning_dms",
              name: "City DMS Base Zoning",
              color: "text-blue-500",
            },
            {
              id: "zoning_overlay",
              name: "Zoning Overlay Zones",
              color: "text-blue-600",
            },
            {
              id: "zonation_overlay",
              name: "Zonation Scheme Audits",
              color: "text-primary-500",
            },
            {
              id: "land_use_overlay",
              name: "Primary Land Use Scheme",
              color: "text-emerald-500",
            },
            {
              id: "heritage_protection",
              name: "Heritage Protection Overlay (HPOZ)",
              color: "text-amber-600",
            },
            {
              id: "sdf",
              name: "Spatial Development Framework (SDF)",
              color: "text-amber-500",
            },
          ],
        )}

        {renderLayerGroup(
          "Public Infrastructure & Utilities",
          <Layers className="h-3.5 w-3.5 text-purple-500" />,
          "Municipal utilities grid, bulk water, electrical substations, and transit corridors.",
          [
            {
              id: "infrastructure_overlay",
              name: "Municipal Utility & Infrastructure Grid",
              color: "text-purple-500",
            },
            {
              id: "electricity_substations",
              name: "Electrical Substations & Power Lines",
              color: "text-yellow-500",
            },
            {
              id: "taxi_routes",
              name: "Transit Corridors & Taxi Routes",
              color: "text-orange-500",
            },
            {
              id: "informal_trading",
              name: "Informal Trading Zones",
              color: "text-amber-500",
            },
          ]
        )}

        {renderLayerGroup(
          "Public Facilities & Amenities",
          <Building2 className="h-3.5 w-3.5 text-primary-500" />,
          "Civic institutions, schools, clinics, libraries, and parks.",
          [
            {
              id: "schools",
              name: "Educational Facilities & Schools",
              color: "text-blue-500",
            },
            {
              id: "health_care",
              name: "Health Care Facilities & Clinics",
              color: "text-red-500",
            },
            {
              id: "libraries",
              name: "Public Libraries",
              color: "text-violet-500",
            },
            {
              id: "parks",
              name: "Public Parks & Green Spaces",
              color: "text-emerald-500",
            },
            {
              id: "sports_grounds",
              name: "Sports Grounds & Recreation",
              color: "text-cyan-500",
            },
          ]
        )}

        {renderLayerGroup(
          "Spatial Intelligence & Risk",
          <Globe className="h-3.5 w-3.5 text-primary-500" />,
          "Live planning applications, risk heatmaps, and solar potential.",
          [
            {
              id: "zoning_intensity",
              name: "Zoning Intensity (D3 Heatmap)",
              color: "text-primary-500 animate-pulse",
            },
            {
              id: "development_applications",
              name: "Development Applications Pipeline",
              color: "text-amber-500",
            },
            {
              id: "crime_heatmap",
              name: "Crime Risk Heatmap",
              color: "text-red-500",
            },
            {
              id: "solar_potential",
              name: "Solar Irradiance Potential",
              color: "text-yellow-500",
            },
            {
              id: "shared_annotations",
              name: "Shared Annotation Layers",
              color: "text-primary-500",
            }
          ]
        )}

        {renderLayerGroup(
          "Environmental Context",
          <MapIcon className="h-3.5 w-3.5 text-emerald-600" />,
          "Topographic contours, flood risk, hydrology, and base topography.",
          [
            {
              id: "contours",
              name: "Topographic Contours",
              color: "text-emerald-500",
            },
            {
              id: "flood_zones",
              name: "Flood Risk & Hydrology Zones",
              color: "text-cyan-500",
            },
            {
              id: "osm_geofabrik_sa",
              name: "OSM South Africa Base Features",
              color: "text-surface-500",
            },
          ],
        )}

        {renderLayerGroup(
          "Western Cape Provincial",
          <Layers className="h-3.5 w-3.5 text-blue-600" />,
          "Province-wide statutory GIS layers.",
          [
            {
              id: "wcgp-cadastre-vector",
              name: "Western Cape Cadastre",
              color: "text-rose-500",
            },
            {
              id: "wcgp-zoning",
              name: "Western Cape Zoning Scheme",
              color: "text-blue-500",
            },
            {
              id: "wcgp-topo",
              name: "Western Cape Topographic Base",
              color: "text-emerald-500",
            },
          ],
        )}

        {/* Private Data Import Section (Tenant Only) */}
        {profile?.tenantId && (
          <section className="bg-primary-500/10 -mx-4 px-4 py-4 border-y border-primary-500/20">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[10px] font-bold uppercase tracking-widest text-primary-700 dark:text-primary-300 flex items-center gap-2 font-mono">
                <FileStack className="h-3.5 w-3.5" />
                Private Tenant Data
              </h3>
              <div className="px-1.5 py-0.5 rounded-full bg-primary-500/20 text-primary-700 dark:text-primary-300 text-[9px] font-bold font-mono">
                TENANT SCOPED
              </div>
            </div>
            
            <div className="space-y-3">
              <div className="text-[9px] text-primary-700/80 dark:text-primary-300/80 leading-relaxed font-sans">
                Imported GeoJSON layers are isolated to <strong>{profile.fullName || 'Organization'}</strong>.
              </div>

              {renderLayerGroup(
                "Custom Overlays",
                <FolderOpen className="h-3.5 w-3.5" />,
                "Your imported GeoJSON datasets.",
                [
                  {
                    id: "imported_geojson",
                    name: "Imported GeoJSON",
                    color: "text-primary-500",
                  },
                ],
              )}
              
              <div className="grid grid-cols-2 gap-2 mt-4">
                 <Button 
                   variant="outline" 
                   size="sm" 
                   className="w-full text-[10px] h-8 border-primary-500/30 bg-surface-50 dark:bg-surface-900 hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 font-bold border-dashed cursor-pointer font-mono"
                   onClick={() => document.getElementById('geojson-import-input')?.click()}
                 >
                   <Plus className="w-3 h-3 mr-1" /> File
                 </Button>
                 <Button 
                   variant="outline" 
                   size="sm" 
                   className="w-full text-[10px] h-8 border-primary-500/30 bg-surface-50 dark:bg-surface-900 hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 font-bold border-dashed cursor-pointer font-mono"
                   onClick={() => {
                      setCustomGeoJsonUrl('');
                      setShowUrlImportModal(true);
                   }}
                 >
                   <Globe className="w-3 h-3 mr-1" /> URL
                 </Button>
                 <label htmlFor="geojson-import-input" className="sr-only">Import GeoJSON file</label>
                 <input 
                   id="geojson-import-input"
                   type="file" 
                   accept=".geojson,application/geo+json"
                   aria-label="Import GeoJSON file"
                   className="hidden"
                   onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file && profile.tenantId) {
                         try {
                           await importGeoJSON(file, profile.tenantId);
                           window.dispatchEvent(new CustomEvent('map:notify', { 
                              detail: { message: 'Layer imported successfully.', type: 'success' } 
                           }));
                         } catch (err: any) {
                           window.dispatchEvent(new CustomEvent('map:notify', { 
                              detail: { message: 'Import failed: ' + err.message, type: 'error' } 
                           }));
                         }
                      }
                   }}
                 />
              </div>

              {isImporting && (
                <div className="flex items-center gap-2 text-[10px] text-primary-600 dark:text-primary-400 animate-pulse font-medium">
                  <Loader2 className="w-3 h-3 animate-spin" /> Processing geometry...
                </div>
              )}
            </div>
          </section>
        )}

        {renderLayerGroup(
          "Facilities & Transport",
          <MapPin className="h-3.5 w-3.5" />,
          "Schools, hospitals, clinics, and transit.",
          [
            {
              id: "schools",
              name: "Schools",
              color: "text-blue-500",
            },
            {
              id: "health_care",
              name: "Health Care",
              color: "text-red-500",
            },
            {
              id: "train_stations",
              name: "Train Stations",
              color: "text-orange-500",
            },
            {
              id: "libraries",
              name: "Libraries",
              color: "text-violet-500",
            }
          ],
        )}

        {renderLayerGroup(
          "Saved Overlays",
          <FolderOpen className="h-3.5 w-3.5" />,
          "Your custom saved maps and drawings.",
          [
            {
               id: "user_drawings",
               name: "My Drawings",
               color: "text-purple-500",
            }
          ]
        )}
      </div>

      <Dialog open={showUrlImportModal} onOpenChange={setShowUrlImportModal}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Import GeoJSON from URL</DialogTitle>
          </DialogHeader>
          <form 
            onSubmit={(e) => {
              e.preventDefault();
              if (customGeoJsonUrl) {
                handleAddCustomSource({
                  id: `custom-url-${Date.now()}`,
                  name: customGeoJsonUrl.split('/').pop() || 'Remote Source',
                  url: customGeoJsonUrl,
                  type: 'geojson'
                });
                setShowUrlImportModal(false);
              }
            }} 
            className="space-y-4 text-xs"
          >
            <div className="space-y-1">
              <label className="text-surface-500 uppercase tracking-widest text-[9px] font-mono font-bold block">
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
              <Button type="submit" size="sm" className="bg-primary-600 hover:bg-primary-700 text-white" disabled={!customGeoJsonUrl.trim()}>
                Import URL
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};
