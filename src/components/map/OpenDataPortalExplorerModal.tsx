/**
 * ============================================================
 * FILE: src/components/map/OpenDataPortalExplorerModal.tsx
 * PURPOSE:
 *   Interactive multi-provider Open Geospatial Data & Earth Engine Explorer
 *   modal dialog for CapeWise GIS. Provides discovery, schema inspection,
 *   live spatial querying, satellite catalog browsing, and dynamic injection
 *   across City of Cape Town ArcGIS, Western Cape Spatial Data Warehouse,
 *   Google Earth Engine (GEE), and custom open GeoJSON / OGC service feeds.
 *
 * RESPONSIBILITIES:
 *   - Tab 1: Browse curated catalog of 16+ verified statutory municipal/provincial datasets
 *   - Tab 2: Real-time search across City of Cape Town ArcGIS Online FeatureServer directory
 *   - Tab 3: Google Earth Engine Satellite Studio with live status check & catalog specifications
 *   - Tab 4: Custom GeoJSON/OGC endpoint ingester with strict EPSG:4326 & Null-Island validation
 *   - Live feature attribute inspection and sample data table preview via /api/proxy
 *   - Direct actions: "Add to Map Canvas", "Open in Spreadsheet", "Export GeoJSON/CSV"
 *
 * ARCHITECTURE ROLE:
 *   High-level modal mounted in MapPage and accessible from SourcesPage.
 *   Interacts directly with GeospatialProviderRegistry, CadastreDataTableModal,
 *   and MapLibre vector/raster sources.
 *
 * KEY ELEMENTS:
 *   - OpenDataPortalExplorerModal (React.FC)
 *   - OpenDataExplorerModalProps interface
 *   - EarthEngineCatalogView component
 *   - CustomFeedIngesterView component
 *   - CategoryFilterBar component
 *   - LiveSampleFeatureDrawer component
 *
 * DEPENDENCIES:
 *   - react, motion/react, lucide-react
 *   - @/types/openData (OpenDatasetItem, OpenDatasetCategory, OpenDatasetFeaturePayload)
 *   - @/types/geospatialProvider (DiscoveredGeospatialLayer, GeospatialDataProvider)
 *   - @/services/geospatialProviders/GeospatialProviderRegistry (geospatialProviderRegistry)
 *   - @/services/openDataCatalogService (CURATED_OPEN_DATASETS, queryOpenDatasetGeoJson, searchLiveArcGisHub, exportDatasetToGeoJson, exportDatasetToCsv)
 *   - @/components/ui (Button, Badge, Input, useToast)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     isOpen, onClose, onAddDatasetToMap, onOpenInSpreadsheet
 *   Output:
 *     Layer addition callbacks, spreadsheet data sync, and browser file exports
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Replaced previewPayload reuse with mode-keyed OpenDataQueryOrchestrator, added paginated export progress/cancellation and truncation notices, and enforced shared getDatasetCapabilities across inspector controls.
 *   - 2026-12-29: Disabled map overlay injection for tabular datasets, added explicit error state in preview pane, and replaced 0-record success/info toasts with warning toasts while surfacing destructive error toasts on upstream failures.
 *   - 2026-11-08: Added flex-wrap and min-h-[44px] touch target to category chips to prevent clipping "Civic & Community" (UI-004).
 *   - Multi-provider architecture: Unified Hub uniting CoCT, WCG, Earth Engine, and Open GeoJSON
 *   - Integrated GEE status check with honest unconfigured UI states and zero fake satellite data
 *   - Added Custom GeoJSON feed validator with EPSG:4326 invariants and Null-Island [0,0] rejection
 *   - Retained 100% backward compatibility for existing map layer injection callbacks
 *   - 2026-09-09: Added keyboard Escape key dismissal listener for WCAG modal compliance.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized modal backdrop and cards to neutral-900/950 to prevent dark-mode white inversion.
 *
 * AI AGENT NOTES:
 *   - All spatial coordinates conform strictly to EPSG:4326 [longitude, latitude]
 *   - Maintain token styling using surface-* and primary-* scales only
 * ============================================================
 */

