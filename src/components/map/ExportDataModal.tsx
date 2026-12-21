/**
 * ============================================================
 * FILE: src/components/map/ExportDataModal.tsx
 * PURPOSE:
 *   Modal that exports the user's drawings, parcels, and map layers to common
 *   geo and CAD formats (GeoJSON, KML, CSV, AutoCAD DXF). Prepares export
 *   payloads, drives the download, and confirms completion to the user.
 *
 * RESPONSIBILITIES:
 *   - Select export scope (drawings / parcels / layers), format, and DXF CRS
 *   - Serialize geometry + attributes via the geo export utility
 *   - Trigger file download and report success/failure
 *
 * ARCHITECTURE ROLE:
 *   Data egress point converting in-app spatial data into shareable formats.
 *
 * KEY ELEMENTS:
 *   - ExportDataModal component
 *   - utils/geoExport (GeoJSON/KML/CSV/DXF serializers)
 *   - Export scope/format/CRS selection state
 *   - useToast (feedback)
 *
 * DEPENDENCIES:
 *   - React
 *   - Radix Dialog primitive
 *   - utils/geoExport
 *   - useToast
 *
 * DATA FLOW:
 *   Input:
 *     Drawings, parcels, and layer collections to export.
 *   Output:
 *     Downloaded file; toast feedback.
 *
 * CHANGE NOTES:
 *   - Coordinates are serialized in EPSG:4326 (WGS84).
 *   - Requires at least one data source to be selected.
 *   - 2026-09-05 integrity: geometry-less annotations are skipped on export
 *     (former [0,0] fallback violated the Null-Island guard).
 *   - 2026-11-29 (Wave 3 defect): the footer CTA moved from raw bg-emerald-600 /
 *     hover:bg-emerald-700 / text-white to the app's established affirmative-CTA
 *     idiom bg-state-success hover:bg-state-success/90 text-surface-50 (same
 *     pairing as ui/Button.tsx destructive, and as the export CTA in
 *     FeasibilityDossierExportModal). Raw emerald-600 (#059669) under white text
 *     measured 3.77:1 and failed AA in BOTH themes because raw Tailwind hues do
 *     not flip. Simply darkening the raw ramp does not work either: emerald-700
 *     fixes the text (5.48:1) and its rest-state boundary passes (5.24:1 light,
 *     3.26:1 dark), but its HOVER fill emerald-800 collapses the button boundary
 *     to 1.84:1 against the dark footer's inverted surface-50 (#0F172A), below
 *     the 3:1 non-text minimum - so hovering the CTA would fail 1.4.11. The
 *     emerald-700 to emerald-800 hover delta is 1.77:1, so the hover itself is
 *     plainly visible; the hover-state boundary is what disqualifies the ramp.
 *     state-success/text-surface-50 passes both the 4.5:1 text test and the 3:1
 *     boundary test in each theme: 4.79:1 light, 12.71:1 dark. The remaining
 *     emerald-* uses in this modal are the export feature's CATEGORICAL identity
 *     (selection borders, format icons, success banner) and are intentionally NOT
 *     status tokens - do not flatten them onto state-*.
 *   - 2026-11-29 (Wave 3 defect): the success banner's 10px status line moved
 *     from text-emerald-600 to text-emerald-700. The banner fills emerald-50
 *     (#ecfdf5), and emerald-600 (#059669) measured 3.58:1 against it, which
 *     fails 1.4.3 - at 10px this is normal text, so the 4.5:1 bar applies, not
 *     the 3:1 large-text bar. emerald-700 (#047857) measures 5.21:1 and stays
 *     inside the export feature's categorical emerald family. The 16px
 *     CheckCircle2 icon beside it keeps emerald-600 at 3.58:1: that is a
 *     non-text element, so the 3:1 bar applies and it passes.
 *
 * AI AGENT NOTES:
 *   - Large exports should be chunked to avoid blocking the UI thread.
 * ============================================================
 */
