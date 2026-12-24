/**
 * ============================================================
 * FILE: src/components/ui/Tooltip.tsx
 * PURPOSE:
 *   Accessible tooltip primitives built on Radix UI's tooltip,
 *   providing provider, trigger, and styled content.
 *
 * RESPONSIBILITIES:
 *   - Re-export Radix Tooltip Provider/Root/Trigger
 *   - Style TooltipContent with side offset and animations
 *
 * ARCHITECTURE ROLE:
 *   Standard hover-hint primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - TooltipProvider, Tooltip, TooltipTrigger, TooltipContent
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-tooltip
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard Radix tooltip props + className
 *   Output:
 *     Themed tooltip content markup
 *
 * CHANGE NOTES:
 *   - Content uses inverted surface colors for contrast
 *   - 2026-12-21: Migrated TooltipContent to semantic bg-inverse, text-fg-inverse,
 *     and border-border-default tokens so tooltips inherit light/dark themes cleanly.
 *   - 2026-12-24: Wrapped TooltipContent in TooltipPrimitive.Portal and pinned z-index
 *     to z-[var(--z-tooltip,60)] so portaled tooltips never clip inside overflow-hidden containers.
 *
 * AI AGENT NOTES:
 *   - Mount TooltipProvider once at app root
 * ============================================================
 */
import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "@/lib/utils";

export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 4, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={cn(
        "z-[var(--z-tooltip,60)] overflow-hidden rounded-md bg-inverse border border-border-default px-3 py-1.5 text-xs text-fg-inverse shadow-md animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        className
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = TooltipPrimitive.Content.displayName;
