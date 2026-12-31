/**
 * ============================================================
 * FILE: src/components/ui/Input.tsx
 * PURPOSE:
 *   Styled text input primitive with theme-aware styling and a
 *   touch-friendly 44px minimum height.
 *
 * RESPONSIBILITIES:
 *   - Render an <input> with consistent border/focus styling and ref forwarding
 *
 * ARCHITECTURE ROLE:
 *   Standard form-control primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Input component
 *   - InputProps type (React.ComponentProps<"input"> with optional typed purpose prop)
 *   - INPUT_PURPOSE_AUTOCOMPLETE & InputPurpose (WCAG 2.2 SC 1.3.5 token mapping)
 *
 * DEPENDENCIES:
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard input HTML attributes + optional semantic purpose + className
 *   Output:
 *     Themed <input> element with resolved autoComplete token
 *
 * CHANGE NOTES:
 *   - Dark-mode styling via surface tokens; placeholder contrast AA
 *   - Added focus-visible:ring-2 focus:ring-focus-ring + 44px min-h for WCAG 2.2 AA (2026-09)
 *   - 2026-09-07: Removed conflicting dark: overrides so surface-* automatically
 *     flips correctly between light and dark modes.
 *   - 2026-12-27: Migrated border to border-border-control and placeholder to
 *     placeholder:text-fg-placeholder for WCAG 2.2 SC 1.4.11 & SC 1.4.3 AA contrast.
 *   - 2026-12-31: Added optional typed `purpose` prop mapped to WCAG 2.2 Section 7
 *     HTML `autoComplete` tokens (explicit `autoComplete` overrides `purpose`).
 *
 * AI AGENT NOTES:
 *   - Keep the min-height to preserve 44px touch target size
 *   - Focus ring uses --focus-ring token (surface-aware) not raw primary
 * ============================================================
 */
import * as React from "react";
import { cn } from "@/lib/utils";

export const INPUT_PURPOSE_AUTOCOMPLETE = {
  email: "email",
  name: "name",
  organization: "organization",
  tel: "tel",
  "street-address": "street-address",
  "current-password": "current-password",
  "new-password": "new-password",
} as const;

export type InputPurpose = keyof typeof INPUT_PURPOSE_AUTOCOMPLETE;

export type InputProps = React.ComponentProps<"input"> & {
  purpose?: InputPurpose;
};

const Input = ({ className, type, purpose, autoComplete, ref, ...props }: InputProps) => {
  const resolvedAutoComplete =
    autoComplete ?? (purpose ? INPUT_PURPOSE_AUTOCOMPLETE[purpose] : undefined);

  return (
    <input
      type={type}
      autoComplete={resolvedAutoComplete}
      className={cn(
        "flex min-h-[44px] w-full rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 disabled:cursor-not-allowed disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-0 focus-visible:border-primary-500",
        className
      )}
      ref={ref}
      {...props}
    />
  );
};
Input.displayName = "Input";

export { Input };
