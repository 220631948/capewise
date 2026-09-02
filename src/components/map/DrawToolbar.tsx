/**
 * ============================================================
 * FILE: src/components/map/DrawToolbar.tsx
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
 * FILE: src/components/map/DrawToolbar.tsx
 * PURPOSE:
 *   Toolbar that selects the active draw tool (point, line, polygon, rectangle,
 *   edit/delete) and provides map navigation shortcuts such as zoom and rotate
 *   while drawing.
 *
 * RESPONSIBILITIES:
 *   - Present and switch draw modes
 *   - Provide map zoom/rotate controls during draw sessions
 *   - Reflect the currently active tool state
 *
 * ARCHITECTURE ROLE:
 *   Command surface for the drawing engine, feeding mode state into DrawControl
 *   and the map viewport.
 *
 * KEY ELEMENTS:
 *   - DrawToolbar component
 *   - DrawMode union type
 *   - Active mode state and callbacks
 *   - Map zoom/rotate helpers (useMap)
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - useMap (map instance helpers)
 *
 * DATA FLOW:
 *   Input:
 *     Current draw mode, map instance.
 *   Output:
 *     Mode change events; zoom/rotate commands.
 *
 * CHANGE NOTES:
 *   - Mode changes propagate to the underlying MapboxDraw instance.
 *   - Accessibility: added aria-label="Layer Opacity" on range input for WCAG AA compliance
 *
 * AI AGENT NOTES:
 *   - Disable mode switching mid-draw when the engine rejects it.
 * ============================================================
 */
import React, { useState } from 'react';
import { 
  Square,
  PencilRuler, 
  Type, 
  MousePointer2, 
  Trash2, 
  Settings2,
  Route,
  MapPin,
  CircleDashed,
  Bookmark,
  LayoutDashboard,
  Plus,
  Minus,
  Compass,
  Hexagon,
  Share2,
  Layers
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useMap } from 'react-map-gl/maplibre';

export type DrawMode = 'select' | 'point' | 'line' | 'polygon' | 'square' | 'edit' | 'radius';

interface DrawToolbarProps {
  activeMode: DrawMode;
  mode?: DrawMode;
  onModeChange: (mode: DrawMode) => void;
  onDelete?: () => void;
  onProperties?: () => void;
  onAnnotate?: () => void;
  isSelected?: boolean;
  className?: string;
  hasSelectedFeature?: boolean;
  showBuffer?: boolean;
  onToggleBuffer?: () => void;
  onBookmarkClick?: () => void;
  onSaveMapClick?: () => void;
  onShareLinkClick?: () => void;
  layerOpacity?: number;
  onLayerOpacityChange?: (opacity: number) => void;
  forceMinimize?: boolean;
}

