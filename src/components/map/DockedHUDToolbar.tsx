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
 *   - Adapt to available map width when RightDetailDrawer or LayerPanel is open.
 *
 * ARCHITECTURE ROLE:
 *   Top-center docked control surface on /app/map, replacing overlapping
 *   independent toolbars.
 *
 * KEY ELEMENTS:
 *   - DockedHUDToolbar (main exported component)
 * ============================================================
 */

import React, { useCallback } from 'react';
import {
  MousePointer,
  CircleDot,
  Ruler,
  PenTool,
  Boxes,
  Layers,
  Sparkles,
  X,
} from 'lucide-react';
import { useOverlayRegistry, type PrimaryToolId } from '@/store/overlayRegistryStore';
import { cn } from '@/lib/utils';

export interface DockedHUDToolbarProps {
  className?: string;
  is3dActive?: boolean;
  onToggle3d?: () => void;
}

export const DockedHUDToolbar: React.FC<DockedHUDToolbarProps> = ({
  className,
  is3dActive = false,
  onToggle3d,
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

  const handleToolClick = useCallback(
    (tool: PrimaryToolId) => {
      if (activePrimaryTool === tool) {
        // Deactivate tool
        setActivePrimaryTool('none');
        if (tool === 'buffer') {
          setShowBuffer(false);
          setBufferPanelOpen(false);
        }
      } else {
        // Activate new tool; registry automatically yields competing tools
        setActivePrimaryTool(tool);
        if (tool === 'buffer') {
          setShowBuffer(true);
          setBufferPanelOpen(true);
        }
      }
    },
    [activePrimaryTool, setActivePrimaryTool, setBufferPanelOpen, setShowBuffer]
  );

  const handleToggleLegend = useCallback(() => {
    setLegendExpanded((prev) => !prev);
  }, [setLegendExpanded]);

  const handleToggleAiBuilder = useCallback(() => {
    setSpatialBuilderOpen(!showSpatialBuilder);
  }, [setSpatialBuilderOpen, showSpatialBuilder]);

  return (
    <nav
      aria-label="GIS Workstation Primary Tools"
      className={cn(
        'flex items-center gap-1 p-1 bg-surface-900/90 dark:bg-surface-950/95 backdrop-blur-md border border-surface-700/80 rounded-xl shadow-xl text-surface-200 select-none transition-all',
        className
      )}
    >
      {/* Select Tool */}
      <button
        type="button"
        onClick={() => handleToolClick('select')}
        aria-pressed={activePrimaryTool === 'select'}
        title="Select & Inspect Parcels (S)"
        aria-label="Select and inspect parcels"
        className={cn(
          'flex items-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
          activePrimaryTool === 'select'
            ? 'bg-primary-600 text-white shadow-sm font-semibold'
            : 'text-surface-300 hover:text-white hover:bg-surface-800'
        )}
      >
        <MousePointer className="w-4 h-4" />
        <span className="hidden sm:inline">Select</span>
      </button>

      {/* Parametric Buffer Tool */}
      <button
        type="button"
        onClick={() => handleToolClick('buffer')}
        aria-pressed={activePrimaryTool === 'buffer' || showBuffer}
        title="Parametric Catchment Buffer (B)"
        aria-label="Parametric Catchment Buffer"
        className={cn(
          'flex items-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
          activePrimaryTool === 'buffer' || showBuffer
            ? 'bg-primary-600 text-white shadow-sm font-semibold'
            : 'text-surface-300 hover:text-white hover:bg-surface-800'
        )}
      >
        <CircleDot className="w-4 h-4" />
        <span className="hidden sm:inline">Buffer</span>
      </button>

      {/* Site Measurement Tool */}
      <button
        type="button"
        onClick={() => handleToolClick('measure')}
        aria-pressed={activePrimaryTool === 'measure'}
        title="Measure Distance & Area (M)"
        aria-label="Measure distance and area"
        className={cn(
          'flex items-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
          activePrimaryTool === 'measure'
            ? 'bg-primary-600 text-white shadow-sm font-semibold'
            : 'text-surface-300 hover:text-white hover:bg-surface-800'
        )}
      >
        <Ruler className="w-4 h-4" />
        <span className="hidden sm:inline">Measure</span>
      </button>

      {/* Draw & Annotate Tool */}
      <button
        type="button"
        onClick={() => handleToolClick('draw')}
        aria-pressed={activePrimaryTool === 'draw'}
        title="Draw & Annotate Boundary (D)"
        aria-label="Draw and annotate boundary"
        className={cn(
          'flex items-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
          activePrimaryTool === 'draw'
            ? 'bg-primary-600 text-white shadow-sm font-semibold'
            : 'text-surface-300 hover:text-white hover:bg-surface-800'
        )}
      >
        <PenTool className="w-4 h-4" />
        <span className="hidden sm:inline">Draw</span>
      </button>

      <div className="h-5 w-px bg-surface-700 mx-1" aria-hidden="true" />

      {/* 3D Massing Toggle */}
      {onToggle3d && (
        <button
          type="button"
          onClick={onToggle3d}
          aria-pressed={is3dActive}
          title="Toggle 3D Perspective & Massing"
          aria-label="Toggle 3D perspective and massing"
          className={cn(
            'flex items-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
            is3dActive
              ? 'bg-indigo-600 text-white shadow-sm font-semibold'
              : 'text-surface-300 hover:text-white hover:bg-surface-800'
          )}
        >
          <Boxes className="w-4 h-4" />
          <span className="hidden sm:inline">3D</span>
        </button>
      )}

      {/* AI Spatial Query Builder Toggle */}
      <button
        type="button"
        onClick={handleToggleAiBuilder}
        aria-pressed={showSpatialBuilder}
        title="AI Spatial Query Assistant"
        aria-label="AI Spatial Query Assistant"
        className={cn(
          'flex items-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
          showSpatialBuilder
            ? 'bg-purple-600 text-white shadow-sm font-semibold'
            : 'text-surface-300 hover:text-white hover:bg-surface-800'
        )}
      >
        <Sparkles className="w-4 h-4" />
        <span className="hidden sm:inline">AI Query</span>
      </button>

      {/* Map Legend Toggle */}
      <button
        type="button"
        onClick={handleToggleLegend}
        aria-pressed={isLegendExpanded}
        title="Toggle Map Legend & Layer Symbology"
        aria-label="Toggle map legend"
        className={cn(
          'flex items-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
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
