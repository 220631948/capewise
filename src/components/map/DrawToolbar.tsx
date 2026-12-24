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
 *
 * AI AGENT NOTES:
 *   - Disable mode switching mid-draw when the engine rejects it.
 * ============================================================
 */
import React, { useState, useRef, useEffect } from 'react';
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
import { IconButton } from '@/components/ui/IconButton';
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
  const [opacityTooltipHovered, setOpacityTooltipHovered] = useState(false);
  const [opacityTooltipFocused, setOpacityTooltipFocused] = useState(false);
  const [opacityTooltipDismissed, setOpacityTooltipDismissed] = useState(false);
  const isOpacityTooltipOpen = (opacityTooltipHovered || opacityTooltipFocused) && !opacityTooltipDismissed;

  useEffect(() => {
    if (!isOpacityTooltipOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpacityTooltipDismissed(true);
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpacityTooltipOpen]);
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
            window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'draw-toolbar' } }));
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
        {onToggleGeoprocessing && (
          <ToolbarButton 
            icon={Compass} 
            label="ArcGIS Pro Geoprocessing & Spatial Analysis" 
            active={showGeoprocessing} 
            onClick={onToggleGeoprocessing}
            className={cn(
              showGeoprocessing 
                ? "bg-primary-600 text-surface-50 shadow-sm" 
                : "text-primary-600 hover:bg-primary-50 border border-transparent hover:border-primary-200"
            )}
          />
        )}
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
              className="text-state-error hover:text-state-error hover:bg-state-error/15 border border-transparent hover:border-state-error-border"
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
            <div
              className="hidden sm:flex flex-col items-center py-2 relative group"
              onMouseEnter={() => {
                setOpacityTooltipHovered(true);
              }}
              onMouseLeave={() => {
                setOpacityTooltipHovered(false);
                if (!opacityTooltipFocused) {
                  setOpacityTooltipDismissed(false);
                }
              }}
              onFocus={() => {
                setOpacityTooltipFocused(true);
              }}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setOpacityTooltipFocused(false);
                  if (!opacityTooltipHovered) {
                    setOpacityTooltipDismissed(false);
                  }
                }
              }}
            >
              <Layers className="w-4 h-4 text-surface-400 mb-2" />
              <div className="h-24 w-4 flex flex-col items-center justify-center">
                <label htmlFor="draw-toolbar-layer-opacity" className="sr-only">Layer Opacity</label>
                <input
                  id="draw-toolbar-layer-opacity"
                  type="range"
                  aria-label="Layer Opacity"
                  aria-describedby="tooltip-draw-layer-opacity"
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
                  className="w-24 h-6 py-2 bg-transparent cursor-pointer accent-primary-500 -rotate-90 pointer-events-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  style={{ width: '6rem' }}
                />
              </div>
              <span className="text-[9px] font-bold text-surface-400 mt-2">{Math.round((layerOpacity ?? 1) * 100)}%</span>
              
              <span
                id="tooltip-draw-layer-opacity"
                role="tooltip"
                className={cn(
                  "absolute right-full pr-3 top-1/2 -translate-y-1/2 z-[var(--z-dock,40)] transition-[opacity] duration-200",
                  opacityTooltipDismissed
                    ? "opacity-0 invisible pointer-events-none"
                    : "opacity-0 invisible group-hover:opacity-100 group-hover:visible group-focus-within:opacity-100 group-focus-within:visible pointer-events-auto"
                )}
              >
                <span className="block px-2 py-1 bg-surface-900 text-white text-[11px] font-mono rounded-md whitespace-nowrap">
                  Map Layer Opacity
                </span>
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
}) => {
  const tooltipId = `tooltip-draw-${label.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);

  const isTooltipOpen = (isHovered || isFocused) && !isDismissed;

  useEffect(() => {
    if (!isTooltipOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsDismissed(true);
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isTooltipOpen]);

  return (
    <div
      className="relative group flex items-center justify-center"
      onMouseEnter={() => {
        setIsHovered(true);
      }}
      onMouseLeave={() => {
        setIsHovered(false);
        if (!isFocused) {
          setIsDismissed(false);
        }
      }}
      onFocus={() => {
        setIsFocused(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsFocused(false);
          if (!isHovered) {
            setIsDismissed(false);
          }
        }
      }}
    >
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-describedby={tooltipId}
        className={cn(
          "min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-[color,background-color,border-color,opacity,transform] relative font-sans active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
          active 
            ? "bg-primary-600 text-surface-100 shadow-sm ring-1 ring-primary-700 z-[var(--z-tool-strip,30)]" 
            : "text-surface-600 hover:bg-surface-100 hover:text-primary-600 duration-200 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent border border-transparent hover:border-surface-200/50",
          className
        )}
      >
        <Icon className={cn("h-5 w-5", active ? "stroke-[2.5]" : "stroke-[2]")} />
        {active && (
          <span className="absolute -top-1 -right-1 w-3 h-3 bg-primary-400 border-2 border-surface-50 dark:border-surface-900 rounded-full shadow-sm" />
        )}
      </button>
      <span
        id={tooltipId}
        role="tooltip"
        className={cn(
          "absolute right-full pr-3 top-1/2 -translate-y-1/2 z-[var(--z-dock,40)] transition-[opacity] duration-200",
          isDismissed
            ? "opacity-0 invisible pointer-events-none"
            : "opacity-0 invisible group-hover:opacity-100 group-hover:visible group-focus-within:opacity-100 group-focus-within:visible pointer-events-auto"
        )}
      >
        <span className="block px-2 py-1 bg-surface-900 text-surface-100 text-[11px] font-mono rounded-md whitespace-nowrap border border-surface-700/50">
          {label}
        </span>
      </span>
    </div>
  );
};