import React, { useState } from 'react';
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
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { Drawing } from '@/hooks/useDrawings';
import { Annotation } from '@/hooks/useAnnotations';
import { convertGeoJsonToCsv, convertGeoJsonToKml, convertGeoJsonToDxf } from '@/utils/geoExport';
import type { DxfCoordinateMode } from '@/utils/geoExport';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/useToast';

interface ExportDataModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedErf?: any;
  drawings: Drawing[];
  annotations: Annotation[];
  activeLayers: string[];
}

export const ExportDataModal: React.FC<ExportDataModalProps> = ({
  isOpen,
  onClose,
  selectedErf,
  drawings,
  annotations,
  activeLayers,
}) => {
  const [exportScope, setExportScope] = useState<'drawings' | 'selected-parcel' | 'active-layers'>(
    'drawings'
  );
  const [exportFormat, setExportFormat] = useState<'geojson' | 'kml' | 'csv' | 'dxf'>('geojson');
  const [dxfCrs, setDxfCrs] = useState<DxfCoordinateMode>('lo19');
  const [isExporting, setIsExporting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const { toast } = useToast();

  if (!isOpen) return null;

  const handleStartExport = () => {
    setIsExporting(true);
    setSuccessMsg(null);

    setTimeout(() => {
      try {
        let exportData: any = null;
        let filename = 'export';

        if (exportScope === 'drawings') {
          // Compile all custom user draw designs (polygons, line, etc) or annotations
          filename = 'map_drawings_annotations';
          const features = [
            ...drawings
              .filter((d) => Boolean(d.geometry))
              .map((d) => ({
                type: 'Feature',
                id: d.id,
                properties: {
                  dxfLayer: 'DRAWINGS',
                  title: d.title || 'Untitled Drawing',
                  type: d.geometryType,
                  color: d.style?.fillColor || d.style?.strokeColor || '#3b82f6',
                  exportedAt: new Date().toISOString(),
                },
                geometry: typeof d.geometry === 'string' ? JSON.parse(d.geometry) : d.geometry,
              })),
            // Null-Island guard: annotations without geometry are skipped — never synthesize [0,0].
            ...annotations
              .filter((a) => Boolean(a.geometry))
              .map((a) => ({
                type: 'Feature',
                id: a.id,
                properties: {
                  dxfLayer: 'ANNOTATIONS',
                  title: a.title || 'Annotation Marker',
                  text: a.body || '',
                  color: '#ec4899',
                },
                geometry: a.geometry,
              })),
          ];
          exportData = {
            type: 'FeatureCollection',
            features,
          };
        } else if (exportScope === 'selected-parcel') {
          if (!selectedErf) {
            toast({
              title: 'No Parcel Selected',
              description: 'Please click an Erf on the map first.',
              variant: 'warning',
            });
            setIsExporting(false);
            return;
          }
          filename = `erf_${selectedErf.erfNumber || selectedErf.id || 'parcel'}`;
          const resolvedGeometry =
            selectedErf.geometry ??
            (Array.isArray(selectedErf.coordinates) && selectedErf.coordinates.length > 0
              ? typeof selectedErf.coordinates[0] === 'number'
                ? { type: 'Point', coordinates: selectedErf.coordinates }
                : { type: 'Polygon', coordinates: selectedErf.coordinates }
              : selectedErf.center &&
                  typeof selectedErf.center.lng === 'number' &&
                  typeof selectedErf.center.lat === 'number'
                ? { type: 'Point', coordinates: [selectedErf.center.lng, selectedErf.center.lat] }
                : null);

          exportData = {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: selectedErf.id,
                properties: {
                  dxfLayer: 'ERF_BOUNDARY',
                  erfNumber: selectedErf.erfNumber || '',
                  sg26Code:
                    selectedErf.sg26Code ||
                    selectedErf.SG26_CODE ||
                    selectedErf.properties?.SG26_CODE ||
                    '',
                  areaSqm: selectedErf.areaSqm || selectedErf.extent || selectedErf.extentM2 || 0,
                  suburb: selectedErf.suburb || selectedErf.allotmentArea || 'Cape Town Suburb',
                  zoningCode:
                    selectedErf.zoningCode || selectedErf.zoning || 'Single Residential 1',
                  municipalValuation:
                    selectedErf.valuationZar || selectedErf.municipalValuation || 0,
                  ratesEstimateMonthly: selectedErf.ratesEstimateMonthly || 0,
                  marketValuation: selectedErf.marketValuation || 0,
                  coordinates: selectedErf.coordinates || [],
                },
                geometry: resolvedGeometry,
              },
            ],
          };
        } else if (exportScope === 'active-layers') {
          filename = `active_map_layers`;
          const features: any[] = [];

          // Assemble simulated spatial records based on active filters
          if (activeLayers.includes('land_use_overlay')) {
            features.push(
              {
                type: 'Feature',
                properties: {
                  dxfLayer: 'ZONING_OVERLAY',
                  layer: 'Land Use',
                  class: 'High Density Residential',
                  color: '#13a18a',
                },
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [18.455, -33.985],
                      [18.475, -33.985],
                      [18.475, -33.975],
                      [18.455, -33.975],
                      [18.455, -33.985],
                    ],
                  ],
                },
              },
              {
                type: 'Feature',
                properties: {
                  dxfLayer: 'ZONING_OVERLAY',
                  layer: 'Land Use',
                  class: 'Green Point Commercial',
                  color: '#ec4899',
                },
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [18.395, -33.912],
                      [18.415, -33.912],
                      [18.415, -33.902],
                      [18.395, -33.902],
                      [18.395, -33.912],
                    ],
                  ],
                },
              }
            );
          }
          if (activeLayers.includes('infrastructure_overlay')) {
            features.push(
              {
                type: 'Feature',
                properties: {
                  dxfLayer: 'ZONING_OVERLAY',
                  layer: 'Infrastructure',
                  assetClass: 'Transmission Line',
                },
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.4231, -33.9184],
                    [18.441, -33.935],
                    [18.4682, -33.9812],
                  ],
                },
              },
              {
                type: 'Feature',
                properties: {
                  dxfLayer: 'ZONING_OVERLAY',
                  layer: 'Infrastructure',
                  assetClass: 'Substation Gate',
                  name: 'Roggebaai Station',
                },
                geometry: { type: 'Point', coordinates: [18.4231, -33.9184] },
              }
            );
          }
          if (features.length === 0) {
            toast({
              title: 'No Active Layers',
              description: 'No active statutory GIS layers toggled on. Overlay is empty.',
              variant: 'warning',
            });
            setIsExporting(false);
            return;
          }
          exportData = {
            type: 'FeatureCollection',
            features,
          };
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
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${filename}_${Date.now()}.${extension}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        setSuccessMsg(
          `Successfully exported ${exportScope.replace('-', ' ')} as ${exportFormat.toUpperCase()}`
        );
      } catch (err: any) {
        console.error('Export Error:', err);
        toast({
          title: 'Export Failed',
          description: `Failed to complete compilation of file: ${err.message}`,
          variant: 'destructive',
        });
      } finally {
        setIsExporting(false);
      }
    }, 800);
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-[440px] p-0 gap-0 overflow-hidden">
        {/* Header */}
        <DialogHeader className="p-5 border-b border-surface-100 bg-surface-50">
          <DialogTitle className="flex items-center gap-2.5">
            <Download className="h-5 w-5 text-state-success" />
            <div>
              <span className="font-bold text-surface-900 text-sm">Spatial Data Export</span>
              <span className="block text-[10px] text-surface-500 font-normal">
                CapeWise GIS intelligence package generator
              </span>
            </div>
          </DialogTitle>
        </DialogHeader>

        {/* Content */}
        <div className="p-6 space-y-5 overflow-y-auto">
          {successMsg && (
            <div className="bg-state-success-bg border border-state-success-border text-state-success text-xs rounded-2xl p-4 flex gap-3 items-start animate-in slide-in-from-top-2">
              <CheckCircle2 className="h-4 w-4 text-state-success shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">System Export Generated</p>
                <p className="text-[10px] mt-0.5 text-state-success">{successMsg}</p>
              </div>
            </div>
          )}

          {/* Step 1: Select Scope */}
          <div className="space-y-2">
            <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400 block">
              1. Select Target scope
            </label>
            <div className="grid grid-cols-1 gap-2">
              <button
                onClick={() => {
                  setExportScope('drawings');
                  setSuccessMsg(null);
                }}
                className={cn(
                  'flex items-center gap-3 p-3.5 border rounded-2xl text-left transition-[color,background-color,border-color,opacity,transform]',
                  exportScope === 'drawings'
                    ? 'border-state-success bg-state-success/20 text-surface-900 shadow-sm'
                    : 'border-surface-200 hover:border-state-success'
                )}
              >
                <Layers className="h-5 w-5 text-surface-400" />
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-[11px]">Map Drawings & Annotations</p>
                  <p className="text-[9px] text-surface-500 mt-0.5">
                    Exports all customized polygons, pins, and label cards currently created.
                  </p>
                </div>
              </button>

              <button
                onClick={() => {
                  setExportScope('selected-parcel');
                  setSuccessMsg(null);
                }}
                className={cn(
                  'flex items-center gap-3 p-3.5 border rounded-2xl text-left transition-[color,background-color,border-color,opacity,transform]',
                  exportScope === 'selected-parcel'
                    ? 'border-state-success bg-state-success/20 text-surface-900 shadow-sm'
                    : 'border-surface-200 hover:border-state-success'
                )}
              >
                <MapPin className="h-5 w-5 text-surface-400" />
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-[11px]">Selected Property Parcel</p>
                  <p className="text-[9px] text-surface-500 mt-0.5">
                    {selectedErf
                      ? `Export Erf Number ${selectedErf.erfNumber || selectedErf.id}`
                      : 'No active parcel selected on the map.'}
                  </p>
                </div>
              </button>

              <button
                onClick={() => {
                  setExportScope('active-layers');
                  setSuccessMsg(null);
                }}
                className={cn(
                  'flex items-center gap-3 p-3.5 border rounded-2xl text-left transition-[color,background-color,border-color,opacity,transform]',
                  exportScope === 'active-layers'
                    ? 'border-state-success bg-state-success/20 text-surface-900 shadow-sm'
                    : 'border-surface-200 hover:border-state-success'
                )}
              >
                <Layers className="h-5 w-5 text-surface-400" />
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-[11px]">Statutory GIS Layers</p>
                  <p className="text-[9px] text-surface-500 mt-0.5">
                    Exports active Land Use elements or Power sub-grid pipelines on screen.
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Step 2: Format Choice */}
          <div className="space-y-2">
            <label className="text-[10px] font-bold uppercase tracking-widest text-surface-600 block">
              2. Select file format
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => {
                  setExportFormat('geojson');
                  setSuccessMsg(null);
                }}
                aria-pressed={exportFormat === 'geojson'}
                className={cn(
                  'min-h-[44px] flex flex-col items-center justify-center gap-1.5 p-2.5 border rounded-2xl text-center transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportFormat === 'geojson'
                    ? 'border-state-success bg-state-success/20 text-state-success font-bold'
                    : 'border-surface-200 hover:border-state-success text-surface-500'
                )}
              >
                <FileJson className="h-4 w-4 text-state-success shrink-0" />
                <span className="text-[10px]">GeoJSON (.geojson)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setExportFormat('dxf');
                  setSuccessMsg(null);
                }}
                aria-pressed={exportFormat === 'dxf'}
                className={cn(
                  'min-h-[44px] flex flex-col items-center justify-center gap-1.5 p-2.5 border rounded-2xl text-center transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportFormat === 'dxf'
                    ? 'border-state-success bg-state-success/20 text-state-success font-bold'
                    : 'border-surface-200 hover:border-state-success text-surface-500'
                )}
              >
                <Compass className="h-4 w-4 text-state-success shrink-0" aria-hidden="true" />
                <span className="text-[10px]">AutoCAD (.dxf)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setExportFormat('kml');
                  setSuccessMsg(null);
                }}
                aria-pressed={exportFormat === 'kml'}
                className={cn(
                  'min-h-[44px] flex flex-col items-center justify-center gap-1.5 p-2.5 border rounded-2xl text-center transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportFormat === 'kml'
                    ? 'border-state-success bg-state-success/20 text-state-success font-bold'
                    : 'border-surface-200 hover:border-state-success text-surface-500'
                )}
              >
                <FileCode className="h-4 w-4 text-state-success shrink-0" />
                <span className="text-[10px]">Google KML (.kml)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setExportFormat('csv');
                  setSuccessMsg(null);
                }}
                aria-pressed={exportFormat === 'csv'}
                className={cn(
                  'min-h-[44px] flex flex-col items-center justify-center gap-1.5 p-2.5 border rounded-2xl text-center transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  exportFormat === 'csv'
                    ? 'border-state-success bg-state-success/20 text-state-success font-bold'
                    : 'border-surface-200 hover:border-state-success text-surface-500'
                )}
              >
                <FileSpreadsheet className="h-4 w-4 text-state-success shrink-0" />
                <span className="text-[10px]">CSV (.csv)</span>
              </button>
            </div>
          </div>

          {/* Step 3: CAD Coordinate System (DXF only) */}
          {exportFormat === 'dxf' && (
            <div className="space-y-2">
              <label className="text-[10px] font-bold uppercase tracking-widest text-surface-600 block">
                3. CAD Coordinate System
              </label>
              <div
                className="grid grid-cols-3 gap-2"
                role="radiogroup"
                aria-label="DXF coordinate reference system"
              >
                {(
                  [
                    { id: 'lo19', label: 'Lo19 Metres', sub: 'EPSG:2048' },
                    { id: 'local', label: 'Local [0, 0]', sub: 'Metres origin' },
                    { id: 'wgs84', label: 'WGS84 Deg', sub: 'EPSG:4326' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={dxfCrs === opt.id}
                    onClick={() => {
                      setDxfCrs(opt.id);
                      setSuccessMsg(null);
                    }}
                    className={cn(
                      'min-h-[44px] flex flex-col items-center justify-center px-2 py-2 border rounded-xl text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      dxfCrs === opt.id
                        ? 'border-primary-600 bg-primary-500/10 text-surface-900 font-bold'
                        : 'border-surface-200 bg-surface-50 hover:border-surface-400 text-surface-700'
                    )}
                  >
                    <span className="text-[10px] font-bold leading-tight">{opt.label}</span>
                    <span className="text-[9px] font-mono text-surface-600 mt-0.5">{opt.sub}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="bg-surface-50 border border-surface-100 p-3.5 rounded-2xl flex gap-2.5 items-start">
            <Info className="h-3.5 w-3.5 text-surface-500 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-[10px] text-surface-600 leading-normal">
              {exportFormat === 'dxf' ? (
                <>
                  AutoCAD R2000 ASCII DXF runs client-side with named layers (
                  <code>ERF_BOUNDARY</code>, <code>DRAWINGS</code>, <code>ANNOTATIONS</code>,{' '}
                  <code>LABELS</code>, <code>ZONING_OVERLAY</code>) in{' '}
                  <strong>
                    {dxfCrs === 'lo19'
                      ? 'Hartebeesthoek94 Lo19 (EPSG:2048 metres)'
                      : dxfCrs === 'local'
                        ? 'Local metric origin [0, 0]'
                        : 'WGS84 (EPSG:4326 degrees)'}
                  </strong>
                  .
                </>
              ) : (
                <>
                  Exports run client-side to preserve corporate spatial secrecy. Values conform
                  precisely to <strong>WGS84 (EPSG:4326)</strong> coordinate projection
                  specifications.
                </>
              )}
            </p>
          </div>
        </div>

        {/* Footer */}
        <DialogFooter className="p-5 border-t border-surface-100 bg-surface-50">
          <Button variant="outline" className="flex-1 text-[11px]" onClick={onClose}>
            Cancel
          </Button>
          <Button
            className="flex-1 bg-state-success hover:bg-state-success/90 text-surface-50 font-bold text-[11px]"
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
