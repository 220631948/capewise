/**
 * ============================================================
 * FILE: src/components/ui/Checkbox.tsx
 * PURPOSE:
 *   Accessible checkbox control built on Radix UI's checkbox
 *   primitive with a lucide check indicator.
 *
 * RESPONSIBILITIES:
 *   - Render a styled Radix checkbox root + indicator
 *   - Apply checked/unchecked styling and focus rings
 *
 * ARCHITECTURE ROLE:
 *   Reusable form-control primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Checkbox component (wrapper of CheckboxPrimitive.Root)
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-checkbox
 *   - lucide-react (Check)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard Radix checkbox props + className
 *   Output:
 *     Themed checkbox with check indicator
 *
 * CHANGE NOTES:
 *   - Checked state uses primary-600 token
 *   - Focus ring统一 to focus-ring token (surface-aware) for AA (2026-09)
 *   - 2026-10-13 (S3): root is size-6 (24px). It was h-5 w-5 (20px), which failed
 *     WCAG 2.5.8 Target Size (Minimum) at every call site; indicator scaled to h-4 w-4.
 *   - 2026-12-26: Added indeterminate state styling and Minus icon indicator for
 *     tri-state table header checkboxes (e.g. DealsPage select-all).
 *   - 2026-12-27: Migrated unchecked border to border-border-control for WCAG 2.2 SC 1.4.11 AA.
 *
 * AI AGENT NOTES:
 *   - Do not add label logic here; pair with Label component at call sites
 *   - Label wrapper must provide 44px hit area; focus ring uses --focus-ring
 * ============================================================
 */
import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

const Checkbox = ({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) => (
  <CheckboxPrimitive.Root
    ref={ref}
    className={cn(
      "peer size-6 shrink-0 rounded border border-border-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary-600 data-[state=checked]:border-primary-600 data-[state=checked]:text-white data-[state=indeterminate]:bg-primary-600 data-[state=indeterminate]:border-primary-600 data-[state=indeterminate]:text-white",
      className
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator className={cn("flex items-center justify-center text-current")}>
      {props.checked === "indeterminate" ? (
        <Minus className="h-4 w-4" />
      ) : (
        <Check className="h-4 w-4" />
      )}
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
);
Checkbox.displayName = CheckboxPrimitive.Root.displayName;

export { Checkbox };
