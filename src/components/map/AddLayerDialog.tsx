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
import React, { useState, useRef } from 'react';
import { Link } from 'react-router';
import { useOGCAutoDetection } from '../../hooks/useOGCAutoDetection';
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

export const AddLayerDialog: React.FC<{ onClose: () => void, onAdd: (source: any) => void }> = ({ onClose, onAdd }) => {
  const [tab, setTab] = useState<'url' | 'upload'>('url');
  
  // URL Tab state
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const { isDetecting, error: ogcError, detectedService, detectService } = useOGCAutoDetection();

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
    if (url) {
      if (url.toLowerCase().endsWith('.json') || url.toLowerCase().endsWith('.geojson') || url.includes('/FeatureServer')) {
        onAdd({
          id: `custom-${Date.now()}`,
          name: label || 'Custom GeoJSON Layer',
          type: 'geojson',
          url: url
        });
        onClose();
      } else {
        detectService(url);
      }
    }
  };

  const handleAddUrl = () => {
    if (detectedService) {
      onAdd({
        ...detectedService,
        name: label || detectedService.type
      });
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

          <TabsContent value="url" className="mt-0 space-y-4 animate-in fade-in-50 slide-in-from-left-2">
            <div className="space-y-1.5">
               <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400 ml-1">Identity Reference</label>
               <Input 
                 value={label} 
                 onChange={e => setLabel(e.target.value)}
                 placeholder="e.g. Cadastre Overlay"
                 className="h-10 bg-surface-50 border-surface-100 text-xs rounded-lg"
               />
            </div>

            <div className="space-y-1.5">
               <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400 ml-1">Source Connection</label>
               <Input 
                 value={url} 
                 onChange={e => setUrl(e.target.value)}
                 placeholder="https://example.com/data.geojson"
                 className="h-10 bg-surface-50 border-surface-100 font-mono text-[10px] rounded-lg"
               />
            </div>
            
            {!detectedService ? (
              <Button onClick={handleDetect} disabled={isDetecting || !url} className="w-full bg-primary-500 hover:bg-primary-600 h-11 font-bold text-xs rounded-lg shadow-lg shadow-primary-500/10 transition-colors text-surface-50">
                 {isDetecting ? 'Sensing Service Type...' : 'Analyze & Inject'}
              </Button>
            ) : (
              <div className="bg-primary-500/10 p-4 rounded-xl text-xs border border-primary-500/20 animate-in slide-in-from-bottom-2">
                 <p className="font-bold text-primary-400 border-b border-primary-500/20 pb-2 mb-3 flex justify-between">
                   <span>Protocol Isolated</span>
                   <span className="text-[11px] bg-primary-500/20 px-1.5 py-0.5 rounded tracking-tighter text-primary-300">{detectedService.type}</span>
                 </p>
                 {detectedService.layers && detectedService.layers.length > 0 && (
                    <p className="text-[10px] font-bold text-primary-400/80 uppercase mb-3 text-center">
                      Manifest contains {detectedService.layers.length} sub-layers
                    </p>
                 )}
                 <Button onClick={handleAddUrl} className="w-full bg-primary-500 hover:bg-primary-600 h-10 font-bold text-white rounded-lg">
                    Confirm Pipeline Integration
                 </Button>
              </div>
            )}

            {ogcError && <InlineAlert variant="error" className="text-[10px] font-medium animate-in shake-in-1">{ogcError}</InlineAlert>}
          </TabsContent>

          <TabsContent value="upload" className="mt-0 space-y-4 animate-in fade-in-50 slide-in-from-right-2">
            {!uploadFile ? (
              <button
                type="button"
                className="w-full border-2 border-dashed border-surface-200 dark:border-surface-700 rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer hover:border-primary-400 hover:bg-primary-500/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
                <p className="text-xs font-medium text-surface-700 dark:text-surface-300">Click to browse or drag file here</p>
                <p className="text-[10px] text-surface-400 mt-1">Supports .geojson, .kml, .kmz, or zipped Shapefile (.zip) up to 25MB</p>
              </button>
            ) : (
              <div className="bg-surface-50 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 p-4 rounded-xl relative">
                <IconButton
                  type="button"
                  size="compact"
                  icon={X}
                  label="Remove selected file"
                  onClick={() => setUploadFile(null)}
                  className="absolute top-2 right-2 bg-surface-50 dark:bg-surface-700 rounded-full text-surface-400 hover:text-state-error shadow-sm border border-surface-100 dark:border-surface-600"
                />
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 bg-primary-500/10 text-primary-500 rounded-lg flex items-center justify-center shrink-0">
                    <FolderUp className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 pr-6">
                    <p className="text-xs font-bold text-surface-900 dark:text-surface-100 truncate" title={uploadFile.name}>{uploadFile.name}</p>
                    <p className="text-[10px] text-surface-500 font-mono mt-0.5">{(uploadFile.size / 1024).toFixed(1)} KB</p>
                  </div>
                </div>

                <div className="space-y-1.5">
                   <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400 ml-1">Layer Name</label>
                   <Input 
                     value={uploadName} 
                     onChange={e => setUploadName(e.target.value)}
                     className="h-10 bg-surface-50 dark:bg-surface-900 border-surface-200 dark:border-surface-700 text-xs rounded-lg font-medium text-surface-900 dark:text-surface-100"
                   />
                </div>

                <div className="mt-3 flex min-h-6 items-start gap-2.5 select-none">
                  <Checkbox
                    id="add-layer-enrich-coct"
                    checked={enrichWithCoct}
                    onCheckedChange={(checked) => setEnrichWithCoct(checked === true)}
                    className="mt-0.5"
                  />
                  <label htmlFor="add-layer-enrich-coct" className="min-h-6 text-[11px] text-surface-700 dark:text-surface-300 leading-snug cursor-pointer">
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
              <div className="bg-state-success-bg border border-state-success-border rounded-xl p-4 text-xs animate-in slide-in-from-bottom-2">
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

            {uploadError && <InlineAlert variant="error" className="text-[10px] font-medium animate-in shake-in-1">{uploadError}</InlineAlert>}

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

