/**
 * ============================================================
 * FILE: src/components/map/SaveMapDialog.tsx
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
 * FILE: src/components/map/SaveMapDialog.tsx
 * PURPOSE:
 *   Modal dialog that lets an analyst persist the current map viewport
 *   and active layer set as a named, re-loadable "saved map" snapshot in
 *   Firestore. Captures a title, description, an optional project link,
 *   the viewport state, the visible layers and an (unused) activeFilters
 *   bucket.
 *
 * RESPONSIBILITIES:
 *   - Collect title / description / linked project via controlled inputs
 *   - Persist the snapshot through useSavedMaps.createSavedMap
 *   - Record a 'snapshot' entry in the RecentActivityPanel activity feed
 *   - Surface success / failure feedback through useToast
 *   - Render a layered overlay (backdrop-blur) modal, null when closed
 *
 * ARCHITECTURE ROLE:
 *   Mounted by the map page as a controlled overlay (isOpen / onClose
 *   driven by the parent). Consumes the workspace's active project to
 *   pre-select a projectId and lists every project from useProjects for
 *   the dropdown. The viewport + visibleLayers payload is later read by
 *   the saved-maps consumer to restore a camera position and layer stack.
 *
 * KEY ELEMENTS:
 *   - SaveMapDialog (exported React.FC<SaveMapDialogProps>)
 *   - SaveMapDialogProps { isOpen, onClose, viewport, visibleLayers }
 *
 * DEPENDENCIES:
 *   - @/hooks/useSavedMaps (createSavedMap)
 *   - @/hooks/useProjects (project dropdown list)
 *   - @/contexts/WorkspaceContext (activeProject)
 *   - ./RecentActivityPanel (recordMapActivity)
 *   - @/components/ui/Button, @/components/ui/useToast
 *   - lucide-react (X, LayoutDashboard)
 *
 * DATA FLOW:
 *   Input:
 *     viewport (any: lat/lng/zoom), visibleLayers: string[], and the
 *     form fields; activeProject.id is seeded into projectId on mount.
 *   Output:
 *     createSavedMap({ title, description, projectId, viewport,
 *     visibleLayers, activeFilters: {} }) Firestore write, plus a
 *     recordMapActivity('snapshot', ...) feed entry and toast.
 *
 * CHANGE NOTES:
 *   - Falls back to Cape Town CBD (-33.9249, 18.4241) / zoom 12 when
 *     viewport fields are missing at snapshot time.
 *   - projectId resets to '' after a successful save.
 *   - Errors are swallowed into a destructive toast (no rethrow).
 *
 * AI AGENT NOTES:
 *   - Do not persist anything new here without extending useSavedMaps.
 *   - The viewport prop is loosely typed (any) - guard before use.
 *   - Keep the modal purely presentational; data writes stay in the hook.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { X, LayoutDashboard } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useSavedMaps } from '@/hooks/useSavedMaps';
import { useProjects } from '@/hooks/useProjects';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { recordMapActivity } from './RecentActivityPanel';
import { useToast } from '@/components/ui/useToast';

interface SaveMapDialogProps {
  isOpen: boolean;
  onClose: () => void;
  viewport: any;
  visibleLayers: string[];
}

export const SaveMapDialog: React.FC<SaveMapDialogProps> = ({ isOpen, onClose, viewport, visibleLayers }) => {
  const { activeProject } = useWorkspace();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [projectId, setProjectId] = useState<string>(activeProject?.id || '');
  const [isSaving, setIsSaving] = useState(false);
  
  const { createSavedMap } = useSavedMaps();
  const { projects } = useProjects();
  const { toast } = useToast();

  useEffect(() => {
    if (activeProject && !projectId) {
      setProjectId(activeProject.id);
    }
  }, [activeProject, projectId]);

  if (!isOpen) return null;

  const handleSave = async () => {
    if (!title.trim()) return;
    setIsSaving(true);
    try {
      await createSavedMap({
        title,
        description,
        projectId: projectId || undefined,
        viewport,
        visibleLayers,
        activeFilters: {}
      });
      // Record recent activity
      recordMapActivity('snapshot', title, {
        id: `map_${Date.now()}`,
        latitude: viewport.latitude || -33.9249,
        longitude: viewport.longitude || 18.4241,
        zoom: viewport.zoom || 12,
        viewport
      });
      toast({
        title: "Map Saved",
        description: `Successfully saved map view "${title}".`,
        variant: "success",
      });
      setTitle('');
      setDescription('');
      setProjectId('');
      onClose();
    } catch (err: any) {
      console.error(err);
      toast({
        title: "Save Failed",
        description: err.message || "Failed to save map view.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-surface-900/40 backdrop-blur-sm">
      <div className="bg-surface-50 rounded-xl shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between px-6 py-4 border-b border-surface-200">
          <h2 className="text-lg font-semibold text-surface-900 flex items-center gap-2">
            <LayoutDashboard className="w-5 h-5 text-surface-400" /> Save Map View
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose} className="rounded-full h-8 w-8 -mr-2">
             <X className="w-4 h-4" />
          </Button>
        </div>

        <div className="p-6 space-y-4">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-surface-700">Map Title <span className="text-rose-500">*</span></label>
            <input 
               type="text" 
               className="w-full px-3 py-2 border border-surface-300 rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-500 sm:text-sm"
               placeholder="e.g. CBD Focus Area Analysis"
               value={title}
               onChange={e => setTitle(e.target.value)}
               autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-surface-700">Description</label>
            <textarea 
               className="w-full px-3 py-2 border border-surface-300 rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-500 sm:text-sm"
               rows={3}
               placeholder="What are you looking at? (Optional)"
               value={description}
               onChange={e => setDescription(e.target.value)}
            />
          </div>

          <div className="space-y-1.5 flex flex-col">
            <label className="text-sm font-medium text-surface-700">Link to Project</label>
            <select
               className="w-full px-3 py-2 border border-surface-300 rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-500 sm:text-sm bg-surface-50"
               value={projectId}
               onChange={e => setProjectId(e.target.value)}
            >
               <option value="">-- No Project --</option>
               {projects.map(p => (
                  <option key={p.id} value={p.id}>{p.title}</option>
               ))}
            </select>
          </div>
          
          <div className="bg-surface-50 border border-surface-200 rounded-md p-3 text-xs text-surface-600 space-y-1">
             <p>This will save:</p>
             <ul className="list-disc pl-4 space-y-0.5 text-surface-500">
               <li>Current map coordinates and zoom: Z{Math.round(viewport.zoom)}</li>
               <li>{visibleLayers.length === 0 ? 'No active layers' : `${visibleLayers.length} active layers`}</li>
               <li>Active town planning filters</li>
             </ul>
          </div>
        </div>

        <div className="px-6 py-4 bg-surface-50 border-t border-surface-200 flex justify-end gap-3 rounded-b-xl">
           <Button variant="outline" onClick={onClose} disabled={isSaving}>Cancel</Button>
           <Button onClick={handleSave} disabled={isSaving || !title.trim()}>
              {isSaving ? 'Saving...' : 'Save Map View'}
           </Button>
        </div>
      </div>
    </div>
  );
};
