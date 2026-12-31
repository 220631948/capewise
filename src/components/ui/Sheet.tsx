/**
 * ============================================================
 * FILE: src/components/ui/Sheet.tsx
 * PURPOSE:
 *   Side sheet primitives built on Radix UI's dialog, providing a
 *   sliding panel from any edge (top/bottom/left/right) with overlay,
 *   header, footer, title, description, and close button.
 *
 * RESPONSIBILITIES:
 *   - Re-export Radix Dialog Root/Trigger/Close/Portal as Sheet pieces
 *   - Style a side-anchored Content with per-side enter/exit animations
 *   - Compose header/footer/title/description sections
 *
 * ARCHITECTURE ROLE:
 *   Common side-panel primitive; shares Radix dialog plumbing with Dialog/Drawer.
 *
 * KEY ELEMENTS:
 *   - Sheet, SheetTrigger, SheetClose, SheetPortal
 *   - SheetOverlay, SheetContent (side prop), SheetHeader, SheetFooter
 *   - SheetTitle, SheetDescription
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-dialog
 *   - lucide-react (X)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard Radix dialog props + side + className + children
 *   Output:
 *     Themed side sheet markup
 *
 * CHANGE NOTES:
 *   - Side defaults to right; mobile width is w-3/4 / sm:max-w-sm
 *   - Close button 44px + focus-ring; Title/Description dark variants AA (2026-09)
 *   - 2026-10-13 (S3): close affordance composed from the shared IconButton (label
 *     "Close panel") instead of a duplicated inline class list.
 *   - 2026-11-07: SheetTitle changed from text-surface-950 to text-surface-900;
 *     surface-950 is sanctioned only inside .public-editorial (LPD-005) and must
 *     never appear in authenticated app surfaces.
 *   - 2026-12-21: Migrated overlay, content, title, description, and close trigger
 *     to semantic theme tokens (bg-elevated, border-border-default, text-fg-primary,
 *     text-fg-secondary) to eliminate dark-mode double-inversion.
 *   - 2026-12-27: Replaced inert slide classes with internal overlay-backdrop-motion
 *     and directional overlay-sheet-{top,bottom,left,right}-motion utilities, and
 *     replaced raw shadow-lg with shadow-elevation-3.
 *   - 2026-12-28: Extended SheetContent with optional showOverlay, portal, and
 *     fallbackFocusSelector props; added NonModalDrawer primitives (modal={false},
 *     inline/non-portaled default, outside-interaction suppression for MapLibre
 *     canvas, input-guarded Escape, and controlled onCloseAutoFocus restoration).
 *     Fallback selector targets main[tabindex="-1"], main instead of role="main"
 *     to honor the single-main-landmark static contract.
 *   - 2026-12-31: Removed deprecated React.MutableRefObject casts from
 *     SheetContent and NonModalDrawer ref merging (React 19 RefObject.current
 *     is directly mutable).
 *
 * AI AGENT NOTES:
 *   - Keep per-side slide classes in sideClasses map
 *   - Focus ring uses --focus-ring; ensure 44px close target
 * ============================================================
 */
import React, { useEffect, useRef } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';
import { X } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';

const DEFAULT_FALLBACK_FOCUS_SELECTOR =
  'main [tabindex="-1"], [data-panel-id="map-viewport"] button:not([disabled]), main button:not([disabled]), main[tabindex="-1"], main';

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  if (tagName === 'INPUT' || tagName === 'TEXTAREA') {
    return !target.hasAttribute('data-command-input');
  }
  return Boolean(target.isContentEditable);
}

function isUsableFocusTarget(el: HTMLElement | null): el is HTMLElement {
  if (!el || typeof document === 'undefined') return false;
  if (!document.contains(el)) return false;
  if (el === document.body || el === document.documentElement) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.closest('[inert], [aria-hidden="true"]')) return false;
  return typeof el.focus === 'function';
}

function focusFallbackTarget(fallbackFocusSelector?: string): boolean {
  if (typeof document === 'undefined') return false;
  const selectors = fallbackFocusSelector
    ? [fallbackFocusSelector, DEFAULT_FALLBACK_FOCUS_SELECTOR]
    : [DEFAULT_FALLBACK_FOCUS_SELECTOR];

  for (const selector of selectors) {
    try {
      const candidate = document.querySelector<HTMLElement>(selector);
      if (isUsableFocusTarget(candidate)) {
        candidate.focus({ preventScroll: true });
        return true;
      }
    } catch {
      // Ignore invalid custom selector and continue to default fallback
    }
  }
  return false;
}

