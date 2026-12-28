/**
 * ============================================================
 * FILE: src/components/map/ExportDataModal.tsx
 * PURPOSE:
 *   Modal that exports the user's drawings, selected property parcels
 *   (single or multi-parcel spatial selection), and live rendered MapLibre
 *   vector layers to common GIS and CAD formats (GeoJSON, KML, CSV,
 *   AutoCAD DXF). Prepares validated payloads client-side, drives the
 *   download, and reports completion or actionable guidance to the user.
 *
 * RESPONSIBILITIES:
 *   - Select export scope (drawings / selected parcels / active map layers),
 *     file format, and DXF coordinate reference system
 *   - Inspect live rendered vector features per active registry layer via a
 *     read-only viewport extraction callback (zero network calls)
 *   - Display per-layer checklist with name, category, feature count,
 *     attribution notice, zoom/raster diagnostics, and restricted-rights lock
 *   - Export multi-parcel spatialSelection collections with fallback to
 *     single selectedErf
 *   - Serialize validated EPSG:4326 features via geoExport serializers
 *
 * ARCHITECTURE ROLE:
 *   Data egress point converting in-app spatial data into shareable formats.
 *
 * KEY ELEMENTS:
 *   - ExportDataModal component
 *   - utils/liveLayerExport (viewport extraction, deduplication, rights guard)
 *   - utils/geoExport (GeoJSON/KML/CSV/DXF serializers)
 *   - Export scope/format/CRS selection state
 *   - useToast (feedback)
 *
 * DEPENDENCIES:
 *   - React
 *   - Radix Dialog primitive
 *   - utils/liveLayerExport
 *   - utils/geoExport
 *   - useToast
 *
 * DATA FLOW:
 *   Input:
 *     Drawings, annotations, selectedErf, spatialSelection.selectedFeatures,
 *     activeLayers, and optional extractRenderedLayers or getMapContext callback.
 *   Output:
 *     Downloaded GeoJSON/KML/CSV/DXF file; toast feedback.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added optional getMapContext callback so MapPage can supply the
 *     live map handle and zoom without statically importing liveLayerExport/geoExport.
 *   - Coordinates are serialized in EPSG:4326 (WGS84) for GeoJSON/KML/CSV and
 *     projected to Lo19, Local [0,0], or WGS84 for AutoCAD DXF.
 *   - Null-Island [0,0] and non-finite coordinates are filtered before
 *     serialization across all scopes and formats.
 *   - 2026-12-24: Removed hardcoded active-layer stub; wired live rendered
 *     MapLibre feature extraction, per-layer checklist with restricted-rights
 *     lock, viewport clipping notice, and multi-parcel export from
 *     spatialSelection.selectedFeatures.
 *   - Uses semantic design tokens (surface-*, primary-*, state-*, focus-ring)
 *     for WCAG 2.2 AA compliance across light and dark themes.
 *
 * AI AGENT NOTES:
 *   - Never issue network requests during export generation; extraction is
 *     strictly client-side from rendered MapLibre layers.
 * ============================================================
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  FileJson,
  FileSpreadsheet,
  FileCode,
  Layers,
  Info,
  CheckCircle2,
  MapPin,
  Compass,
  Lock,
  AlertTriangle,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Text, MetricValue } from '@/components/ui';
import { cn } from '@/lib/utils';
import { downloadBlob } from '@/utils/blobDownload';
import { Drawing } from '@/hooks/useDrawings';
import { Annotation } from '@/hooks/useAnnotations';
import type { SelectedFeature } from '@/hooks/useSpatialSelection';
import { convertGeoJsonToCsv, convertGeoJsonToKml, convertGeoJsonToDxf } from '@/utils/geoExport';
import type { DxfCoordinateMode } from '@/utils/geoExport';
import {
  buildActiveLayersExportCollection,
  buildDrawingsExportCollection,
  buildParcelExportCollection,
  extractRenderedLayerSnapshots,
  type QueryableMapLike,
  type RenderedLayerSnapshot,
} from '@/utils/liveLayerExport';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/useToast';

export interface ExportMapContext {
  map?: QueryableMapLike | null;
  currentZoom?: number;
}

export interface ExportDataModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedErf?: Record<string, unknown> | null;
  selectedFeatures?: SelectedFeature[];
  drawings: Drawing[];
  annotations: Annotation[];
  activeLayers: string[];
  extractRenderedLayers?: (activeLayerIds: string[]) => RenderedLayerSnapshot[];
  getMapContext?: () => ExportMapContext;
}

export const ExportDataModal: React.FC<ExportDataModalProps> = ({
  isOpen,
  onClose,
  selectedErf,
  selectedFeatures,
  drawings,
  annotations,
  activeLayers,
  extractRenderedLayers,
  getMapContext,
}) => {
  const [exportScope, setExportScope] = useState<'drawings' | 'selected-parcel' | 'active-layers'>('drawings');
  const [exportFormat, setExportFormat] = useState<'geojson' | 'kml' | 'csv' | 'dxf'>('geojson');
  const [dxfCrs, setDxfCrs] = useState<DxfCoordinateMode>('lo19');
  const [isExporting, setIsExporting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [selectedLayerIds, setSelectedLayerIds] = useState<string[]>([]);
  const [allowRestrictedOverride, setAllowRestrictedOverride] = useState(false);
  const { toast } = useToast();

  const layerSnapshots = useMemo<RenderedLayerSnapshot[]>(() => {
    if (!isOpen) return [];
    if (typeof extractRenderedLayers === 'function') {
      return extractRenderedLayers(activeLayers);
    }
    const ctx = typeof getMapContext === 'function' ? getMapContext() : undefined;
    return extractRenderedLayerSnapshots(ctx?.map ?? null, {
      activeLayerIds: activeLayers,
      currentZoom: ctx?.currentZoom,
    });
  }, [isOpen, extractRenderedLayers, getMapContext, activeLayers]);

  const parcelPreview = useMemo(
    () => buildParcelExportCollection(selectedFeatures, selectedErf),
    [selectedFeatures, selectedErf],
  );

  // Reset per-layer selection and rights override whenever modal opens or active layer snapshots refresh
  useEffect(() => {
    if (!isOpen) return;
    setAllowRestrictedOverride(false);
    setSelectedLayerIds(
      layerSnapshots
        .filter((snap) => !snap.isRasterOnly && !snap.isRestricted && snap.featureCount > 0)
        .map((snap) => snap.id),
    );
  }, [isOpen, layerSnapshots]);

  const restrictedSnapshots = useMemo(
    () => layerSnapshots.filter((snap) => snap.isRestricted),
    [layerSnapshots],
  );

  const totalRenderedVectorFeatures = useMemo(
    () => layerSnapshots.reduce((sum, snap) => sum + (snap.isRasterOnly ? 0 : snap.featureCount), 0),
    [layerSnapshots],
  );

  const zoomGatedMinZoom = useMemo(() => {
    const mins = layerSnapshots
      .filter((snap) => !snap.isRasterOnly && snap.isBelowMinZoom && typeof snap.minZoom === 'number')
      .map((snap) => snap.minZoom as number);
    return mins.length > 0 ? Math.min(...mins) : null;
  }, [layerSnapshots]);

  const allActiveAreRasterOnly = useMemo(
    () => layerSnapshots.length > 0 && layerSnapshots.every((snap) => snap.isRasterOnly),
    [layerSnapshots],
  );

  const hasActiveVectorTileLayer = useMemo(
    () => layerSnapshots.some((snap) => snap.isVectorTileLayer),
    [layerSnapshots],
  );

  if (!isOpen) return null;

  const handleToggleLayerSelection = (layerId: string) => {
    setSuccessMsg(null);
    setSelectedLayerIds((prev) =>
      prev.includes(layerId) ? prev.filter((id) => id !== layerId) : [...prev, layerId],
    );
  };

  const handleToggleRestrictedOverride = (checked: boolean) => {
    setSuccessMsg(null);
    setAllowRestrictedOverride(checked);
    if (checked) {
      const restrictedWithFeatures = restrictedSnapshots
        .filter((snap) => !snap.isRasterOnly && snap.featureCount > 0)
        .map((snap) => snap.id);
      setSelectedLayerIds((prev) => Array.from(new Set([...prev, ...restrictedWithFeatures])));
    } else {
      const restrictedIdSet = new Set(restrictedSnapshots.map((snap) => snap.id));
      setSelectedLayerIds((prev) => prev.filter((id) => !restrictedIdSet.has(id)));
    }
  };

  const handleStartExport = () => {
    setIsExporting(true);
    setSuccessMsg(null);

    setTimeout(() => {
      try {
        let exportData: GeoJSON.FeatureCollection | null = null;
        let filename = 'export';

        if (exportScope === 'drawings') {
          filename = 'map_drawings_annotations';
          const built = buildDrawingsExportCollection(drawings, annotations);
          if (built.featureCount === 0) {
            toast({
              title: 'No Drawings Available',
              description: 'Draw a polygon, line, or place an annotation with valid coordinates before exporting.',
              variant: 'warning',
            });
            setIsExporting(false);
            return;
          }
          exportData = built.featureCollection;
        } else if (exportScope === 'selected-parcel') {
          const built = buildParcelExportCollection(selectedFeatures, selectedErf);
          if (built.parcelCount === 0) {
            toast({
              title: 'No Parcel Selected',
              description: 'Please select one or more erven on the map before exporting.',
              variant: 'warning',
            });
            setIsExporting(false);
            return;
          }
          filename = built.suggestedFilename;
          exportData = built.featureCollection;
        } else if (exportScope === 'active-layers') {
          filename = 'active_map_layers';
          const built = buildActiveLayersExportCollection(
            layerSnapshots,
            selectedLayerIds,
            allowRestrictedOverride,
          );

          if (built.totalFeatureCount === 0) {
            let description = 'No rendered vector features are selected for export.';
            if (layerSnapshots.length === 0) {
              description = 'No active map layers are toggled on. Enable a vector layer from the Layers panel first.';
            } else if (allActiveAreRasterOnly) {
              description = 'Active layers are raster-only overlays. Toggle a vector layer to export GIS geometry.';
            } else if (totalRenderedVectorFeatures === 0 && zoomGatedMinZoom !== null) {
              description = `Zoom in to level ${zoomGatedMinZoom}+ so active vector layers render in the viewport before exporting.`;
            } else if (totalRenderedVectorFeatures === 0) {
              description = 'Active vector layers have zero rendered features in the current viewport. Zoom in or pan to layer coverage.';
            } else if (built.skippedRestrictedLayers.length > 0 || (restrictedSnapshots.length > 0 && !allowRestrictedOverride)) {
              description = 'Selected layer has restricted redistribution rights. Confirm written publisher permission override or choose an approved vector layer.';
            } else if (selectedLayerIds.length === 0) {
              description = 'Select at least one active vector layer with rendered features from the checklist above.';
            }

            toast({
              title: 'Nothing to Export',
              description,
              variant: 'warning',
            });
            setIsExporting(false);
            return;
          }

          exportData = built.featureCollection;
        }

        if (!exportData) {
          setIsExporting(false);
          return;
        }

        let outputString = '';
        let mimeType = 'text/plain';
        let extension = 'txt';

        if (exportFormat === 'geojson') {
          outputString = JSON.stringify(exportData, null, 2);
          mimeType = 'application/geo+json';
          extension = 'geojson';
        } else if (exportFormat === 'kml') {
          outputString = convertGeoJsonToKml(exportData);
          mimeType = 'application/vnd.google-earth.kml+xml';
          extension = 'kml';
        } else if (exportFormat === 'dxf') {
          outputString = convertGeoJsonToDxf(exportData, {
            crs: dxfCrs,
            includeLabels: true,
            title: `CapeWise Spatial Export (${exportScope})`,
          });
          mimeType = 'application/dxf';
          extension = 'dxf';
        } else {
          outputString = convertGeoJsonToCsv(exportData);
          mimeType = 'text/csv';
          extension = 'csv';
        }

        const blob = new Blob([outputString], { type: `${mimeType};charset=utf-8` });
        downloadBlob(blob, `${filename}_${Date.now()}.${extension}`);

        const exportedCount = exportData.features.length;
        setSuccessMsg(
          `Successfully exported ${exportedCount} ${exportedCount === 1 ? 'feature' : 'features'} (${exportScope.replace('-', ' ')}) as ${exportFormat.toUpperCase()}`,
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unexpected export error';
        console.error('Export Error:', err);
        toast({
          title: 'Export Failed',
          description: `Failed to complete compilation of file: ${message}`,
          variant: 'destructive',
        });
      } finally {
        setIsExporting(false);
      }
    }, 150);
  };

  const singleSelectedParcelLabel =
    (selectedErf?.erfNumber as string | undefined) ||
    (selectedErf?.id as string | undefined) ||
    String(
      (parcelPreview.featureCollection.features[0]?.properties as Record<string, unknown> | undefined)?.erfNumber ||
        parcelPreview.featureCollection.features[0]?.id ||
        '',
    );

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-[500px] max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden">
        {/* Header */}
        <DialogHeader className="p-5 border-b border-surface-100 bg-surface-50 shrink-0">
          <DialogTitle className="flex items-center gap-2.5">
            <Download className="h-5 w-5 text-state-success shrink-0" aria-hidden="true" />
            <div>
              <span className="font-bold text-surface-900 text-sm">Spatial Data Export</span>
              <Text variant="meta" weight="normal" className="block text-surface-500">
                CapeWise GIS intelligence package generator
              </Text>
            </div>
          </DialogTitle>
        </DialogHeader>

        {/* Content */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {successMsg && (
            <div className="bg-state-success-bg border border-state-success-border text-state-success text-xs rounded-2xl p-4 flex gap-3 items-start animate-in slide-in-from-top-2">
              <CheckCircle2 className="h-4 w-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold">System Export Generated</p>
                <Text as="p" variant="meta" tone="success" className="mt-0.5">{successMsg}</Text>
              </div>
            </div>
          )}

          {/* Step 1: Select Scope */}
          <div className="space-y-2">
            <Text as="label" variant="meta" weight="bold" uppercase className="tracking-widest text-surface-500 block">
              1. Select Target scope
            </Text>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => { setExportScope('drawings'); setSuccessMsg(null); }}
                aria-pressed={exportScope === 'drawings'}
                className={cn(
                  'flex items-center gap-3 p-3.5 border rounded-2xl text-left transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportScope === 'drawings'
                    ? 'border-state-success bg-state-success/20 text-surface-900 shadow-sm'
                    : 'border-surface-200 hover:border-state-success',
                )}
              >
                <Layers className="h-5 w-5 text-surface-500 shrink-0" aria-hidden="true" />
                <div className="flex-1 min-w-0">
                  <Text as="p" variant="meta" weight="bold">Map Drawings & Annotations</Text>
                  <Text as="p" variant="meta" className="text-surface-600 mt-0.5">
                    Exports all customized polygons, pins, and label cards currently created.
                  </Text>
                </div>
              </button>

              <button
                type="button"
                onClick={() => { setExportScope('selected-parcel'); setSuccessMsg(null); }}
                aria-pressed={exportScope === 'selected-parcel'}
                className={cn(
                  'flex items-center gap-3 p-3.5 border rounded-2xl text-left transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportScope === 'selected-parcel'
                    ? 'border-state-success bg-state-success/20 text-surface-900 shadow-sm'
                    : 'border-surface-200 hover:border-state-success',
                )}
              >
                <MapPin className="h-5 w-5 text-surface-500 shrink-0" aria-hidden="true" />
                <div className="flex-1 min-w-0">
                  <Text as="p" variant="meta" weight="bold">
                    {parcelPreview.parcelCount > 1
                      ? `Selected Property Parcels (${parcelPreview.parcelCount})`
                      : 'Selected Property Parcel'}
                  </Text>
                  <Text as="p" variant="meta" className="text-surface-600 mt-0.5">
                    {parcelPreview.parcelCount > 1
                      ? `Export all ${parcelPreview.parcelCount} selected parcels from the map in one file.`
                      : parcelPreview.parcelCount === 1
                        ? `Export Erf Number ${singleSelectedParcelLabel || 'Selected Parcel'}`
                        : 'No active parcel selected on the map.'}
                  </Text>
                </div>
              </button>

              <button
                type="button"
                onClick={() => { setExportScope('active-layers'); setSuccessMsg(null); }}
                aria-pressed={exportScope === 'active-layers'}
                className={cn(
                  'flex items-center gap-3 p-3.5 border rounded-2xl text-left transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportScope === 'active-layers'
                    ? 'border-state-success bg-state-success/20 text-surface-900 shadow-sm'
                    : 'border-surface-200 hover:border-state-success',
                )}
              >
                <Layers className="h-5 w-5 text-surface-500 shrink-0" aria-hidden="true" />
                <div className="flex-1 min-w-0">
                  <Text as="p" variant="meta" weight="bold">Active GIS Layers</Text>
                  <Text as="p" variant="meta" className="text-surface-600 mt-0.5">
                    {layerSnapshots.length === 0
                      ? 'No active layers toggled on in the map workspace.'
                      : `${layerSnapshots.length} active ${layerSnapshots.length === 1 ? 'layer' : 'layers'} · ${totalRenderedVectorFeatures} rendered ${totalRenderedVectorFeatures === 1 ? 'feature' : 'features'} in viewport`}
                  </Text>
                </div>
              </button>
            </div>
          </div>

          {/* Per-layer checklist for active-layers scope */}
          {exportScope === 'active-layers' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Text variant="meta" weight="bold" uppercase className="tracking-widest text-surface-600">
                  Active layers in viewport
                </Text>
                <Text variant="meta" className="text-surface-500">
                  {selectedLayerIds.length} selected
                </Text>
              </div>

              {layerSnapshots.length === 0 ? (
                <div className="bg-state-warning-bg border border-state-warning-border rounded-xl p-3 flex gap-2.5 items-start">
                  <AlertTriangle className="h-4 w-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                  <Text as="p" variant="meta" className="text-surface-800 leading-normal">
                    No active map layers are toggled on. Open the Layers panel and enable at least one vector layer before exporting.
                  </Text>
                </div>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {layerSnapshots.map((snap) => {
                    const isLocked = snap.isRestricted && !allowRestrictedOverride;
                    const isDisabled = snap.isRasterOnly || snap.featureCount === 0 || isLocked;
                    const isChecked = selectedLayerIds.includes(snap.id) && !isDisabled;

                    return (
                      <label
                        key={snap.id}
                        className={cn(
                          'flex items-start gap-2.5 p-2.5 rounded-xl border text-left transition-colors',
                          isDisabled
                            ? 'border-surface-200 bg-surface-50 opacity-80 cursor-not-allowed'
                            : isChecked
                              ? 'border-state-success bg-state-success/10 cursor-pointer'
                              : 'border-surface-200 bg-surface-50 hover:border-surface-300 cursor-pointer',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={isDisabled}
                          onChange={() => handleToggleLayerSelection(snap.id)}
                          aria-label={`Export layer ${snap.name}`}
                          className="mt-0.5 h-3.5 w-3.5 accent-primary-600 focus-visible:ring-2 focus-visible:ring-focus-ring"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <Text variant="meta" weight="bold" truncate className="text-surface-900 flex items-center gap-1.5">
                              {snap.isRestricted && (
                                <Lock className="h-3 w-3 text-state-warning shrink-0" aria-hidden="true" />
                              )}
                              {snap.name}
                            </Text>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Text variant="meta" weight="medium" uppercase className="tracking-wide px-1.5 py-0.5 rounded bg-surface-100 text-surface-700">
                                {snap.category}
                              </Text>
                              <MetricValue variant="meta" weight="normal" className="text-surface-700">
                                {snap.isRasterOnly ? 'Raster' : `${snap.featureCount}`}
                              </MetricValue>
                            </div>
                          </div>

                          {snap.attribution && (
                            <Text as="p" variant="meta" truncate className="text-surface-500 mt-0.5">
                              Attribution: {snap.attribution}
                            </Text>
                          )}

                          {snap.isRestricted && (
                            <Text as="p" variant="meta" tone="warning" className="mt-0.5 leading-snug">
                              {isLocked
                                ? `Locked (restricted rights): ${snap.license || 'Written publisher permission required before export.'}`
                                : 'Restricted rights override enabled for this export.'}
                            </Text>
                          )}

                          {snap.isRasterOnly && (
                            <Text as="p" variant="meta" className="text-surface-500 mt-0.5">
                              Raster overlay — no vector geometry available to export.
                            </Text>
                          )}

                          {!snap.isRasterOnly && snap.featureCount === 0 && (
                            <Text as="p" variant="meta" tone="warning" className="mt-0.5">
                              {snap.isBelowMinZoom && typeof snap.minZoom === 'number'
                                ? `0 rendered features — zoom in to level ${snap.minZoom}+ to load this layer.`
                                : '0 rendered features in current viewport — zoom in or pan to layer coverage.'}
                            </Text>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {layerSnapshots.length > 0 && totalRenderedVectorFeatures === 0 && (
                <div className="bg-state-warning-bg border border-state-warning-border rounded-xl p-3 flex gap-2.5 items-start">
                  <AlertTriangle className="h-4 w-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                  <Text as="p" variant="meta" className="text-surface-800 leading-normal">
                    {allActiveAreRasterOnly
                      ? 'Only raster overlays are currently active. Toggle a vector layer in the Layers panel before exporting.'
                      : zoomGatedMinZoom !== null
                        ? `No vector features are rendered at the current zoom level. Zoom in to level ${zoomGatedMinZoom}+ or toggle a visible vector layer before exporting.`
                        : 'No rendered vector features are visible in the current viewport. Zoom in or pan to layer coverage before exporting.'}
                  </Text>
                </div>
              )}

              {restrictedSnapshots.length > 0 && (
                <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-state-warning-border bg-state-warning-bg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowRestrictedOverride}
                    onChange={(e) => handleToggleRestrictedOverride(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 accent-primary-600 focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <Text variant="meta" className="text-surface-800 leading-snug">
                    <strong>Rights override:</strong> Include restricted layers ({restrictedSnapshots.map((s) => s.name).join(', ')}). I confirm written publisher permission is on file.
                  </Text>
                </label>
              )}

              <div className="bg-surface-50 border border-surface-200 p-3 rounded-xl flex gap-2 items-start">
                <Info className="h-3.5 w-3.5 text-surface-500 shrink-0 mt-0.5" aria-hidden="true" />
                <Text as="p" variant="meta" className="text-surface-600 leading-normal">
                  Viewport extraction exports vector features currently visible at the active zoom level.
                  {hasActiveVectorTileLayer
                    ? ' Vector-tile layers (erf_boundaries, wcg-provincial-cadastre, cct-udz-boundary) may clip polygons at tile edges.'
                    : ' Vector-tile layers may clip polygons at tile boundaries.'}
                </Text>
              </div>
            </div>
          )}

          {/* Step 2: Format Choice */}
          <div className="space-y-2">
            <Text as="label" variant="meta" weight="bold" uppercase className="tracking-widest text-surface-600 block">
              2. Select file format
            </Text>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => { setExportFormat('geojson'); setSuccessMsg(null); }}
                aria-pressed={exportFormat === 'geojson'}
                className={cn(
                  'min-h-[44px] flex flex-col items-center justify-center gap-1.5 p-2.5 border rounded-2xl text-center transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportFormat === 'geojson'
                    ? 'border-state-success bg-state-success/20 text-state-success font-bold'
                    : 'border-surface-200 hover:border-state-success text-surface-600',
                )}
              >
                <FileJson className="h-4 w-4 text-state-success shrink-0" aria-hidden="true" />
                <Text variant="meta">GeoJSON (.geojson)</Text>
              </button>

              <button
                type="button"
                onClick={() => { setExportFormat('dxf'); setSuccessMsg(null); }}
                aria-pressed={exportFormat === 'dxf'}
                className={cn(
                  'min-h-[44px] flex flex-col items-center justify-center gap-1.5 p-2.5 border rounded-2xl text-center transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportFormat === 'dxf'
                    ? 'border-state-success bg-state-success/20 text-state-success font-bold'
                    : 'border-surface-200 hover:border-state-success text-surface-600',
                )}
              >
                <Compass className="h-4 w-4 text-state-success shrink-0" aria-hidden="true" />
                <Text variant="meta">AutoCAD (.dxf)</Text>
              </button>

              <button
                type="button"
                onClick={() => { setExportFormat('kml'); setSuccessMsg(null); }}
                aria-pressed={exportFormat === 'kml'}
                className={cn(
                  'min-h-[44px] flex flex-col items-center justify-center gap-1.5 p-2.5 border rounded-2xl text-center transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportFormat === 'kml'
                    ? 'border-state-success bg-state-success/20 text-state-success font-bold'
                    : 'border-surface-200 hover:border-state-success text-surface-600',
                )}
              >
                <FileCode className="h-4 w-4 text-state-success shrink-0" aria-hidden="true" />
                <Text variant="meta">Google KML (.kml)</Text>
              </button>

              <button
                type="button"
                onClick={() => { setExportFormat('csv'); setSuccessMsg(null); }}
                aria-pressed={exportFormat === 'csv'}
                className={cn(
                  'min-h-[44px] flex flex-col items-center justify-center gap-1.5 p-2.5 border rounded-2xl text-center transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportFormat === 'csv'
                    ? 'border-state-success bg-state-success/20 text-state-success font-bold'
                    : 'border-surface-200 hover:border-state-success text-surface-600',
                )}
              >
                <FileSpreadsheet className="h-4 w-4 text-state-success shrink-0" aria-hidden="true" />
                <Text variant="meta">CSV (.csv)</Text>
              </button>
            </div>
          </div>

          {/* Step 3: CAD Coordinate System (DXF only) */}
          {exportFormat === 'dxf' && (
            <div className="space-y-2">
              <Text as="label" variant="meta" weight="bold" uppercase className="tracking-widest text-surface-600 block">
                3. CAD Coordinate System
              </Text>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="DXF coordinate reference system">
                {([
                  { id: 'lo19', label: 'Lo19 Metres', sub: 'EPSG:2048' },
                  { id: 'local', label: 'Local [0, 0]', sub: 'Metres origin' },
                  { id: 'wgs84', label: 'WGS84 Deg', sub: 'EPSG:4326' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={dxfCrs === opt.id}
                    onClick={() => { setDxfCrs(opt.id); setSuccessMsg(null); }}
                    className={cn(
                      'min-h-[44px] flex flex-col items-center justify-center px-2 py-2 border rounded-xl text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      dxfCrs === opt.id
                        ? 'border-primary-600 bg-primary-500/10 text-surface-900 font-bold'
                        : 'border-surface-200 bg-surface-50 hover:border-surface-400 text-surface-700',
                    )}
                  >
                    <Text variant="meta" weight="bold" className="leading-tight">{opt.label}</Text>
                    <MetricValue variant="meta" weight="normal" className="text-surface-600 mt-0.5">{opt.sub}</MetricValue>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="bg-surface-50 border border-surface-100 p-3.5 rounded-2xl flex gap-2.5 items-start">
            <Info className="h-3.5 w-3.5 text-surface-500 shrink-0 mt-0.5" aria-hidden="true" />
            <Text as="p" variant="meta" className="text-surface-600 leading-normal">
              {exportFormat === 'dxf' ? (
                <>
                  AutoCAD R2000 ASCII DXF runs client-side with category-separated CAD layers (<code>ERF_BOUNDARY</code>, <code>ZONING_OVERLAY</code>, <code>INFRASTRUCTURE</code>, <code>ENVIRONMENT</code>, <code>RISK_HAZARD</code>, <code>LAND_USE</code>, <code>TRANSPORT</code>, <code>DRAWINGS</code>, <code>ANNOTATIONS</code>, <code>LABELS</code>) in{' '}
                  <strong>
                    {dxfCrs === 'lo19'
                      ? 'Hartebeesthoek94 Lo19 (EPSG:2048 metres)'
                      : dxfCrs === 'local'
                        ? 'Local metric origin [0, 0]'
                        : 'WGS84 (EPSG:4326 degrees)'}
                  </strong>.
                </>
              ) : (
                <>
                  Exports run client-side with zero external network calls. Coordinates conform to <strong>WGS84 (EPSG:4326)</strong> with Null Island validation.
                </>
              )}
            </Text>
          </div>
        </div>

        {/* Footer */}
        <DialogFooter className="p-5 border-t border-surface-100 bg-surface-50 shrink-0">
          <Button variant="outline" className="flex-1 text-meta" onClick={onClose}>
            Cancel
          </Button>
          <Button
            className="flex-1 bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid font-bold text-meta"
            onClick={handleStartExport}
            disabled={isExporting}
          >
            {isExporting ? 'Generating...' : 'Download Export file'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
