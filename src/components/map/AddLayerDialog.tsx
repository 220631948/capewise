/**
 * ============================================================
 * FILE: src/components/map/AddLayerDialog.tsx
 * PURPOSE:
 *   Modal dialog for adding new map layers via URL (WMS/WFS/XYZ with OGC
 *   auto-detection) or local GeoJSON file upload. Lets tenants bring their own
 *   external spatial data into the active project.
 *
 * RESPONSIBILITIES:
 *   - Tabbed flow for URL-based and file-based layer import
 *   - OGC service auto-detection and capability parsing for URLs
 *   - GeoJSON upload validation and import into the tenant workspace
 *
 * ARCHITECTURE ROLE:
 *   Ingestion UI that converts external spatial data sources into map layers
 *   stored on the tenant's workspace.
 *
 * KEY ELEMENTS:
 *   - AddLayerDialog component
 *   - useOGCAutoDetection hook (URL parsing)
 *   - useTenantData.importGeoJSON (file import)
 *   - Layer type/format selection
 *
 * DEPENDENCIES:
 *   - React
 *   - UI primitives (Dialog, Tabs, Input, Button)
 *   - useOGCAutoDetection, useTenantData hooks
 *
 * DATA FLOW:
 *   Input:
 *     User-provided service URL or selected GeoJSON file.
 *   Output:
 *     Imported layer persisted to the tenant workspace / layer registry.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 7): protocol badge raised from 9px to 11px (L18) and the
 *     detect/inject buttons transition-colors instead of transition-all with
 *     active:scale-95 (L17). Source-URL placeholder given a concrete
 *     well-formed example instead of a "..." stub (C7).
 *   - URL import requires the remote service to support OGC capabilities.
 *   - File import only supports GeoJSON payloads.
 *   - 2026-09-05 a11y: added tablist/tab semantics with aria-selected to import tabs.
 *   - 2026-09-09: Added keyboard Escape key dismissal and dedicated 44px top-right close control.
 *
 * AI AGENT NOTES:
 *   - Validate URL protocols before auto-detection to avoid SSRF-style requests.
 * ============================================================
 */
import React, { useState, useRef, useEffect } from 'react';
import { Link } from 'react-router';
import { useOGCAutoDetection } from '../../hooks/useOGCAutoDetection';
import {
  buildExternalLayerContract,
  type ExternalMapSourceContract,
} from '../../utils/ogcContractBuilder';
import { Button } from '../ui/Button';
import { Checkbox } from '../ui/Checkbox';
import { IconButton } from '../ui/IconButton';
import { Input } from '../ui/Input';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useTenantData, SUPPORTED_GIS_OVERLAY_ACCEPT } from '../../hooks/useTenantData';
import { useProfile } from '../../contexts/useProfile';
import { FolderUp, Link as LinkIcon, X, CheckCircle2, AlertTriangle, Sparkles } from 'lucide-react';

