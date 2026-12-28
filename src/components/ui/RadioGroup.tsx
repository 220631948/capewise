/**
 * ============================================================
 * FILE: src/components/ui/RadioGroup.tsx
 * PURPOSE:
 *   Accessible single-choice radio group primitives built on
 *   @radix-ui/react-radio-group, providing roving tabIndex,
 *   arrow-key cycling/wrapping, disabled-item skipping, and
 *   theme-aware visual variants.
 *
 * RESPONSIBILITIES:
 *   - Wrap RadioGroupPrimitive.Root and RadioGroupPrimitive.Item
 *   - Provide default, segmented, and card visual variants via cva
 *   - Enforce visible focus rings (--focus-ring) and semantic tokens
 *
 * ARCHITECTURE ROLE:
 *   Standard single-choice radio control primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - RadioGroup, RadioGroupItem
 *   - radioGroupVariants, radioGroupItemVariants
 *   - RadioGroupProps, RadioGroupItemProps
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-radio-group
 *   - class-variance-authority
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard Radix RadioGroup props + variant + className
 *   Output:
 *     Accessible role="radiogroup" and role="radio" markup
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created shared Radix RadioGroup primitive with
 *     default, segmented, and card cva variants to satisfy WCAG 2.2
 *     SC 2.1.1 (Keyboard) and SC 4.1.2 (Name, Role, Value).
 *
 * AI AGENT NOTES:
 *   - Keep React 19 ref-prop signature (never use forwardRef).
 *   - Uses semantic surface-* and focus-ring tokens only.
 * ============================================================
 */
import * as React from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const radioGroupVariants = cva("min-w-0", {
  variants: {
    variant: {
      default: "grid gap-2",
      segmented:
        "inline-flex items-center gap-1 p-1 bg-surface-100 rounded-lg border border-surface-200",
      card: "grid gap-3",
    },
  },
  defaultVariants: {
    variant: "default",
  },
});

const radioGroupItemVariants = cva(
  "cursor-pointer select-none transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
  {
    variants: {
      variant: {
        default:
          "inline-flex min-h-[44px] items-center justify-center rounded-lg border border-surface-300 bg-surface-50 px-3 py-2 text-sm font-semibold text-surface-700 hover:bg-surface-100 data-[state=checked]:border-primary-600 data-[state=checked]:bg-primary-500/15 data-[state=checked]:text-primary-800 dark:data-[state=checked]:text-primary-300",
        segmented:
          "inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md p-1.5 text-surface-600 hover:text-surface-900 hover:bg-surface-50/50 data-[state=checked]:bg-surface-50 data-[state=checked]:text-surface-900 data-[state=checked]:shadow-xs data-[state=checked]:font-semibold",
        card:
          "flex min-h-[44px] flex-col items-start justify-center rounded-xl border border-surface-200 bg-surface-50 p-4 text-left text-surface-700 hover:border-surface-300 data-[state=checked]:border-primary-500 data-[state=checked]:bg-primary-500/10 data-[state=checked]:shadow-sm",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface RadioGroupProps
  extends React.ComponentProps<typeof RadioGroupPrimitive.Root>,
    VariantProps<typeof radioGroupVariants> {}

const RadioGroup = ({
  className,
  variant,
  ref,
  ...props
}: RadioGroupProps) => (
  <RadioGroupPrimitive.Root
    ref={ref}
    className={cn(radioGroupVariants({ variant }), className)}
    {...props}
  />
);
RadioGroup.displayName = RadioGroupPrimitive.Root.displayName;

export interface RadioGroupItemProps
  extends React.ComponentProps<typeof RadioGroupPrimitive.Item>,
    VariantProps<typeof radioGroupItemVariants> {}

const RadioGroupItem = ({
  className,
  variant,
  ref,
  ...props
}: RadioGroupItemProps) => (
  <RadioGroupPrimitive.Item
    ref={ref}
    className={cn(radioGroupItemVariants({ variant }), className)}
    {...props}
  />
);
RadioGroupItem.displayName = RadioGroupPrimitive.Item.displayName;

export {
  RadioGroup,
  RadioGroupItem,
  radioGroupVariants,
  radioGroupItemVariants,
};
