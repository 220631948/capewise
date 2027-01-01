/** * ============================================================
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
 *   - Accessibility: added aria-label="Layer Opacity" on range input for WCAG AA compliance.
 *   - Enforces min 44x44px touch targets on mobile and aria-describedby tooltips.
 *   - Opacity slider touch target enlarged to 24px (h-6 py-2) for WCAG 2.5.8 compliance.
 *   - 2026-09-11 (Lighthouse Tier 0 / R1): Draw-toolbar layer slider opacity updates coalesced via requestAnimationFrame into an opacityCallbackRef — at most one flush per frame — eliminating main-thread churn during high-frequency slider drags.
 *   - 2026-09-20 (Task 2): Enforced 44px min touch targets across all viewport breakpoints (removed sm:min-h-0 override) and added Tailwind v4 dark surface tokens (dark:bg-surface-900/dark:bg-surface-800).
 *   - 2026-12-28: Mounted shared MapCameraPad in DrawToolbar navigation section for single-pointer pan, rotate, pitch, and reset north controls.
 *   - 2026-12-24: Migrated ToolbarButton and Map Layer Opacity tooltips to Radix Tooltip primitive (WCAG 2.2 SC 1.4.13) and removed redundant title attributes.
 *
 * AI AGENT NOTES:
 *   - Disable mode switching mid-draw when the engine rejects it.
 * ============================================================
 */
import React, { useState, useRef } from 'react';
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
  Layers,
  Undo2,
  Redo2,
  Copy
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconButton } from '@/components/ui/IconButton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/Tooltip';
import { useMap } from 'react-map-gl/maplibre';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { useMotionPreference } from '@/contexts/MotionPreferenceContext';
import {
  MapCameraPad,
  clampPitch,
  normalizeBearing,
} from '@/components/map/controls/MapCameraPad';

export type DrawMode = 'select' | 'point' | 'line' | 'polygon' | 'square' | 'edit' | 'radius';

