/**
 * ============================================================
 * FILE: src/components/map/PlaceChip.tsx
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
      className={cn(
        "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all border",
        active 
          ? "bg-primary-600 border-primary-600 text-white shadow-sm" 
          : "bg-surface-50 border-surface-200 text-surface-500 hover:border-surface-300 hover:text-surface-700",
        className
      )}
    >
      <Icon className="w-3 h-3" />
      <span>{label}</span>
      {count !== undefined && (
        <span className={cn(
          "ml-0.5 rounded-full px-1 py-0.5 min-w-[14px]",
          active ? "bg-primary-500/50" : "bg-surface-100 text-surface-500"
        )}>
          {count}
        </span>
      )}
    </button>
  );
};
