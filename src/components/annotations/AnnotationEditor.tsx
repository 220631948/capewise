/**
 * ============================================================
 * FILE: src/components/annotations/AnnotationEditor.tsx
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
 * FILE: src/components/annotations/AnnotationEditor.tsx
 * PURPOSE:
 *   Provides a form for creating and editing analyst annotations
 *   attached to map features, drawings, or parcels. Supports optional
 *   image upload, geometry capture, and a target-type selector, and
 *   commits the result through a parent-provided save handler.
 *
 * RESPONSIBILITIES:
 *   - Collect title, body, target type, optional image, and geometry
 *   - Upload an optional image via the workspace storage hook
 *   - Emit the map:center-on-feature event to focus the map on a point
 *   - Call onSave with the assembled payload; notify parent on close
 *
 * ARCHITECTURE ROLE:
 *   Consumed by AnnotationsPage.tsx (create new) and by
 *   RightDetailDrawer.tsx (notes tab inline editor overlay). Requires an
 *   active project/workspace context for storage-backed uploads.
 *
 * KEY ELEMENTS:
 *   - AnnotationEditor (default component)
 *   - Props: targetType ('drawing' | 'map' | 'saved-map' |
 *     'placeholder-feature' | 'parcel'), targetId, initialTitle/Body/
 *     ImageUrl/Style/Geometry, projectId?, sourceRefs?, onSave, onClose,
 *     isSaving?
 *
 * DEPENDENCIES:
 *   - useNavigate from 'react-router'
 *   - Card/Input/Textarea and Button from '@/components/ui'
 *   - useProjects, useWorkspace, useStorage (image upload)
 *   - lucide-react icons (X, MessageSquare, Building2, ShieldAlert,
 *     Upload, Image, Loader2)
 *
 * DATA FLOW:
 *   Input:
 *     targetType/targetId identify the object being annotated; initial*
 *     props prefill an edit; projectId selects the owning project.
 *   Output:
 *     onSave({ title, body, imageUrl, geometry, ... }) commits the
 *     annotation; onClose dismisses the editor.
 *
 * CHANGE NOTES:
 *   - targetType drives the geometry preview and labels; new targets
 *     must be handled here.
 *   - Storage upload is optional and only runs when an image is chosen.
 *
 * AI AGENT NOTES:
 *   - Preserve the map:center-on-feature CustomEvent contract; MapPage
 *     listens for it.
 *   - Do not mutate the annotation store directly; go through onSave.
 * ============================================================
 */
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { X, MessageSquare, Building2, ShieldAlert, Upload, Image as ImageIcon, Loader2 } from 'lucide-react';
import { useProjects } from '@/hooks/useProjects';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useStorage } from '@/hooks/useStorage';

interface AnnotationEditorProps {
  targetType: 'drawing' | 'map' | 'saved-map' | 'placeholder-feature' | 'parcel';
  targetId: string;
  initialTitle?: string;
  initialBody?: string;
  initialImageUrl?: string | null;
  initialStyle?: {
    stroke?: string;
    strokeWidth?: number;
    fill?: string;
    fillOpacity?: number;
  } | null;
  initialGeometry?: any | null;
  projectId: string | null;
  sourceRefs?: string[];
  onSave: (data: { 
    title: string, 
    body: string, 
    imageUrl: string | null, 
    projectId: string | null, 
    sourceRefs: string[],
    style: {
      stroke?: string;
      strokeWidth?: number;
      fill?: string;
      fillOpacity?: number;
    } | null
  }) => void;
  onClose: () => void;
  isSaving?: boolean;
}