export const AddLayerDialog: React.FC<{
  onClose: () => void;
  onAdd: (source: ExternalMapSourceContract) => void;
}> = ({ onClose, onAdd }) => {
  const [tab, setTab] = useState<'url' | 'upload'>('url');
  
  // URL Tab state
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [selectedLayerName, setSelectedLayerName] = useState('');
  const [selectedStyle, setSelectedStyle] = useState('');
  const [selectedCrs, setSelectedCrs] = useState('');
  const [selectedTileMatrixSet, setSelectedTileMatrixSet] = useState('');
  const [useProxy, setUseProxy] = useState(false);
  const { isDetecting, error: ogcError, detectedService, detectService, clearDetection } = useOGCAutoDetection();

  // Sync sub-layer/style/CRS defaults when inspection completes
  useEffect(() => {
    if (!detectedService) return;
    const first = detectedService.discoveredLayers[0];
    setSelectedLayerName(first?.name || first?.id || '');
    setSelectedStyle(first?.styles[0] || '');
    setSelectedCrs(first?.crs[0] || '');
    setSelectedTileMatrixSet(first?.tileMatrixSets[0] || '');
    setUseProxy(Boolean(detectedService.requiresProxy));
    setLabel((prev) => prev || first?.title || detectedService.title || detectedService.serviceType);
  }, [detectedService]);

  const activeDiscoveredLayer = detectedService?.discoveredLayers.find(
    (l) => l.name === selectedLayerName || l.id === selectedLayerName,
  ) ?? detectedService?.discoveredLayers[0] ?? null;

  // Upload Tab state
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadName, setUploadName] = useState('');
  const [enrichWithCoct, setEnrichWithCoct] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [showValidation, setShowValidation] = useState(false);
  
  const { profile } = useProfile();
  const { importGeoJSON, isImporting, validationResults, lastUploadResult } = useTenantData();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleDetect = () => {
    if (url.trim()) {
      void detectService(url.trim());
    }
  };

  const handleLayerSelectionChange = (nextLayerName: string) => {
    setSelectedLayerName(nextLayerName);
    const chosen = detectedService?.discoveredLayers.find(
      (l) => l.name === nextLayerName || l.id === nextLayerName,
    );
    if (chosen) {
      setSelectedStyle(chosen.styles[0] || '');
      setSelectedCrs(chosen.crs[0] || '');
      setSelectedTileMatrixSet(chosen.tileMatrixSets[0] || '');
    }
  };

  const handleAddUrl = () => {
    if (!detectedService) return;
    const contract = buildExternalLayerContract({
      label: label.trim() || activeDiscoveredLayer?.title || detectedService.title || detectedService.serviceType,
      serviceType: detectedService.serviceType,
      sourceUrl: detectedService.url || url.trim(),
      version: detectedService.version,
      selectedLayer: activeDiscoveredLayer?.id || selectedLayerName || null,
      selectedStyle: selectedStyle || null,
      selectedCrs: selectedCrs || null,
      selectedTileMatrixSet: selectedTileMatrixSet || null,
      selectedFormat: activeDiscoveredLayer?.formats[0] || null,
      useProxy,
    });
    onAdd(contract);
    onClose();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setUploadFile(file);
      const defaultName = file.name.replace(/\.[^/.]+$/, '');
      setUploadName(defaultName);
      setUploadError(null);
      setShowValidation(false);
    }
  };

  const handleUploadSubmit = async () => {
    if (!uploadFile || !profile?.tenantId) return;

    try {
      setUploadError(null);
      await importGeoJSON(uploadFile, profile.tenantId, {
        layerName: uploadName.trim() || undefined,
        enrichWithCoct,
      });
      setShowValidation(true);
      // Wait a moment so user can see validation/enrichment results before closing
      setTimeout(() => {
        onClose();
      }, 4000);
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : 'Validation or upload failed.');
    }
  };

  return (
    <Dialog open={true} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        size="sm"
        hideCloseButton
        className="bg-surface-50 rounded-2xl shadow-2xl p-6 gap-0 text-surface-900 border-none overflow-hidden"
      >
        <div className="flex items-start justify-between mb-1">
          <DialogTitle className="text-xl font-bold tracking-tight">Add Map Layer</DialogTitle>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close Add Layer Dialog"
            className="rounded-full min-h-[44px] min-w-[44px] text-surface-400 hover:text-surface-900 -mr-2 -mt-2"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
        <DialogDescription className="text-[11px] text-surface-500 mb-4 font-medium leading-relaxed">
          Import data via URL or upload a GeoJSON, KML, KMZ, or zipped Shapefile.
        </DialogDescription>
        
        <Tabs value={tab} onValueChange={(v) => setTab(v as 'url' | 'upload')}>
          <TabsList variant="segmented" aria-label="Add layer methods" className="mb-6 w-full">
            <TabsTrigger variant="segmented" value="url" className="text-xs font-bold">
              <LinkIcon aria-hidden="true" className="w-3.5 h-3.5" /> Web Link
            </TabsTrigger>
            <TabsTrigger variant="segmented" value="upload" className="text-xs font-bold">
              <FolderUp aria-hidden="true" className="w-3.5 h-3.5" /> Upload File
            </TabsTrigger>
          </TabsList>

          <TabsContent value="url" className="mt-0 space-y-4">
            <div className="space-y-1.5">
               <label htmlFor="add-layer-label-input" className="text-[10px] font-bold uppercase tracking-widest text-fg-secondary ml-1">Layer Name</label>
               <Input 
                 id="add-layer-label-input"
                 value={label} 
                 onChange={e => setLabel(e.target.value)}
                 placeholder="e.g. Municipal Zoning WMS"
                 className="h-10 bg-surface-50 border-surface-100 text-xs rounded-lg"
               />
            </div>

            <div className="space-y-1.5">
               <label htmlFor="add-layer-url-input" className="text-[10px] font-bold uppercase tracking-widest text-fg-secondary ml-1">Service URL (WMS, WMTS, WFS, XYZ, FeatureServer)</label>
               <Input 
                 id="add-layer-url-input"
                 value={url} 
                 onChange={e => {
                   setUrl(e.target.value);
                   if (detectedService) clearDetection();
                 }}
                 placeholder="https://example.gov/geoserver/wms"
                 className="h-10 bg-surface-50 border-surface-100 font-mono text-[10px] rounded-lg"
               />
            </div>
            
            {!detectedService ? (
              <Button onClick={handleDetect} disabled={isDetecting || !url.trim()} className="w-full bg-primary-500 hover:bg-primary-600 h-11 font-bold text-xs rounded-lg shadow-lg shadow-primary-500/10 transition-colors text-fg-on-primary">
                 {isDetecting ? 'Inspecting Service Capabilities...' : 'Inspect Service'}
              </Button>
            ) : (
              <div className="bg-primary-500/10 p-4 rounded-xl text-xs border border-primary-500/20 space-y-3 motion-enter-fade">
                 <div className="font-bold text-primary-700 dark:text-primary-300 border-b border-primary-500/20 pb-2 flex items-center justify-between gap-2">
                   <span className="truncate">{detectedService.title}</span>
                   <span className="text-[11px] bg-primary-500/20 px-1.5 py-0.5 rounded tracking-tighter text-primary-700 dark:text-primary-300 shrink-0">
                     {detectedService.serviceType}
                   </span>
                 </div>

                 {detectedService.discoveredLayers.length > 0 && (
                   <div className="space-y-1">
                     <label htmlFor="ogc-sublayer-select" className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary block">
                       Sub-layer ({detectedService.discoveredLayers.length} available)
                     </label>
                     <select
                       id="ogc-sublayer-select"
                       value={selectedLayerName}
                       onChange={(e) => handleLayerSelectionChange(e.target.value)}
                       className="w-full min-h-[36px] rounded-lg border border-border-control bg-elevated px-2.5 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                     >
                       {detectedService.discoveredLayers.map((layerOpt) => (
                         <option key={layerOpt.id} value={layerOpt.name}>
                           {layerOpt.title} ({layerOpt.name})
                         </option>
                       ))}
                     </select>
                   </div>
                 )}

                 {activeDiscoveredLayer && activeDiscoveredLayer.styles.length > 0 && (
                   <div className="space-y-1">
                     <label htmlFor="ogc-style-select" className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary block">
                       Style
                     </label>
                     <select
                       id="ogc-style-select"
                       value={selectedStyle}
                       onChange={(e) => setSelectedStyle(e.target.value)}
                       className="w-full min-h-[36px] rounded-lg border border-border-control bg-elevated px-2.5 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                     >
                       {activeDiscoveredLayer.styles.map((styleName) => (
                         <option key={styleName} value={styleName}>
                           {styleName}
                         </option>
                       ))}
                     </select>
                   </div>
                 )}

                 {activeDiscoveredLayer && activeDiscoveredLayer.tileMatrixSets.length > 0 && (
                   <div className="space-y-1">
                     <label htmlFor="ogc-matrix-select" className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary block">
                       Tile Matrix Set
                     </label>
                     <select
                       id="ogc-matrix-select"
                       value={selectedTileMatrixSet}
                       onChange={(e) => setSelectedTileMatrixSet(e.target.value)}
                       className="w-full min-h-[36px] rounded-lg border border-border-control bg-elevated px-2.5 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                     >
                       {activeDiscoveredLayer.tileMatrixSets.map((tms) => (
                         <option key={tms} value={tms}>
                           {tms}
                         </option>
                       ))}
                     </select>
                   </div>
                 )}

                 {activeDiscoveredLayer && activeDiscoveredLayer.crs.length > 0 && (
                   <div className="space-y-1">
                     <label htmlFor="ogc-crs-select" className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary block">
                       CRS / Projection
                     </label>
                     <select
                       id="ogc-crs-select"
                       value={selectedCrs}
                       onChange={(e) => setSelectedCrs(e.target.value)}
                       className="w-full min-h-[36px] rounded-lg border border-border-control bg-elevated px-2.5 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                     >
                       {activeDiscoveredLayer.crs.map((crsCode) => (
                         <option key={crsCode} value={crsCode}>
                           {crsCode}
                         </option>
                       ))}
                     </select>
                   </div>
                 )}

                 <div className="flex min-h-6 items-start gap-2.5 select-none pt-1">
                   <Checkbox
                     id="add-layer-use-proxy"
                     checked={useProxy}
                     onCheckedChange={(checked) => setUseProxy(checked === true)}
                     className="mt-0.5"
                   />
                   <label htmlFor="add-layer-use-proxy" className="min-h-6 text-[11px] text-fg-secondary leading-snug cursor-pointer">
                     <strong className="font-semibold">Route tiles via server proxy</strong>
                     <span className="block text-[10px] text-fg-secondary">
                       {detectedService.requiresProxy
                         ? 'Recommended: upstream server did not return CORS headers.'
                         : 'Enable if the remote server blocks browser cross-origin requests.'}
                     </span>
                   </label>
                 </div>

                 <Button onClick={handleAddUrl} className="w-full bg-primary-500 hover:bg-primary-600 h-10 font-bold text-fg-on-primary rounded-lg">
                    Save &amp; Add Layer
                 </Button>
              </div>
            )}

            {ogcError && <InlineAlert variant="error" className="text-[10px] font-medium motion-enter-fade">{ogcError}</InlineAlert>}
          </TabsContent>

          <TabsContent value="upload" className="mt-0 space-y-4">
            {!uploadFile ? (
              <button
                type="button"
                className="w-full border-2 border-dashed border-border-default rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer hover:border-primary-400 hover:bg-primary-500/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped) {
                    setUploadFile(dropped);
                    setUploadName(dropped.name.replace(/\.[^/.]+$/, ''));
                    setUploadError(null);
                    setShowValidation(false);
                  }
                }}
              >
                <FolderUp className="w-8 h-8 text-surface-400 mb-3" aria-hidden="true" />
                <p className="text-xs font-medium text-fg-secondary">Click to browse or drag file here</p>
                <p className="text-[10px] text-surface-400 mt-1">Supports .geojson, .kml, .kmz, or zipped Shapefile (.zip) up to 25MB</p>
              </button>
            ) : (
              <div className="bg-elevated border border-border-default p-4 rounded-xl relative">
                <IconButton
                  type="button"
                  size="compact"
                  icon={X}
                  label="Remove selected file"
                  onClick={() => setUploadFile(null)}
                  className="absolute top-2 right-2 bg-muted rounded-full text-surface-400 hover:text-state-error shadow-sm border border-border-default"
                />
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 bg-primary-500/10 text-primary-500 rounded-lg flex items-center justify-center shrink-0">
                    <FolderUp className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 pr-6">
                    <p className="text-xs font-bold text-fg-primary truncate" title={uploadFile.name}>{uploadFile.name}</p>
                    <p className="text-[10px] text-surface-500 font-mono mt-0.5">{(uploadFile.size / 1024).toFixed(1)} KB</p>
                  </div>
                </div>

                <div className="space-y-1.5">
                   <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400 ml-1">Layer Name</label>
                   <Input 
                     value={uploadName} 
                     onChange={e => setUploadName(e.target.value)}
                     className="h-10 bg-elevated border-border-default text-xs rounded-lg font-medium text-fg-primary"
                   />
                </div>

                <div className="mt-3 flex min-h-6 items-start gap-2.5 select-none">
                  <Checkbox
                    id="add-layer-enrich-coct"
                    checked={enrichWithCoct}
                    onCheckedChange={(checked) => setEnrichWithCoct(checked === true)}
                    className="mt-0.5"
                  />
                  <label htmlFor="add-layer-enrich-coct" className="min-h-6 text-[11px] text-fg-secondary leading-snug cursor-pointer">
                    <strong className="font-semibold">Enrich with CoCT cadastre &amp; zoning</strong>
                    <span className="block text-[10px] text-surface-500">
                      Runs an async spatial lookup in the background to attach erf numbers, zoning, and official addresses.
                    </span>
                  </label>
                </div>
              </div>
            )}
            
            <input 
              type="file" 
              accept={SUPPORTED_GIS_OVERLAY_ACCEPT}
              className="hidden" 
              ref={fileInputRef}
              onChange={handleFileChange}
            />

            {!showValidation ? (
              <Button 
                onClick={handleUploadSubmit} 
                disabled={!uploadFile || isImporting || !uploadName.trim() || !profile} 
                className="w-full bg-primary-500 hover:bg-primary-600 h-11 font-bold text-xs rounded-lg shadow-lg shadow-primary-500/10 transition-colors text-surface-50"
              >
                 {isImporting ? 'Validating & Uploading...' : 'Upload & Validate Layer'}
              </Button>
            ) : validationResults && (
              <div className="bg-state-success-bg border border-state-success-border rounded-xl p-4 text-xs motion-enter-fade">
                <div className="flex items-center gap-2 mb-3">
                  <CheckCircle2 className="w-5 h-5 text-state-success" />
                  <span className="font-bold text-state-success">Upload Successful</span>
                </div>
                <div className="space-y-1.5 text-state-success">
                  <p>
                    <strong>{lastUploadResult?.validFeatureCount ?? validationResults.valid}</strong> / {validationResults.total} features normalized to WGS84.
                  </p>
                  {lastUploadResult?.crs?.reprojected && (
                    <p className="text-[11px] opacity-90">
                      Reprojected from <strong>{lastUploadResult.crs.name}</strong> to EPSG:4326.
                    </p>
                  )}
                  {lastUploadResult?.jobId && (
                    <p className="text-[11px] opacity-90">
                      Background CoCT enrichment started (Job <code className="font-mono">{lastUploadResult.jobId}</code>).
                    </p>
                  )}
                  {(validationResults.missingErfNumber > 0 || validationResults.missingMunicipality > 0 || validationResults.missingZoning > 0) && (
                    <div className="mt-2 pt-2 border-t border-state-success/50">
                      <p className="font-semibold text-state-success mb-1 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 text-state-warning" /> Missing Properties:
                      </p>
                      <ul className="list-disc list-inside opacity-90 pl-1 space-y-0.5">
                        {validationResults.missingErfNumber > 0 && <li>{validationResults.missingErfNumber} missing 'erfNumber'</li>}
                        {validationResults.missingMunicipality > 0 && <li>{validationResults.missingMunicipality} missing 'municipality'</li>}
                        {validationResults.missingZoning > 0 && <li>{validationResults.missingZoning} missing 'zoning'</li>}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}

            {uploadError && <InlineAlert variant="error" className="text-[10px] font-medium motion-enter-fade">{uploadError}</InlineAlert>}

            <div className="flex items-center justify-between gap-2 rounded-lg border border-surface-200 bg-surface-100/70 px-3 py-2 text-[11px] text-surface-600">
              <span>Need live CoCT cadastre &amp; zoning enrichment?</span>
              <Link
                to="/app/import"
                onClick={onClose}
                className="inline-flex items-center gap-1 font-semibold text-primary-600 hover:text-primary-700 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
              >
                <Sparkles className="w-3 h-3" aria-hidden="true" /> Enrich Dataset
              </Link>
            </div>
            
            {!profile?.tenantId && (
              <div className="text-[10px] text-state-warning bg-state-warning-bg p-3 rounded-lg border border-state-warning-border font-medium">
                You must be logged in to a tenant organization to upload layers.
              </div>
            )}
          </TabsContent>
        </Tabs>
        
        <div className="mt-6 flex justify-center">
          <Button variant="ghost" onClick={onClose} className="h-9 text-surface-400 font-bold hover:text-surface-900 hover:bg-transparent text-[10px]">Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

