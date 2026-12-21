/**
 * ============================================================
 * FILE: src/components/ui/Input.tsx
 * PURPOSE:
 *   Styled text input primitive with theme-aware styling and a
 *   touch-friendly 44px minimum height.
 *
 * RESPONSIBILITIES:
 *   - Render a forwardRef <input> with consistent border/focus styling
 *
 * ARCHITECTURE ROLE:
 *   Standard form-control primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Input component
 *   - InputProps type (React.InputHTMLAttributes<HTMLInputElement>)
 *
 * DEPENDENCIES:
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard input HTML attributes + className
 *   Output:
 *     Themed <input> element
 *
 * CHANGE NOTES:
 *   - Dark-mode styling via surface tokens; placeholder contrast AA
 *   - Added focus-visible:ring-2 focus:ring-focus-ring + 44px min-h for WCAG 2.2 AA (2026-09)
 *   - 2026-09-07: Removed conflicting dark: overrides so surface-* automatically
 *     flips correctly between light and dark modes.
 *
 * AI AGENT NOTES:
 *   - Keep the min-height to preserve 44px touch target size
 *   - Focus ring uses --focus-ring token (surface-aware) not raw primary
 * ============================================================
 */
import * as React from "react";
import { cn } from "@/lib/utils";
import { useFormField, mergeAriaDescribedBy } from "./FormField";

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      type,
      id,
      "aria-invalid": ariaInvalid,
      "aria-describedby": ariaDescribedBy,
      "aria-required": ariaRequired,
      ...props
    },
    ref
  ) => {
    const field = useFormField();
    const resolvedId = id ?? field?.controlId;
    const resolvedAriaInvalid =
      ariaInvalid !== undefined ? ariaInvalid : field?.invalid ? true : undefined;
    const resolvedAriaDescribedBy = mergeAriaDescribedBy(
      ariaDescribedBy,
      field?.describedBy
    );
    const resolvedAriaRequired =
      ariaRequired !== undefined ? ariaRequired : field?.required ? true : undefined;

    return (
      <input
        id={resolvedId}
        type={type}
        aria-invalid={resolvedAriaInvalid}
        aria-describedby={resolvedAriaDescribedBy}
        aria-required={resolvedAriaRequired}
        className={cn(
          "flex min-h-[44px] w-full rounded-lg border border-surface-200 bg-surface-50 px-3 py-2 text-sm text-surface-900 placeholder:text-surface-400 disabled:cursor-not-allowed disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-0 focus-visible:border-primary-500",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
