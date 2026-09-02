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
