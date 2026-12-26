/**
 * ============================================================
 * FILE: src/components/ui/DisclosureButton.tsx
 * PURPOSE:
 *   Accessible disclosure trigger primitive that enforces programmatic
 *   `aria-expanded` state and optional `aria-controls` linkage for
 *   collapsible sections, accordions, and expandable panels.
 *
 * RESPONSIBILITIES:
 *   - Require a boolean `expanded` prop at the TypeScript level
 *   - Render a native `<button type="button">` with `aria-expanded={expanded}`
 *   - Forward optional `controlsId` (or `aria-controls`) and React 19 `ref`
 *   - Provide semantic focus-visible ring defaults compatible with light/dark themes
 *
 * ARCHITECTURE ROLE:
 *   Shared UI-kit primitive exported via `src/components/ui/index.ts`.
 *   Satisfies WCAG 2.2 SC 4.1.2 (Name, Role, Value) using native button
 *   semantics (Technique G108) with zero additional runtime dependencies.
 *
 * KEY ELEMENTS:
 *   - DisclosureButton component
 *   - DisclosureButtonProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:  required `expanded` boolean + optional `controlsId` + button HTML attributes
 *   Output: `<button type="button" aria-expanded={expanded} aria-controls={...}>`
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created shared DisclosureButton primitive to replace hand-rolled
 *     collapsible header buttons lacking programmatic `aria-expanded` state.
 *
 * AI AGENT NOTES:
 *   - Always pass `controlsId` when the controlled collapsible region has a DOM `id`.
 *   - Never use `React.forwardRef` (React 19 accepts `ref` as a regular prop).
 * ============================================================
 */
import * as React from "react";
import { cn } from "@/lib/utils";

export interface DisclosureButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-expanded"> {
  /** Required boolean indicating whether the controlled region is currently expanded. */
  expanded: boolean;
  /** Optional ID of the controlled collapsible panel (wired to `aria-controls`). */
  controlsId?: string;
  ref?: React.Ref<HTMLButtonElement>;
}

const DisclosureButton = ({
  expanded,
  controlsId,
  "aria-controls": ariaControls,
  type = "button",
  className,
  ref,
  children,
  ...props
}: DisclosureButtonProps) => {
  return (
    <button
      ref={ref}
      type={type}
      aria-expanded={expanded}
      aria-controls={controlsId ?? ariaControls}
      className={cn(
        "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
};
DisclosureButton.displayName = "DisclosureButton";

export { DisclosureButton };
