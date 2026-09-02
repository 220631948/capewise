/**
 * ============================================================
 * FILE: src/components/map/AddLayerDialog.tsx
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
 *   - URL import requires the remote service to support OGC capabilities.
 *   - File import only supports GeoJSON payloads.
 *
 * AI AGENT NOTES:
 *   - Validate URL protocols before auto-detection to avoid SSRF-style requests.
 * ============================================================
 */
import React, { useState, useRef } from 'react';
import { useOGCAutoDetection } from '../../hooks/useOGCAutoDetection';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { useTenantData } from '../../hooks/useTenantData';
import { useProfile } from '../../contexts/useProfile';
import { FolderUp, Link as LinkIcon, X, CheckCircle2, AlertTriangle } from 'lucide-react';
import { cn } from '../../lib/utils';

export const AddLayerDialog: React.FC<{ onClose: () => void, onAdd: (source: any) => void }> = ({ onClose, onAdd }) => {
  const [tab, setTab] = useState<'url' | 'upload'>('url');
  
  // URL Tab state
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const { isDetecting, error: ogcError, detectedService, detectService } = useOGCAutoDetection();

  // Upload Tab state
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadName, setUploadName] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [showValidation, setShowValidation] = useState(false);
  
  const { profile } = useProfile();
  const { importGeoJSON, isImporting, validationResults } = useTenantData();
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

    const renamedFile = new File([uploadFile], uploadName ? `${uploadName}.geojson` : uploadFile.name, {
      type: uploadFile.type
    });

    try {
      setUploadError(null);
      await importGeoJSON(renamedFile, profile.tenantId);
      setShowValidation(true);
      // Wait a moment so user can see validation results before closing
      setTimeout(() => {
        onClose();
      }, 4000);
    } catch (err: any) {
      setUploadError(err.message || 'Validation or upload failed.');
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
      <div className="bg-surface-50 rounded-2xl shadow-2xl max-w-sm w-full p-6 text-surface-900 border-none relative overflow-hidden">
        <h2 className="text-xl font-bold mb-1 tracking-tight">Add Map Layer</h2>
        <p className="text-[11px] text-surface-500 mb-4 font-medium leading-relaxed">Import data via URL or upload a GeoJSON file.</p>
        
        <div className="flex bg-surface-100 p-1 rounded-xl mb-6">
          <button 
            className={cn("flex-1 text-xs font-bold py-2 rounded-lg transition-colors flex items-center justify-center gap-2", tab === 'url' ? "bg-surface-50 shadow-sm text-surface-900" : "text-surface-500 hover:text-surface-700")}
            onClick={() => setTab('url')}
          >
            <LinkIcon className="w-3.5 h-3.5" /> Web Link
          </button>
          <button 
            className={cn("flex-1 text-xs font-bold py-2 rounded-lg transition-colors flex items-center justify-center gap-2", tab === 'upload' ? "bg-surface-50 shadow-sm text-surface-900" : "text-surface-500 hover:text-surface-700")}
            onClick={() => setTab('upload')}
          >
            <FolderUp className="w-3.5 h-3.5" /> Upload File
          </button>
        </div>

        {tab === 'url' && (
          <div className="space-y-4 animate-in fade-in-50 slide-in-from-left-2">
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
                 placeholder="https://.../data.geojson"
                 className="h-10 bg-surface-50 border-surface-100 font-mono text-[10px] rounded-lg"
               />
            </div>
            
            {!detectedService ? (
              <Button onClick={handleDetect} disabled={isDetecting || !url} className="w-full bg-primary-500 hover:bg-primary-600 h-11 font-bold text-xs rounded-lg shadow-lg shadow-primary-500/10 transition-all active:scale-95 text-white">
                 {isDetecting ? 'Sensing Service Type...' : 'Analyze & Inject'}
              </Button>
            ) : (
              <div className="bg-primary-500/10 p-4 rounded-xl text-xs border border-primary-500/20 animate-in slide-in-from-bottom-2">
                 <p className="font-bold text-primary-400 border-b border-primary-500/20 pb-2 mb-3 flex justify-between">
                   <span>Protocol Isolated</span>
                   <span className="uppercase text-[9px] bg-primary-500/20 px-1.5 py-0.5 rounded tracking-tighter text-primary-300">{detectedService.type}</span>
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

            {ogcError && <div className="text-[10px] text-rose-600 bg-rose-50 dark:bg-rose-950/40 p-3 rounded-lg border border-rose-100 dark:border-rose-900 font-medium animate-in shake-in-1">{ogcError}</div>}
          </div>
        )}

        {tab === 'upload' && (
          <div className="space-y-4 animate-in fade-in-50 slide-in-from-right-2">
            {!uploadFile ? (
              <div 
                className="border-2 border-dashed border-surface-200 dark:border-surface-700 rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer hover:border-primary-400 hover:bg-primary-500/5 transition-colors"
                onClick={() => fileInputRef.current?.click()}
              >
                <FolderUp className="w-8 h-8 text-surface-400 mb-3" />
                <p className="text-xs font-medium text-surface-700 dark:text-surface-300">Click to browse or drag file here</p>
                <p className="text-[10px] text-surface-400 mt-1">Supports .geojson up to 10MB</p>
              </div>
            ) : (
              <div className="bg-surface-50 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 p-4 rounded-xl relative">
                <button 
                  onClick={() => setUploadFile(null)}
                  className="absolute top-2 right-2 p-1 bg-surface-50 dark:bg-surface-700 rounded-full text-surface-400 hover:text-rose-500 shadow-sm border border-surface-100 dark:border-surface-600"
                >
                  <X className="w-3 h-3" />
                </button>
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
              </div>
            )}
            
            <input 
              type="file" 
              accept=".geojson,application/json" 
              className="hidden" 
              ref={fileInputRef}
              onChange={handleFileChange}
            />

            {!showValidation ? (
              <Button 
                onClick={handleUploadSubmit} 
                disabled={!uploadFile || isImporting || !uploadName.trim() || !profile} 
                className="w-full bg-primary-500 hover:bg-primary-600 h-11 font-bold text-xs rounded-lg shadow-lg shadow-primary-500/10 transition-all active:scale-95 text-white"
              >
                 {isImporting ? 'Validating & Uploading...' : 'Upload & Validate Layer'}
              </Button>
            ) : validationResults && (
              <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-4 text-xs animate-in slide-in-from-bottom-2">
                <div className="flex items-center gap-2 mb-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                  <span className="font-bold text-emerald-900">Upload Successful</span>
                </div>
                <div className="space-y-1.5 text-emerald-800">
                  <p><strong>{validationResults.valid}</strong> / {validationResults.total} features fully schema compliant.</p>
                  {(validationResults.missingErfNumber > 0 || validationResults.missingMunicipality > 0 || validationResults.missingZoning > 0) && (
                    <div className="mt-2 pt-2 border-t border-emerald-200/50">
                      <p className="font-semibold text-emerald-900 mb-1 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 text-amber-500" /> Missing Properties:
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

            {uploadError && <div className="text-[10px] text-rose-600 bg-rose-50 p-3 rounded-lg border border-rose-100 font-medium animate-in shake-in-1">{uploadError}</div>}
            
            {!profile?.tenantId && (
              <div className="text-[10px] text-amber-600 bg-amber-50 p-3 rounded-lg border border-amber-100 font-medium">
                You must be logged in to a tenant organization to upload layers.
              </div>
            )}
          </div>
        )}
        
        <div className="mt-6 flex justify-center">
          <Button variant="ghost" onClick={onClose} className="h-9 text-surface-400 font-bold hover:text-surface-900 hover:bg-transparent text-[10px]">Close</Button>
        </div>
      </div>
    </div>
  );
};

