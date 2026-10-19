/**
 * ============================================================
 * FILE: src/components/map/DockedHUDToolbar.tsx
 * PURPOSE:
 *   Canonical docked HUD toolbar for the CapeWise GIS workstation.
 *   Consolidates fragmented floating toolbars (Select, Buffer, Measure,
 *   Draw, 3D, and Legend) into a single cohesive, collision-free docked bar
 *   governed by the canonical overlay state machine (INV-01, INV-02).
 *
 * RESPONSIBILITIES:
 *   - Connect to useOverlayRegistry to synchronize active primary tool.
 *   - Enforce single active tool invariant: select XOR draw XOR measure XOR buffer.
 *   - Yield competing tool panels and search surfaces deterministically.
 *   - Provide 44px touch targets, keyboard navigation, and WCAG AA contrast.
 *   - Provide dropdown affordances for selection (single, multi, lasso, box)
 *     and drawing modes (point, line, polygon, rectangle).
 *   - Display inline selected parcel count badge and clear action.
 *
 * ARCHITECTURE ROLE:
 *   Top-center docked control surface on /app/map, replacing overlapping
 *   independent toolbars.
 *
 * KEY ELEMENTS:
 *   - DockedHUDToolbar (main exported component)
 *
 * CHANGE NOTES:
 *   - WCAG 2.5.3 (A11Y-010): the AI Query button's accessible name was
 *     "AI Spatial Query Assistant" while its visible label is "AI Query", so no
 *     contiguous substring related them — voice-control users saying the words on
 *     screen did not match the computed name. Name is now "AI Query spatial assistant".
 *   - The Select button's visible label changes with selectionMode ("Select" / "Multi" /
 *     "Lasso" / "Box") but its aria-label was fixed, so the control broke 2.5.3 in every
 *     mode except the default. That state never rendered during the Lighthouse passes,
 *     which is why automated runs counted 3 nodes and the markup held a 4th (code-latent).
 *     Name now interpolates getSelectLabel() so it always contains the visible word.
 * ============================================================
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  MousePointer,
  Users,
  Hexagon,
  Square,
  CircleDot,
  Ruler,
  PenTool,
  Pencil,
  Boxes,
  Layers,
  Sparkles,
  ChevronDown,
  X,
} from 'lucide-react';
import { useOverlayRegistry, type PrimaryToolId } from '@/store/overlayRegistryStore';
import type { SelectionMode } from '@/hooks/useSpatialSelection';
import { cn } from '@/lib/utils';

export interface DockedHUDToolbarProps {
  className?: string;
  is3dActive?: boolean;
  onToggle3d?: () => void;
  selectionMode?: SelectionMode;
  onSelectionModeChange?: (mode: SelectionMode) => void;
  selectedCount?: number;
  onClearSelection?: () => void;
  drawMode?: string;
  onDrawModeChange?: (mode: string) => void;
  isBufferActive?: boolean;
  onToggleBuffer?: () => void;
  isMeasuring?: boolean;
  onToggleMeasure?: () => void;
}

export const DockedHUDToolbar: React.FC<DockedHUDToolbarProps> = ({
  className,
  is3dActive = false,
  onToggle3d,
  selectionMode = 'single',
  onSelectionModeChange,
  selectedCount = 0,
  onClearSelection,
  drawMode = 'select',
  onDrawModeChange,
  isBufferActive = false,
  onToggleBuffer,
  isMeasuring = false,
  onToggleMeasure,
}) => {
  const {
    activePrimaryTool,
    setActivePrimaryTool,
    showBuffer,
    setShowBuffer,
    setBufferPanelOpen,
    isLegendExpanded,
    setLegendExpanded,
    showSpatialBuilder,
    setSpatialBuilderOpen,
  } = useOverlayRegistry();

  const [selectMenuOpen, setSelectMenuOpen] = useState(false);
  const [drawMenuOpen, setDrawMenuOpen] = useState(false);
  const toolbarRef = useRef<HTMLElement>(null);

  // Close dropdowns on outside click or Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectMenuOpen(false);
        setDrawMenuOpen(false);
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setSelectMenuOpen(false);
        setDrawMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const handleToolClick = useCallback(
    (tool: PrimaryToolId) => {
      if (activePrimaryTool === tool) {
        setActivePrimaryTool('none');
        if (tool === 'buffer') {
          setShowBuffer(false);
          setBufferPanelOpen(false);
          if (onToggleBuffer) onToggleBuffer();
        }
        if (tool === 'measure' && onToggleMeasure) {
          onToggleMeasure();
        }
      } else {
        setActivePrimaryTool(tool);
        if (tool === 'buffer') {
          setShowBuffer(true);
          setBufferPanelOpen(true);
          if (onToggleBuffer) onToggleBuffer();
        }
        if (tool === 'measure' && onToggleMeasure) {
          onToggleMeasure();
        }
      }
    },
    [activePrimaryTool, setActivePrimaryTool, setBufferPanelOpen, setShowBuffer, onToggleBuffer, onToggleMeasure]
  );

  const handleToggleLegend = useCallback(() => {
    setLegendExpanded((prev) => !prev);
  }, [setLegendExpanded]);

  const handleToggleAiBuilder = useCallback(() => {
    setSpatialBuilderOpen(!showSpatialBuilder);
  }, [setSpatialBuilderOpen, showSpatialBuilder]);

  const getSelectIcon = () => {
    switch (selectionMode) {
      case 'multi':
        return <Users className="w-4 h-4 text-primary-400" />;
      case 'lasso':
        return <Hexagon className="w-4 h-4 text-primary-400" />;
      case 'box':
        return <Square className="w-4 h-4 text-primary-400" />;
      default:
        return <MousePointer className="w-4 h-4" />;
    }
  };

  const getSelectLabel = () => {
    switch (selectionMode) {
      case 'multi':
        return 'Multi';
      case 'lasso':
        return 'Lasso';
      case 'box':
        return 'Box';
      default:
        return 'Select';
    }
  };

  const isDrawingActive = drawMode !== 'select' && drawMode !== 'edit';

  return (
    <nav
      ref={toolbarRef}
      aria-label="GIS Workstation Primary Tools"
      className={cn(
        'flex items-center gap-0.5 sm:gap-1 p-0.5 sm:p-1 bg-surface-900/90 dark:bg-surface-950/95 backdrop-blur-md border border-surface-700/80 rounded-xl shadow-xl text-surface-200 select-none transition-all max-w-[calc(100vw-1rem)] overflow-x-auto no-scrollbar',
        className
      )}
    >
      {/* 1. Select Tool + Dropdown */}
      <div className="relative flex items-center">
        <button
          type="button"
          onClick={() => {
            if (activePrimaryTool === 'select' && onSelectionModeChange) {
              setSelectMenuOpen(prev => !prev);
            } else {
              handleToolClick('select');
              setSelectMenuOpen(false);
            }
          }}
          aria-pressed={activePrimaryTool === 'select'}
          title="Select & Inspect Parcels (S)"
          aria-label={`Select and inspect parcels (${getSelectLabel()})`}
          className={cn(
            'flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[36px] sm:min-w-[44px] rounded-lg sm:rounded-r-none text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
            activePrimaryTool === 'select'
              ? 'bg-primary-600 text-white shadow-sm font-semibold'
              : 'text-surface-300 hover:text-white hover:bg-surface-800'
          )}
        >
          {getSelectIcon()}
          <span className="hidden sm:inline">{getSelectLabel()}</span>
          {onSelectionModeChange && (
            <ChevronDown className="w-2.5 h-2.5 text-surface-400 sm:hidden" aria-hidden="true" />
          )}
        </button>

        {onSelectionModeChange && (
          <button
            type="button"
            onClick={() => setSelectMenuOpen(!selectMenuOpen)}
            aria-expanded={selectMenuOpen}
            aria-haspopup="menu"
            aria-label="Selection modes menu"
            className={cn(
              'hidden sm:inline-flex px-1.5 py-2 min-h-[44px] rounded-r-lg text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
              activePrimaryTool === 'select'
                ? 'bg-primary-700 text-white hover:bg-primary-800'
                : 'text-surface-400 hover:text-white hover:bg-surface-800'
            )}
          >
            <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', selectMenuOpen && 'rotate-180')} />
          </button>
        )}

        {/* Selection Modes Dropdown */}
        {selectMenuOpen && onSelectionModeChange && (
          <div
            role="menu"
            aria-label="Spatial Selection Modes"
            className="absolute top-full left-0 mt-2 w-44 rounded-xl border border-surface-700 bg-surface-900/95 p-1.5 shadow-2xl backdrop-blur-md z-50 text-xs"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSelectionModeChange('single');
                setActivePrimaryTool('select');
                setSelectMenuOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                selectionMode === 'single' ? 'bg-primary-600 text-white font-semibold' : 'text-surface-300 hover:bg-surface-800 hover:text-white'
              )}
            >
              <MousePointer className="w-3.5 h-3.5" />
              <span>Single Parcel</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSelectionModeChange('multi');
                setActivePrimaryTool('select');
                setSelectMenuOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                selectionMode === 'multi' ? 'bg-primary-600 text-white font-semibold' : 'text-surface-300 hover:bg-surface-800 hover:text-white'
              )}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Multi-Select (Shift)</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSelectionModeChange('lasso');
                setActivePrimaryTool('select');
                setSelectMenuOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                selectionMode === 'lasso' ? 'bg-primary-600 text-white font-semibold' : 'text-surface-300 hover:bg-surface-800 hover:text-white'
              )}
            >
              <Hexagon className="w-3.5 h-3.5" />
              <span>Lasso Polygon</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSelectionModeChange('box');
                setActivePrimaryTool('select');
                setSelectMenuOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                selectionMode === 'box' ? 'bg-primary-600 text-white font-semibold' : 'text-surface-300 hover:bg-surface-800 hover:text-white'
              )}
            >
              <Square className="w-3.5 h-3.5" />
              <span>Box Rectangle</span>
            </button>
          </div>
        )}
      </div>

      {/* Selected Count Badge & Clear */}
      {selectedCount > 0 && (
        <div className="flex items-center gap-1 pl-1 pr-1.5 bg-primary-950/80 border border-primary-500/40 rounded-lg text-primary-300 text-xs font-bold">
          <span className="px-1.5 py-0.5 rounded bg-primary-500/20 text-[11px]">{selectedCount}</span>
          {onClearSelection && (
            <button
              type="button"
              onClick={onClearSelection}
              title="Clear selection"
              aria-label="Clear selection"
              className="p-1 hover:text-white hover:bg-primary-500/30 rounded transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {/* 2. Parametric Buffer Tool */}
      <button
        type="button"
        onClick={() => handleToolClick('buffer')}
        aria-pressed={activePrimaryTool === 'buffer' || showBuffer || isBufferActive}
        title="Parametric Catchment Buffer (B)"
        aria-label="Parametric Catchment Buffer"
        className={cn(
          'flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[36px] sm:min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
          activePrimaryTool === 'buffer' || showBuffer || isBufferActive
            ? 'bg-primary-600 text-white shadow-sm font-semibold'
            : 'text-surface-300 hover:text-white hover:bg-surface-800'
        )}
      >
        <CircleDot className="w-4 h-4" />
        <span className="hidden sm:inline">Buffer</span>
      </button>

      {/* 3. Site Measurement Tool */}
      <button
        type="button"
        onClick={() => handleToolClick('measure')}
        aria-pressed={activePrimaryTool === 'measure' || isMeasuring}
        title="Measure Distance & Area (M)"
        aria-label="Measure distance and area"
        className={cn(
          'flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[36px] sm:min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
          activePrimaryTool === 'measure' || isMeasuring
            ? 'bg-primary-600 text-white shadow-sm font-semibold'
            : 'text-surface-300 hover:text-white hover:bg-surface-800'
        )}
      >
        <Ruler className="w-4 h-4" />
        <span className="hidden sm:inline">Measure</span>
      </button>

      {/* 4. Draw & Annotate Tool + Dropdown */}
      <div className="relative flex items-center">
        <button
          type="button"
          onClick={() => {
            if (activePrimaryTool === 'draw' && onDrawModeChange) {
              setDrawMenuOpen(prev => !prev);
            } else {
              handleToolClick('draw');
              setDrawMenuOpen(false);
            }
          }}
          aria-pressed={activePrimaryTool === 'draw' || isDrawingActive}
          title="Draw & Annotate Boundary (D)"
          aria-label="Draw and annotate boundary"
          className={cn(
            'flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[36px] sm:min-w-[44px] rounded-lg sm:rounded-r-none text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
            activePrimaryTool === 'draw' || isDrawingActive
              ? 'bg-primary-600 text-white shadow-sm font-semibold'
              : 'text-surface-300 hover:text-white hover:bg-surface-800'
          )}
        >
          <PenTool className="w-4 h-4" />
          <span className="hidden sm:inline">Draw</span>
          {onDrawModeChange && (
            <ChevronDown className="w-2.5 h-2.5 text-surface-400 sm:hidden" aria-hidden="true" />
          )}
        </button>

        {onDrawModeChange && (
          <button
            type="button"
            onClick={() => setDrawMenuOpen(!drawMenuOpen)}
            aria-expanded={drawMenuOpen}
            aria-haspopup="menu"
            aria-label="Drawing modes menu"
            className={cn(
              'hidden sm:inline-flex px-1.5 py-2 min-h-[44px] rounded-r-lg text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
              activePrimaryTool === 'draw' || isDrawingActive
                ? 'bg-primary-700 text-white hover:bg-primary-800'
                : 'text-surface-400 hover:text-white hover:bg-surface-800'
            )}
          >
            <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', drawMenuOpen && 'rotate-180')} />
          </button>
        )}

        {/* Draw Modes Dropdown */}
        {drawMenuOpen && onDrawModeChange && (
          <div
            role="menu"
            aria-label="Vector Drawing Modes"
            className="absolute top-full left-0 mt-2 w-44 rounded-xl border border-surface-700 bg-surface-900/95 p-1.5 shadow-2xl backdrop-blur-md z-50 text-xs"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDrawModeChange('draw_point');
                setActivePrimaryTool('draw');
                setDrawMenuOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                drawMode === 'draw_point' ? 'bg-primary-600 text-white font-semibold' : 'text-surface-300 hover:bg-surface-800 hover:text-white'
              )}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Point Marker</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDrawModeChange('draw_line_string');
                setActivePrimaryTool('draw');
                setDrawMenuOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                drawMode === 'draw_line_string' ? 'bg-primary-600 text-white font-semibold' : 'text-surface-300 hover:bg-surface-800 hover:text-white'
              )}
            >
              <Ruler className="w-3.5 h-3.5" />
              <span>Line / Distance</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDrawModeChange('draw_polygon');
                setActivePrimaryTool('draw');
                setDrawMenuOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                drawMode === 'draw_polygon' ? 'bg-primary-600 text-white font-semibold' : 'text-surface-300 hover:bg-surface-800 hover:text-white'
              )}
            >
              <Hexagon className="w-3.5 h-3.5" />
              <span>Polygon Area</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDrawModeChange('draw_rectangle');
                setActivePrimaryTool('draw');
                setDrawMenuOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                drawMode === 'draw_rectangle' ? 'bg-primary-600 text-white font-semibold' : 'text-surface-300 hover:bg-surface-800 hover:text-white'
              )}
            >
              <Square className="w-3.5 h-3.5" />
              <span>Rectangle</span>
            </button>
          </div>
        )}
      </div>

      <div className="hidden sm:block h-5 w-px bg-surface-700 mx-0.5 sm:mx-1" aria-hidden="true" />

      {/* 5. 3D Massing Toggle (hidden on mobile where 3D toggle is in the bottom-right control stack) */}
      {onToggle3d && (
        <button
          type="button"
          onClick={onToggle3d}
          aria-pressed={is3dActive}
          title="Toggle 3D Perspective & Massing"
          aria-label="Toggle 3D perspective and massing"
          className={cn(
            'hidden sm:flex items-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
            is3dActive
              ? 'bg-indigo-600 text-white shadow-sm font-semibold'
              : 'text-surface-300 hover:text-white hover:bg-surface-800'
          )}
        >
          <Boxes className="w-4 h-4" />
          <span className="hidden sm:inline">3D</span>
        </button>
      )}

      {/* 6. AI Spatial Query Builder Toggle */}
      <button
        type="button"
        onClick={handleToggleAiBuilder}
        aria-pressed={showSpatialBuilder}
        title="AI Spatial Query Assistant"
        aria-label="AI Query spatial assistant"
        className={cn(
          'flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[36px] sm:min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
          showSpatialBuilder
            ? 'bg-purple-600 text-white shadow-sm font-semibold'
            : 'text-surface-300 hover:text-white hover:bg-surface-800'
        )}
      >
        <Sparkles className="w-4 h-4" />
        <span className="hidden sm:inline">AI Query</span>
      </button>

      {/* 7. Map Legend Toggle */}
      <button
        type="button"
        onClick={handleToggleLegend}
        aria-pressed={isLegendExpanded}
        title="Toggle Map Legend & Layer Symbology"
        aria-label="Toggle map legend"
        className={cn(
          'flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[36px] sm:min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
          isLegendExpanded
            ? 'bg-surface-700 text-white shadow-sm'
            : 'text-surface-300 hover:text-white hover:bg-surface-800'
        )}
      >
        <Layers className="w-4 h-4" />
        <span className="hidden sm:inline">Legend</span>
      </button>

      {/* Clear Tool State affordance if a tool is active */}
      {activePrimaryTool !== 'none' && (
        <button
          type="button"
          onClick={() => setActivePrimaryTool('none')}
          title="Clear active tool (Escape)"
          aria-label="Clear active tool"
          className="p-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center text-surface-400 hover:text-rose-400 hover:bg-surface-800 rounded-md transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </nav>
  );
};
