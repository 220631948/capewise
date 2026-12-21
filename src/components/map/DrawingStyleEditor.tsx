/**
 * ============================================================
 * FILE: src/components/map/DrawingStyleEditor.tsx
 * PURPOSE:
 *   Panel for editing the visual style of user drawings: line color, width,
 *   fill, opacity, and related symbology. Persists style updates to the drawing
 *   record and refreshes the rendered geometry.
 *
 * RESPONSIBILITIES:
 *   - Expose style controls for the selected drawing
 *   - Commit style changes through the drawings data hook
 *   - Support asset/storage-backed style options where applicable
 *
 * ARCHITECTURE ROLE:
 *   Styling editor in the drawing toolset, backed by the drawings persistence
 *   layer and project/workspace context.
 *
 * KEY ELEMENTS:
 *   - DrawingStyleEditor component
 *   - useDrawings / useProjects hooks
 *   - useStorage (for any image/asset-backed styles)
 *
 * DEPENDENCIES:
 *   - React
 *   - UI primitives (color/swatch inputs, sliders)
 *   - useDrawings, useProjects, useStorage hooks
 *
 * DATA FLOW:
 *   Input:
 *     Selected drawing id and current style.
 *   Output:
 *     Updated style persisted to the drawing document.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 7): title and image placeholders shortened with
 *     ellipses dropped (C7). Close button transitions the property it changes
 *     rather than transition-all (L17).
 *   - Only affects drawings owned by the active project/workspace.
 *   - 2026-09-04: Added aria-label="Create new project" and aria-hidden to the
 *     Plus icon-only button to fix Lighthouse button-name accessibility audit.
 *   - 2026-09-05 responsive/a11y: card capped to 100vw-2rem; close button labelled.
 *
 * AI AGENT NOTES:
 *   - Keep style shape aligned with the drawing record schema.
 *   - All icon-only buttons MUST carry an aria-label for accessibility compliance.
 * ============================================================
 */
import React, { useRef } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { FormField } from '@/components/ui/FormField';
import { DrawingStyle } from '@/hooks/useDrawings';
import { useProjects } from '@/hooks/useProjects';
import { useStorage } from '@/hooks/useStorage';
import { X, Palette, Building2, Image as ImageIcon, Plus, Upload, Loader2 } from 'lucide-react';

interface DrawingStyleEditorProps {
  style: DrawingStyle;
  title: string;
  projectId: string | null;
  imageUrl: string | null;
  onStyleChange: (style: DrawingStyle) => void;
  onTitleChange: (title: string) => void;
  onProjectChange: (projectId: string | null) => void;
  onImageUrlChange: (url: string | null) => void;
  onClose: () => void;
  onSave: () => void;
}

