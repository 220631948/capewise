/**
 * ============================================================
 * FILE: src/components/map/toolbars/SpatialActionPill.tsx
 * PURPOSE:
 *   Consolidated top-center spatial action pill for CapeWise GIS canvas.
 *   Unifies spatial selection (single, multi, lasso, box),
 *   vector drawing (point, line, polygon, rectangle), parametric buffering,
 *   and distance/area measurement into an aerodynamic floating control.
 *   Slice 1 toolbar hierarchy: Pill owns select/draw/buffer/measure.
 *   Hover inspect is always-on (no toggle); time-series lives in status zone.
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
 *   - react, lucide-react (MousePointer2, Users, Hexagon, Square, Pencil, X, ChevronDown)
 *   - @/lib/utils (cn)
 *   - @/hooks/useSpatialSelection (SelectionMode)
 *   - motion/react (AnimatePresence, motion)
 *
 * DATA FLOW:
 *   Input:
 *     selectionMode, selectedCount, drawMode, isBufferActive, isMeasuring via props.
 *   Output:
 *     Callbacks for tool activations, mode mutations, and selection clearing.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 8): inner control radius corrected to rounded-md (6px)
 *     = outer rounded-xl (12px) - p-1.5 (6px) gutters; the split select button keeps
 *     its pill silhouette via rounded-l-md / rounded-r-md (L15). All six
 *     transition-all sites replaced with transition-colors (L17).
 *   - 2026-11-13 (Phase 4): selection dropdown gains Circle/Radius (routes to the
 *     parametric buffer) and "Select by attribute / location" (query workbench).
 *   - 2026-11-07: Workstream 2 refactor: Refined Spatial Studio aesthetic (adaptive glassmorphism, surface tokens, 44px touch targets on all buttons including chevron and clear button), replaced text-white with surface tokens, and tabular-nums selected count.
 *   - 2026-09-15: Initial implementation per CapeWise Spatial UI Evolution
 *     Blueprint (Decision 1, Phase 3). Consolidates SelectionToolbar, DrawToolbar,
 *     and measurement HUD triggers into a unified top-center pill.
 *   - 2026-10-04 (Slice 1 toolbar hierarchy): Removed hover-inspect toggle
 *     (hover now always-on, state stays local to MapPage); Pill retains
 *     select/draw/buffer/measure exclusively.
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
  Ruler,
  Pencil,
  X,
  ChevronDown,
  Layers,
  CircleDot,
  PenTool,
  Filter,
  Table2,
  Share2,
  Undo2,
  Redo2,
  Copy,
  Route
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import type { SelectionMode } from '@/hooks/useSpatialSelection';

export interface SpatialActionPillProps {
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
  /** Whether a drawing edit can be undone */
  canUndo?: boolean;
  /** Whether a drawing edit can be redone */
  canRedo?: boolean;
  /** Whether a selected drawing can be duplicated */
  canDuplicate?: boolean;
  /** Undo last drawing edit */
  onUndo?: () => void;
  /** Redo last undone drawing edit */
  onRedo?: () => void;
  /** Duplicate currently selected drawing */
  onDuplicate?: () => void;
  /** Whether parametric buffer panel is open */
  isBufferActive?: boolean;
  /** Toggle parametric buffer panel */
  onToggleBuffer?: () => void;
  /** Whether linear corridor wayleave screener is open */
  isCorridorActive?: boolean;
  /** Toggle linear corridor wayleave screener */
  onToggleCorridor?: () => void;
  /** Whether distance/area measurement mode is active */
  isMeasuring?: boolean;
  /** Toggle measurement mode */
  onToggleMeasure?: () => void;
  /** Open select-by-attribute / select-by-location workbench */
  onOpenQueryBuilder?: () => void;
  /** Start the circle (radius) selection flow via the parametric buffer */
  onSelectByCircle?: () => void;
  /** Toggle the generic feature attribute table */
  onOpenAttributeTable?: () => void;
  /** Whether the attribute table is currently open */
  isAttributeTableOpen?: boolean;
  /** Copy a shareable map link for the current viewport and active layers */
  onShareLinkClick?: () => void;
  className?: string;
}

