/**
 * ============================================================
 * FILE: src/components/ui/Button.tsx
 * PURPOSE:
 *   Core button component supporting multiple variants, sizes, an
 *   optional loading state, and Radix Slot asChild composition.
 *
 * RESPONSIBILITIES:
 *   - Render accessible button/child element with variant + size styles
 *   - Show spinner and disable interaction while loading
 *   - Support polymorphic rendering via asChild
 *
 * ARCHITECTURE ROLE:
 *   Primary interaction primitive of the UI kit, used throughout
 *   pages and consumed via src/components/ui/index.ts.
 *
 * KEY ELEMENTS:
 *   - Button component
 *   - ButtonProps interface (variant, size, asChild, loading)
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-slot
 *   - lucide-react (Loader2)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard button HTML attributes plus variant/size/asChild/loading
 *   Output:
 *     <button> (or child element) with theme-aware styles
 *
 * CHANGE NOTES:
 *   - Default variant is "primary"; all variants live in one map
 *   - Touch-friendly min-height of 44px on default/sm sizes on mobile viewports
 *   - Added aria-busy attribute on loading state for screen reader accessibility (Workstream E, 2026-09-04)
 *
 * AI AGENT NOTES:
 *   - Keep variant/size style maps centralized; avoid inline overrides
 * ============================================================
 */
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "outline" | "default" | "destructive" | "link";
  size?: "default" | "sm" | "lg" | "icon";
  asChild?: boolean;
  loading?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className = "", variant = "primary", size = "default", asChild = false, loading = false, children, disabled, ...props }, ref) => {
    const baseStyles = "inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 dark:focus-visible:ring-offset-surface-900 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]";
    
    const variants = {
      primary: "bg-primary-600 text-white hover:bg-primary-500 shadow-md transition-colors",
      secondary: "bg-surface-100 dark:bg-surface-800 text-surface-800 dark:text-surface-100 hover:bg-surface-200 dark:hover:bg-surface-700 border border-surface-200 dark:border-surface-700/50",
      ghost: "text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-white transition-colors",
      outline: "border border-surface-200 dark:border-surface-700 bg-transparent hover:bg-surface-100 dark:hover:bg-surface-800 text-surface-700 dark:text-surface-200 hover:text-surface-900 dark:hover:text-white",
      default: "bg-primary-600 text-white hover:bg-primary-500 shadow-md",
      destructive: "bg-red-600 dark:bg-red-700 text-white hover:bg-red-500 dark:hover:bg-red-600 shadow-sm",
      link: "text-primary-600 dark:text-primary-400 underline-offset-4 hover:underline",
    };
    
    const sizes = {
      default: "min-h-[44px] px-4 py-2",
      sm: "min-h-[44px] sm:min-h-[36px] rounded-md px-3",
      lg: "min-h-[48px] px-8",
      icon: "min-h-[44px] min-w-[44px]",
    };

    const Comp = asChild ? Slot : "button";

    const compProps = asChild ? { ...props } : { disabled: disabled || loading, ...props };
    return (
      <Comp
        className={cn(baseStyles, variants[variant], sizes[size], loading && "opacity-70 cursor-wait pointer-events-none", className)}
        ref={ref}
        aria-busy={loading || undefined}
        {...compProps}
      >
        {asChild ? children : (
          <>
            {loading && <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />}
            {children}
          </>
        )}
      </Comp>
    );
  }
);
Button.displayName = "Button";

export { Button };
