/**
 * ============================================================
 * FILE: src/components/ui/Label.tsx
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
 * FILE: src/components/ui/Label.tsx
 * PURPOSE:
 *   Accessible form label primitive built on Radix UI's label,
 *   forwarding click focus to its associated control.
 *
 * RESPONSIBILITIES:
 *   - Render a styled Radix Label root with theme-aware text styling
 *
 * ARCHITECTURE ROLE:
 *   Standard form-label primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Label component (forwardRef wrapper of LabelPrimitive.Root)
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-label
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard Radix label props + className
 *   Output:
 *     Themed <label> element
 *
 * CHANGE NOTES:
 *   - Works with peer-disabled styling on sibling controls
 *
 * AI AGENT NOTES:
 *   - Pair with Input/Textarea/Checkbox at call sites for a11y
 * ============================================================
 */
import * as React from "react";
import * as LabelPrimitive from "@radix-ui/react-label";
import { cn } from "@/lib/utils";

const Label = React.forwardRef<
  React.ElementRef<typeof LabelPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root>
>(({ className, ...props }, ref) => (
  <LabelPrimitive.Root
    ref={ref}
    className={cn(
      "text-sm font-medium leading-none text-surface-700 dark:text-surface-200 peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
      className
    )}
    {...props}
  />
));
Label.displayName = LabelPrimitive.Root.displayName;

export { Label };
