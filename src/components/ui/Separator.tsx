/**
 * ============================================================
 * FILE: src/components/ui/Separator.tsx
 * PURPOSE:
 *   Horizontal or vertical divider primitive built on Radix UI's
 *   separator for visual grouping of content.
 *
 * RESPONSIBILITIES:
 *   - Render a decorative/accessible Radix Separator in either orientation
 *
 * ARCHITECTURE ROLE:
 *   Standard layout primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Separator component (forwardRef wrapper of SeparatorPrimitive.Root)
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-separator
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     orientation (horizontal/vertical), decorative, className
 *   Output:
 *     Themed divider element
 *
 * CHANGE NOTES:
 *   - Defaults to decorative horizontal separator
 *
 * AI AGENT NOTES:
 *   - Keep surface-200/700 token for theme-consistent dividers
 * ============================================================
 */
import * as React from "react";
import * as SeparatorPrimitive from "@radix-ui/react-separator";
import { cn } from "@/lib/utils";

const Separator = React.forwardRef<
  React.ElementRef<typeof SeparatorPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SeparatorPrimitive.Root>
>(({ className, orientation = "horizontal", decorative = true, ...props }, ref) => {
  const validOrientation = orientation === "vertical" ? "vertical" : "horizontal";
  return (
  <SeparatorPrimitive.Root
    ref={ref}
    decorative={decorative}
    orientation={validOrientation}
    className={cn(
      "shrink-0 bg-surface-200 dark:bg-surface-700",
      orientation === "horizontal" ? "h-[1px] w-full" : "h-full w-[1px]",
      className
    )}
    {...props}
  />
  );
});
Separator.displayName = SeparatorPrimitive.Root.displayName;

export { Separator };
