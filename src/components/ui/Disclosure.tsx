/**
 * ============================================================
 * FILE: src/components/ui/Disclosure.tsx
 * PURPOSE:
 *   Accessible disclosure primitives (Disclosure, DisclosureTrigger,
 *   DisclosureContent) satisfying WCAG 2.2 SC 4.1.2 (Name, Role, Value,
 *   Level A) and eliminating common failure F15.
 *
 * RESPONSIBILITIES:
 *   - Require an explicit boolean `expanded` prop on DisclosureTrigger so
 *     aria-expanded cannot be omitted at compile time.
 *   - Support native <button type="button"> rendering and @radix-ui/react-slot
 *     `asChild` composition with Button and IconButton.
 *   - Wire aria-controls via React.useId() only when the controlled region is
 *     present in the DOM, preventing dangling IDREF warnings in screen readers.
 *   - Prevent conflicting aria-pressed attributes on disclosure triggers at the
 *     TypeScript type level.
 *
 * ARCHITECTURE ROLE:
 *   Shared UI primitive in src/components/ui/, re-exported via
 *   src/components/ui/index.ts. Built with zero new runtime dependencies.
 *
 * KEY ELEMENTS:
 *   - Disclosure: optional state + ID provider for paired trigger/content
 *   - DisclosureTrigger: button/Slot trigger emitting aria-expanded & aria-controls
 *   - DisclosureContent: controlled region bound to Disclosure's generated ID
 *
 * DEPENDENCIES:
 *   - react
 *   - @radix-ui/react-slot
 *
 * DATA FLOW:
 *   Input:  expanded boolean, optional open/onOpenChange, controlsId, children
 *   Output: semantic button with aria-expanded (+ aria-controls when mounted)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created Disclosure, DisclosureTrigger, and DisclosureContent
 *     primitives to replace hand-rolled disclosure buttons lacking aria-expanded.
 *
 * AI AGENT NOTES:
 *   - Never set both aria-expanded and aria-pressed on the same control.
 *   - Only pass controlsId / aria-controls when the target element exists in the DOM.
 * ============================================================
 */

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';

interface DisclosureContextValue {
  open: boolean;
  setOpen: (next: boolean) => void;
  contentId: string;
  contentMounted: boolean;
  setContentMounted: (mounted: boolean) => void;
}

const DisclosureContext = React.createContext<DisclosureContextValue | null>(null);

export interface DisclosureProps {
  /** Controlled expanded state. */
  open?: boolean;
  /** Initial expanded state when uncontrolled. Defaults to false. */
  defaultOpen?: boolean;
  /** Callback fired when the disclosure state toggles. */
  onOpenChange?: (open: boolean) => void;
  /** Optional explicit ID for the DisclosureContent region; defaults to React.useId(). */
  id?: string;
  children: React.ReactNode;
}

export function Disclosure({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  id,
  children,
}: DisclosureProps) {
  const generatedId = React.useId();
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const [contentMounted, setContentMounted] = React.useState(false);

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const contextValue = React.useMemo<DisclosureContextValue>(
    () => ({
      open,
      setOpen,
      contentId: id ?? generatedId,
      contentMounted,
      setContentMounted,
    }),
    [open, setOpen, id, generatedId, contentMounted],
  );

  return (
    <DisclosureContext.Provider value={contextValue}>
      {children}
    </DisclosureContext.Provider>
  );
}
Disclosure.displayName = 'Disclosure';

export interface DisclosureTriggerProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'aria-expanded' | 'aria-pressed'
  > {
  /** Required live expanded state mapped to aria-expanded. */
  expanded: boolean;
  /** Optional ID of the controlled region; only pass when that element is mounted in the DOM. */
  controlsId?: string;
  /** Compose onto a child Button or IconButton via @radix-ui/react-slot. */
  asChild?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
}

export function DisclosureTrigger({
  expanded,
  controlsId,
  asChild = false,
  type = 'button',
  onClick,
  'aria-controls': ariaControlsProp,
  ref,
  ...props
}: DisclosureTriggerProps) {
  const ctx = React.useContext(DisclosureContext);
  const Comp = asChild ? Slot : 'button';

  const resolvedControls =
    ariaControlsProp ??
    controlsId ??
    (ctx && ctx.contentMounted ? ctx.contentId : undefined);

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (!event.defaultPrevented && ctx && !onClick) {
      ctx.setOpen(!ctx.open);
    }
  };

  return (
    <Comp
      ref={ref}
      type={type}
      aria-expanded={expanded}
      aria-controls={resolvedControls}
      data-state={expanded ? 'open' : 'closed'}
      onClick={onClick || ctx ? handleClick : undefined}
      {...props}
    />
  );
}
DisclosureTrigger.displayName = 'DisclosureTrigger';

export interface DisclosureContentProps
  extends React.HTMLAttributes<HTMLDivElement> {
  /** Optional controlled open state when used outside <Disclosure>. */
  open?: boolean;
  /** Keep the DOM node mounted with the `hidden` attribute when closed. */
  forceMount?: boolean;
  /** Compose onto a child element via @radix-ui/react-slot. */
  asChild?: boolean;
  ref?: React.Ref<HTMLDivElement>;
}

export function DisclosureContent({
  open: openProp,
  forceMount = false,
  asChild = false,
  id,
  hidden,
  ref,
  ...props
}: DisclosureContentProps) {
  const ctx = React.useContext(DisclosureContext);
  const isOpen = openProp ?? ctx?.open ?? true;
  const shouldRender = forceMount || isOpen;

  React.useEffect(() => {
    if (!ctx) return;
    ctx.setContentMounted(shouldRender);
    return () => {
      ctx.setContentMounted(false);
    };
  }, [ctx, shouldRender]);

  if (!shouldRender) {
    return null;
  }

  const Comp = asChild ? Slot : 'div';
  const resolvedId = id ?? ctx?.contentId;

  return (
    <Comp
      ref={ref}
      id={resolvedId}
      hidden={hidden ?? (forceMount && !isOpen ? true : undefined)}
      data-state={isOpen ? 'open' : 'closed'}
      {...props}
    />
  );
}
DisclosureContent.displayName = 'DisclosureContent';
