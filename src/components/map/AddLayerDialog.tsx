/**
 * ============================================================
 * FILE: src/components/map/AddLayerDialog.tsx
 * PURPOSE:
 *   Modal dialog for adding new map layers via URL (WMS/WMTS/XYZ/VectorTile/
 *   ArcGIS FeatureServer with OGC auto-detection) or local GeoJSON/KML/KMZ/
 *   Shapefile upload. Lets tenants bring their own external spatial data into
 *   the active project.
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
  validateHttpUrl,
  buildGeoJsonSourceContract,
  buildOGCSourceContract,
} from '../../utils/detectOGCService';
import { Button } from '../ui/Button';
import { Checkbox } from '../ui/Checkbox';
import { IconButton } from '../ui/IconButton';
import { Input } from '../ui/Input';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useTenantData, SUPPORTED_GIS_OVERLAY_ACCEPT } from '../../hooks/useTenantData';
import { useProfile } from '../../contexts/useProfile';
import { FolderUp, Link as LinkIcon, X, CheckCircle2, AlertTriangle, Sparkles } from 'lucide-react';

export const AddLayerDialog: React.FC<{ onClose: () => void, onAdd: (source: any) => void }> = ({ onClose, onAdd }) => {
  const [tab, setTab] = useState<'url' | 'upload'>('url');
  
  // URL Tab state
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [selectedSubLayer, setSelectedSubLayer] = useState('');
  const { isDetecting, error: ogcError, detectedService, detectService, clearDetection } = useOGCAutoDetection();

  useEffect(() => {
    if (detectedService?.layers && detectedService.layers.length > 0) {
      setSelectedSubLayer(detectedService.selectedLayer || detectedService.layers[0]);
    } else {
      setSelectedSubLayer('');
    }
  }, [detectedService]);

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
    if (!url.trim()) return;
    setUrlError(null);

    let parsed: URL;
    try {
      parsed = validateHttpUrl(url);
    } catch (err: unknown) {
      setUrlError(err instanceof Error ? err.message : 'Invalid URL. Only http:// and https:// URLs are supported.');
      return;
    }

    const lowerPath = parsed.pathname.toLowerCase();
    const isDirectGeoJsonOrFeatureServer =
      lowerPath.endsWith('.json') ||
      lowerPath.endsWith('.geojson') ||
      lowerPath.includes('/featureserver');

    if (isDirectGeoJsonOrFeatureServer) {
      const contract = buildGeoJsonSourceContract(parsed.toString(), {
        label: label.trim() || null,
      });
      onAdd(contract);
      onClose();
      return;
    }

    detectService(parsed.toString());
  };

  const handleAddUrl = () => {
    if (detectedService) {
      const contract = buildOGCSourceContract(detectedService, {
        label: label.trim() || null,
        selectedLayer: selectedSubLayer || null,
      });
      onAdd(contract);
      onClose();
    }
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
               <label htmlFor="add-layer-identity-ref" className="text-[10px] font-bold uppercase tracking-widest text-surface-400 ml-1">Identity Reference</label>
               <Input 
                 id="add-layer-identity-ref"
                 value={label} 
                 onChange={e => setLabel(e.target.value)}
                 placeholder="e.g. Cadastre Overlay"
                 className="h-10 bg-surface-50 border-surface-100 text-xs rounded-lg"
               />
            </div>

            <div className="space-y-1.5">
               <label htmlFor="add-layer-source-url" className="text-[10px] font-bold uppercase tracking-widest text-fg-secondary ml-1">Source Connection</label>
               <Input 
                 id="add-layer-source-url"
                 value={url} 
                 onChange={e => {
                   setUrl(e.target.value);
                   setUrlError(null);
                   if (detectedService) clearDetection();
                 }}
                 placeholder="https://example.com/wms or https://example.com/FeatureServer/0"
                 className="h-10 bg-surface-50 border-surface-100 font-mono text-[10px] rounded-lg"
               />
            </div>
            
            {!detectedService ? (
              <Button onClick={handleDetect} disabled={isDetecting || !url.trim()} className="w-full bg-primary-500 hover:bg-primary-600 h-11 font-bold text-xs rounded-lg shadow-lg shadow-primary-500/10 transition-colors text-fg-on-primary">
                 {isDetecting ? 'Sensing Service Type...' : 'Analyze & Inject'}
              </Button>
            ) : (
              <div className="bg-primary-500/10 p-4 rounded-xl text-xs border border-primary-500/20 motion-enter-fade space-y-3">
                 <p className="font-bold text-primary-400 border-b border-primary-500/20 pb-2 flex justify-between">
                   <span>Protocol Isolated</span>
                   <span className="text-[11px] bg-primary-500/20 px-1.5 py-0.5 rounded tracking-tighter text-primary-300">{detectedService.type}</span>
                 </p>
                 {detectedService.layers && detectedService.layers.length > 1 && (
                   <div className="space-y-1.5">
                     <label
                       htmlFor="add-layer-sublayer-select"
                       className="block text-[10px] font-bold uppercase tracking-widest text-fg-secondary"
                     >
                       Select Sub-Layer ({detectedService.layers.length} available)
                     </label>
                     <Select value={selectedSubLayer} onValueChange={setSelectedSubLayer}>
                       <SelectTrigger id="add-layer-sublayer-select" aria-label="Select OGC sub-layer" className="text-xs">
                         <SelectValue placeholder="Choose a layer" />
                       </SelectTrigger>
                       <SelectContent>
                         {detectedService.layers.map((layerName) => {
                           const displayTitle =
                             detectedService.wmsLayerMetadata?.[layerName]?.title ||
                             detectedService.wmtsLayerMetadata?.[layerName]?.title ||
                             layerName;
                           return (
                             <SelectItem key={layerName} value={layerName}>
                               {displayTitle !== layerName ? `${displayTitle} (${layerName})` : layerName}
                             </SelectItem>
                           );
                         })}
                       </SelectContent>
                     </Select>
                   </div>
                 )}
                 {detectedService.layers && detectedService.layers.length === 1 && (
                   <p className="text-[10px] font-bold text-primary-600 dark:text-primary-400 uppercase text-center">
                     Layer: {detectedService.layers[0]}
                   </p>
                 )}
                 <Button onClick={handleAddUrl} className="w-full bg-primary-500 hover:bg-primary-600 h-10 font-bold text-fg-on-primary rounded-lg">
                    Confirm Pipeline Integration
                 </Button>
              </div>
            )}

            {(urlError || ogcError) && (
              <InlineAlert variant="error" className="text-[10px] font-medium motion-enter-fade">
                {urlError || ogcError}
              </InlineAlert>
            )}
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
                   <label htmlFor="add-layer-upload-name" className="text-[10px] font-bold uppercase tracking-widest text-surface-400 ml-1">Layer Name</label>
                   <Input 
                     id="add-layer-upload-name"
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
              <div role="status" className="bg-state-success-bg border border-state-success-border rounded-xl p-4 text-xs motion-enter-fade">
                <div className="flex items-center gap-2 mb-3">
                  <CheckCircle2 className="w-5 h-5 text-state-success" aria-hidden="true" />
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
                        <AlertTriangle className="w-3 h-3 text-state-warning" aria-hidden="true" /> Missing Properties:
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