export const AnnotationEditor: React.FC<AnnotationEditorProps> = ({
  targetType,
  targetId,
  initialTitle = '',
  initialBody = '',
  initialImageUrl = null,
  initialStyle = null,
  initialGeometry = null,
  projectId: initialProjectId,
  sourceRefs = [],
  onSave,
  onClose,
  isSaving = false
}) => {
  const { activeProject } = useWorkspace();
  const navigate = useNavigate();
  const { projects } = useProjects();
  const { uploadImage, isUploading } = useStorage();
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  const [title, setTitle] = useState(initialTitle);
  const [body, setBody] = useState(initialBody);
  const [imageUrl, setImageUrl] = useState(initialImageUrl || '');
  const [projectId, setProjectId] = useState(initialProjectId || activeProject?.id || '');
  const [style, setStyle] = useState(initialStyle || {
    stroke: '#e11d48', // rose-600
    strokeWidth: 2,
    fill: '#fb7185', // rose-400
    fillOpacity: 0.1
  });

  useEffect(() => {
    if (activeProject && !projectId) {
      setProjectId(activeProject.id);
    }
  }, [activeProject, projectId]);

  const handleSave = () => {
    onSave({ 
      title, 
      body, 
      imageUrl: imageUrl || null, 
      projectId: projectId || null, 
      sourceRefs,
      style 
    });
  };

  return (
    <Card className="w-80 shadow-2xl border-surface-200">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 p-4 border-b border-surface-100 bg-surface-50">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-rose-500" />
          <CardTitle className="text-sm font-semibold">
            {initialTitle ? 'Edit Annotation' : 'New Annotation'}
          </CardTitle>
        </div>
        <button onClick={onClose} className="text-surface-400 hover:text-surface-900 transition-colors">
          <X className="h-4 w-4" />
        </button>
      </CardHeader>
      <CardContent className="p-4 space-y-4">
        <div className="space-y-1">
          <CardDescription className="text-[10px] font-bold uppercase tracking-wider text-surface-400">
            Target: {targetType.replace('-', ' ')}
          </CardDescription>
          {sourceRefs.length === 0 && (
             <div className="flex items-center gap-1.5 py-1 px-2 bg-amber-50 rounded border border-amber-100 text-[10px] text-amber-700 font-medium">
                <ShieldAlert className="h-3 w-3" />
                No verified source connected
             </div>
          )}
        </div>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="annotation-subject-input" className="text-[10px] font-bold uppercase tracking-wider text-surface-700">Subject</label>
            <Input 
              id="annotation-subject-input"
              name="annotationSubject"
              value={title} 
              onChange={(e) => setTitle(e.target.value)}
              className="h-8 text-sm"
              placeholder="Observation, query, or note..."
              aria-label="Subject"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="annotation-details-textarea" className="text-[10px] font-bold uppercase tracking-wider text-surface-700">Details</label>
            <Textarea 
              id="annotation-details-textarea"
              name="annotationDetails"
              value={body} 
              onChange={(e) => setBody(e.target.value)}
              className="min-h-[100px] text-sm resize-none"
              placeholder="Enter your private planning notes..."
              aria-label="Details"
            />
          </div>

          <div className="space-y-1.5 border-t border-surface-100 pt-3">
            <label htmlFor="annotation-image-url-input" className="text-[10px] font-bold uppercase tracking-wider text-surface-700 flex items-center justify-between">
              <span className="flex items-center gap-1"><ImageIcon className="w-3 h-3" /> Image Attachment</span>
            </label>
            <div className="flex items-center gap-2">
              <Input 
                id="annotation-image-url-input"
                name="annotationImageUrl"
                value={imageUrl} 
                onChange={(e) => setImageUrl(e.target.value)}
                className="h-8 text-xs flex-1"
                placeholder="Image URL or upload..."
                aria-label="Image URL"
              />
              <label htmlFor="annotation-image-file-input" className="sr-only">Upload Image File</label>
              <input 
                id="annotation-image-file-input"
                name="annotationImageFile"
                type="file" 
                ref={fileInputRef} 
                className="hidden" 
                accept="image/*"
                aria-label="Upload Image File"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    const url = await uploadImage(file, 'annotations');
                    if (url) setImageUrl(url);
                  }
                }}
              />
              <Button 
                variant="outline" 
                size="sm" 
                className="h-8 px-2 text-surface-500 shrink-0" 
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                aria-label="Upload photo"
              >
                {isUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              </Button>
            </div>
            {imageUrl && (
               <div className="w-full h-24 rounded-md border border-surface-200 overflow-hidden mt-2 relative group bg-surface-50">
                 <img src={imageUrl} alt="preview" className="w-full h-full object-cover" onError={() => setImageUrl('')}/>
                 <button 
                   onClick={() => setImageUrl('')}
                   className="absolute top-1 right-1 p-1 bg-black/50 text-white rounded opacity-0 group-hover:opacity-100 transition-opacity"
                   aria-label="Remove image"
                 >
                   <X className="w-3 h-3" />
                 </button>
               </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="annotation-project-select" className="text-[10px] font-bold uppercase tracking-wider text-surface-700 flex items-center gap-1">
              <Building2 className="h-2.5 w-2.5" /> Link Project (Optional)
            </label>
            <select
              id="annotation-project-select"
              name="annotationProject"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              aria-label="Link Project"
              className="w-full h-8 px-2 bg-surface-50 border border-surface-200 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-surface-400"
            >
              <option value="">None</option>
              {projects.map(p => (
                <option key={p.id} value={p.id}>{p.title}</option>
              ))}
            </select>
          </div>

          <div className="space-y-2 pt-2 border-t border-surface-100">
            <label className="text-[10px] font-bold uppercase tracking-wider text-surface-700">Display Style</label>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="annotation-stroke-color" className="text-[9px] text-surface-500 font-bold uppercase">Stroke</label>
                <div className="flex items-center gap-2">
                  <input 
                    id="annotation-stroke-color"
                    name="strokeColor"
                    type="color" 
                    value={style.stroke} 
                    onChange={(e) => setStyle({...style, stroke: e.target.value})}
                    aria-label="Stroke Color"
                    className="w-6 h-6 rounded border-none p-0 bg-transparent cursor-pointer"
                  />
                  <Input 
                    id="annotation-stroke-width"
                    name="strokeWidth"
                    type="number" 
                    value={style.strokeWidth} 
                    onChange={(e) => setStyle({...style, strokeWidth: parseInt(e.target.value)})}
                    aria-label="Stroke Width"
                    className="h-6 w-10 text-[10px] px-1"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="annotation-fill-color" className="text-[9px] text-surface-500 font-bold uppercase">Fill</label>
                <div className="flex items-center gap-2">
                  <input 
                    id="annotation-fill-color"
                    name="fillColor"
                    type="color" 
                    value={style.fill} 
                    onChange={(e) => setStyle({...style, fill: e.target.value})}
                    aria-label="Fill Color"
                    className="w-6 h-6 rounded border-none p-0 bg-transparent cursor-pointer"
                  />
                  <div className="flex flex-col gap-0.5">
                    <Input 
                      id="annotation-fill-opacity"
                      name="fillOpacity"
                      type="number" 
                      min="0" max="1" step="0.1"
                      value={style.fillOpacity} 
                      onChange={(e) => setStyle({...style, fillOpacity: parseFloat(e.target.value)})}
                      aria-label="Fill Opacity"
                      className="h-6 w-12 text-[10px] px-1"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="pt-2 flex flex-col gap-2">
          {initialGeometry && (
            <Button 
              variant="outline" 
              size="sm" 
              className="w-full h-8 text-[10px] font-bold uppercase border-rose-200 text-rose-700 hover:bg-rose-50"
              onClick={() => {
                if (window.location.pathname !== '/app/map') {
                  navigate('/app/map', { 
                    state: { 
                      focusGeometry: initialGeometry,
                      focusParcelId: targetType === 'parcel' ? initialTitle : null
                    } 
                  });
                } else {
                  window.dispatchEvent(new CustomEvent('map:center-on-feature', { 
                    detail: { 
                      geometry: initialGeometry,
                      parcelId: targetType === 'parcel' ? initialTitle : null 
                    } 
                  }));
                }
              }}
            >
              View on Map
            </Button>
          )}
          <Button 
            onClick={handleSave} 
            disabled={isSaving || !title.trim()}
            className="w-full h-9 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
          >
            {isSaving ? 'Saving...' : (initialTitle ? 'Update Annotation' : 'Save Annotation')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
