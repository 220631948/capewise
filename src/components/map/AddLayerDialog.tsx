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
      <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6 text-surface-900 border-none relative overflow-hidden">
        <h2 className="text-xl font-bold mb-1 tracking-tight">Add Map Layer</h2>
        <p className="text-[11px] text-surface-500 mb-4 font-medium leading-relaxed">Import data via URL or upload a GeoJSON file.</p>
        
        <div className="flex bg-surface-100 p-1 rounded-xl mb-6">
          <button 
            className={cn("flex-1 text-xs font-bold py-2 rounded-lg transition-colors flex items-center justify-center gap-2", tab === 'url' ? "bg-white shadow-sm text-surface-900" : "text-surface-500 hover:text-surface-700")}
            onClick={() => setTab('url')}
          >
            <LinkIcon className="w-3.5 h-3.5" /> Web Link
          </button>
          <button 
            className={cn("flex-1 text-xs font-bold py-2 rounded-lg transition-colors flex items-center justify-center gap-2", tab === 'upload' ? "bg-white shadow-sm text-surface-900" : "text-surface-500 hover:text-surface-700")}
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
              <Button onClick={handleDetect} disabled={isDetecting || !url} className="w-full bg-indigo-600 hover:bg-indigo-700 h-11 font-bold text-xs rounded-lg shadow-lg shadow-indigo-600/10 transition-all active:scale-95">
                 {isDetecting ? 'Sensing Service Type...' : 'Analyze & Inject'}
              </Button>
            ) : (
              <div className="bg-indigo-50/50 p-4 rounded-xl text-xs border border-indigo-100/50 animate-in slide-in-from-bottom-2">
                 <p className="font-bold text-indigo-900 border-b border-indigo-200/50 pb-2 mb-3 flex justify-between">
                   <span>Protocol Isolated</span>
                   <span className="uppercase text-[9px] bg-indigo-100 px-1.5 py-0.5 rounded tracking-tighter">{detectedService.type}</span>
                 </p>
                 {detectedService.layers && detectedService.layers.length > 0 && (
                    <p className="text-[10px] font-bold text-indigo-700/70 uppercase mb-3 text-center">
                      Manifest contains {detectedService.layers.length} sub-layers
                    </p>
                 )}
                 <Button onClick={handleAddUrl} className="w-full bg-indigo-600 hover:bg-indigo-700 h-10 font-bold text-white rounded-lg">
                    Confirm Pipeline Integration
                 </Button>
              </div>
            )}

            {ogcError && <div className="text-[10px] text-rose-600 bg-rose-50 p-3 rounded-lg border border-rose-100 font-medium animate-in shake-in-1">{ogcError}</div>}
          </div>
        )}

        {tab === 'upload' && (
          <div className="space-y-4 animate-in fade-in-50 slide-in-from-right-2">
            {!uploadFile ? (
              <div 
                className="border-2 border-dashed border-surface-200 rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer hover:border-indigo-400 hover:bg-indigo-50/50 transition-colors"
                onClick={() => fileInputRef.current?.click()}
              >
                <FolderUp className="w-8 h-8 text-surface-400 mb-3" />
                <p className="text-xs font-medium text-surface-700">Click to browse or drag file here</p>
                <p className="text-[10px] text-surface-400 mt-1">Supports .geojson up to 10MB</p>
              </div>
            ) : (
              <div className="bg-surface-50 border border-surface-200 p-4 rounded-xl relative">
                <button 
                  onClick={() => setUploadFile(null)}
                  className="absolute top-2 right-2 p-1 bg-white rounded-full text-surface-400 hover:text-rose-500 shadow-sm border border-surface-100"
                >
                  <X className="w-3 h-3" />
                </button>
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 bg-indigo-100 text-indigo-600 rounded-lg flex items-center justify-center shrink-0">
                    <FolderUp className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 pr-6">
                    <p className="text-xs font-bold text-surface-900 truncate" title={uploadFile.name}>{uploadFile.name}</p>
                    <p className="text-[10px] text-surface-500 font-mono mt-0.5">{(uploadFile.size / 1024).toFixed(1)} KB</p>
                  </div>
                </div>

                <div className="space-y-1.5">
                   <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400 ml-1">Layer Name</label>
                   <Input 
                     value={uploadName} 
                     onChange={e => setUploadName(e.target.value)}
                     className="h-10 bg-white border-surface-200 text-xs rounded-lg font-medium"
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
                className="w-full bg-indigo-600 hover:bg-indigo-700 h-11 font-bold text-xs rounded-lg shadow-lg shadow-indigo-600/10 transition-all active:scale-95"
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

