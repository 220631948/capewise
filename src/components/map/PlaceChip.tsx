/**
 * ============================================================
 * FILE: src/components/map/PlaceChip.tsx
 * PURPOSE:
 *   Small selectable pill/chip used to represent a place category
 *   (e.g. schools, transport, retail) with an optional result count.
 *   Provides active-state styling and an onClick handler for toggling
 *   category filters on map overlays.
 *
 * RESPONSIBILITIES:
 *   - Render label + optional count + icon in a compact button chip
 *   - Apply active styling when the chip is selected
 *   - Forward optional onClick and className to the caller
 *
 * ARCHITECTURE ROLE:
 *   Presentational atom consumed by NearbyPlacesCard.tsx as its category
 *   filter row. No data or store access.
 *
 * KEY ELEMENTS:
 *   - PlaceChip (default component)
 *   - Props: label, count?, icon (LucideIcon), active?, onClick?,
 *     className?
 *
 * DEPENDENCIES:
 *   - cn from '@/lib/utils'
 *   - lucide-react LucideIcon type
 *   - Button styling utilities
 *
 * DATA FLOW:
 *   Input:
 *     Static label/count/icon and interaction props from the parent.
 *   Output:
 *     Rendered button; onClick bubbles the toggle to the parent.
 *
 * CHANGE NOTES:
 *   - active toggles the border/background treatment; keep contrast
 *     sufficient for both states.
 *   - count is optional and hidden when absent.
 *   - 2026-09-05 a11y: added aria-pressed and 44px minimum hit area to toggle pill.
 *
 * AI AGENT NOTES:
 *   - Keep it a pure presentational component; filters live upstream.
 *   - Use surface-* and primary-* tokens only (no raw hex).
 * ============================================================
 */
import React from 'react';
import { cn } from '@/lib/utils';
import { LucideIcon } from 'lucide-react';

interface PlaceChipProps {
  label: string;
  count?: number;
  icon: LucideIcon;
  active?: boolean;
  onClick?: () => void;
  className?: string;
}

export const PlaceChip: React.FC<PlaceChipProps> = ({ 
  label, 
  count, 
  icon: Icon, 
  active, 
  onClick,
  className 
}) => {
  return (
    <button
      onClick={onClick}
      type="button"
      aria-pressed={Boolean(active)}
      className={cn(
        "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-[color,background-color,border-color,opacity,transform] border min-h-[44px] min-w-[44px] justify-center",
        active 
          ? "bg-primary-600 border-primary-600 text-white shadow-sm" 
          : "bg-surface-50 dark:bg-surface-900 border-surface-200 dark:border-surface-700 text-surface-500 hover:border-surface-300 dark:hover:border-surface-600 hover:text-surface-700 dark:hover:text-surface-200",
        className
      )}
    >
      <Icon className="w-3 h-3" />
      <span>{label}</span>
      {count !== undefined && (
        <span className={cn(
          "ml-0.5 rounded-full px-1 py-0.5 min-w-[14px]",
          active ? "bg-primary-500/50" : "bg-surface-100 dark:bg-surface-800 text-surface-500"
        )}>
          {count}
        </span>
      )}
    </button>
  );
};
