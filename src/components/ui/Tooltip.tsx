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
 *   - 2026-12-24: Added TooltipProviderPresenceContext so standalone/SSR renders of Tooltip
 *     outside AppRouteShell fall back to a local Provider instead of throwing.
 *   - 2026-12-27: Migrated `shadow-md` to `shadow-elevation-1` for theme-aware elevation.
 *
 * AI AGENT NOTES:
 *   - Mount TooltipProvider once at app root (or /app shell) for shared delay timing
 * ============================================================
 */
import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "@/lib/utils";

const TooltipProviderPresenceContext = React.createContext(false);

export const TooltipProvider: React.FC<
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Provider>
> = ({ children, ...props }) => (
  <TooltipProviderPresenceContext.Provider value={true}>
    <TooltipPrimitive.Provider {...props}>{children}</TooltipPrimitive.Provider>
  </TooltipProviderPresenceContext.Provider>
);

export const Tooltip: React.FC<
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Root>
> = (props) => {
  const hasProvider = React.useContext(TooltipProviderPresenceContext);
  if (hasProvider) {
    return <TooltipPrimitive.Root {...props} />;
  }
  return (
    <TooltipPrimitive.Provider delayDuration={200} disableHoverableContent={false}>
      <TooltipPrimitive.Root {...props} />
    </TooltipPrimitive.Provider>
  );
};

export const TooltipTrigger = TooltipPrimitive.Trigger;

export const TooltipContent = ({
  className,
  sideOffset = 4,
  ref,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={cn(
        "z-[var(--z-tooltip,60)] overflow-hidden rounded-md bg-inverse border border-border-default px-3 py-1.5 text-xs text-fg-inverse shadow-elevation-1 animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        className
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
);
TooltipContent.displayName = TooltipPrimitive.Content.displayName;