export const DrawingStyleEditor: React.FC<DrawingStyleEditorProps> = ({
  style,
  title,
  projectId,
  imageUrl,
  onStyleChange,
  onTitleChange,
  onProjectChange,
  onImageUrlChange,
  onClose,
  onSave
}) => {
  const { projects, createProject } = useProjects();
  const { uploadImage, isUploading: isUploadingImage } = useStorage();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [localStroke, setLocalStroke] = React.useState(style.strokeColor);
  const [localFill, setLocalFill] = React.useState(style.fillColor);
  const [newProjectTitle, setNewProjectTitle] = React.useState('');
  const [isCreatingProject, setIsCreatingProject] = React.useState(false);

  React.useEffect(() => {
    setLocalStroke(style.strokeColor);
  }, [style.strokeColor]);

  React.useEffect(() => {
    setLocalFill(style.fillColor);
  }, [style.fillColor]);

  const handleChange = (field: keyof DrawingStyle, value: any) => {
    onStyleChange({ ...style, [field]: value });
  };

  const handleStrokeInput = (val: string) => {
    let formatted = val;
    if (!formatted.startsWith('#') && formatted.length > 0) {
      formatted = '#' + formatted;
    }
    setLocalStroke(formatted);
    if (/^#[0-9A-Fa-f]{6}$/i.test(formatted)) {
      handleChange('strokeColor', formatted);
    }
  };

  const handleFillInput = (val: string) => {
    let formatted = val;
    if (!formatted.startsWith('#') && formatted.length > 0) {
      formatted = '#' + formatted;
    }
    setLocalFill(formatted);
    if (/^#[0-9A-Fa-f]{6}$/i.test(formatted)) {
      handleChange('fillColor', formatted);
    }
  };

  const handleProjectSelect = async (val: string) => {
    if (val === 'new') {
      onProjectChange('new');
    } else {
      onProjectChange(val || null);
    }
  };

  const handleCreateProject = async () => {
    if (!newProjectTitle.trim()) return;
    setIsCreatingProject(true);
    try {
      const newId = await createProject(newProjectTitle);
      onProjectChange(newId);
    } catch (err) {
      console.error(err);
    } finally {
      setIsCreatingProject(false);
      setNewProjectTitle('');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const url = await uploadImage(file, 'drawings');
    if (url) {
      onImageUrlChange(url);
    }
  };

  return (
    <Card className="w-80 max-w-[calc(100vw-2rem)] shadow-2xl border-none bg-surface-50 rounded-2xl overflow-hidden">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 p-5 bg-surface-50">
        <CardTitle className="text-sm font-bold flex items-center gap-2 text-surface-900">
          <Palette className="h-4 w-4 text-primary-500" />
          Drawing Properties
        </CardTitle>
        <button onClick={onClose} aria-label="Close drawing style editor" className="p-1.5 hover:bg-surface-200 rounded-lg text-surface-400 hover:text-surface-900 transition-colors">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </CardHeader>
      <CardContent className="p-5 space-y-5">
        <FormField
          label="Title"
          labelClassName="text-[10px] font-bold uppercase tracking-[0.1em] text-surface-400 ml-1"
        >
          <Input 
            value={title} 
            onChange={(e) => onTitleChange(e.target.value)}
            className="h-10 text-sm bg-surface-50 border-surface-100 rounded-lg"
            placeholder="Drawing name"
          />
        </FormField>

        <div className="space-y-2">
          <FormField
            label={
              <span className="flex items-center gap-1">
                <Building2 className="h-3 w-3" aria-hidden="true" /> Project Association
              </span>
            }
            labelClassName="text-[10px] font-bold uppercase tracking-[0.1em] text-surface-400 ml-1"
          >
            <select
              value={projectId || ''}
              onChange={(e) => handleProjectSelect(e.target.value)}
              className="w-full h-10 px-3 bg-surface-50 border border-surface-100 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-primary-500/20 shadow-sm appearance-none font-medium"
            >
              <option value="">No Project</option>
              <option value="new">+ Create New Project...</option>
              {projects.map(p => (
                <option key={p.id} value={p.id}>{p.title}</option>
              ))}
            </select>
          </FormField>

          {projectId === 'new' && (
            <div className="flex gap-2 group">
              <FormField label="New Project Title" hideLabel className="flex-1">
                <Input
                  value={newProjectTitle}
                  onChange={(e) => setNewProjectTitle(e.target.value)}
                  placeholder="New Title"
                  className="h-9 text-xs bg-surface-50 border-primary-100"
                />
              </FormField>
              <Button 
                onClick={handleCreateProject}
                disabled={isCreatingProject || !newProjectTitle.trim()}
                aria-label="Create new project"
                className="h-9 w-9 p-0 bg-primary-600 hover:bg-primary-700 text-white rounded-lg"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>

        <FormField
          label={
            <span className="flex items-center gap-1">
              <ImageIcon className="h-3 w-3" aria-hidden="true" /> Image Annotation
            </span>
          }
          labelClassName="text-[10px] font-bold uppercase tracking-[0.1em] text-surface-400 ml-1"
        >
          <div className="flex gap-2">
            <Input 
              value={imageUrl || ''} 
              onChange={(e) => onImageUrlChange(e.target.value || null)}
              className="h-10 text-[10px] bg-surface-50 border-surface-100 rounded-lg flex-1"
              placeholder="URL or upload"
            />
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileUpload}
              aria-label="Upload drawing annotation image"
              className="hidden"
              accept="image/*"
            />
            <Button
              type="button"
              variant="outline"
              aria-label="Upload image annotation"
              disabled={isUploadingImage}
              onClick={() => fileInputRef.current?.click()}
              className="h-10 w-10 p-0 flex items-center justify-center rounded-lg border-surface-200"
            >
              {isUploadingImage ? (
                <Loader2 className="w-4 h-4 text-primary-600 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="w-4 h-4 text-surface-400" aria-hidden="true" />
              )}
            </Button>
          </div>
        </FormField>

        <div className="grid grid-cols-2 gap-4 pt-2">
          <FormField
            label="Stroke"
            labelClassName="text-[10px] font-bold uppercase tracking-wider text-surface-400"
          >
            <div className="flex gap-2">
              <input 
                type="color" 
                aria-label="Stroke color picker"
                value={style.strokeColor} 
                onChange={(e) => handleChange('strokeColor', e.target.value)}
                className="h-9 w-9 shrink-0 rounded-lg cursor-pointer border-0 p-0 overflow-hidden shadow-sm"
              />
              <Input 
                value={localStroke}
                onChange={(e) => handleStrokeInput(e.target.value)}
                className="h-9 text-[10px] font-mono px-2 bg-surface-50"
                maxLength={7}
              />
            </div>
          </FormField>
          <FormField
            label="Width"
            labelClassName="text-[10px] font-bold uppercase tracking-wider text-surface-400"
          >
            <Input 
              type="number"
              min="1" 
              max="15"
              value={style.strokeWidth} 
              onChange={(e) => handleChange('strokeWidth', parseInt(e.target.value))}
              className="h-9 text-xs bg-surface-50"
            />
          </FormField>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <FormField
            label="Fill"
            labelClassName="text-[10px] font-bold uppercase tracking-wider text-surface-400"
          >
            <div className="flex gap-2">
              <input 
                type="color" 
                aria-label="Fill color picker"
                value={style.fillColor} 
                onChange={(e) => handleChange('fillColor', e.target.value)}
                className="h-9 w-9 shrink-0 rounded-lg cursor-pointer border-0 p-0 overflow-hidden shadow-sm"
              />
              <Input 
                value={localFill}
                onChange={(e) => handleFillInput(e.target.value)}
                className="h-9 text-[10px] font-mono px-2 bg-surface-50"
                maxLength={7}
              />
            </div>
          </FormField>
          <FormField
            label="Opacity"
            labelClassName="text-[10px] font-bold uppercase tracking-wider text-surface-400"
          >
            <Input 
              type="number" 
              step="0.1"
              min="0"
              max="1"
              value={style.fillOpacity} 
              onChange={(e) => handleChange('fillOpacity', parseFloat(e.target.value))}
              className="h-9 text-xs bg-surface-50"
            />
          </FormField>
        </div>

        <div className="flex gap-3 pt-3 border-t border-surface-50">
          <Button 
            variant="ghost" 
            onClick={() => onStyleChange({
              strokeColor: '#3b82f6',
              fillColor: '#3b82f6',
              fillOpacity: 0.2,
              strokeWidth: 2
            })} 
            className="flex-1 h-11 text-xs font-bold text-surface-500 hover:bg-surface-50 rounded-xl"
          >
            Reset
          </Button>
          <Button onClick={onSave} className="flex-1 h-11 bg-primary-600 hover:bg-primary-700 text-white text-xs font-bold rounded-xl shadow-lg shadow-primary-600/10">
            Save Changes
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
