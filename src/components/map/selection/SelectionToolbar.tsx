/**
 * ============================================================
 * FILE: src/components/map/selection/SelectionToolbar.tsx
 * PURPOSE:
 *   ArcGIS Pro-inspired selection command bar for CapeWise. Provides
 *   single, multi (Ctrl/Cmd), lasso/polygon, and box/rectangle
 *   selection modes, a selected-count badge, clear action, and full
 *   keyboard + ARIA compliance. Renders with surface/primary/state
 *   tokens and valid Tailwind shades only.
 *
 * RESPONSIBILITIES:
 *   - Render mode toggles: Select, Multi, Lasso, Box, Clear
 *   - Show selected count badge with live region
 *   - Indicate active mode via primary-500 ring + surface contrast
 *   - Handle keyboard activation (Enter/Space) per toggle
 *   - Expose callbacks: onModeChange, onClear, onBoxStart
 *   - Remain usable at 320px width and touch targets >=44px
 *
 * ARCHITECTURE ROLE:
 *   Floating toolbar mounted top-center of the map canvas, above the
 *   buffer panel. Controlled by MapPage selection state from
 *   useSpatialSelection; does not own selection state itself.
 *
 * KEY ELEMENTS:
 *   - SelectionMode type re-export
 *   - SelectionToolbar component
 *   - ToolbarButton internal helper (keyboard + ARIA)
 *
 * DEPENDENCIES:
 *   - react, lucide-react (MousePointer2, Users, Hexagon, Square, X, Layers)
 *   - @/lib/utils cn
 *   - selection mode string literal union
 *
 * DATA FLOW:
 *   Input:
 *     mode, selectedCount, disabled, isSelecting via props.
 *   Output:
 *     onModeChange(mode), onClear() callbacks to MapPage.
 *
 * CHANGE NOTES:
 *   - Multi mode is sticky — subsequent clicks add to selection rather
 *     than replacing; single replaces.
 *   - Lasso uses MapboxDraw polygon; Box uses rectangle mode. Both
 *     feed selectByPolygon helper with true intersection.
 *   - Clear resets selection state and removes highlight layers.
 *
 * AI AGENT NOTES:
 *   - Keep primary-500 (#0e98d9) as selected highlight per AGENTS.md §9
 *   - Do not use indigo-*, slate-*, zinc-* for surfaces; use surface-*
 *   - Hover tooltip exists separately; this toolbar is distinct from hover
 * ============================================================
 */

import React from 'react';
import { MousePointer2, Users, Hexagon, Square, X, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SelectionMode } from '@/hooks/useSpatialSelection';

export interface SelectionToolbarProps {
  mode: SelectionMode;
  selectedCount: number;
  onModeChange: (mode: SelectionMode) => void;
  onClear: () => void;
  className?: string;
  disabled?: boolean;
}

export const SelectionToolbar: React.FC<SelectionToolbarProps> = ({
  mode,
  selectedCount,
  onModeChange,
  onClear,
  className,
  disabled
}) => {
  return (
    <div
      role="toolbar"
      aria-label="Spatial selection tools"
      className={cn(
        'flex items-center gap-1 rounded-2xl border border-surface-200 dark:border-surface-700 bg-surface-50/95 dark:bg-surface-900/95 px-1.5 py-1.5 shadow-[0_8px_30px_rgba(0,0,0,0.12)] backdrop-blur-md',
        'dark:border-surface-800 dark:bg-surface-900/95',
        className
      )}
    >
      <div className="flex items-center gap-1" role="group" aria-label="Selection mode">
        <ModeButton
          active={mode === 'single'}
          disabled={disabled}
          icon={MousePointer2}
          label="Select — click a parcel (single)"
          kbd="1"
          onActivate={() => onModeChange('single')}
        />
        <ModeButton
          active={mode === 'multi'}
          disabled={disabled}
          icon={Users}
          label="Multi-select — Ctrl/Cmd + click to add"
          kbd="2"
          onActivate={() => onModeChange('multi')}
        />
        <ModeButton
          active={mode === 'lasso'}
          disabled={disabled}
          icon={Hexagon}
          label="Lasso — draw polygon to select intersecting (true intersects)"
          kbd="3"
          onActivate={() => onModeChange('lasso')}
        />
        <ModeButton
          active={mode === 'box'}
          disabled={disabled}
          icon={Square}
          label="Box — draw rectangle to select intersecting"
          kbd="4"
          onActivate={() => onModeChange('box')}
        />
      </div>

      <div className="mx-1 h-6 w-px bg-surface-200 dark:bg-surface-800" aria-hidden />

      <div className="flex items-center gap-1.5">
        <span
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className={cn(
            'inline-flex min-h-[28px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold',
            selectedCount > 0
              ? 'border-primary-500/30 bg-primary-500/10 text-primary-700 dark:text-primary-300'
              : 'border-surface-200 bg-surface-100 text-surface-500 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-400'
          )}
        >
          <Layers className="h-3.5 w-3.5" aria-hidden />
          <span>{selectedCount} selected</span>
        </span>

        <button
          type="button"
          onClick={onClear}
          disabled={disabled || selectedCount === 0}
          aria-label={`Clear selection (${selectedCount} features)`}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border px-2.5 text-xs font-semibold transition-colors',
            selectedCount > 0
              ? 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-surface-100 hover:text-surface-900 dark:hover:text-surface-50 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700'
              : 'border-transparent bg-transparent text-surface-400 opacity-50',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1'
          )}
        >
          <X className="h-4 w-4" aria-hidden="true" />
          <span className="ml-1 hidden sm:inline">Clear</span>
        </button>
      </div>
    </div>
  );
};

interface ModeButtonProps {
  active: boolean;
  disabled?: boolean;
  icon: React.ElementType;
  label: string;
  kbd: string;
  onActivate: () => void;
}

const ModeButton: React.FC<ModeButtonProps> = ({ active, disabled, icon: Icon, label, kbd, onActivate }) => {
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onActivate();
    }
  };

  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={label}
      disabled={disabled}
      onClick={onActivate}
      onKeyDown={handleKeyDown}
      title={`${label} [${kbd}]`}
      className={cn(
        'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border px-2.5 py-2 text-xs font-semibold transition-[color,background-color,border-color,opacity,transform]',
        active
          ? 'border-primary-500 bg-primary-600 text-white shadow-md ring-2 ring-primary-500/20'
          : 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-primary-600 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200 dark:hover:text-primary-300',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1',
        disabled && 'pointer-events-none opacity-50'
      )}
    >
      <Icon className={cn('h-4 w-4', active && 'stroke-[2.5]')} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </button>
  );
};