export const SpatialActionPill: React.FC<SpatialActionPillProps> = ({
  selectionMode,
  onSelectionModeChange,
  selectedCount,
  onClearSelection,
  drawMode = 'select',
  onDrawModeChange,
  canUndo = false,
  canRedo = false,
  canDuplicate = false,
  onUndo,
  onRedo,
  onDuplicate,
  isBufferActive = false,
  onToggleBuffer,
  isCorridorActive = false,
  onToggleCorridor,
  isMeasuring = false,
  onToggleMeasure,
  onOpenQueryBuilder,
  onSelectByCircle,
  onOpenAttributeTable,
  isAttributeTableOpen = false,
  onShareLinkClick,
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
        'relative inline-flex items-center gap-1 rounded-xl border border-border-default/70 bg-elevated/85 p-1.5 shadow-xl backdrop-blur-md transition-colors duration-200',
        className
      )}
    >
      {/* 1. Selection Mode Button & Menu */}
      <div className="relative">
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => onSelectionModeChange(selectionMode === 'single' ? 'multi' : 'single')}
            aria-pressed={selectionMode !== 'single'}
            className={cn(
              'inline-flex min-h-[44px] items-center gap-1.5 rounded-l-md px-3 py-2 text-xs font-semibold transition-colors cursor-pointer select-none',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              selectionMode !== 'single'
                ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
                : 'text-fg-secondary hover:bg-muted hover:text-fg-primary'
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
              'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-r-md px-2 py-2 transition-colors cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring border-l border-border-default/70',
              selectMenuOpen
                ? 'bg-muted text-fg-primary'
                : 'text-surface-500 hover:bg-muted hover:text-fg-primary'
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
              className="absolute left-0 top-full mt-2 z-[var(--z-dock,40)] min-w-[190px] rounded-xl border border-border-default/70 bg-elevated/95 p-1.5 shadow-xl backdrop-blur-md"
            >
              <button
                type="button"
                onClick={() => {
                  onSelectionModeChange('single');
                  setSelectMenuOpen(false);
                }}
                className={cn(
                  'flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  selectionMode === 'single'
                    ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                    : 'text-fg-secondary hover:bg-muted'
                )}
              >
                <MousePointer2 className="w-4 h-4 shrink-0" />
                <div className="flex flex-col text-left">
                  <span>Single Select</span>
                  <span className="text-[10px] text-surface-500 font-medium">Click single parcel</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectionModeChange('multi');
                  setSelectMenuOpen(false);
                }}
                className={cn(
                  'flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  selectionMode === 'multi'
                    ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                    : 'text-fg-secondary hover:bg-muted'
                )}
              >
                <Users className="w-4 h-4 shrink-0" />
                <div className="flex flex-col text-left">
                  <span>Multi Select</span>
                  <span className="text-[10px] text-surface-500 font-medium">Ctrl/Cmd + click to add</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectionModeChange('box');
                  setSelectMenuOpen(false);
                }}
                className={cn(
                  'flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  selectionMode === 'box'
                    ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                    : 'text-fg-secondary hover:bg-muted'
                )}
              >
                <Square className="w-4 h-4 shrink-0" />
                <div className="flex flex-col text-left">
                  <span>Box / Rectangle</span>
                  <span className="text-[10px] text-surface-500 font-medium">Drag bounding box</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectionModeChange('lasso');
                  setSelectMenuOpen(false);
                }}
                className={cn(
                  'flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  selectionMode === 'lasso'
                    ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                    : 'text-fg-secondary hover:bg-muted'
                )}
              >
                <Hexagon className="w-4 h-4 shrink-0" />
                <div className="flex flex-col text-left">
                  <span>Lasso / Polygon</span>
                  <span className="text-[10px] text-surface-500 font-medium">Draw freeform boundary</span>
                </div>
              </button>
              {onSelectByCircle && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectByCircle();
                    setSelectMenuOpen(false);
                  }}
                  className="flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors text-fg-secondary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <CircleDot className="w-4 h-4 shrink-0" />
                  <div className="flex flex-col text-left">
                    <span>Circle / Radius</span>
                    <span className="text-[10px] text-surface-500 font-medium">Centre + radius buffer</span>
                  </div>
                </button>
              )}
              {onOpenQueryBuilder && (
                <>
                  <div className="my-1 h-px bg-muted" role="separator" />
                  <button
                    type="button"
                    onClick={() => {
                      onOpenQueryBuilder();
                      setSelectMenuOpen(false);
                    }}
                    className="flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors text-fg-secondary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Filter className="w-4 h-4 shrink-0" />
                    <div className="flex flex-col text-left">
                      <span>Select by attribute / location</span>
                      <span className="text-[10px] text-surface-500 font-medium">Query builder</span>
                    </div>
                  </button>
                </>
              )}
              {onOpenAttributeTable && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenAttributeTable();
                    setSelectMenuOpen(false);
                  }}
                  aria-pressed={isAttributeTableOpen}
                  className={cn(
                    'flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    isAttributeTableOpen
                      ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                      : 'text-fg-secondary hover:bg-muted'
                  )}
                >
                  <Table2 className="w-4 h-4 shrink-0" />
                  <div className="flex flex-col text-left">
                    <span>Attribute table</span>
                    <span className="text-[10px] text-surface-500 font-medium">Browse and select features</span>
                  </div>
                </button>
              )}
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
              className="text-xs font-mono tabular-nums font-semibold text-primary-600 dark:text-primary-400"
            >
              {selectedCount}
            </span>
            <button
              type="button"
              onClick={onClearSelection}
              aria-label="Clear spatial selection"
              title="Clear selection"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="h-5 w-px bg-muted/70 my-auto" aria-hidden="true" />

      {/* 2. Drawing Tools Button & Menu */}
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
              'inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors cursor-pointer select-none',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              isDrawingActive
                ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
                : 'text-fg-secondary hover:bg-muted hover:text-fg-primary'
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
                className="absolute left-0 top-full mt-2 z-[var(--z-dock,40)] min-w-[240px] rounded-xl border border-border-default/70 bg-elevated/95 p-1.5 shadow-xl backdrop-blur-md"
              >
                <button
                  type="button"
                  onClick={() => {
                    onDrawModeChange('point');
                    setDrawMenuOpen(false);
                  }}
                  className={cn(
                    'flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    drawMode === 'point'
                      ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                      : 'text-fg-secondary hover:bg-muted'
                  )}
                >
                  <span className="flex items-center gap-2">
                    <CircleDot className="w-4 h-4 shrink-0 text-primary-500" />
                    <span>Point Marker</span>
                  </span>
                  <kbd className="font-mono text-[10px] text-fg-muted">Alt+Shift+P</kbd>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDrawModeChange('line');
                    setDrawMenuOpen(false);
                  }}
                  className={cn(
                    'flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    drawMode === 'line'
                      ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                      : 'text-fg-secondary hover:bg-muted'
                  )}
                >
                  <span className="flex items-center gap-2">
                    <PenTool className="w-4 h-4 shrink-0 text-primary-500" />
                    <span>Line / Pathway</span>
                  </span>
                  <kbd className="font-mono text-[10px] text-fg-muted">Alt+Shift+L</kbd>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDrawModeChange('polygon');
                    setDrawMenuOpen(false);
                  }}
                  className={cn(
                    'flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    drawMode === 'polygon'
                      ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                      : 'text-fg-secondary hover:bg-muted'
                  )}
                >
                  <span className="flex items-center gap-2">
                    <Hexagon className="w-4 h-4 shrink-0 text-primary-500" />
                    <span>Polygon Parcel</span>
                  </span>
                  <kbd className="font-mono text-[10px] text-fg-muted">Alt+Shift+G</kbd>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDrawModeChange('square');
                    setDrawMenuOpen(false);
                  }}
                  className={cn(
                    'flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    drawMode === 'square' || drawMode === 'rectangle'
                      ? 'bg-primary-500/15 text-primary-600 font-semibold dark:text-primary-400'
                      : 'text-fg-secondary hover:bg-muted'
                  )}
                >
                  <span className="flex items-center gap-2">
                    <Square className="w-4 h-4 shrink-0 text-primary-500" />
                    <span>Rectangle</span>
                  </span>
                  <kbd className="font-mono text-[10px] text-fg-muted">Alt+Shift+R</kbd>
                </button>
                {(onUndo || onRedo || onDuplicate) && (
                  <>
                    <div className="my-1 h-px bg-muted" role="separator" />
                    {onUndo && (
                      <button
                        type="button"
                        disabled={!canUndo}
                        onClick={() => {
                          onUndo();
                          setDrawMenuOpen(false);
                        }}
                        className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors text-fg-secondary hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span className="flex items-center gap-2">
                          <Undo2 className="w-4 h-4 shrink-0" />
                          <span>Undo</span>
                        </span>
                        <kbd className="font-mono text-[10px] text-fg-muted">Ctrl/Cmd+Z</kbd>
                      </button>
                    )}
                    {onRedo && (
                      <button
                        type="button"
                        disabled={!canRedo}
                        onClick={() => {
                          onRedo();
                          setDrawMenuOpen(false);
                        }}
                        className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors text-fg-secondary hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span className="flex items-center gap-2">
                          <Redo2 className="w-4 h-4 shrink-0" />
                          <span>Redo</span>
                        </span>
                        <kbd className="font-mono text-[10px] text-fg-muted">Ctrl/Cmd+Shift+Z</kbd>
                      </button>
                    )}
                    {onDuplicate && (
                      <button
                        type="button"
                        disabled={!canDuplicate}
                        onClick={() => {
                          onDuplicate();
                          setDrawMenuOpen(false);
                        }}
                        className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition-colors text-fg-secondary hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span className="flex items-center gap-2">
                          <Copy className="w-4 h-4 shrink-0" />
                          <span>Duplicate</span>
                        </span>
                        <kbd className="font-mono text-[10px] text-fg-muted">Ctrl/Cmd+D</kbd>
                      </button>
                    )}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Quick Undo / Redo Drawing History Buttons */}
      {(onUndo || onRedo) && (
        <div className="flex items-center gap-0.5">
          {onUndo && (
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="Undo drawing edit (Ctrl/Cmd+Z)"
              title="Undo drawing edit (Ctrl/Cmd+Z)"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-fg-secondary hover:bg-muted hover:text-fg-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Undo2 className="w-4 h-4 shrink-0" />
            </button>
          )}
          {onRedo && (
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="Redo drawing edit (Ctrl/Cmd+Shift+Z)"
              title="Redo drawing edit (Ctrl/Cmd+Shift+Z)"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-fg-secondary hover:bg-muted hover:text-fg-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Redo2 className="w-4 h-4 shrink-0" />
            </button>
          )}
        </div>
      )}

      {/* 3. Parametric Buffer Tool */}
      {onToggleBuffer && (
        <button
          type="button"
          onClick={onToggleBuffer}
          aria-pressed={isBufferActive}
          title={isBufferActive ? 'Close parametric buffer panel' : 'Open parametric buffer panel'}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors cursor-pointer select-none',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            isBufferActive
              ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
              : 'text-fg-secondary hover:bg-muted hover:text-fg-primary'
          )}
        >
          <Layers className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Buffer</span>
        </button>
      )}

      {/* 3b. Linear Corridor Wayleave Screener */}
      {onToggleCorridor && (
        <button
          type="button"
          onClick={onToggleCorridor}
          aria-pressed={isCorridorActive}
          title={isCorridorActive ? 'Close corridor wayleave screener' : 'Open linear corridor wayleave screener'}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors cursor-pointer select-none',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            isCorridorActive
              ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
              : 'text-fg-secondary hover:bg-muted hover:text-fg-primary'
          )}
        >
          <Route className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Corridor</span>
        </button>
      )}

      {/* 4. Measurement Mode */}
      {onToggleMeasure && (
        <button
          type="button"
          onClick={onToggleMeasure}
          aria-pressed={isMeasuring}
          title={isMeasuring ? 'Disable measurement mode' : 'Enable distance/area measurement'}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors cursor-pointer select-none',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            isMeasuring
              ? 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
              : 'text-fg-secondary hover:bg-muted hover:text-fg-primary'
          )}
        >
          <Ruler className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Measure</span>
        </button>
      )}

      {/* 5. Share Map View Link */}
      {onShareLinkClick && (
        <>
          <div className="h-5 w-px bg-muted mx-0.5" aria-hidden="true" />
          <button
            type="button"
            onClick={onShareLinkClick}
            title="Copy shareable map link"
            aria-label="Share map link"
            className={cn(
              'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors cursor-pointer select-none',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              'text-primary-600 hover:bg-primary-500/10 hover:text-primary-700 dark:text-primary-400 dark:hover:bg-primary-500/20 dark:hover:text-primary-300'
            )}
          >
            <Share2 className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Share</span>
          </button>
        </>
      )}
    </div>
  );
};
