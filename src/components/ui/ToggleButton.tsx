/**
 * ============================================================
 * FILE: src/components/ui/ToggleButton.tsx
 * PURPOSE:
 *   Accessible toggle button primitive that enforces programmatic
 *   `aria-pressed` state for filter chips, mode selectors, view
 *   toggles, and binary visibility controls.
 *
 * RESPONSIBILITIES:
 *   - Require a boolean `pressed` prop at the TypeScript level
 *   - Render a native `<button type="button">` (or `Button`) with `aria-pressed={pressed}`
 *   - Support `Button` variants, a semantic `chip` variant, and an `unstyled` variant
 *     for custom visual treatments (e.g. basemap thumbnail selectors, icon toggles)
 *   - Preserve semantic theme tokens, 44px touch targets on Button variants, and focus rings
 *
 * ARCHITECTURE ROLE:
 *   Shared UI-kit primitive exported via `src/components/ui/index.ts`.
 *   Satisfies WCAG 2.2 SC 4.1.2 (Name, Role, Value) using native button
 *   semantics (Technique G108) with zero additional runtime dependencies.
 *   Use `Switch` for immediate on/off settings and `ToggleButton` for
 *   filter chips, mode selectors, and pressed-state toggles.
 *
 * KEY ELEMENTS:
 *   - ToggleButton component
 *   - ToggleButtonProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - Button, ButtonProps from ./Button
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:  required `pressed` boolean + optional `variant`/`size` + button HTML attributes
 *   Output: `<button type="button" aria-pressed={pressed}>`
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created shared ToggleButton primitive supporting Button variants,
 *     chip styling, and unstyled custom controls with mandatory `aria-pressed`.
 *
 * AI AGENT NOTES:
 *   - Reserve `Switch` for immediate on/off settings; use `ToggleButton` for
 *     filter chips, mode selectors, and pressed-state buttons.
 *   - Never use `React.forwardRef` (React 19 accepts `ref` as a regular prop).
 * ============================================================
 */
import * as React from "react";
import { Button, type ButtonProps } from "./Button";
import { cn } from "@/lib/utils";

export type ToggleButtonVariant =
  | NonNullable<ButtonProps["variant"]>
  | "chip"
  | "unstyled";

export interface ToggleButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-pressed"> {
  /** Required boolean indicating whether this toggle control is currently pressed/active. */
  pressed: boolean;
  /** Visual variant: delegates to `Button` variants, renders a semantic filter `chip`, or `unstyled` for custom layouts. */
  variant?: ToggleButtonVariant;
  /** Size option when using `Button` variants. */
  size?: ButtonProps["size"];
  /** Loading state when using `Button` variants. */
  loading?: boolean;
  /** Optional supplemental screen-reader context wired via aria-describedby on Button variants. */
  accessibleDescription?: string;
  ref?: React.Ref<HTMLButtonElement>;
}

const ToggleButton = ({
  pressed,
  variant = "chip",
  size = "default",
  loading = false,
  accessibleDescription,
  type = "button",
  className,
  ref,
  children,
  ...props
}: ToggleButtonProps) => {
  if (variant === "unstyled") {
    return (
      <button
        ref={ref}
        type={type}
        aria-pressed={pressed}
        className={cn(
          "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }

  if (variant === "chip") {
    return (
      <button
        ref={ref}
        type={type}
        aria-pressed={pressed}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition-all shrink-0 cursor-pointer",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
          "disabled:pointer-events-none disabled:opacity-50",
          pressed
            ? "bg-primary-fill text-fg-on-primary shadow-xs"
            : "bg-muted text-fg-secondary hover:bg-muted/80 hover:text-fg-primary border border-border-default",
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }

  return (
    <Button
      ref={ref}
      type={type}
      variant={variant}
      size={size}
      loading={loading}
      accessibleDescription={accessibleDescription}
      aria-pressed={pressed}
      className={className}
      {...props}
    >
      {children}
    </Button>
  );
};
ToggleButton.displayName = "ToggleButton";

export { ToggleButton };