function createCloseAutoFocusHandler(
  previousFocusRef: React.RefObject<HTMLElement | null>,
  contentRef: React.RefObject<HTMLDivElement | null>,
  fallbackFocusSelector?: string,
  userHandler?: (event: Event) => void,
) {
  return (event: Event) => {
    userHandler?.(event);
    if (event.defaultPrevented) return;

    event.preventDefault();

    if (typeof document === 'undefined') return;

    const currentActive = document.activeElement as HTMLElement | null;
    const isFocusAlreadyElsewhere =
      currentActive !== null &&
      currentActive !== document.body &&
      currentActive !== document.documentElement &&
      document.contains(currentActive) &&
      !contentRef.current?.contains(currentActive);

    if (isFocusAlreadyElsewhere) {
      return;
    }

    const previous = previousFocusRef.current;
    previousFocusRef.current = null;

    if (isUsableFocusTarget(previous)) {
      previous.focus({ preventScroll: true });
      return;
    }

    focusFallbackTarget(fallbackFocusSelector);
  };
}

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;
export const SheetPortal = DialogPrimitive.Portal;

export const SheetOverlay = ({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-drawer bg-inverse/60 backdrop-blur-sm overlay-backdrop-motion",
      className
    )}
    {...props}
  />
);
SheetOverlay.displayName = DialogPrimitive.Overlay.displayName;

interface SheetContentProps extends React.ComponentProps<typeof DialogPrimitive.Content> {
  side?: 'top' | 'bottom' | 'left' | 'right';
  hideCloseButton?: boolean;
  /** Whether to render the modal backdrop scrim (default true). */
  showOverlay?: boolean;
  /** Whether to portal into document.body (default true). Set false for layout-slotted inline drawers. */
  portal?: boolean;
  /** CSS selector to focus inside onCloseAutoFocus if the original trigger is detached or document.body. */
  fallbackFocusSelector?: string;
}

