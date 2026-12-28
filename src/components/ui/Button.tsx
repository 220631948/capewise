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
 *   - ButtonProps interface (variant, size, asChild, loading, loadingLabel)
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
 *   - 2026-11-30 (Wave 3 defect): primary/default gained a dark-mode branch
 *     (dark:bg-primary-500 dark:text-surface-50 dark:hover:bg-primary-400).
 *     The old pairing was the inverted-ramp defect the 2026-10-13 note above
 *     names app-wide: a dark fill token carrying light text. In dark mode
 *     primary-600 resolves to @theme's #006699, whose boundary against the
 *     inverted canvas surface-50 (#0F172A) measures 2.86:1, below the 3:1
 *     non-text minimum of 1.4.11. Lightening the fill alone does NOT fix it:
 *     that pairing pulls text contrast the other way, and no blue exists that
 *     carries white text at 4.5:1 AND a 3:1 edge on the dark raised surface
 *     (#334155) - the feasible window is empty. The token rebind approved in
 *     the Wave 3 interview would therefore have traded a 1.4.11 boundary
 *     defect for a 1.4.3 text defect at ~30 co-located text-white sites
 *     (AppLayout.tsx:331, PublicLayout.tsx:76/83, DockedHUDToolbar.tsx:199/
 *     224/265, PropertyComparisonModal.tsx:81/232). This local branch fixes
 *     the carrier without touching those sites and stays correct under either
 *     later token decision.
 *     Measured (WCAG relative luminance, sRGB linearization):
 *       dark rest  primary-500 #56b7e4 + text-surface-50 #0F172A ->
 *            text 7.90:1, boundary 7.90 canvas / 6.47 card / 4.58 raised
 *       dark hover primary-400 #38bdf8 + text-surface-50 #0F172A ->
 *            text 8.33:1, boundary 8.33 canvas / 6.83 card / 4.83 raised
 *       light rest  primary-600 #004e73 + text-white -> 8.98:1 (unchanged)
 *       light hover primary-700 #0369a1 + text-white -> 5.93:1 (unchanged)
 *     primary-400 in dark resolves to @theme's #38bdf8 because .dark
 *     overrides only primary-500 (src/index.css:507), so the hover stays
 *     monotonic-lighter instead of inverting to a darker fill.
 *   - 2026-11-07: Destructive variant migrated from raw red-600/700/500 to
 *     state-error / text-surface-50 tokens so the button flips correctly in dark
 *     mode and uses only sanctioned design tokens (raw red is not in the token
 *     system; text-surface-50 reads as near-white in light mode and dark in dark
 *     mode, passing AA on state-error in both themes).
 *   - 2026-12-21: Migrated primary, default, destructive, secondary, ghost, outline,
 *     and focus ring offset to semantic theme tokens (bg-primary-fill, text-fg-on-primary,
 *     bg-muted, text-fg-primary, text-fg-secondary, border-border-default, ring-offset-canvas)
 *     so buttons maintain >=4.5:1 text and >=3:1 boundary contrast across light, dark,
 *     and .public-editorial themes without double-inversion.
 *   - 2026-12-27: Migrated secondary and outline borders from border-border-default
 *     to border-border-control for WCAG 2.2 SC 1.4.11 AA boundary contrast.
 *   - 2026-12-28: Added optional loadingLabel prop so loading buttons can override
 *     visible text while preserving children by default and keeping aria-busy + aria-hidden spinner.
 *
 * AI AGENT NOTES:
 *   - Keep variant/size style maps centralized; avoid inline overrides
 * ============================================================
 */
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ActionItemContext } from "./ActionItemContext";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "outline" | "default" | "destructive" | "link";
  size?: "default" | "sm" | "lg" | "icon";
  asChild?: boolean;
  loading?: boolean;
  /** Optional replacement text rendered beside the spinner while loading (defaults to children so the accessible name stays intact). */
  loadingLabel?: string;
  /** Optional supplemental screen-reader context wired via aria-describedby (WCAG ARIA1) without overriding the visible label. */
  accessibleDescription?: string;
  /** Optional visually hidden item context appended to the accessible name (WCAG SC 2.4.4 / 2.4.6 / 2.5.3) without altering the visible label or aria-describedby. */
  itemContext?: string;
  ref?: React.Ref<HTMLButtonElement>;
}

const Button = ({
  className = "",
  variant = "primary",
  size = "default",
  asChild = false,
  loading = false,
  loadingLabel,
  accessibleDescription,
  itemContext,
  "aria-describedby": ariaDescribedBy,
  children,
  disabled,
  ref,
  ...props
}: ButtonProps) => {
    const generatedDescriptionId = React.useId();
    const descriptionId = accessibleDescription ? `${generatedDescriptionId}-desc` : undefined;
    const describedBy = [ariaDescribedBy, descriptionId].filter(Boolean).join(" ") || undefined;

    const baseStyles = "inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]";
    
    const variants = {
      primary: "bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover shadow-md transition-colors",
      secondary: "bg-muted text-fg-primary hover:bg-muted/80 border border-border-control transition-colors",
      ghost: "text-fg-secondary hover:bg-muted hover:text-fg-primary transition-colors",
      outline: "border border-border-control bg-transparent hover:bg-muted text-fg-secondary hover:text-fg-primary transition-colors",
      default: "bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover shadow-md",
      destructive: "bg-state-error text-fg-on-primary hover:bg-state-error/90 shadow-sm",
      link: "text-primary-600 dark:text-primary-400 underline-offset-4 hover:underline",
    };
    
    const sizes = {
      default: "min-h-[44px] px-4 py-2",
      sm: "min-h-[44px] sm:min-h-[36px] rounded-md px-3",
      lg: "min-h-[48px] px-8",
      icon: "min-h-[44px] min-w-[44px]",
    };

    const Comp = asChild ? Slot : "button";
    const resolvedAsChild =
      asChild && itemContext && React.isValidElement<{ children?: React.ReactNode }>(children)
        ? React.cloneElement(
            children,
            undefined,
            children.props.children,
            <ActionItemContext itemName={itemContext} />,
          )
        : children;

    const buttonEl = (
      <Comp
        className={cn(baseStyles, variants[variant], sizes[size], loading && "opacity-70 cursor-wait pointer-events-none", className)}
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        aria-describedby={describedBy}
        {...props}
      >
        {asChild ? resolvedAsChild : (
          <>
            {loading && <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />}
            {loading && loadingLabel?.trim() ? loadingLabel : children}
            {itemContext && <ActionItemContext itemName={itemContext} />}
          </>
        )}
      </Comp>
    );

    if (!accessibleDescription || !descriptionId) {
      return buttonEl;
    }

    return (
      <>
        {buttonEl}
        <span id={descriptionId} className="sr-only">
          {accessibleDescription}
        </span>
      </>
    );
  };
Button.displayName = "Button";

export { Button };
