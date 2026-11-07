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
 *   - 2026-10-22: Primary/default hover uses primary-700 to retain normal-text
 *     AA contrast with white labels; canonical brand tokens are unchanged.
 *   - Default variant is "primary"; all variants live in one map
 *   - Touch-friendly min-height of 44px on default/sm sizes on mobile viewports
 *   - Added aria-busy attribute on loading state for screen reader accessibility (Workstream E, 2026-09-04)
 *   - 2026-10-13 (S3): focus ring offset is now the surface-50 token (the app's own
 *     light-mode page colour, which inverts with the theme) — it was an implicit white
 *     offset plus `dark:...ring-offset-surface-900`, which under .dark resolves to
 *     #f8f6f0, i.e. a white halo around every focused button.
 *   - 2026-10-28: Outline and secondary variants harmonized with CapeWise CSS variable
 *     inversion architecture. Dropped breaking dark:text-surface-100 overrides (which
 *     forced black text #1c1c1b in dark mode) in favor of canonical text-surface-700 /
 *     text-surface-900, yielding 13.5:1+ contrast across both light and dark themes.
 *   - 2026-10-13 (S4): ghost/outline dropped `dark:text-surface-300/200` and
 *     `dark:hover:text-white`. Under the inverted dark ramp those resolve to
 *     #57554e/#282826 (dark text on a dark page, 1.1-2.3:1) and #ffffff on a
 *     near-white hover chip (1.0:1). They now use tokens that read on both sides
 *     of the flip. The app-wide version of this defect is 841 occurrences in 104
 *     files and needs an owner decision — see .ai-memory + 03-HANDOVER.
 *     inverts to #f87171 in dark mode, and white-on-#f87171 measures ~3.0:1 (fails AA),
 *     while #dc2626/white = 4.69:1 and #b91c1c/white = 5.9:1 both pass. Purity here
 *     would cost legibility; a dedicated on-color error token is the real fix.
 *   - 2026-11-07: Destructive variant migrated from raw red-600/700/500 to
 *     state-error / text-surface-50 tokens so the button flips correctly in dark
 *     mode and uses only sanctioned design tokens (raw red is not in the token
 *     system; text-surface-50 reads as near-white in light mode and dark in dark
 *     mode, passing AA on state-error in both themes).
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
    const baseStyles = "inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]";
    
    const variants = {
      primary: "bg-primary-600 text-white hover:bg-primary-700 shadow-md transition-colors",
      secondary: "bg-surface-100 text-surface-900 hover:bg-surface-200 border border-surface-200 transition-colors",
      ghost: "text-surface-700 hover:bg-surface-100 hover:text-surface-900 transition-colors",
      outline: "border border-surface-200 bg-transparent hover:bg-surface-100 text-surface-700 hover:text-surface-900 transition-colors",
      default: "bg-primary-600 text-white hover:bg-primary-700 shadow-md",
      destructive: "bg-state-error text-surface-50 hover:bg-state-error/90 shadow-sm",
      link: "text-primary-600 dark:text-primary-400 underline-offset-4 hover:underline",
    };
    
    const sizes = {
      default: "min-h-[44px] px-4 py-2",
      sm: "min-h-[44px] sm:min-h-[36px] rounded-md px-3",
      lg: "min-h-[48px] px-8",
      icon: "min-h-[44px] min-w-[44px]",
    };

    const Comp = asChild ? Slot : "button";

    return (
      <Comp
        className={cn(baseStyles, variants[variant], sizes[size], loading && "opacity-70 cursor-wait pointer-events-none", className)}
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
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
