/**
 * ============================================================
 * FILE: src/components/ui/Dialog.tsx
 * PURPOSE:
 *   Accessible modal dialog primitives built on Radix UI's dialog,
 *   providing overlay, content, header, footer, title, and description
 *   pieces with a close button.
 *
 * RESPONSIBILITIES:
 *   - Re-export Radix Dialog Root/Trigger/Portal/Close
 *   - Style Overlay, Content, Header, Footer, Title, Description
 *   - Render a close (X) affordance inside content
 *
 * ARCHITECTURE ROLE:
 *   Foundational modal primitive of the UI kit; Drawer and Sheet share
 *   the same Radix dialog backing.
 *
 * KEY ELEMENTS:
 *   - Dialog, DialogTrigger, DialogPortal, DialogClose
 *   - DialogOverlay, DialogContent, DialogHeader, DialogFooter
 *   - DialogTitle, DialogDescription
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
 *     Themed modal overlay/content markup
 *
 * CHANGE NOTES:
 *   - Content is centered; the data-[state=*]:animate-in / zoom-in-95 / slide-in-* classes on
 *     DialogContent are INERT (no tailwindcss-animate plugin, no Tailwind config in this
 *     project) — measured animation-duration is 0s. Verified 2026-10-13, kept because removing
 *     them changes nothing visually and would hide the intent if the plugin is ever added.
 *   - Close button 44px + focus-visible:ring-2 focus-ring; Description AA surface-600
 *   - 2026-09-07: Removed conflicting dark: text overrides from DialogTitle and
 *     DialogDescription so text color flips properly to crisp white/light in dark mode.
 *   - 2026-10-13 (S3): the hand-rolled close button is now <DialogPrimitive.Close asChild>
 *     wrapping the shared IconButton, so the accessible name ("Close dialog") and the
 *     44px target come from one primitive instead of being restated per overlay component.
 *   - 2026-11-07: DialogOverlay changed from bg-surface-950/50 to bg-surface-900/50;
 *     surface-950 is sanctioned only inside .public-editorial (LPD-005) and must never
 *     appear in authenticated app surfaces such as modals.
 *   - 2026-12-21: Migrated overlay, content, title, description, and close trigger to
 *     semantic theme tokens (bg-elevated, border-border-default, text-fg-primary,
 *     text-fg-secondary, bg-inverse/60) so portals inherit dark/light themes cleanly.
 *
 * AI AGENT NOTES:
 *   - Keep Radix subcomponents re-exported alongside styled wrappers
 *   - Focus ring uses --focus-ring; ensure close hit target 44px
 * ============================================================
 */
import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';
import { X } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogPortal = DialogPrimitive.Portal;
export const DialogClose = DialogPrimitive.Close;

export const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-dialog bg-inverse/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
      className
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DIALOG_SIZE_CLASSES = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  '2xl': 'max-w-2xl',
  '4xl': 'max-w-4xl',
  '6xl': 'max-w-6xl',
} as const;

const DIALOG_ALIGN_CLASSES = {
  center:
    'left-[50%] top-[50%] translate-x-[-50%] translate-y-[-50%] data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]',
  top: 'left-[50%] top-16 sm:top-24 translate-x-[-50%]',
} as const;

export type DialogSize = keyof typeof DIALOG_SIZE_CLASSES;
export type DialogAlign = keyof typeof DIALOG_ALIGN_CLASSES;

export interface DialogContentProps extends React.ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> {
  size?: DialogSize;
  align?: DialogAlign;
  hideCloseButton?: boolean;
  overlayClassName?: string;
}

export const DialogContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(
  (
    {
      className,
      children,
      size = 'lg',
      align = 'center',
      hideCloseButton = false,
      overlayClassName,
      ...props
    },
    ref
  ) => (
    <DialogPortal>
      <DialogOverlay className={overlayClassName} />
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          'fixed z-dialog grid w-[calc(100%-1.5rem)] gap-4 border border-border-default bg-elevated p-4 sm:p-6 text-fg-primary shadow-2xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 sm:rounded-xl max-h-[calc(100vh-2rem)] overflow-y-auto',
          DIALOG_SIZE_CLASSES[size],
          DIALOG_ALIGN_CLASSES[align],
          className
        )}
        {...props}
      >
        {children}
        {!hideCloseButton && (
          <DialogPrimitive.Close asChild>
            <IconButton icon={X} label="Close dialog" className="absolute right-3 top-3" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
);
DialogContent.displayName = DialogPrimitive.Content.displayName;

export const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col space-y-1.5 text-center sm:text-left', className)} {...props} />
);
DialogHeader.displayName = 'DialogHeader';

export const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn('flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2', className)}
    {...props}
  />
);
DialogFooter.displayName = 'DialogFooter';

export const DialogTitle = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn('text-lg font-bold leading-none tracking-tight text-fg-primary', className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

export const DialogDescription = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('text-sm text-fg-secondary', className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;
