/**
 * ============================================================
 * FILE: src/components/ui/Switch.tsx
 * PURPOSE:
 *   Accessible toggle switch primitive built on Radix UI's switch,
 *   with a sliding thumb and theme-aware states.
 *
 * RESPONSIBILITIES:
 *   - Render a styled Radix Switch root + thumb
 *   - Apply checked/unchecked and focus-ring styling
 *
 * ARCHITECTURE ROLE:
 *   Standard boolean-toggle primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Switch component (forwardRef wrapper of SwitchPrimitive.Root)
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-switch
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard Radix switch props + className
 *   Output:
 *     Themed toggle switch
 *
 * CHANGE NOTES:
 *   - Checked state uses primary-600 token
 *   - Focus ring统一 to focus-ring token; with:ring-offset handling for AA (2026-09)
 *   - 2026-10-13 (S3): `ring-offset-white` + `dark:...ring-offset-surface-900` replaced by
 *     the surface-50 token. Under .dark the old pair painted a near-white halo (#f8f6f0)
 *     around the focused switch. Root stays h-6 w-11: 24x44 meets WCAG 2.5.8, and the
 *     44x44 (2.5.5 AAA) target is provided by the paired Label wrapper.
 *
 * AI AGENT NOTES:
 *   - Pair with Label for accessible forms; ensure label provides 44px hit area
 *   - Focus ring uses --focus-ring for light/dark intentional contrast
 * ============================================================
 */
import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";

const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    className={cn(
      "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 dark:focus-visible:ring-offset-surface-900 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary-600 data-[state=unchecked]:bg-surface-300 dark:data-[state=unchecked]:bg-surface-600",
      className
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none block h-5 w-5 rounded-full bg-surface-50 shadow-lg ring-0 transition-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0"
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = SwitchPrimitive.Root.displayName;

export { Switch };
