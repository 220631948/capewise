/**
 * ============================================================
 * FILE: src/components/ui/ScrollableRegion.tsx
 * PURPOSE:
 *   Reusable keyboard-accessible scroll container primitive for data
 *   tables and preformatted code/stack panels. Guarantees keyboard
 *   focusability (tabIndex={0}), named landmark region semantics
 *   (role="region" with required aria-label or aria-labelledby), and
 *   an unclipped inset focus-visible indicator across browsers.
 *
 * RESPONSIBILITIES:
 *   - Render a keyboard-focusable scroll container (tabIndex={0}) so
 *     Chromium, WebKit, and Firefox users can scroll overflowed content
 *     with Arrow keys, Page Up/Down, and Home/End (WCAG 2.2 SC 2.1.1, G202).
 *   - Enforce an accessible name at the TypeScript type level via
 *     aria-label or aria-labelledby and expose role="region" by default
 *     (WCAG 2.2 SC 1.3.1, ARIA11, ARIA16).
 *   - Render a high-contrast inset focus-visible outline using the
 *     focus-ring design token so parent overflow-hidden cards never clip
 *     the focus indicator (WCAG 2.2 SC 2.4.7, G195, C15).
 *   - Support polymorphic rendering (as="div" | "pre") so both table
 *     wrappers and preformatted code/diagnostic blocks share one primitive.
 *
 * ARCHITECTURE ROLE:
 *   Shared UI-kit accessibility primitive under src/components/ui/
 *   consumed by Table.tsx, data-table views, error boundaries, and
 *   code preview panels.
 *
 * KEY ELEMENTS:
 *   - ScrollableRegionProps type
 *   - ScrollableRegion forwarded-ref component
 *
 * DEPENDENCIES:
 *   - react
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  as ("div" | "pre"), aria-label | aria-labelledby, className,
 *           standard HTML attributes, children, ref
 *   Output: Keyboard-focusable, named scrollable <div> or <pre> region
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to resolve WCAG 2.2 SC 2.1.1 scrollable-region-focusable
 *     defects across data tables and preformatted code panels.
 *
 * AI AGENT NOTES:
 *   - Always supply a concise, unique aria-label or aria-labelledby per page
 *     to avoid redundant unnamed region landmarks in screen reader lists.
 *   - Keep negative outline offset (-outline-offset-2) so overflow-hidden
 *     parent cards do not clip the focus indicator.
 * ============================================================
 */
import * as React from "react";
import { cn } from "@/lib/utils";

type AccessibleNameProps =
  | { "aria-label": string; "aria-labelledby"?: string }
  | { "aria-labelledby": string; "aria-label"?: string };

export type ScrollableRegionProps = Omit<
  React.HTMLAttributes<HTMLElement>,
  "aria-label" | "aria-labelledby"
> &
  AccessibleNameProps & {
    /** Polymorphic element tag: "div" (default) for table wrappers, "pre" for code/stack panels. */
    as?: "div" | "pre";
  };

const OVERFLOW_UTILITY_RE = /\boverflow(?:-[xy])?-(?:auto|scroll)\b/;

const FOCUS_RING_CLASSES =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring";

export const ScrollableRegion = React.forwardRef<
  HTMLDivElement | HTMLPreElement,
  ScrollableRegionProps
>(
  (
    {
      as = "div",
      className,
      role = "region",
      tabIndex = 0,
      children,
      ...props
    },
    ref
  ) => {
    const hasOverflowUtility = OVERFLOW_UTILITY_RE.test(className ?? "");
    const mergedClassName = cn(
      hasOverflowUtility ? undefined : "overflow-auto",
      FOCUS_RING_CLASSES,
      className
    );

    if (as === "pre") {
      return (
        <pre
          ref={ref as React.Ref<HTMLPreElement>}
          role={role}
          tabIndex={tabIndex}
          className={mergedClassName}
          {...props}
        >
          {children}
        </pre>
      );
    }

    return (
      <div
        ref={ref as React.Ref<HTMLDivElement>}
        role={role}
        tabIndex={tabIndex}
        className={mergedClassName}
        {...props}
      >
        {children}
      </div>
    );
  }
);
ScrollableRegion.displayName = "ScrollableRegion";