interface DrawToolbarProps {
  activeMode: DrawMode;
  mode?: DrawMode;
  onModeChange: (mode: DrawMode) => void;
  onDelete?: () => void;
  onProperties?: () => void;
  onAnnotate?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onDuplicate?: () => void;
  isSelected?: boolean;
  className?: string;
  hasSelectedFeature?: boolean;
  showBuffer?: boolean;
  onToggleBuffer?: () => void;
  showGeoprocessing?: boolean;
  onToggleGeoprocessing?: () => void;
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
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onDuplicate,
  isSelected,
  className,
  hasSelectedFeature,
  showBuffer,
  onToggleBuffer,
  showGeoprocessing,
  onToggleGeoprocessing,
  onBookmarkClick,
  onSaveMapClick,
  onShareLinkClick,
  onModeChange,
  layerOpacity,
  onLayerOpacityChange,
  forceMinimize
}) => {
  const pendingOpacityRef = useRef<number | null>(null);
  const opacityRafRef = useRef<number | null>(null);
  const opacityCallbackRef = useRef(onLayerOpacityChange);
  opacityCallbackRef.current = onLayerOpacityChange;
  const currentMode = activeMode || mode || 'select';
  const { current: map } = useMap();
  const { isMotionReduced } = useMotionPreference();
  const [cameraBearing, setCameraBearing] = useState(0);
  const [cameraPitch, setCameraPitch] = useState(0);

  const handleZoomIn = () => {
    map?.zoomIn();
  };

  const handleZoomOut = () => {
    map?.zoomOut();
  };

  const handleResetBearing = () => {
    setCameraBearing(0);
    setCameraPitch(0);
    map?.resetNorthPitch({ duration: isMotionReduced ? 0 : 300 });
  };

  const handlePanBy = (offset: [number, number]) => {
    const rawMap = map?.getMap?.() ?? (map as unknown as { panBy?: (o: [number, number], opts?: Record<string, unknown>) => void } | undefined);
    rawMap?.panBy?.(offset, { duration: isMotionReduced ? 0 : 250, essential: true });
  };

  const handleRotateBy = (deltaDegrees: number) => {
    const current = typeof map?.getBearing === 'function' ? map.getBearing() : cameraBearing;
    const next = normalizeBearing(current + deltaDegrees);
    setCameraBearing(next);
    map?.easeTo?.({ bearing: next, duration: isMotionReduced ? 0 : 250, essential: true });
  };

  const handlePitchBy = (deltaDegrees: number) => {
    const current = typeof map?.getPitch === 'function' ? map.getPitch() : cameraPitch;
    const next = clampPitch(current + deltaDegrees);
    setCameraPitch(next);
    map?.easeTo?.({ pitch: next, duration: isMotionReduced ? 0 : 250, essential: true });
  };

  const [isMinimized, setIsMinimized] = useState(false);
  const isMinimizedRef = useRef(isMinimized);
  isMinimizedRef.current = isMinimized;
  const wasMinimizedBeforeRef = useRef(false);

  React.useEffect(() => {
    if (forceMinimize) {
      if (!isMinimizedRef.current) wasMinimizedBeforeRef.current = true;
      setIsMinimized(true);
    } else if (wasMinimizedBeforeRef.current) {
      setIsMinimized(false);
      wasMinimizedBeforeRef.current = false;
    }
  }, [forceMinimize]);

  if (isMinimized) {
    return (
      <div className={cn(
        "bg-surface-50/95 backdrop-blur-md border border-surface-200 rounded-2xl shadow-xl p-1",
        className
      )}>
        <IconButton
          type="button"
          size="md"
          variant="surface"
          icon={PencilRuler}
          label="Expand Draw Tools"
          title="Expand Draw Tools"
          onClick={() => {
            setIsMinimized(false);
            useOverlayRegistry.getState().requestHudExclusiveExpand('draw-toolbar');
          }}
          className="rounded-xl"
        />
      </div>
    );
  }

  return (
    <>
    <div className={cn(
      "flex flex-col gap-1.5 p-1.5 bg-surface-50/95 backdrop-blur-md border border-surface-200 rounded-2xl shadow-xl",
      className
    )}>
      <div className="flex flex-col gap-1">
        <ToolbarButton 
          icon={MousePointer2} 
          label="Select tool" 
          active={activeMode === 'select'} 
          onClick={() => onModeChange('select')} 
          className={cn(
            hasSelectedFeature && activeMode !== 'select' && "ring-2 ring-state-success/60 ring-offset-1",
            hasSelectedFeature && activeMode === 'select' && "ring-2 ring-state-success/60 ring-offset-2"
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
                ? "bg-primary-600 text-surface-50 shadow-sm"                 : "text-primary-600 hover:bg-primary-500/10 border border-transparent hover:border-primary-500/30"
            )}
          />
        )}
      </div>

      <div className="h-px bg-surface-100 mx-2 my-1" />
      
      <div className="flex flex-col gap-1">
        <ToolbarButton 
          icon={MapPin} 
          label="Draw Point" 
          shortcut="Alt+Shift+P"
          active={activeMode === 'point'} 
          onClick={() => onModeChange('point')} 
        />
        <ToolbarButton 
          icon={Route} 
          label="Draw Line" 
          shortcut="Alt+Shift+L"
          active={activeMode === 'line'} 
          onClick={() => onModeChange('line')} 
        />
        <ToolbarButton 
          icon={Hexagon} 
          label="Draw Polygon" 
          shortcut="Alt+Shift+G"
          active={activeMode === 'polygon'} 
          onClick={() => onModeChange('polygon')} 
        />
        <ToolbarButton 
          icon={Square}
          label="Draw Square" 
          shortcut="Alt+Shift+R"
          active={activeMode === 'square'} 
          onClick={() => onModeChange('square')} 
        />
        <ToolbarButton 
          icon={CircleDashed} 
          label="Radius Analysis" 
          active={activeMode === 'radius'} 
          onClick={() => onModeChange('radius')} 
        />
        {onToggleGeoprocessing && (
          <ToolbarButton 
            icon={Compass} 
            label="ArcGIS Pro Geoprocessing & Spatial Analysis" 
            active={showGeoprocessing} 
            onClick={onToggleGeoprocessing}
            className={cn(
              showGeoprocessing 
                ? "bg-primary-600 text-surface-50 shadow-sm" 
                : "text-primary-600 hover:bg-primary-tint border border-transparent hover:border-primary-tint"
            )}
          />
        )}
      </div>

      {(onUndo || onRedo) && (
        <>
          <div className="h-px bg-muted mx-2 my-1" />
          <div className="flex flex-col gap-1">
            {onUndo && (
              <ToolbarButton
                icon={Undo2}
                label="Undo"
                shortcut="Ctrl/Cmd+Z"
                disabled={!canUndo}
                onClick={onUndo}
              />
            )}
            {onRedo && (
              <ToolbarButton
                icon={Redo2}
                label="Redo"
                shortcut="Ctrl/Cmd+Shift+Z"
                disabled={!canRedo}
                onClick={onRedo}
              />
            )}
          </div>
        </>
      )}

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
            {onDuplicate && (
              <ToolbarButton
                icon={Copy}
                label="Duplicate"
                shortcut="Ctrl/Cmd+D"
                onClick={onDuplicate}
              />
            )}
            <ToolbarButton 
              icon={Trash2} 
              label="Delete" 
              className="text-state-error hover:text-state-error hover:bg-state-error/15 border border-transparent hover:border-state-error-border"
              onClick={onDelete} 
            />
          </div>
        </>
      )}

      <>
        <div className="h-px bg-surface-100 mx-2 my-1" />
        <div className="flex flex-col gap-1">
          <MapCameraPad
            bearing={cameraBearing}
            pitch={cameraPitch}
            onPanBy={handlePanBy}
            onRotateBy={handleRotateBy}
            onPitchBy={handlePitchBy}
            onResetNorth={handleResetBearing}
            triggerClassName="text-surface-600 hover:bg-surface-100 hover:text-primary-600 border border-transparent hover:border-surface-200/50"
          />
        </div>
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
            <div className="hidden sm:flex flex-col items-center py-2 relative">
              <Layers className="w-4 h-4 text-surface-400 mb-2" aria-hidden="true" />
              <div className="h-24 w-4 flex flex-col items-center justify-center">
                <label htmlFor="draw-toolbar-layer-opacity" className="sr-only">Layer Opacity</label>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <input
                      id="draw-toolbar-layer-opacity"
                      type="range"
                      aria-label="Layer Opacity"
                      min="0"
                      max="1"
                      step="0.05"
                      value={layerOpacity ?? 1}
                      onChange={(e) => {
                        pendingOpacityRef.current = parseFloat(e.target.value);
                        if (opacityRafRef.current !== null) {
                          return;
                        }
                        opacityRafRef.current = requestAnimationFrame(() => {
                          opacityRafRef.current = null;
                          if (pendingOpacityRef.current === null) {
                            return;
                          }
                          const next = pendingOpacityRef.current;
                          pendingOpacityRef.current = null;
                          opacityCallbackRef.current(next);
                        });
                      }}
                      className="w-24 h-6 py-2 bg-transparent cursor-pointer accent-primary-500 -rotate-90 pointer-events-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                      style={{ width: '6rem' }}
                    />
                  </TooltipTrigger>
                  <TooltipContent side="left" className="font-mono text-[11px]">
                    Map Layer Opacity
                  </TooltipContent>
                </Tooltip>
              </div>
              <span className="text-caption font-bold text-fg-secondary mt-2">{Math.round((layerOpacity ?? 1) * 100)}%</span>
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
                className="text-primary-600 hover:text-fg-primary-tint hover:bg-primary-tint border border-transparent hover:border-primary-tint"
              />
            )}
          </div>
        </>
      )}
    </div>

    {activeMode !== 'select' && activeMode !== 'edit' && (
      <div className="absolute right-full top-12 mr-4 p-3 bg-surface-50/95 backdrop-blur-md border border-surface-200 rounded-xl w-48 shadow-xl">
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
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
}

const ToolbarButton: React.FC<ToolbarButtonProps> = ({ 
  icon: Icon, 
  label, 
  shortcut,
  active, 
  disabled, 
  onClick,
  className
}) => {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          className={cn(
            "min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-[color,background-color,border-color,opacity,transform] relative font-sans active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
            active 
              ? "bg-primary-600 text-surface-100 shadow-sm ring-1 ring-primary-700 z-[var(--z-tool-strip,30)]" 
              : "text-surface-600 hover:bg-surface-100 hover:text-primary-600 duration-200 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent border border-transparent hover:border-surface-200/50",
            className
          )}
        >
          <Icon className={cn("h-5 w-5", active ? "stroke-[2.5]" : "stroke-[2]")} aria-hidden="true" />
          {active && (
            <span className="absolute -top-1 -right-1 w-3 h-3 bg-primary-400 border-2 border-surface-50 border-border-default rounded-full shadow-sm" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="left" className="font-mono text-[11px]">
        <span>{label}</span>
        {shortcut && <span className="ml-2 opacity-75">{shortcut}</span>}
      </TooltipContent>
    </Tooltip>
  );
};

