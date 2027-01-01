/**
 * ============================================================
 * FILE: src/components/ui/IconButton.tsx
 * PURPOSE:
 *   Square icon-only control for close/dismiss/menu affordances. Icon-only
 *   buttons are the most common accessibility failure in this kit (five were
 *   hand-rolled per component, one had no accessible name at all), so the
 *   accessible name is a REQUIRED prop rather than a convention.
 *
 * RESPONSIBILITIES:
 *   - Render an icon button with a mandatory aria-label and visible focus ring
 *   - Guarantee a 44x44 minimum target (WCAG 2.5.5 enhanced / 2.5.8 minimum)
 *   - Compose with Radix dismiss primitives via asChild (Dialog/Sheet/Drawer/
 *     AlertDialog Close) without re-implementing their styling
 *
 * ARCHITECTURE ROLE:
 *   UI-kit primitive. Replaces the duplicated inline <DialogPrimitive.Close>
 *   blocks in Dialog/Sheet/Drawer and the bare <X> buttons in Toast
 *   and AppLayout.
 *
 * KEY ELEMENTS:
 *   - IconButton component
 *   - IconButtonProps interface (icon, label, size, variant, asChild)
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-slot
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:  icon component + required label + standard button attributes
 *   Output: <button> (or slotted child) with theme-aware styles and aria-label
 *
 * CHANGE NOTES:
 *   - 2026-10-13 (S3): created. Focus idiom matches the rest of the kit
 *     (ring-focus-ring, which resolves to var(--focus-ring) via @theme).
 *   - label is required by type, not optional with a default: an icon button
 *     with a guessed name ("Close") is how Drawer's unlabeled close shipped.
 *   - 2026-12-21: Migrated ghost/surface variants and focus ring offset to semantic
 *     tokens (text-fg-secondary, text-fg-primary, bg-muted, border-border-default,
 *     ring-offset-canvas) to eliminate dark-mode double-inversion.
 *   - 2026-12-31: Migrated `surface` variant border from border-border-default to
 *     border-border-control for WCAG 2.2 SC 1.4.11 Level AA boundary contrast.
 *   - 2026-12-26: Added `compact` size (min-h-6 min-w-6 / 24x24px per WCAG 2.2
 *     Technique C42) for dense inline toolbars while keeping sm/md at 44x44px.
 *   - 2026-12-31: Upgraded `surface` variant border from `border-border-default` to
 *     `border-border-control` (>= 4.04:1 contrast across :root, .dark, and
 *     .public-editorial per WCAG 2.2 SC 1.4.11).
 *
 * AI AGENT NOTES:
 *   - surface / primary / state token families only; never white, black, slate or zinc.
 *   - Do not pass text children; use the label prop (keeps the a11y name and
 *     the visual content from drifting apart).
 * ============================================================
 */
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "@/lib/utils";

export interface IconButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Rendered as the sole visual content, aria-hidden — the name comes from `label`. */
  icon: React.ComponentType<{ className?: string }>;
  /** Optional extra classes applied to the inner icon element (e.g. "animate-spin"). */
  iconClassName?: string;
  /** Required accessible name, e.g. "Close dialog" or "Dismiss notification". */
  label: string;
  size?: "compact" | "sm" | "md" | "lg";
  variant?: "ghost" | "surface";
  asChild?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
}

const sizes = {
  compact: "min-h-6 min-w-6 h-6 w-6", // 24px — WCAG 2.2 SC 2.5.8 Level AA floor (Technique C42)
  sm: "h-11 w-11", // 44px — WCAG 2.5.5 AAA touch target preserved
  md: "h-11 w-11",
  lg: "h-12 w-12",
} as const;

const iconSizes = {
  compact: "h-3.5 w-3.5",
  sm: "h-4 w-4",
  md: "h-5 w-5",
  lg: "h-6 w-6",
} as const;

const variants = {
  ghost:
    "text-fg-secondary hover:text-fg-primary hover:bg-muted",
  surface:
    "bg-muted text-fg-primary hover:bg-muted/80 border border-border-control",
} as const;

const IconButton = ({
  icon: Icon,
  iconClassName,
  label,
  size = "md",
  variant = "ghost",
  asChild = false,
  className = "",
  children,
  ref,
  ...props
}: IconButtonProps) => {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      ref={ref}
      aria-label={label}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
        "disabled:pointer-events-none disabled:opacity-50 active:scale-[0.97]",
        sizes[size],
        variants[variant],
        className
      )}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <Icon className={cn(iconSizes[size], "pointer-events-none", iconClassName)} aria-hidden="true" />
      )}
    </Comp>
  );
};
IconButton.displayName = "IconButton";

export { IconButton };
