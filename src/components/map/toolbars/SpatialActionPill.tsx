/**
 * ============================================================
 * FILE: src/components/map/toolbars/SpatialActionPill.tsx
 * PURPOSE:
 *   Consolidated top-center spatial action pill for CapeWise GIS canvas.
 *   Unifies inspection, spatial selection (single, multi, lasso, box),
 *   vector drawing (point, line, polygon, rectangle), parametric buffering,
 *   and distance/area measurement into an aerodynamic floating control.
 *
 * RESPONSIBILITIES:
 *   - Provide 1-click mode switching across core spatial operations
 *   - Subsume disparate floating toolbars into a single top-center command pill
 *   - Surface inline selection telemetry (selected count badge and clear button)
 *   - Provide contextual dropdown affordances for advanced selection/draw tools
 *   - Enforce 44px minimum touch targets and WCAG AA focus rings
 *
 * ARCHITECTURE ROLE:
 *   Primary floating canvas command bar mounted top-center inside MapPage.
 *   Acts as an orchestrating dispatcher to useSpatialSelection, DrawControl,
 *   and useParametricBuffer without holding persistent spatial state itself.
 *
 * KEY ELEMENTS:
 *   - SpatialActionPill (exported functional component)
 *   - SpatialActionPillProps (interface contract)
 *   - Active tool indicators with primary-500 styling
 *
 * DEPENDENCIES:
 *   - react, lucide-react (MousePointer2, Users, Hexagon, Square, Eye, Ruler, Pencil, X, ChevronDown)
 *   - @/lib/utils (cn)
 *   - @/hooks/useSpatialSelection (SelectionMode)
 *   - motion/react (AnimatePresence, motion)
 *
 * DATA FLOW:
 *   Input:
 *     selectionMode, selectedCount, drawMode, isBufferActive, isMeasuring,
 *     isHoverInspectActive via props.
 *   Output:
 *     Callbacks for tool activations, mode mutations, and selection clearing.
 *
 * CHANGE NOTES:
 *   - 2026-09-15: Initial implementation per CapeWise Spatial UI Evolution
 *     Blueprint (Decision 1, Phase 3). Consolidates SelectionToolbar, DrawToolbar,
 *     and measurement HUD triggers into a unified top-center pill.
 *
 * AI AGENT NOTES:
 *   - Strictly use design system tokens (primary-*, surface-*, state-*)
 *   - Keep touch targets >=44px for WCAG 2.5.5 / 2.5.8 compliance
 *   - All selection modes feed EPSG:4326 validated coordinates
 * ============================================================
 */