export const DrawToolbar: React.FC<DrawToolbarProps> = ({
  activeMode,
  mode,
  onDelete,
  onProperties,
  onAnnotate,
  isSelected,
  className,
  hasSelectedFeature,
  showBuffer,
  onToggleBuffer,
  onBookmarkClick,
  onSaveMapClick,
  onShareLinkClick,
  onModeChange,
  layerOpacity,
  onLayerOpacityChange,
  forceMinimize
}) => {
  const currentMode = activeMode || mode || 'select';
  const { current: map } = useMap();

  const handleZoomIn = () => {
    map?.zoomIn();
  };

  const handleZoomOut = () => {
    map?.zoomOut();
  };

  const handleResetBearing = () => {
    map?.resetNorthPitch();
  };

  const [isMinimized, setIsMinimized] = useState(false);
  const [wasMinimizedBefore, setWasMinimizedBefore] = useState(false);

  React.useEffect(() => {
    if (forceMinimize) {
      if (!isMinimized) setWasMinimizedBefore(true);
      setIsMinimized(true);
    } else if (wasMinimizedBefore) {
      setIsMinimized(false);
      setWasMinimizedBefore(false);
    }
  }, [forceMinimize]);

  if (isMinimized) {
    return (
      <div className={cn(
        "bg-surface-50/95 backdrop-blur-md border border-surface-200 rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.12)] p-1",
        className
      )}>
        <button
          onClick={() => {
            setIsMinimized(false);
            window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'draw-toolbar' } }));
          }}
          title="Expand Draw Tools"
          className="p-3 bg-surface-100 hover:bg-surface-200 text-surface-600 hover:text-surface-900 rounded-xl transition-all flex items-center justify-center cursor-pointer"
        >
          <PencilRuler className="w-5 h-5" />
        </button>
      </div>
    );
  }

  return (
    <>
    <div className={cn(
      "flex flex-col gap-1.5 p-1.5 bg-surface-50/95 backdrop-blur-md border border-surface-200 rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.12)]",
      className
    )}>
      <div className="flex flex-col gap-1">
        <ToolbarButton 
          icon={MousePointer2} 
          label="Select tool" 
          active={activeMode === 'select'} 
          onClick={() => onModeChange('select')} 
          className={cn(
            hasSelectedFeature && activeMode !== 'select' && "ring-2 ring-emerald-500 ring-offset-1 shadow-[0_0_12px_rgba(16,185,129,0.4)] animate-pulse border-emerald-200",
            hasSelectedFeature && activeMode === 'select' && "ring-2 ring-emerald-400 ring-offset-2"
          )}
        />
        
        {hasSelectedFeature && onToggleBuffer && (
          <ToolbarButton 
            icon={CircleDashed} 
            label={showBuffer ? "Remove 50m Buffer" : "Add 50m Buffer"} 
            active={showBuffer}
            onClick={onToggleBuffer}
            className={cn(
              showBuffer 
                ? "bg-violet-600 text-white shadow-[0_0_12px_rgba(124,58,237,0.3)]" 
                : "text-violet-600 hover:bg-violet-50 border border-transparent hover:border-violet-200"
            )}
          />
        )}
      </div>

      <div className="h-px bg-surface-100 mx-2 my-1" />
      
      <div className="flex flex-col gap-1">
        <ToolbarButton 
          icon={MapPin} 
          label="Draw Point" 
          active={activeMode === 'point'} 
          onClick={() => onModeChange('point')} 
        />
        <ToolbarButton 
          icon={Route} 
          label="Draw Line" 
          active={activeMode === 'line'} 
          onClick={() => onModeChange('line')} 
        />
        <ToolbarButton 
          icon={Hexagon} 
          label="Draw Polygon" 
          active={activeMode === 'polygon'} 
          onClick={() => onModeChange('polygon')} 
        />
        <ToolbarButton 
          icon={Square}
          label="Draw Square" 
          active={activeMode === 'square'} 
          onClick={() => onModeChange('square')} 
        />
        <ToolbarButton 
          icon={CircleDashed} 
          label="Radius Analysis" 
          active={activeMode === 'radius'} 
          onClick={() => onModeChange('radius')} 
        />
      </div>

      {isSelected && (
        <>
          <div className="h-px bg-surface-100 mx-2 my-1" />
          <div className="flex flex-col gap-1">
            <ToolbarButton 
              icon={Settings2} 
              label="Styles" 
              onClick={onProperties} 
            />
            <ToolbarButton 
              icon={Type} 
              label="Annotate" 
              onClick={onAnnotate} 
            />
            <ToolbarButton 
              icon={Trash2} 
              label="Delete" 
              className="text-rose-500 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-100"
              onClick={onDelete} 
            />
          </div>
        </>
      )}

      <>
        <div className="h-px bg-surface-100 mx-2 my-1 hidden sm:block" />
        <div className="hidden sm:flex flex-col gap-1">
          <ToolbarButton 
            icon={Plus} 
            label="Zoom In" 
            onClick={handleZoomIn} 
          />
          <ToolbarButton 
            icon={Minus} 
            label="Zoom Out" 
            onClick={handleZoomOut} 
          />
          <ToolbarButton 
            icon={Compass} 
            label="Reset North" 
            onClick={handleResetBearing} 
          />
        </div>
        
        {onLayerOpacityChange && (
          <>
            <div className="h-px bg-surface-100 mx-2 my-2 hidden sm:block" />
            <div className="hidden sm:flex flex-col items-center py-2 relative group" title="Layer Opacity">
              <Layers className="w-4 h-4 text-surface-400 mb-2" />
              <div className="h-24 w-4 flex flex-col items-center justify-center">
                <label htmlFor="draw-toolbar-layer-opacity" className="sr-only">Layer Opacity</label>
                <input
                  id="draw-toolbar-layer-opacity"
                  type="range"
                  aria-label="Layer Opacity"
                  min="0"
                  max="1"
                  step="0.05"
                  value={layerOpacity ?? 1}
                  onChange={(e) => onLayerOpacityChange(parseFloat(e.target.value))}
                  className="w-24 h-1.5 bg-surface-200 rounded-full appearance-none cursor-pointer accent-primary-500 -rotate-90 pointer-events-auto"
                  style={{ width: '6rem' }}
                />
              </div>
              <span className="text-[9px] font-bold text-surface-400 mt-2">{Math.round((layerOpacity ?? 1) * 100)}%</span>
              
              <span className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 transform translate-x-2 group-hover:translate-x-0 shadow-xl border border-surface-700/50 backdrop-blur-sm" aria-hidden="true">
                Map Layer Opacity
              </span>
            </div>
          </>
        )}
      </>

      {(onBookmarkClick || onSaveMapClick || onShareLinkClick) && (
        <>
          <div className="h-px bg-surface-100 mx-2 my-1" />
          <div className="flex flex-col gap-1">
            {onBookmarkClick && (
              <ToolbarButton 
                icon={Bookmark} 
                label="Save Bookmark" 
                onClick={onBookmarkClick} 
              />
            )}
            {onSaveMapClick && (
              <ToolbarButton 
                icon={LayoutDashboard} 
                label="Save Map View" 
                onClick={onSaveMapClick} 
              />
            )}
            {onShareLinkClick && (
              <ToolbarButton 
                icon={Share2} 
                label="Share View Link" 
                onClick={onShareLinkClick} 
                className="text-primary-600 hover:text-primary-700 hover:bg-primary-50 border border-transparent hover:border-primary-100"
              />
            )}
          </div>
        </>
      )}
    </div>

    {activeMode !== 'select' && activeMode !== 'edit' && (
      <div className="absolute right-full top-12 mr-4 p-3 bg-surface-50/95 backdrop-blur-md border border-surface-200 rounded-xl w-48 shadow-[0_8px_30px_rgb(0,0,0,0.12)]">
        <p className="text-[10px] font-bold uppercase tracking-wider text-surface-500 mb-1">How to use</p>
        <p className="text-xs text-surface-700 leading-relaxed">
          {activeMode === 'point' && "Click on the map to place a point. You can add multiple points."}
          {activeMode === 'line' && "Click to add points to your line. Double-click or press Enter to finish."}
          {activeMode === 'polygon' && "Click to draw a shape. Click the first point again, double-click, or press Enter to finish."}
          {activeMode === 'square' && "Click and drag to draw a square/rectangle. Release to finish."}
          {activeMode === 'radius' && "Click center point to start radius analysis. Then select radius size."}
        </p>
      </div>
    )}
    </>
  );
};