import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { CuratedTab } from './openData/CuratedTab';
import { LiveSearchTab } from './openData/LiveSearchTab';
import { EarthEngineTab } from './openData/EarthEngineTab';
import { CustomFeedTab } from './openData/CustomFeedTab';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { Table, TableHead } from '@/components/ui/Table';
import {
  X,
  Search,
  Database,
  Layers,
  Table as TableIcon,
  Download,
  FileSpreadsheet,
  Globe,
  Loader2,
  RefreshCw,
  Satellite,
  FileCode
} from 'lucide-react';
import type { OpenDatasetItem, OpenDatasetCategory, OpenDatasetFeaturePayload } from '@/types/openData';
import type { DiscoveredGeospatialLayer, ProviderHealthStatus } from '@/types/geospatialProvider';
import {
  CURATED_OPEN_DATASETS,
  getDatasetCapabilities,
  searchLiveArcGisHub,
  exportDatasetToGeoJson,
  exportDatasetToCsv
} from '@/services/openDataCatalogService';
import {
  createOpenDataQueryOrchestrator,
  isAbortError,
  type OpenDataQueryOrchestrator,
  type OpenDataQueryProgress
} from '@/services/openDataQueryOrchestrator';
import { geospatialProviderRegistry } from '@/services/geospatialProviders/GeospatialProviderRegistry';
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { formatExportToastSummary } from '@/utils/displayCopy';

export interface OpenDataExplorerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddDatasetToMap?: (dataset: OpenDatasetItem | DiscoveredGeospatialLayer, payload?: OpenDatasetFeaturePayload) => void;
  onOpenInSpreadsheet?: (dataset: OpenDatasetItem | DiscoveredGeospatialLayer, payload: OpenDatasetFeaturePayload) => void;
  activeRasterLayerIds?: string[];
  onAddRasterLayer?: (layer: DiscoveredGeospatialLayer) => void;
  onRemoveRasterLayer?: (layerId: string) => void;
}

type ExplorerTab = 'curated' | 'live-search' | 'earth-engine' | 'custom-feed';

const CATEGORIES: { id: OpenDatasetCategory | 'all'; label: string }[] = [
  { id: 'all', label: 'All Datasets' },
  { id: 'cadastre', label: 'Cadastre & Land' },
  { id: 'zoning', label: 'Zoning & Planning' },
  { id: 'valuation', label: 'Valuations & Rates' },
  { id: 'environmental', label: 'Environmental & Biodiversity' },
  { id: 'services', label: 'Municipal Services & Utilities' },
  { id: 'infrastructure', label: 'Transit & Infrastructure' },
  { id: 'civic', label: 'Civic & Community' }
];

