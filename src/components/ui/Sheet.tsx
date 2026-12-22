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
 *
 * AI AGENT NOTES:
 *   - Keep per-side slide classes in sideClasses map
 *   - Focus ring uses --focus-ring; ensure 44px close target
 * ============================================================
 */
import React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';
import { X } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;
export const SheetPortal = DialogPrimitive.Portal;

export const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-inverse/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
));
SheetOverlay.displayName = DialogPrimitive.Overlay.displayName;

export interface SheetContentProps extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  side?: 'top' | 'bottom' | 'left' | 'right';
  hideCloseButton?: boolean;
  overlayClassName?: string;
  closeButtonLabel?: string;
  showOverlay?: boolean;
}

export const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  SheetContentProps
>(({ className, children, side = 'right', hideCloseButton = false, overlayClassName, closeButtonLabel = 'Close panel', showOverlay = true, ...props }, ref) => {
  const sideClasses = {
    top: "inset-x-0 top-0 border-b data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
    bottom: "inset-x-0 bottom-0 border-t data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
    left: "inset-y-0 left-0 h-full w-3/4 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm",
    right: "inset-y-0 right-0 h-full w-3/4 border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm"
  };

  return (
    <SheetPortal>
      {showOverlay && <SheetOverlay className={overlayClassName} />}
      <DialogPrimitive.Content
        ref={ref}
        aria-modal={showOverlay ? "true" : undefined}
        className={cn(
          "fixed z-50 gap-4 bg-elevated p-5 sm:p-6 shadow-lg transition ease-in-out data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-300 data-[state=open]:duration-500 border border-border-default text-fg-primary",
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
              label={closeButtonLabel}
              className="absolute right-4 top-4"
            />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </SheetPortal>
  );
});
SheetContent.displayName = DialogPrimitive.Content.displayName;

export const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-2 text-center sm:text-left", className)} {...props} />
);
SheetHeader.displayName = "SheetHeader";

export const SheetFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className)} {...props} />
);
SheetFooter.displayName = "SheetFooter";

export const SheetTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn("text-lg font-semibold text-fg-primary", className)} {...props} />
));
SheetTitle.displayName = DialogPrimitive.Title.displayName;

export const SheetDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-sm text-fg-secondary", className)} {...props} />
));
SheetDescription.displayName = DialogPrimitive.Description.displayName;
