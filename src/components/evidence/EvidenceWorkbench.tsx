/**
 * ============================================================
 * FILE: src/components/evidence/EvidenceWorkbench.tsx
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
 * FILE: src/components/evidence/EvidenceWorkbench.tsx
 * PURPOSE:
 *   Interactive evidence management workbench for GeoVerity projects.
 *   Enables analysts to inspect, filter, register, and verify spatial
 *   evidence items with full provenance, timestamps, and EPSG:4326 metadata.
 *
 * RESPONSIBILITIES:
 *   - Render filterable grid/list of VerifiedEvidenceItems
 *   - Display provenance badges (source, CRS, collector, timestamp)
 *   - Provide manual evidence creation dialog with coordinate validation
 *   - Highlight verified vs unverified items and conflict indicators
 *
 * ARCHITECTURE ROLE:
 *   Component embedded in ProjectDetailPage and standalone Evidence views.
 *   Consumes VerifiedEvidenceItem contracts from src/types/evidence.ts.
 *
 * KEY ELEMENTS:
 *   - EvidenceWorkbench component
 *
 * DEPENDENCIES:
 *   - @/types/evidence (VerifiedEvidenceItem, EvidenceType)
 *   - @/services/EvidenceFindingService
 *   - @/components/ui (Button, Card)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     projectId, propertyId, initialEvidence list, onEvidenceAdded callback
 *   Output:
 *     Rendered workbench UI, new VerifiedEvidenceItem dispatches
 *
 * CHANGE NOTES:
 *   - Initial creation for Antigravity 3.0 Evidence Workbench
 *
 * AI AGENT NOTES:
 *   - Follows Tailwind CSS v4 surface-* and primary-500 design tokens
 *   - Null-island coordinates [0,0] are hard-rejected on submit
 * ============================================================
 */

import React, { useState } from 'react';
import { 
  ShieldCheck, 
  FileText, 
  MapPin, 
  Layers, 
  Plus, 
  CheckCircle2, 
  Calendar, 
  User, 
  Compass,
  AlertCircle
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useAuth } from '@/contexts/AuthContext';
import { VerifiedEvidenceItem, EvidenceType } from '@/types/evidence';
import { EvidenceFindingService } from '@/services/EvidenceFindingService';

interface EvidenceWorkbenchProps {
  projectId: string;
  propertyId: string;
  evidence: VerifiedEvidenceItem[];
  onEvidenceAdded?: (item: VerifiedEvidenceItem) => void;
}

