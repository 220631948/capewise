/**
 * ============================================================
 * FILE: src/components/map/DockedHUDToolbar.tsx
 * PURPOSE:
 *   Canonical docked HUD toolbar for the CapeWise GIS workstation.
 *   Consolidates fragmented floating toolbars (Select, Buffer, Measure,
 *   Draw, 3D, and Legend) into a docked bar governed by the canonical overlay
 *   state machine (INV-01, INV-02). Portalled mode menus escape its scroll container.
 *
 * RESPONSIBILITIES:
 *   - Connect to useOverlayRegistry to synchronize active primary tool.
 *   - Enforce single active tool invariant: select XOR draw XOR measure XOR buffer.
 *   - Yield competing tool panels and search surfaces deterministically.
 *   - Provide 44px touch targets, keyboard navigation, and WCAG AA contrast.
 *   - Provide one mode-menu trigger per tool across viewport sizes for selection
 *     (single, multi, lasso, box) and drawing (point, line, polygon, rectangle).
 *   - Display inline selected parcel count badge and clear action.
 *
 * ARCHITECTURE ROLE:
 *   Top-center docked control surface on /app/map, replacing overlapping
 *   independent toolbars.
 *
 * KEY ELEMENTS:
 *   - DockedHUDToolbar (main exported component)
 *
 * DEPENDENCIES:
 *   - useOverlayRegistry for tool and panel state; parent-supplied mode callbacks.
 *   - ui/DropdownMenu for portalling, collision handling, keyboard focus and dismissal.
 *   - lucide-react icons and cn for token-based presentation.
 *
 * DATA FLOW:
 *   Input: Current tool/mode state, selection count and parent action callbacks.
 *   Output: Mode changes followed by primary-tool activation, or existing panel toggles.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 8): verified L14 - every inner control is rounded-lg
 *     (8px) inside a rounded-xl (12px) nav with p-0.5/p-1, so inner radius <=
 *     12 - 4 = 8 and no change was required. Removed the outer transition-all,
 *     which animated nothing on that element (L17).
 *   - Select/Draw split controls are single menu triggers; choosing a mode activates it.
 *     Missing mode callbacks retain direct tool activation instead of an empty menu.
 *   - Radix owns outside dismissal, Escape and focus restoration for portalled menus;
 *     content scrolls within its available height without toolbar overflow clipping.
 *   - Surface tokens flip with the theme; inactive controls retain readable hover states.
 *   - Accessible names retain the visible AI Query and changing Select mode labels.
 *   - 2026-12-24: Scoped useOverlayRegistry subscriptions to atomic selectors
 *     so unrelated overlay state changes do not re-render the toolbar.
 *
 * AI AGENT NOTES:
 *   - Preserve parent callback order and Buffer/Measure/AI/Legend/3D state semantics.
 *   - Do not add document outside-click listeners: menu content lives outside the nav.
 *   - Keep 44px targets and use the shared menu's positioning rather than manual offsets.
 * ============================================================
 */