export const OpenDataPortalExplorerModal: React.FC<OpenDataExplorerModalProps> = ({
  isOpen,
  onClose,
  onAddDatasetToMap,
  onOpenInSpreadsheet,
  activeRasterLayerIds,
  onAddRasterLayer,
  onRemoveRasterLayer,
}) => {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<ExplorerTab>('curated');
  const [selectedCategory, setSelectedCategory] = useState<OpenDatasetCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectingDataset, setInspectingDataset] = useState<OpenDatasetItem | null>(null);
  const [previewPayload, setPreviewPayload] = useState<OpenDatasetFeaturePayload | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [liveSearchResults, setLiveSearchResults] = useState<OpenDatasetItem[]>([]);
  const [isSearchingLive, setIsSearchingLive] = useState(false);
  const [activeActionId, setActiveActionId] = useState<string | null>(null);
  const [queryProgress, setQueryProgress] = useState<OpenDataQueryProgress | null>(null);
  const orchestratorRef = useRef<OpenDataQueryOrchestrator>(createOpenDataQueryOrchestrator());
  const activeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isOpen && activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
      setQueryProgress(null);
    }
    return () => {
      if (activeAbortRef.current) {
        activeAbortRef.current.abort();
        activeAbortRef.current = null;
      }
    };
  }, [isOpen]);

  const cancelActiveQuery = useCallback(() => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
  }, []);

  // Earth Engine state
  const [eeHealth, setEeHealth] = useState<ProviderHealthStatus | null>(null);
  const [eeLayers, setEeLayers] = useState<DiscoveredGeospatialLayer[]>([]);
  const [isLoadingEe, setIsLoadingEe] = useState(false);

  // Custom Feed state
  const [customFeedUrl, setCustomFeedUrl] = useState('');
  const [customFeedTitle, setCustomFeedTitle] = useState('');
  const [isValidatingCustomFeed, setIsValidatingCustomFeed] = useState(false);
  const [validatedCustomLayer, setValidatedCustomLayer] = useState<DiscoveredGeospatialLayer | null>(null);
  const [validatedCustomPayload, setValidatedCustomPayload] = useState<OpenDatasetFeaturePayload | null>(null);

  // Filter curated datasets
  const filteredCurated = useMemo(() => {
    return CURATED_OPEN_DATASETS.filter(item => {
      const matchesCategory = selectedCategory === 'all' || item.category === selectedCategory;
      const q = searchQuery.toLowerCase().trim();
      const matchesQuery =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.tags.some(t => t.toLowerCase().includes(q));
      return matchesCategory && matchesQuery;
    });
  }, [selectedCategory, searchQuery]);

  // Execute live ArcGIS search when tab is active and query changes
  const executeLiveSearch = useCallback(async (query: string) => {
    setIsSearchingLive(true);
    try {
      const results = await searchLiveArcGisHub(query);
      setLiveSearchResults(results);
    } catch (err) {
      console.error('[OpenDataModal] Live search error:', err);
    } finally {
      setIsSearchingLive(false);
    }
  }, []);

  // Fetch Earth Engine status and layers when Earth Engine tab opens
  const loadEarthEngineData = useCallback(async () => {
    setIsLoadingEe(true);
    try {
      const eeProvider = geospatialProviderRegistry.getEarthEngineProvider();
      if (eeProvider) {
        const health = await eeProvider.checkHealth();
        setEeHealth(health);
        const layers = await eeProvider.discoverLayers();
        setEeLayers(layers);
      }
    } catch (err) {
      console.error('[OpenDataModal] GEE status check error:', err);
    } finally {
      setIsLoadingEe(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'live-search') {
      executeLiveSearch(searchQuery);
    } else if (activeTab === 'earth-engine') {
      loadEarthEngineData();
    }
  }, [activeTab, searchQuery, executeLiveSearch, loadEarthEngineData]);

  // Load preview features when a dataset is selected for inspection
  const handleInspect = async (dataset: OpenDatasetItem) => {
    setInspectingDataset(dataset);
    setPreviewPayload(null);
    setPreviewError(null);
    setIsLoadingPreview(true);
    try {
      const payload = await orchestratorRef.current.fetch(dataset, 'preview');
      setPreviewPayload(payload);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : `Could not fetch live records for ${dataset.title}.`;
      setPreviewError(message);
      toast({
        variant: 'destructive',
        title: 'Preview Failed',
        description: message
      });
    } finally {
      setIsLoadingPreview(false);
    }
  };

  // Add dataset to map
  const handleAddToMap = async (dataset: OpenDatasetItem) => {
    const capabilities = getDatasetCapabilities(dataset);
    if (!capabilities.canAddToMap) {
      toast({
        variant: 'warning',
        title: 'Tabular Dataset',
        description: `${dataset.title} has no map geometry. Open it in the Spreadsheet Workbench or export CSV instead.`
      });
      return;
    }

    setActiveActionId(dataset.id);
    try {
      const payload = await orchestratorRef.current.fetch(dataset, 'map');

      if (payload.recordCount === 0) {
        toast({
          variant: 'warning',
          title: 'No Map Features Returned',
          description: `${dataset.title} returned 0 mappable features.`
        });
        return;
      }

      if (onAddDatasetToMap) {
        onAddDatasetToMap(dataset, payload);
      }

      toast({
        variant: 'success',
        title: 'Layer Added to Map',
        description: `Successfully loaded ${payload.recordCount} features from ${dataset.title}.`
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Layer Load Failed',
        description:
          err instanceof Error ? err.message : `Unable to load features from ${dataset.title}.`
      });
    } finally {
      setActiveActionId(null);
    }
  };

  // Open dataset in Spreadsheet Workbench
  const handleOpenSpreadsheet = async (dataset: OpenDatasetItem) => {
    const capabilities = getDatasetCapabilities(dataset);
    if (!capabilities.canOpenSpreadsheet) {
      return;
    }

    cancelActiveQuery();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setActiveActionId(dataset.id);
    setQueryProgress(null);

    try {
      const payload = await orchestratorRef.current.fetch(dataset, 'spreadsheet', {
        signal: controller.signal,
        onProgress: progress => setQueryProgress(progress)
      });

      if (payload.recordCount === 0) {
        toast({
          variant: 'warning',
          title: 'No Rows Available',
          description: `${dataset.title} returned 0 attribute rows.`
        });
        return;
      }

      if (onOpenInSpreadsheet) {
        onOpenInSpreadsheet(dataset, payload);
        onClose();
      }

      const truncationNotice = payload.truncated
        ? ' Result reached the spreadsheet safety limit; additional records exist upstream.'
        : '';

      toast({
        variant: payload.truncated ? 'warning' : 'info',
        title: payload.truncated
          ? 'Opened in Spreadsheet Workbench (Truncated)'
          : 'Opened in Spreadsheet Workbench',
        description: `Synced ${payload.recordCount} rows into the data table viewer.${truncationNotice}`
      });
    } catch (err) {
      if (isAbortError(err)) {
        toast({
          variant: 'info',
          title: 'Spreadsheet Load Cancelled',
          description: `Cancelled loading rows for ${dataset.title}.`
        });
        return;
      }
      toast({
        variant: 'destructive',
        title: 'Spreadsheet Sync Failed',
        description:
          err instanceof Error ? err.message : `Failed to load attributes for ${dataset.title}.`
      });
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      setQueryProgress(null);
      setActiveActionId(null);
    }
  };

  // Custom Feed Ingestion
  const handleValidateCustomFeed = async () => {
    if (!customFeedUrl.trim()) {
      toast({
        variant: 'destructive',
        title: 'URL Required',
        description: 'Please provide a valid remote GeoJSON URL.'
      });
      return;
    }

    setIsValidatingCustomFeed(true);
    try {
      const openGeoJsonProvider = geospatialProviderRegistry.getOpenGeoJsonProvider();
      if (!openGeoJsonProvider) throw new Error('OpenGeoJson provider unavailable');

      const { layer, collection } = await openGeoJsonProvider.ingestFromUrl(
        customFeedUrl.trim(),
        customFeedTitle.trim() || undefined
      );

      setValidatedCustomLayer(layer);
      setValidatedCustomPayload({
        datasetId: layer.id,
        datasetTitle: layer.title,
        featureCollection: collection,
        fetchedAt: new Date().toISOString(),
        recordCount: collection.features.length,
        geometryType: 'polygon',
        color: '#0e98d9'
      });

      toast({
        variant: 'success',
        title: 'GeoJSON feed verified',
        description: `Successfully parsed ${collection.features.length} map features with valid coordinates.`
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Validation Error',
        description: err instanceof Error ? err.message : 'Invalid GeoJSON feed structure.'
      });
    } finally {
      setIsValidatingCustomFeed(false);
    }
  };

  const handleAddCustomLayerToMap = () => {
    if (!validatedCustomLayer || !validatedCustomPayload) return;
    if (onAddDatasetToMap) {
      onAddDatasetToMap(validatedCustomLayer, validatedCustomPayload);
    }
    toast({
      variant: 'success',
      title: 'Custom Layer Injected',
      description: `Added "${validatedCustomLayer.title}" to active map layers.`
    });
  };

  // Export handlers
  const handleExportGeoJson = async (dataset: OpenDatasetItem) => {
    const capabilities = getDatasetCapabilities(dataset);
    if (!capabilities.canExportGeoJson) {
      toast({
        variant: 'warning',
        title: 'Tabular Dataset',
        description: `${dataset.title} has no map geometry. Export CSV instead.`
      });
      return;
    }

    cancelActiveQuery();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setActiveActionId(dataset.id);
    setQueryProgress(null);

    try {
      const payload = await orchestratorRef.current.fetch(dataset, 'export', {
        signal: controller.signal,
        onProgress: progress => setQueryProgress(progress)
      });

      if (payload.recordCount === 0) {
        toast({
          variant: 'warning',
          title: 'Nothing to Export',
          description: `${dataset.title} returned 0 records.`
        });
        return;
      }

      exportDatasetToGeoJson(payload);

      const truncationNotice = payload.truncated
        ? ' Export reached the safety cap; additional records exist in the upstream service.'
        : '';

      toast({
        variant: payload.truncated ? 'warning' : 'success',
        title: payload.truncated ? 'GeoJSON Exported (Truncated)' : 'GeoJSON Exported',
        description: `${formatExportToastSummary('geojson', payload.recordCount)}${truncationNotice}`
      });
    } catch (err) {
      if (isAbortError(err)) {
        toast({
          variant: 'info',
          title: 'Export Cancelled',
          description: `Cancelled GeoJSON export for ${dataset.title}.`
        });
        return;
      }
      toast({
        variant: 'destructive',
        title: 'Export Failed',
        description: err instanceof Error ? err.message : 'Could not generate GeoJSON file.'
      });
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      setQueryProgress(null);
      setActiveActionId(null);
    }
  };

  const handleExportCsv = async (dataset: OpenDatasetItem) => {
    const capabilities = getDatasetCapabilities(dataset);
    if (!capabilities.canExportCsv) {
      return;
    }

    cancelActiveQuery();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setActiveActionId(dataset.id);
    setQueryProgress(null);

    try {
      const payload = await orchestratorRef.current.fetch(dataset, 'export', {
        signal: controller.signal,
        onProgress: progress => setQueryProgress(progress)
      });

      if (payload.recordCount === 0) {
        toast({
          variant: 'warning',
          title: 'Nothing to Export',
          description: `${dataset.title} returned 0 attribute rows.`
        });
        return;
      }

      exportDatasetToCsv(payload);

      const truncationNotice = payload.truncated
        ? ' Export reached the safety cap; additional records exist in the upstream service.'
        : '';

      toast({
        variant: payload.truncated ? 'warning' : 'success',
        title: payload.truncated ? 'CSV Exported (Truncated)' : 'CSV Exported',
        description: `Downloaded ${payload.recordCount} attribute rows.${truncationNotice}`
      });
    } catch (err) {
      if (isAbortError(err)) {
        toast({
          variant: 'info',
          title: 'Export Cancelled',
          description: `Cancelled CSV export for ${dataset.title}.`
        });
        return;
      }
      toast({
        variant: 'destructive',
        title: 'Export Failed',
        description: err instanceof Error ? err.message : 'Could not generate CSV file.'
      });
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      setQueryProgress(null);
      setActiveActionId(null);
    }
  };

  const inspectingCapabilities = inspectingDataset
    ? getDatasetCapabilities(inspectingDataset)
    : null;

  if (!isOpen) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        size="6xl"
        hideCloseButton
        className="max-h-[92vh] flex flex-col bg-canvas border-border-default rounded-2xl shadow-2xl overflow-hidden p-0 gap-0"
      >
        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as ExplorerTab)}
          activationMode="manual"
          className="flex flex-col flex-1 min-h-0 overflow-hidden"
        >
        {/* Modal Header */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 sm:px-8 border-b border-border-default bg-elevated">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-11 h-11 rounded-xl bg-primary-500/10 border border-primary-500/20 text-primary-600 dark:text-primary-400">
              <Globe className="w-6 h-6" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <DialogTitle id="open-data-modal-title" className="text-lg sm:text-xl font-bold text-fg-primary font-display">
                  CapeWise Open Geospatial Hub
                </DialogTitle>
                <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold font-mono bg-state-success-bg text-state-success border border-state-success-border">
                  EPSG:4326 Boundary
                </span>
              </div>
              <DialogDescription className="text-xs sm:text-sm text-fg-secondary">
                Authoritative City of Cape Town cadastre, Western Cape data, Google Earth Engine & custom spatial feeds.
              </DialogDescription>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
            {/* View Tabs */}
            <TabsList
              variant="segmented"
              aria-label="Open data portal sources"
              className="bg-muted rounded-lg border border-border-default"
            >
              <TabsTrigger variant="segmented" value="curated" className="gap-1.5 px-2.5 text-xs">
                <Database className="w-3.5 h-3.5" aria-hidden="true" />
                Curated ({CURATED_OPEN_DATASETS.length})
              </TabsTrigger>
              <TabsTrigger variant="segmented" value="live-search" className="gap-1.5 px-2.5 text-xs">
                Live ArcGIS
              </TabsTrigger>
              <TabsTrigger variant="segmented" value="earth-engine" className="gap-1.5 px-2.5 text-xs">
                <Satellite className="w-3.5 h-3.5" aria-hidden="true" />
                Earth Engine
              </TabsTrigger>
              <TabsTrigger variant="segmented" value="custom-feed" className="gap-1.5 px-2.5 text-xs">
                <FileCode className="w-3.5 h-3.5" aria-hidden="true" />
                Custom Feed
              </TabsTrigger>
            </TabsList>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Open Data Explorer"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-fg-secondary hover:text-fg-primary hover:bg-muted focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Search & Category Filter Controls (Shown on curated and live-search tabs) */}
        {(activeTab === 'curated' || activeTab === 'live-search') && (
          <div className="px-5 sm:px-8 py-4 border-b border-border-default bg-muted/60 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-secondary" aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder={
                    activeTab === 'curated'
                      ? 'Filter by title, Erf, zoning, valuation, trees, water billing...'
                      : 'Search live City of Cape Town ArcGIS Online FeatureServers...'
                  }
                  className="w-full pl-10 pr-4 py-2 text-sm bg-elevated border border-border-control rounded-xl text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus:outline-none focus:ring-2 focus:ring-focus-ring min-h-[44px]"
                />
              </div>
              {activeTab === 'live-search' && (
                <button
                  type="button"
                  onClick={() => executeLiveSearch(searchQuery)}
                  disabled={isSearchingLive}
                  className="min-h-[44px] px-4 py-2 bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary font-semibold text-xs rounded-xl flex items-center gap-2 cursor-pointer shadow-md disabled:opacity-50"
                >
                  {isSearchingLive ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                  Query ArcGIS REST
                </button>
              )}
            </div>

            {activeTab === 'curated' && (
              <nav aria-label="Dataset categories" className="flex items-center gap-1.5 overflow-x-auto pb-2 scrollbar-thin flex-nowrap sm:flex-wrap">
                {CATEGORIES.map(cat => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={cn(
                      'min-h-[44px] shrink-0 px-3.5 py-1.5 text-[11px] font-medium rounded-lg whitespace-nowrap transition-[color,background-color,border-color,opacity,transform] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      selectedCategory === cat.id
                        ? 'bg-primary-fill text-fg-on-primary border border-primary-500/40 shadow-sm font-semibold'
                        : 'text-fg-secondary hover:text-fg-primary hover:bg-elevated border border-transparent'
                    )}
                  >
                    {cat.label}
                  </button>
                ))}
              </nav>
            )}
          </div>
        )}

        {/* Modal Main Body */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* TAB 1 & 2: Curated & Live Search */}
          {(activeTab === 'curated' || activeTab === 'live-search') && (
            <>
              {/* Dataset Grid List */}
              <div className={cn(
                'overflow-y-auto p-5 sm:px-8 space-y-4 max-h-[58vh]',
                inspectingDataset ? 'lg:col-span-7' : 'lg:col-span-12'
              )}>
                <TabsContent value="curated" className="mt-0">
                  <CuratedTab
                    filteredCurated={filteredCurated}
                    handleInspect={handleInspect}
                    handleAddToMap={handleAddToMap}
                    handleOpenSpreadsheet={handleOpenSpreadsheet}
                    activeActionId={activeActionId}
                    inspectingDataset={inspectingDataset}
                  />
                </TabsContent>

                <TabsContent value="live-search" className="mt-0">
                  <LiveSearchTab
                    liveSearchResults={liveSearchResults}
                    isSearchingLive={isSearchingLive}
                    handleInspect={handleInspect}
                    handleAddToMap={handleAddToMap}
                    activeActionId={activeActionId}
                    inspectingDataset={inspectingDataset}
                  />
                </TabsContent>
              </div>

              {/* Dataset Inspector / Preview Pane */}
              {inspectingDataset && (
                <aside aria-label="Dataset attributes and metadata" className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-border-default bg-elevated p-5 flex flex-col justify-between overflow-y-auto max-h-[58vh]">
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <div>
                        <span className="text-[10px] font-mono uppercase tracking-wider text-primary-600 dark:text-primary-400 font-bold">
                          Dataset Inspection
                        </span>
                        <h3 className="text-base font-bold text-fg-primary font-display">
                          {inspectingDataset.title}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setInspectingDataset(null)}
                        aria-label="Close inspection pane"
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-fg-secondary hover:text-fg-primary hover:bg-muted rounded-lg"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <p className="text-xs text-fg-secondary mb-4 leading-relaxed">
                      {inspectingDataset.description}
                    </p>

                    {/* Metadata Badges */}
                    <div className="grid grid-cols-2 gap-2 mb-4">
                      <div className="p-2.5 rounded-lg bg-muted border border-border-default">
                        <span className="text-[10px] text-fg-secondary block font-mono">Attribution</span>
                        <span className="text-xs font-semibold text-fg-primary truncate block">{inspectingDataset.attribution}</span>
                      </div>
                      <div className="p-2.5 rounded-lg bg-muted border border-border-default">
                        <span className="text-[10px] text-fg-secondary block font-mono">
                          {inspectingDataset.geometryType === 'table' ? 'Format' : 'Projection'}
                        </span>
                        <span className="text-xs font-mono font-semibold text-state-success">
                          {inspectingDataset.geometryType === 'table'
                            ? 'Tabular (Non-Spatial)'
                            : 'EPSG:4326 (WGS84)'}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-lg bg-muted border border-border-default">
                        <span className="text-[10px] text-fg-secondary block font-mono">Update Cycle</span>
                        <span className="text-xs font-semibold text-fg-primary">{inspectingDataset.updateCycle}</span>
                      </div>
                      <div className="p-2.5 rounded-lg bg-muted border border-border-default">
                        <span className="text-[10px] text-fg-secondary block font-mono">License</span>
                        <span className="text-xs font-semibold text-fg-primary truncate block">{inspectingDataset.license}</span>
                      </div>
                    </div>

                    {/* Live Sample Features Table */}
                    <div className="mb-4">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11px] font-bold text-fg-primary uppercase font-mono flex items-center gap-1.5">
                          <Database className="w-3 h-3 text-primary-600 dark:text-primary-400" />
                          Live Feature Sample ({previewPayload?.recordCount ?? 0} rows)
                        </span>
                        {isLoadingPreview && <Loader2 className="w-3.5 h-3.5 animate-spin text-fg-secondary" />}
                      </div>

                      <div className="border border-border-default rounded-lg overflow-x-auto max-h-44 bg-canvas scroll-pad-sticky-header">
                        {isLoadingPreview ? (
                          <div className="p-6 text-center text-xs text-fg-secondary font-mono">
                            Querying ArcGIS FeatureServer via /api/proxy...
                          </div>
                        ) : previewError ? (
                          <div role="alert" className="p-4 text-center text-xs text-state-error font-mono">
                            Upstream request failed: {previewError}
                          </div>
                        ) : !previewPayload || previewPayload.recordCount === 0 ? (
                          <div className="p-6 text-center text-xs text-fg-secondary font-mono">
                            {inspectingDataset.geometryType === 'table'
                              ? 'No attribute rows returned for this table dataset.'
                              : 'No spatial features returned for this dataset.'}
                          </div>
                        ) : (
                          <Table disableWrapper caption="Open Data Portal feature preview" className="w-full text-left text-[11px] font-mono">
                            <thead className="bg-muted text-fg-secondary sticky top-0 border-b border-border-default">
                              <tr>
                                {Object.keys(previewPayload.featureCollection.features[0]?.properties || {})
                                  .slice(0, 4)
                                  .map(k => (
                                    <TableHead key={k} className="h-auto p-2 whitespace-nowrap text-inherit">{k}</TableHead>
                                  ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border-default">
                              {previewPayload.featureCollection.features.slice(0, 5).map((f, idx) => (
                                <tr key={idx} className="hover:bg-muted/60">
                                  {Object.values(f.properties || {})
                                    .slice(0, 4)
                                    .map((v: any, valIdx) => (
                                      <td key={valIdx} className="p-2 whitespace-nowrap text-fg-primary truncate max-w-[120px]">
                                        {String(v ?? '—')}
                                      </td>
                                    ))}
                                </tr>
                              ))}
                            </tbody>
                          </Table>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="pt-4 border-t border-border-default space-y-2">
                    {queryProgress && queryProgress.datasetId === inspectingDataset.id && (
                      <div
                        role="status"
                        aria-live="polite"
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-muted border border-border-default text-[11px] font-mono text-fg-secondary"
                      >
                        <span className="flex items-center gap-1.5 min-w-0 truncate">
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-primary-600 dark:text-primary-400" />
                          <span className="truncate">
                            Fetching page {queryProgress.pagesFetched}/{queryProgress.maxPages} ({queryProgress.rowsFetched} rows)
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={cancelActiveQuery}
                          className="min-h-[28px] px-2 py-0.5 rounded bg-canvas hover:bg-elevated border border-border-control text-fg-primary font-semibold cursor-pointer shrink-0"
                        >
                          Cancel
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleAddToMap(inspectingDataset)}
                        disabled={
                          !inspectingCapabilities?.canAddToMap ||
                          activeActionId === inspectingDataset.id
                        }
                        title={
                          !inspectingCapabilities?.canAddToMap
                            ? 'Tabular dataset — open in Spreadsheet or export CSV instead'
                            : 'Add as interactive layer to MapLibre'
                        }
                        className="min-h-[44px] px-3 py-2 bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-md disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Layers className="w-4 h-4" />
                        Add to Map
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenSpreadsheet(inspectingDataset)}
                        disabled={
                          !inspectingCapabilities?.canOpenSpreadsheet ||
                          activeActionId === inspectingDataset.id
                        }
                        className="min-h-[44px] px-3 py-2 bg-muted hover:bg-canvas text-fg-primary font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer border border-border-control disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <TableIcon className="w-4 h-4 text-state-success" />
                        Spreadsheet
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleExportGeoJson(inspectingDataset)}
                        disabled={
                          !inspectingCapabilities?.canExportGeoJson ||
                          activeActionId === inspectingDataset.id
                        }
                        title={
                          !inspectingCapabilities?.canExportGeoJson
                            ? 'Tabular dataset — GeoJSON export is unavailable; download CSV instead'
                            : 'Download dataset as GeoJSON'
                        }
                        className="min-h-[36px] px-2 py-1 bg-muted hover:bg-canvas text-fg-primary text-[11px] font-mono rounded-lg flex items-center justify-center gap-1 border border-border-control cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Download className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                        Download GeoJSON
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportCsv(inspectingDataset)}
                        disabled={
                          !inspectingCapabilities?.canExportCsv ||
                          activeActionId === inspectingDataset.id
                        }
                        className="min-h-[36px] px-2 py-1 bg-muted hover:bg-canvas text-fg-primary text-[11px] font-mono rounded-lg flex items-center justify-center gap-1 border border-border-control cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-state-warning" />
                        Download CSV
                      </button>
                    </div>
                  </div>
                </aside>
              )}
            </>
          )}

          {/* TAB 3: Google Earth Engine Satellite Studio */}
          <TabsContent value="earth-engine" className="mt-0 lg:col-span-12">
            <EarthEngineTab
              eeHealth={eeHealth}
              eeLayers={eeLayers}
              isLoadingEe={isLoadingEe}
              loadEarthEngineData={loadEarthEngineData}
              activeRasterLayerIds={activeRasterLayerIds}
              onAddRasterLayer={onAddRasterLayer}
              onRemoveRasterLayer={onRemoveRasterLayer}
            />
          </TabsContent>

          {/* TAB 4: Custom GeoJSON & OGC Ingester */}
          <TabsContent value="custom-feed" className="mt-0 lg:col-span-12">
            <CustomFeedTab
              customFeedUrl={customFeedUrl}
              setCustomFeedUrl={setCustomFeedUrl}
              customFeedTitle={customFeedTitle}
              setCustomFeedTitle={setCustomFeedTitle}
              isValidatingCustomFeed={isValidatingCustomFeed}
              handleValidateCustomFeed={handleValidateCustomFeed}
              validatedCustomLayer={validatedCustomLayer}
              validatedCustomPayload={validatedCustomPayload}
              handleAddCustomLayerToMap={handleAddCustomLayerToMap}
              onOpenInSpreadsheet={onOpenInSpreadsheet}
              onClose={onClose}
            />
          </TabsContent>
        </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};