export const EvidenceWorkbench: React.FC<EvidenceWorkbenchProps> = ({
  projectId,
  propertyId,
  evidence,
  onEvidenceAdded
}) => {
  const { user } = useAuth();
  const [selectedType, setSelectedType] = useState<string>('all');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formType, setFormType] = useState<EvidenceType>('statutory_cadastre');
  const [formSourceName, setFormSourceName] = useState('City of Cape Town Spatial Data Portal');
  const [formLng, setFormLng] = useState('18.4721');
  const [formLat, setFormLat] = useState('-34.0531');
  const [formError, setFormError] = useState<string | null>(null);

  const filteredEvidence = selectedType === 'all'
    ? evidence
    : evidence.filter(e => e.type === selectedType);

  const handleCreateEvidence = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const lng = parseFloat(formLng);
    const lat = parseFloat(formLat);

    try {
      const newItem = EvidenceFindingService.createEvidenceItem({
        projectId,
        propertyId,
        type: formType,
        title: formTitle,
        description: formDescription,
        coordinates: (!isNaN(lng) && !isNaN(lat)) ? [lng, lat] : undefined,
        sourceName: formSourceName,
        collectorUid: user?.uid || 'analyst-authenticated',
        method: 'Manual Field Verification',
        verified: true
      });

      if (onEvidenceAdded) {
        onEvidenceAdded(newItem);
      }

      setIsModalOpen(false);
      setFormTitle('');
      setFormDescription('');
    } catch (err: any) {
      setFormError(err.message || 'Failed to create evidence item.');
    }
  };

  const getTypeIcon = (type: EvidenceType) => {
    switch (type) {
      case 'statutory_cadastre': return <Layers className="w-4 h-4 text-primary-500" />;
      case 'spatial_buffer': return <Compass className="w-4 h-4 text-cyan-500" />;
      case 'field_observation': return <MapPin className="w-4 h-4 text-emerald-500" />;
      case 'document': return <FileText className="w-4 h-4 text-amber-500" />;
      default: return <ShieldCheck className="w-4 h-4 text-surface-500" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Controls Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-surface-100 dark:bg-surface-800/60 p-4 rounded-xl border border-surface-200 dark:border-surface-700">
        <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
          {['all', 'statutory_cadastre', 'spatial_buffer', 'field_observation', 'document'].map((tab) => (
            <button
              key={tab}
              onClick={() => setSelectedType(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all capitalize whitespace-nowrap ${
                selectedType === tab
                  ? 'bg-primary-500 text-white shadow-sm'
                  : 'bg-surface-200 dark:bg-surface-700 text-surface-700 dark:text-surface-300 hover:bg-surface-300 dark:hover:bg-surface-600'
              }`}
            >
              {tab.replace('_', ' ')}
            </button>
          ))}
        </div>

        <Button 
          onClick={() => setIsModalOpen(true)}
          className="bg-primary-500 hover:bg-primary-600 text-white text-xs flex items-center gap-1.5 shrink-0"
        >
          <Plus className="w-4 h-4" /> Add Evidence Item
        </Button>
      </div>

      {/* Evidence Cards Grid */}
      {filteredEvidence.length === 0 ? (
        <div className="text-center py-12 border-2 border-dashed border-surface-200 dark:border-surface-700 rounded-xl">
          <ShieldCheck className="w-12 h-12 text-surface-400 mx-auto mb-3 opacity-50" />
          <h3 className="text-sm font-medium text-surface-900 dark:text-surface-100">No evidence items found</h3>
          <p className="text-xs text-surface-500 mt-1">Add field observations or statutory cadastre records to back findings.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredEvidence.map((item) => (
            <Card 
              key={item.id} 
              className="p-4 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 hover:border-primary-500/50 transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 bg-surface-200 dark:bg-surface-800 rounded-lg">
                      {getTypeIcon(item.type)}
                    </div>
                    <span className="text-xs font-semibold uppercase tracking-wider text-surface-600 dark:text-surface-400">
                      {item.type.replace('_', ' ')}
                    </span>
                  </div>
                  {item.verified ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                      <CheckCircle2 className="w-3 h-3" /> Verified
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-full border border-amber-200 dark:border-amber-800">
                      <AlertCircle className="w-3 h-3" /> Pending
                    </span>
                  )}
                </div>

                <h4 className="text-sm font-semibold text-surface-900 dark:text-surface-100 mb-1">{item.title}</h4>
                <p className="text-xs text-surface-600 dark:text-surface-400 line-clamp-2 mb-3">{item.description}</p>
              </div>

              {/* Provenance Footer */}
              <div className="pt-3 border-t border-surface-200 dark:border-surface-800/80 text-[11px] text-surface-500 dark:text-surface-400 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1">
                    <Layers className="w-3 h-3 text-surface-400" /> {item.provenance.sourceName}
                  </span>
                  <span className="font-mono text-[10px] bg-surface-200 dark:bg-surface-800 px-1.5 py-0.5 rounded">
                    {item.provenance.sourceCrs}
                  </span>
                </div>
                {item.coordinates && (
                  <div className="flex items-center gap-1 font-mono text-[10px] text-surface-400">
                    <MapPin className="w-3 h-3" /> [{item.coordinates[0].toFixed(4)}, {item.coordinates[1].toFixed(4)}]
                  </div>
                )}
                <div className="flex items-center justify-between text-[10px] text-surface-400 pt-1">
                  <span className="flex items-center gap-1">
                    <User className="w-2.5 h-2.5" /> {item.provenance.collectorUid}
                  </span>
                  <span className="flex items-center gap-1">
                    <Calendar className="w-2.5 h-2.5" /> {new Date(item.provenance.capturedAt).toLocaleDateString()}
                  </span>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Add Evidence Modal */}
      {isModalOpen && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onClick={() => setIsModalOpen(false)}
        >
          <div 
            className="bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-2">
                <Plus className="w-5 h-5 text-primary-500" /> Register Evidence Item
              </h3>
              <button 
                onClick={() => setIsModalOpen(false)}
                className="text-surface-400 hover:text-surface-600 text-sm"
              >
                ✕
              </button>
            </div>

            {formError && (
              <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-600 dark:text-red-400 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" /> {formError}
              </div>
            )}

            <form onSubmit={handleCreateEvidence} className="space-y-3 text-xs">
              <div>
                <label className="block text-surface-700 dark:text-surface-300 font-medium mb-1">Evidence Title</label>
                <input 
                  type="text" 
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g. On-Site Boundary Inspection Report"
                  className="w-full px-3 py-2 bg-surface-100 dark:bg-surface-800 border border-surface-300 dark:border-surface-700 rounded-lg text-surface-900 dark:text-surface-100 focus:outline-hidden focus:ring-1 focus:ring-primary-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-surface-700 dark:text-surface-300 font-medium mb-1">Evidence Type</label>
                  <select
                    value={formType}
                    onChange={(e) => setFormType(e.target.value as EvidenceType)}
                    className="w-full px-3 py-2 bg-surface-100 dark:bg-surface-800 border border-surface-300 dark:border-surface-700 rounded-lg text-surface-900 dark:text-surface-100"
                  >
                    <option value="field_observation">Field Observation</option>
                    <option value="statutory_cadastre">Statutory Cadastre</option>
                    <option value="spatial_buffer">Spatial Buffer</option>
                    <option value="document">Document / PDF</option>
                  </select>
                </div>
                <div>
                  <label className="block text-surface-700 dark:text-surface-300 font-medium mb-1">Source Name</label>
                  <input 
                    type="text" 
                    required
                    value={formSourceName}
                    onChange={(e) => setFormSourceName(e.target.value)}
                    className="w-full px-3 py-2 bg-surface-100 dark:bg-surface-800 border border-surface-300 dark:border-surface-700 rounded-lg text-surface-900 dark:text-surface-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-surface-700 dark:text-surface-300 font-medium mb-1">Description / Observed Detail</label>
                <textarea 
                  rows={2}
                  required
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Detailed observations, measurements, or statutory clauses..."
                  className="w-full px-3 py-2 bg-surface-100 dark:bg-surface-800 border border-surface-300 dark:border-surface-700 rounded-lg text-surface-900 dark:text-surface-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-surface-700 dark:text-surface-300 font-medium mb-1">Longitude (EPSG:4326)</label>
                  <input 
                    type="text" 
                    value={formLng}
                    onChange={(e) => setFormLng(e.target.value)}
                    className="w-full px-3 py-2 bg-surface-100 dark:bg-surface-800 border border-surface-300 dark:border-surface-700 rounded-lg font-mono text-surface-900 dark:text-surface-100"
                  />
                </div>
                <div>
                  <label className="block text-surface-700 dark:text-surface-300 font-medium mb-1">Latitude (EPSG:4326)</label>
                  <input 
                    type="text" 
                    value={formLat}
                    onChange={(e) => setFormLat(e.target.value)}
                    className="w-full px-3 py-2 bg-surface-100 dark:bg-surface-800 border border-surface-300 dark:border-surface-700 rounded-lg font-mono text-surface-900 dark:text-surface-100"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-surface-200 dark:border-surface-800">
                <Button type="button" variant="secondary" onClick={() => setIsModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" className="bg-primary-500 hover:bg-primary-600 text-white">
                  Save Verified Evidence
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
