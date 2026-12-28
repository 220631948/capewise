/**
 * ============================================================
 * FILE: src/components/ui/ToggleButton.tsx
 * PURPOSE:
 *   Accessible toggle button and toggle group primitives (ToggleButton,
 *   ToggleGroup) satisfying WCAG 2.2 SC 4.1.2 (Name, Role, Value, Level A)
 *   and eliminating common failure F15.
 *
 * RESPONSIBILITIES:
 *   - Require an explicit boolean `pressed` prop on ToggleButton so
 *     aria-pressed cannot be omitted at compile time.
 *   - Support native <button type="button"> rendering and @radix-ui/react-slot
 *     `asChild` composition with Button and IconButton.
 *   - Preserve caller Tailwind classes and semantic design tokens without
 *     altering visual layout or touch target sizes.
 *   - Wrap multi-option filter and mode button sets in a semantic role="group"
 *     container with a required accessible `label` mapped to aria-label.
 *   - Prevent conflicting aria-expanded attributes on toggle buttons at the
 *     TypeScript type level.
 *
 * ARCHITECTURE ROLE:
 *   Shared UI primitive in src/components/ui/, re-exported via
 *   src/components/ui/index.ts. Built with zero new runtime dependencies.
 *
 * KEY ELEMENTS:
 *   - ToggleButton: button/Slot primitive emitting aria-pressed={pressed}
 *   - ToggleGroup: role="group" container with required label prop
 *
 * DEPENDENCIES:
 *   - react
 *   - @radix-ui/react-slot
 *
 * DATA FLOW:
 *   Input:  pressed boolean (ToggleButton), label string (ToggleGroup)
 *   Output: semantic button with aria-pressed / group with role="group"
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created ToggleButton and ToggleGroup primitives to replace
 *     hand-rolled filter chips, mode switches, and binary toggles lacking aria-pressed.
 *
 * AI AGENT NOTES:
 *   - Never set both aria-pressed and aria-expanded on the same control.
 *   - Do not convert existing Radix Tabs (role="tab"), Switch (role="switch"),
 *     or Checkbox (role="checkbox") controls to ToggleButton.
 * ============================================================
 */

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';

export interface ToggleButtonProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'aria-pressed' | 'aria-expanded'
  > {
  /** Required live pressed/active state mapped to aria-pressed. */
  pressed: boolean;
  /** Compose onto a child Button or IconButton via @radix-ui/react-slot. */
  asChild?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
}

export function ToggleButton({
  pressed,
  asChild = false,
  type = 'button',
  ref,
  ...props
}: ToggleButtonProps) {
  const Comp = asChild ? Slot : 'button';

  return (
    <Comp
      ref={ref}
      type={type}
      aria-pressed={pressed}
      data-state={pressed ? 'on' : 'off'}
      {...props}
    />
  );
}
ToggleButton.displayName = 'ToggleButton';

export interface ToggleGroupProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'role' | 'aria-label'> {
  /** Required accessible group name mapped to aria-label. */
  label: string;
  /** Compose onto a child container via @radix-ui/react-slot. */
  asChild?: boolean;
  ref?: React.Ref<HTMLDivElement>;
}

export function ToggleGroup({
  label,
  asChild = false,
  ref,
  ...props
}: ToggleGroupProps) {
  const Comp = asChild ? Slot : 'div';

  return (
    <Comp
      ref={ref}
      role="group"
      aria-label={label}
      {...props}
    />
  );
}
ToggleGroup.displayName = 'ToggleGroup';