interface ToolbarButtonProps {
  icon: React.ElementType;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
}

const ToolbarButton: React.FC<ToolbarButtonProps> = ({ 
  icon: Icon, 
  label, 
  active, 
  disabled, 
  onClick,
  className
}) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={label}
    aria-label={label}
    className={cn(
      "h-10 w-10 flex items-center justify-center rounded-xl transition-all relative group font-sans active:scale-95",
      active 
        ? "bg-primary-600 text-white shadow-xl shadow-primary-500/30 scale-105 ring-2 ring-primary-300 ring-offset-2 z-10" 
        : "text-surface-600 hover:bg-surface-100 hover:text-primary-600 duration-200 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent border border-transparent hover:border-surface-200/50",
      className
    )}
  >
    <Icon className={cn("h-5 w-5", active ? "scale-110 stroke-[2.5]" : "scale-100 transition-transform group-hover:scale-110 stroke-[2]")} />
    {active && (
      <span className="absolute -top-1 -right-1 w-3 h-3 bg-primary-400 border-2 border-white rounded-full shadow-sm animate-pulse ring-1 ring-primary-500/20" />
    )}
    <span className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 transform translate-x-2 group-hover:translate-x-0 shadow-xl border border-surface-700/50 backdrop-blur-sm" aria-hidden="true">
      {label}
    </span>
  </button>
);

