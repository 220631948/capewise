/**
 * ============================================================
 * FILE: src/components/ui/Drawer.tsx
 * PURPOSE:
 *   Bottom-sheet drawer primitives built on Radix UI's dialog,
 *   providing a slide-up panel with a drag handle and close button.
 *
 * RESPONSIBILITIES:
 *   - Re-export Radix Dialog Root/Trigger/Close/Portal as Drawer pieces
 *   - Style a bottom-anchored Content with handle, header/footer/title/description
 *
 * ARCHITECTURE ROLE:
 *   Mobile-friendly panel primitive; shares Radix dialog plumbing with Dialog/Sheet.
 *
 * KEY ELEMENTS:
 *   - Drawer, DrawerTrigger, DrawerClose, DrawerPortal
 *   - DrawerOverlay, DrawerContent, DrawerHeader, DrawerFooter
 *   - DrawerTitle, DrawerDescription
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-dialog
 *   - lucide-react (X)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard Radix dialog props + className + children
 *   Output:
 *     Themed bottom sheet markup
 *
 * CHANGE NOTES:
 *   - Content max-height capped at 96% of viewport
 *   - Close button 44px + focus-ring; Description AA surface-600/300 (2026-09)
 *   - 2026-10-13 (S3): close affordance composed from the shared IconButton (label
 *     "Close drawer"). The prior claim that this close had no accessible name was
 *     checked and found false — it carried an sr-only "Close" span; the fix here is
 *     de-duplication, not a missing label.
 *   - 2026-12-21: Migrated overlay, content, drag handle, title, and description to
 *     semantic theme tokens (bg-elevated, border-border-default, text-fg-primary,
 *     text-fg-secondary) to eliminate dark-mode double-inversion.
 *
 * AI AGENT NOTES:
 *   - Keep slide-in-from-bottom enter/exit animations intact
 *   - Focus ring uses --focus-ring; 44px close target
 * ============================================================
 */
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cn } from "@/lib/utils";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";

export const Drawer = DialogPrimitive.Root;
export const DrawerTrigger = DialogPrimitive.Trigger;
export const DrawerClose = DialogPrimitive.Close;
export const DrawerPortal = DialogPrimitive.Portal;

export const DrawerOverlay = React.forwardRef<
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
DrawerOverlay.displayName = DialogPrimitive.Overlay.displayName;

export interface DrawerContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  hideCloseButton?: boolean;
  hideHandle?: boolean;
  overlayClassName?: string;
  showOverlay?: boolean;
  closeButtonLabel?: string;
  rawChildren?: boolean;
}

export const DrawerContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DrawerContentProps
>(({
  className,
  children,
  hideCloseButton = false,
  hideHandle = false,
  overlayClassName,
  showOverlay = true,
  closeButtonLabel = "Close drawer",
  rawChildren = false,
  ...props
}, ref) => (
  <DrawerPortal>
    {showOverlay && <DrawerOverlay className={overlayClassName} />}
    <DialogPrimitive.Content
      ref={ref}
      aria-modal={showOverlay ? "true" : undefined}
      className={cn(
        "fixed inset-x-0 bottom-0 z-50 max-h-[96%] flex flex-col rounded-t-2xl border border-border-default bg-elevated text-fg-primary shadow-2xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
        className
      )}
      {...props}
    >
      {!hideHandle && (
        <div className="mx-auto mt-4 h-2 w-[100px] rounded-full bg-border-default shrink-0" />
      )}
      {rawChildren ? (
        children
      ) : (
        <div className="flex-1 overflow-auto p-6 text-fg-primary">
          {children}
        </div>
      )}
      {!hideCloseButton && (
        <DialogPrimitive.Close asChild>
          <IconButton icon={X} label={closeButtonLabel} className="absolute right-4 top-4" />
        </DialogPrimitive.Close>
      )}
    </DialogPrimitive.Content>
  </DrawerPortal>
));
DrawerContent.displayName = DialogPrimitive.Content.displayName;

export const DrawerHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-1.5 text-center sm:text-left", className)} {...props} />
);
DrawerHeader.displayName = "DrawerHeader";

export const DrawerFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2 mt-auto pt-4", className)} {...props} />
);
DrawerFooter.displayName = "DrawerFooter";

export const DrawerTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn("text-lg font-bold leading-none tracking-tight text-fg-primary", className)} {...props} />
));
DrawerTitle.displayName = DialogPrimitive.Title.displayName;

export const DrawerDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-sm text-fg-secondary", className)} {...props} />
));
DrawerDescription.displayName = DialogPrimitive.Description.displayName;
