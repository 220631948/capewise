/**
 * ============================================================
 * FILE: src/components/ui/Separator.tsx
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
>(({ className, orientation = "horizontal", decorative = true, ...props }, ref) => (
  <SeparatorPrimitive.Root
    ref={ref}
    decorative={decorative}
    orientation={orientation}
    className={cn(
      "shrink-0 bg-surface-200 dark:bg-surface-700",
      orientation === "horizontal" ? "h-[1px] w-full" : "h-full w-[1px]",
      className
    )}
    {...props}
  />
));
Separator.displayName = SeparatorPrimitive.Root.displayName;

export { Separator };