import React, { useState, useRef, useEffect } from 'react';
import { 
  MousePointer2, 
  Users, 
  Hexagon, 
  Square, 
  Eye, 
  Ruler, 
  Pencil, 
  X, 
  ChevronDown,
  Layers,
  CircleDot,
  PenTool,
  Hand
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import type { SelectionMode } from '@/hooks/useSpatialSelection';

export interface SpatialActionPillProps {
  /** Whether drag/pan mode is explicitly active */
  isPanActive?: boolean;
  /** Toggle drag/pan mode */
  onTogglePan?: () => void;
  /** Active selection mode */
  selectionMode: SelectionMode;
  /** Selection mode change handler */
  onSelectionModeChange: (mode: SelectionMode) => void;
  /** Number of currently selected parcels/features */
  selectedCount: number;
  /** Clear selection callback */
  onClearSelection: () => void;
  /** Active draw mode */
  drawMode?: string;
  /** Draw mode change handler */
  onDrawModeChange?: (mode: string) => void;
  /** Whether parametric buffer panel is open */
  isBufferActive?: boolean;
  /** Toggle parametric buffer panel */
  onToggleBuffer?: () => void;
  /** Whether distance/area measurement mode is active */
  isMeasuring?: boolean;
  /** Toggle measurement mode */
  onToggleMeasure?: () => void;
  /** Whether hover inspection mode is active */
  isHoverInspectActive?: boolean;
  /** Toggle hover inspection */
  onToggleHoverInspect?: () => void;
  className?: string;
}

export const SpatialActionPill: React.FC<SpatialActionPillProps> = ({
  isPanActive = false,
  onTogglePan,
  selectionMode,
  onSelectionModeChange,
  selectedCount,
  onClearSelection,
  drawMode = 'select',
  onDrawModeChange,
  isBufferActive = false,
  onToggleBuffer,
  isMeasuring = false,
  onToggleMeasure,
  isHoverInspectActive = false,
  onToggleHoverInspect,
  className,
}) => {
  const [selectMenuOpen, setSelectMenuOpen] = useState(false);
  const [drawMenuOpen, setDrawMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on outside click or Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectMenuOpen(false);
        setDrawMenuOpen(false);
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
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

  const getSelectIcon = () => {
    switch (selectionMode) {
      case 'multi':
        return <Users className="w-4 h-4 text-primary-500" />;
      case 'lasso':
        return <Hexagon className="w-4 h-4 text-primary-500" />;
      case 'box':
        return <Square className="w-4 h-4 text-primary-500" />;
      default:
        return <MousePointer2 className="w-4 h-4" />;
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
    <div
      ref={menuRef}
      role="toolbar"
      aria-label="Spatial Action Bar"
      className={cn(
        'relative inline-flex items-center gap-1 rounded-2xl border border-surface-200/90 bg-surface-50/95 p-1.5 shadow-elevation-2 backdrop-blur-md transition-all duration-200',
        'dark:border-surface-800/90 dark:bg-surface-900/95 dark:shadow-surface-950/60',
        className
      )}
    >
      {/* 1. Inspect Tool Toggle */}
      {onToggleHoverInspect && (
        <button
          type="button"
          onClick={onToggleHoverInspect}
          aria-pressed={isHoverInspectActive}
          title={isHoverInspectActive ? 'Disable hover inspection' : 'Enable hover inspection'}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all cursor-pointer select-none',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            isHoverInspectActive
              ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
              : 'text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white'
          )}
        >
          <Eye className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Inspect</span>
        </button>
      )}

      <div className="h-5 w-px bg-surface-200 dark:bg-surface-800 my-auto" aria-hidden="true" />

      {/* 2. Drag / Pan Mode Tool (Hand) */}
      {onTogglePan && (
        <button
          type="button"
          onClick={onTogglePan}
          aria-pressed={isPanActive}
          title={isPanActive ? 'Drag / Pan mode active (Click map to drag)' : 'Enable Drag / Pan mode (Hand Tool)'}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all cursor-pointer select-none',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            isPanActive
              ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400 font-bold shadow-xs'
              : 'text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white'
          )}
        >
          <Hand className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Drag</span>
        </button>
      )}

      {/* 3. Selection Mode Button & Menu */}
      <div className="relative">
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => onSelectionModeChange(selectionMode === 'single' ? 'multi' : 'single')}
            aria-pressed={selectionMode !== 'single'}
            className={cn(
              'inline-flex min-h-[44px] items-center gap-1.5 rounded-l-xl px-2.5 py-2 text-xs font-semibold transition-all cursor-pointer select-none',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              selectionMode !== 'single'
                ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
                : 'text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white'
            )}
            title={`Active selection: ${getSelectLabel()}`}
          >
            {getSelectIcon()}
            <span>{getSelectLabel()}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectMenuOpen(!selectMenuOpen);
              setDrawMenuOpen(false);
            }}
            aria-expanded={selectMenuOpen}
            aria-label="More selection modes"
            className={cn(
              'inline-flex min-h-[44px] min-w-[32px] items-center justify-center rounded-r-xl px-1.5 py-2 transition-all cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring border-l border-surface-200 dark:border-surface-800',
              selectMenuOpen
                ? 'bg-surface-200 text-surface-950 dark:bg-surface-800 dark:text-white'
                : 'text-surface-500 hover:bg-surface-200/60 hover:text-surface-950 dark:hover:bg-surface-800/60 dark:hover:text-white'
            )}
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Selection Dropdown */}
        <AnimatePresence>
          {selectMenuOpen && (
            <motion.div
              initial={{ opacity: 0, y: 6, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.96 }}
              transition={{ duration: 0.15 }}
              className="absolute left-0 top-full mt-2 z-50 min-w-[190px] rounded-xl border border-surface-200/80 bg-surface-50 p-1.5 shadow-elevation-3 backdrop-blur-md dark:border-surface-800 dark:bg-surface-900"
            >
              <button
                type="button"
                onClick={() => {
                  onSelectionModeChange('single');
                  setSelectMenuOpen(false);
                }}
                className={cn(
                  'flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors',
                  selectionMode === 'single'
                    ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                    : 'text-surface-700 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'
                )}
              >
                <MousePointer2 className="w-4 h-4 shrink-0" />
                <div className="flex flex-col text-left">
                  <span>Single Select</span>
                  <span className="text-[10px] text-surface-400">Click single parcel</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectionModeChange('multi');
                  setSelectMenuOpen(false);
                }}
                className={cn(
                  'flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors',
                  selectionMode === 'multi'
                    ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                    : 'text-surface-700 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'
                )}
              >
                <Users className="w-4 h-4 shrink-0" />
                <div className="flex flex-col text-left">
                  <span>Multi Select</span>
                  <span className="text-[10px] text-surface-400">Ctrl/Cmd + click to add</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectionModeChange('box');
                  setSelectMenuOpen(false);
                }}
                className={cn(
                  'flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors',
                  selectionMode === 'box'
                    ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                    : 'text-surface-700 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'
                )}
              >
                <Square className="w-4 h-4 shrink-0" />
                <div className="flex flex-col text-left">
                  <span>Box / Rectangle</span>
                  <span className="text-[10px] text-surface-400">Drag bounding box</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectionModeChange('lasso');
                  setSelectMenuOpen(false);
                }}
                className={cn(
                  'flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors',
                  selectionMode === 'lasso'
                    ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                    : 'text-surface-700 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'
                )}
              >
                <Hexagon className="w-4 h-4 shrink-0" />
                <div className="flex flex-col text-left">
                  <span>Lasso / Polygon</span>
                  <span className="text-[10px] text-surface-400">Draw freeform boundary</span>
                </div>
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Selected Count Badge & Clear */}
      <AnimatePresence>
        {selectedCount > 0 && (
          <motion.div
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            className="flex items-center gap-1 pl-1"
          >
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center rounded-full bg-primary-500 px-2 py-0.5 text-meta font-mono font-bold text-white shadow-xs"
            >
              {selectedCount}
            </span>
            <button
              type="button"
              onClick={onClearSelection}
              aria-label="Clear spatial selection"
              title="Clear selection"
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full text-surface-400 hover:bg-surface-200 hover:text-surface-800 dark:hover:bg-surface-800 dark:hover:text-surface-200 cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="h-5 w-px bg-surface-200 dark:bg-surface-800 my-auto" aria-hidden="true" />

      {/* 3. Drawing Tools Button & Menu */}
      {onDrawModeChange && (
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setDrawMenuOpen(!drawMenuOpen);
              setSelectMenuOpen(false);
            }}
            aria-expanded={drawMenuOpen}
            aria-pressed={isDrawingActive}
            className={cn(
              'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all cursor-pointer select-none',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              isDrawingActive
                ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
                : 'text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white'
            )}
            title="Drawing tools"
          >
            <Pencil className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Draw</span>
            <ChevronDown className="w-3.5 h-3.5 opacity-70" />
          </button>

          {/* Draw Dropdown */}
          <AnimatePresence>
            {drawMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.96 }}
                transition={{ duration: 0.15 }}
                className="absolute left-0 top-full mt-2 z-50 min-w-[180px] rounded-xl border border-surface-200/80 bg-surface-50 p-1.5 shadow-elevation-3 backdrop-blur-md dark:border-surface-800 dark:bg-surface-900"
              >
                <button
                  type="button"
                  onClick={() => {
                    onDrawModeChange('point');
                    setDrawMenuOpen(false);
                  }}
                  className={cn(
                    'flex w-full min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors',
                    drawMode === 'point'
                      ? 'bg-primary-500/15 text-primary-600 font-semibold'
                      : 'text-surface-700 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'
                  )}
                >
                  <CircleDot className="w-4 h-4 shrink-0 text-primary-500" />
                  <span>Point Marker</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDrawModeChange('line');
                    setDrawMenuOpen(false);
                  }}
                  className={cn(
                    'flex w-full min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors',
                    drawMode === 'line'
                      ? 'bg-primary-500/15 text-primary-600 font-semibold'
                      : 'text-surface-700 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'
                  )}
                >
                  <PenTool className="w-4 h-4 shrink-0 text-primary-500" />
                  <span>Line / Pathway</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDrawModeChange('polygon');
                    setDrawMenuOpen(false);
                  }}
                  className={cn(
                    'flex w-full min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors',
                    drawMode === 'polygon'
                      ? 'bg-primary-500/15 text-primary-600 font-semibold'
                      : 'text-surface-700 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'
                  )}
                >
                  <Hexagon className="w-4 h-4 shrink-0 text-primary-500" />
                  <span>Polygon Parcel</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDrawModeChange('square');
                    setDrawMenuOpen(false);
                  }}
                  className={cn(
                    'flex w-full min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors',
                    drawMode === 'square' || drawMode === 'rectangle'
                      ? 'bg-primary-500/15 text-primary-600 font-semibold'
                      : 'text-surface-700 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'
                  )}
                >
                  <Square className="w-4 h-4 shrink-0 text-primary-500" />
                  <span>Rectangle</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* 4. Parametric Buffer Tool */}
      {onToggleBuffer && (
        <button
          type="button"
          onClick={onToggleBuffer}
          aria-pressed={isBufferActive}
          title={isBufferActive ? 'Close parametric buffer panel' : 'Open parametric buffer panel'}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all cursor-pointer select-none',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            isBufferActive
              ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
              : 'text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white'
          )}
        >
          <Layers className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Buffer</span>
        </button>
      )}

      {/* 5. Measurement Mode */}
      {onToggleMeasure && (
        <button
          type="button"
          onClick={onToggleMeasure}
          aria-pressed={isMeasuring}
          title={isMeasuring ? 'Disable measurement mode' : 'Enable distance/area measurement'}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all cursor-pointer select-none',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            isMeasuring
              ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
              : 'text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white'
          )}
        >
          <Ruler className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Measure</span>
        </button>
      )}
    </div>
  );
};