export const SheetContent = ({
  className,
  children,
  side = 'right',
  hideCloseButton = false,
  showOverlay = true,
  portal = true,
  fallbackFocusSelector,
  onCloseAutoFocus,
  ref,
  ...props
}: SheetContentProps) => {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const internalContentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && active !== document.documentElement) {
      previousFocusRef.current = active;
    }
  }, []);

  const sideClasses = {
    top: "inset-x-0 top-0 border-b overlay-sheet-top-motion",
    bottom: "inset-x-0 bottom-0 border-t overlay-sheet-bottom-motion",
    left: "inset-y-0 left-0 h-full w-3/4 border-r overlay-sheet-left-motion sm:max-w-sm",
    right: "inset-y-0 right-0 h-full w-3/4 border-l overlay-sheet-right-motion sm:max-w-sm"
  };

  const handleCloseAutoFocus = fallbackFocusSelector
    ? createCloseAutoFocusHandler(previousFocusRef, internalContentRef, fallbackFocusSelector, onCloseAutoFocus)
    : onCloseAutoFocus;

  const setMergedRef = (node: HTMLDivElement | null) => {
    internalContentRef.current = node;
    if (typeof ref === 'function') {
      ref(node);
    } else if (ref && 'current' in ref) {
      ref.current = node;
    }
  };

  const contentNode = (
    <>
      {showOverlay && <SheetOverlay />}
      <DialogPrimitive.Content
        ref={setMergedRef}
        onCloseAutoFocus={handleCloseAutoFocus}
        className={cn(
          "fixed z-drawer gap-4 bg-elevated p-5 sm:p-6 shadow-elevation-3 border border-border-default text-fg-primary",
          sideClasses[side],
          className
        )}
        {...props}
      >
        {children}
        {!hideCloseButton && (
          <DialogPrimitive.Close asChild>
            <IconButton
              icon={X}
              label="Close panel"
              className="absolute right-4 top-4"
            />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </>
  );

  return portal ? <SheetPortal>{contentNode}</SheetPortal> : contentNode;
};
SheetContent.displayName = DialogPrimitive.Content.displayName;

export interface NonModalDrawerProps
  extends Omit<React.ComponentProps<typeof DialogPrimitive.Content>, 'asChild'> {
  /** Controlled open state. Keep NonModalDrawer mounted when false so onCloseAutoFocus runs. */
  open: boolean;
  /** Controlled open state change callback. */
  onOpenChange: (open: boolean) => void;
  /** Render inline without DialogPortal by default so WorkspacePanelLayout slots remain intact. */
  portal?: boolean;
  /** Render backdrop overlay scrim (default false for non-modal map overlays). */
  showOverlay?: boolean;
  /** Prevent outside-click and pointer-down dismissal so MapLibre canvas stays interactive (default true). */
  preventOutsideDismiss?: boolean;
  /** CSS selector to focus inside onCloseAutoFocus if the original trigger is detached or document.body. */
  fallbackFocusSelector?: string;
  /** Marks the drawer with data-fixed-bottom-bar="true" so parent scroll containers reserve bottom clearance (WCAG 2.2 SC 2.4.11). */
  fixedBottomBar?: boolean;
}

export const NonModalDrawer = ({
  open,
  onOpenChange,
  portal = false,
  showOverlay = false,
  preventOutsideDismiss = true,
  fallbackFocusSelector,
  fixedBottomBar = false,
  className,
  children,
  onEscapeKeyDown,
  onInteractOutside,
  onPointerDownOutside,
  onCloseAutoFocus,
  ref,
  ...props
}: NonModalDrawerProps) => {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const internalContentRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  if (open && !wasOpenRef.current && typeof document !== 'undefined') {
    const active = document.activeElement as HTMLElement | null;
    if (
      active &&
      active !== document.body &&
      active !== document.documentElement &&
      !internalContentRef.current?.contains(active)
    ) {
      previousFocusRef.current = active;
    }
  }
  wasOpenRef.current = open;

  const setMergedRef = (node: HTMLDivElement | null) => {
    internalContentRef.current = node;
    if (typeof ref === 'function') {
      ref(node);
    } else if (ref && 'current' in ref) {
      ref.current = node;
    }
  };

  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    if (isEditableElement(event.target)) {
      event.preventDefault();
      return;
    }
    onEscapeKeyDown?.(event);
  };

  const handleInteractOutside: React.ComponentProps<typeof DialogPrimitive.Content>['onInteractOutside'] = (event) => {
    if (preventOutsideDismiss) {
      event.preventDefault();
    }
    onInteractOutside?.(event);
  };

  const handlePointerDownOutside: React.ComponentProps<typeof DialogPrimitive.Content>['onPointerDownOutside'] = (event) => {
    if (preventOutsideDismiss) {
      event.preventDefault();
    }
    onPointerDownOutside?.(event);
  };

  const handleCloseAutoFocus = createCloseAutoFocusHandler(
    previousFocusRef,
    internalContentRef,
    fallbackFocusSelector,
    onCloseAutoFocus,
  );

  const contentNode = (
    <>
      {showOverlay && <SheetOverlay />}
      <DialogPrimitive.Content
        ref={setMergedRef}
        aria-describedby={props['aria-describedby'] ?? undefined}
        data-fixed-bottom-bar={fixedBottomBar ? 'true' : undefined}
        onEscapeKeyDown={handleEscapeKeyDown}
        onInteractOutside={handleInteractOutside}
        onPointerDownOutside={handlePointerDownOutside}
        onCloseAutoFocus={handleCloseAutoFocus}
        className={cn('outline-none', className)}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </>
  );

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange} modal={false}>
      {portal ? <SheetPortal>{contentNode}</SheetPortal> : contentNode}
    </DialogPrimitive.Root>
  );
};
NonModalDrawer.displayName = 'NonModalDrawer';

export const NonModalDrawerTitle = DialogPrimitive.Title;
export const NonModalDrawerDescription = DialogPrimitive.Description;
export const NonModalDrawerClose = DialogPrimitive.Close;

export const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-2 text-center sm:text-left", className)} {...props} />
);
SheetHeader.displayName = "SheetHeader";

export const SheetFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className)} {...props} />
);
SheetFooter.displayName = "SheetFooter";

export const SheetTitle = ({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) => (
  <DialogPrimitive.Title ref={ref} className={cn("text-lg font-semibold text-fg-primary", className)} {...props} />
);
SheetTitle.displayName = DialogPrimitive.Title.displayName;

export const SheetDescription = ({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-sm text-fg-secondary", className)} {...props} />
);
SheetDescription.displayName = DialogPrimitive.Description.displayName;