import React, { useState, useCallback } from 'react';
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
  ChevronDown,
  X,
} from 'lucide-react';
import { useOverlayRegistry, type PrimaryToolId } from '@/store/overlayRegistryStore';
import type { SelectionMode } from '@/hooks/useSpatialSelection';
import { cn } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/DropdownMenu';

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
  const activePrimaryTool = useOverlayRegistry((s) => s.activePrimaryTool);
  const setActivePrimaryTool = useOverlayRegistry((s) => s.setActivePrimaryTool);
  const showBuffer = useOverlayRegistry((s) => s.showBuffer);
  const setShowBuffer = useOverlayRegistry((s) => s.setShowBuffer);
  const setBufferPanelOpen = useOverlayRegistry((s) => s.setBufferPanelOpen);
  const isLegendExpanded = useOverlayRegistry((s) => s.isLegendExpanded);
  const setLegendExpanded = useOverlayRegistry((s) => s.setLegendExpanded);
  const showSpatialBuilder = useOverlayRegistry((s) => s.showSpatialBuilder);
  const setSpatialBuilderOpen = useOverlayRegistry((s) => s.setSpatialBuilderOpen);

  const [selectMenuOpen, setSelectMenuOpen] = useState(false);
  const [drawMenuOpen, setDrawMenuOpen] = useState(false);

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
    [
      activePrimaryTool,
      setActivePrimaryTool,
      setBufferPanelOpen,
      setShowBuffer,
      onToggleBuffer,
      onToggleMeasure,
    ]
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
        return <Users className="w-4 h-4" />;
      case 'lasso':
        return <Hexagon className="w-4 h-4" />;
      case 'box':
        return <Square className="w-4 h-4" />;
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

  const selectButton = (
    <button
      type="button"
      onClick={onSelectionModeChange ? undefined : () => handleToolClick('select')}
      aria-pressed={activePrimaryTool === 'select'}
      title="Select & Inspect Parcels (S)"
      aria-label={`Select and inspect parcels (${getSelectLabel()})`}
      className={cn(
        'flex shrink-0 items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
        activePrimaryTool === 'select'
          ? 'bg-primary-600 text-white shadow-sm font-semibold'
          : 'text-surface-700 hover:text-surface-900 hover:bg-surface-100'
      )}
    >
      {getSelectIcon()}
      <span className="hidden sm:inline">{getSelectLabel()}</span>
      {onSelectionModeChange && (
        <ChevronDown
          className={cn('w-3 h-3 transition-transform', selectMenuOpen && 'rotate-180')}
          aria-hidden="true"
        />
      )}
    </button>
  );

  const drawButton = (
    <button
      type="button"
      onClick={onDrawModeChange ? undefined : () => handleToolClick('draw')}
      aria-pressed={activePrimaryTool === 'draw' || isDrawingActive}
      title="Draw & Annotate Boundary (D)"
      aria-label="Draw and annotate boundary"
      className={cn(
        'flex shrink-0 items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
        activePrimaryTool === 'draw' || isDrawingActive
          ? 'bg-primary-600 text-white shadow-sm font-semibold'
          : 'text-surface-700 hover:text-surface-900 hover:bg-surface-100'
      )}
    >
      <PenTool className="w-4 h-4" />
      <span className="hidden sm:inline">Draw</span>
      {onDrawModeChange && (
        <ChevronDown
          className={cn('w-3 h-3 transition-transform', drawMenuOpen && 'rotate-180')}
          aria-hidden="true"
        />
      )}
    </button>
  );

  return (
    <nav
      aria-label="GIS Workstation Primary Tools"
      className={cn(
        'flex items-center gap-0.5 sm:gap-1 p-0.5 sm:p-1 bg-surface-50/95 backdrop-blur-md border border-surface-200 rounded-xl shadow-xl text-surface-900 select-none max-w-[calc(100vw-1rem)] overflow-x-auto no-scrollbar',
        className
      )}
    >
      {/* 1. Select Tool Mode Menu */}
      <DropdownMenu open={selectMenuOpen} onOpenChange={setSelectMenuOpen}>
        {onSelectionModeChange ? (
          <DropdownMenuTrigger asChild>{selectButton}</DropdownMenuTrigger>
        ) : (
          selectButton
        )}
        {onSelectionModeChange && (
          <DropdownMenuContent
            align="start"
            aria-label="Spatial Selection Modes"
            className="w-48 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-xl bg-surface-50 p-1.5 text-surface-900"
          >
            <DropdownMenuItem
              onSelect={() => {
                onSelectionModeChange('single');
                setActivePrimaryTool('select');
              }}
              className={cn(
                'gap-2.5 rounded-lg px-2.5 py-2 text-xs',
                selectionMode === 'single'
                  ? 'bg-primary-600 text-white font-semibold focus:bg-primary-700 focus:text-white'
                  : 'text-surface-900'
              )}
            >
              <MousePointer className="w-3.5 h-3.5" />
              <span>Single Parcel</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onSelectionModeChange('multi');
                setActivePrimaryTool('select');
              }}
              className={cn(
                'gap-2.5 rounded-lg px-2.5 py-2 text-xs',
                selectionMode === 'multi'
                  ? 'bg-primary-600 text-white font-semibold focus:bg-primary-700 focus:text-white'
                  : 'text-surface-900'
              )}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Multi-Select (Shift)</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onSelectionModeChange('lasso');
                setActivePrimaryTool('select');
              }}
              className={cn(
                'gap-2.5 rounded-lg px-2.5 py-2 text-xs',
                selectionMode === 'lasso'
                  ? 'bg-primary-600 text-white font-semibold focus:bg-primary-700 focus:text-white'
                  : 'text-surface-900'
              )}
            >
              <Hexagon className="w-3.5 h-3.5" />
              <span>Lasso Polygon</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onSelectionModeChange('box');
                setActivePrimaryTool('select');
              }}
              className={cn(
                'gap-2.5 rounded-lg px-2.5 py-2 text-xs',
                selectionMode === 'box'
                  ? 'bg-primary-600 text-white font-semibold focus:bg-primary-700 focus:text-white'
                  : 'text-surface-900'
              )}
            >
              <Square className="w-3.5 h-3.5" />
              <span>Box Rectangle</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        )}
      </DropdownMenu>

      {/* Selected Count Badge & Clear */}
      {selectedCount > 0 && (
        <div className="flex shrink-0 items-center gap-1 pl-1 pr-1.5 bg-primary-950/80 border border-primary-500/40 rounded-lg text-primary-300 text-xs font-bold">
          <span className="px-1.5 py-0.5 rounded bg-primary-500/20 text-[11px]">
            {selectedCount}
          </span>
          {onClearSelection && (
            <button
              type="button"
              onClick={onClearSelection}
              title="Clear selection"
              aria-label="Clear selection"
              className="flex items-center justify-center min-h-[44px] min-w-[44px] p-1 hover:text-white hover:bg-primary-500/30 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
          'flex shrink-0 items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
          activePrimaryTool === 'buffer' || showBuffer || isBufferActive
            ? 'bg-primary-600 text-white shadow-sm font-semibold'
            : 'text-surface-700 hover:text-surface-900 hover:bg-surface-100'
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
          'flex shrink-0 items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
          activePrimaryTool === 'measure' || isMeasuring
            ? 'bg-primary-600 text-white shadow-sm font-semibold'
            : 'text-surface-700 hover:text-surface-900 hover:bg-surface-100'
        )}
      >
        <Ruler className="w-4 h-4" />
        <span className="hidden sm:inline">Measure</span>
      </button>

      {/* 4. Draw & Annotate Mode Menu */}
      <DropdownMenu open={drawMenuOpen} onOpenChange={setDrawMenuOpen}>
        {onDrawModeChange ? (
          <DropdownMenuTrigger asChild>{drawButton}</DropdownMenuTrigger>
        ) : (
          drawButton
        )}
        {onDrawModeChange && (
          <DropdownMenuContent
            align="start"
            aria-label="Vector Drawing Modes"
            className="w-48 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-xl bg-surface-50 p-1.5 text-surface-900"
          >
            <DropdownMenuItem
              onSelect={() => {
                onDrawModeChange('draw_point');
                setActivePrimaryTool('draw');
              }}
              className={cn(
                'gap-2.5 rounded-lg px-2.5 py-2 text-xs',
                drawMode === 'draw_point'
                  ? 'bg-primary-600 text-white font-semibold focus:bg-primary-700 focus:text-white'
                  : 'text-surface-900'
              )}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Point Marker</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onDrawModeChange('draw_line_string');
                setActivePrimaryTool('draw');
              }}
              className={cn(
                'gap-2.5 rounded-lg px-2.5 py-2 text-xs',
                drawMode === 'draw_line_string'
                  ? 'bg-primary-600 text-white font-semibold focus:bg-primary-700 focus:text-white'
                  : 'text-surface-900'
              )}
            >
              <Ruler className="w-3.5 h-3.5" />
              <span>Line / Distance</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onDrawModeChange('draw_polygon');
                setActivePrimaryTool('draw');
              }}
              className={cn(
                'gap-2.5 rounded-lg px-2.5 py-2 text-xs',
                drawMode === 'draw_polygon'
                  ? 'bg-primary-600 text-white font-semibold focus:bg-primary-700 focus:text-white'
                  : 'text-surface-900'
              )}
            >
              <Hexagon className="w-3.5 h-3.5" />
              <span>Polygon Area</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onDrawModeChange('draw_rectangle');
                setActivePrimaryTool('draw');
              }}
              className={cn(
                'gap-2.5 rounded-lg px-2.5 py-2 text-xs',
                drawMode === 'draw_rectangle'
                  ? 'bg-primary-600 text-white font-semibold focus:bg-primary-700 focus:text-white'
                  : 'text-surface-900'
              )}
            >
              <Square className="w-3.5 h-3.5" />
              <span>Rectangle</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        )}
      </DropdownMenu>

      <div className="hidden sm:block h-5 w-px bg-surface-200 mx-0.5 sm:mx-1" aria-hidden="true" />

      {/* 5. 3D Massing Toggle (hidden on mobile where 3D toggle is in the bottom-right control stack) */}
      {onToggle3d && (
        <button
          type="button"
          onClick={onToggle3d}
          aria-pressed={is3dActive}
          title="Toggle 3D Perspective & Massing"
          aria-label="Toggle 3D perspective and massing"
          className={cn(
            'hidden sm:flex shrink-0 items-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            is3dActive
              ? 'bg-primary-600 text-white shadow-sm font-semibold'
              : 'text-surface-700 hover:text-surface-900 hover:bg-surface-100'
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
          'flex shrink-0 items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
          showSpatialBuilder
            ? 'bg-primary-600 text-surface-50 shadow-sm font-semibold'
            : 'text-surface-700 hover:text-surface-900 hover:bg-surface-100'
        )}
      >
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
          'flex shrink-0 items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
          isLegendExpanded
            ? 'bg-surface-200 text-surface-900 shadow-sm'
            : 'text-surface-700 hover:text-surface-900 hover:bg-surface-100'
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
          className="p-1.5 min-w-[44px] min-h-[44px] flex shrink-0 items-center justify-center text-surface-700 hover:text-state-error hover:bg-surface-100 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </nav>
  );
};
