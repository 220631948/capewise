/**
 * ============================================================
 * FILE: src/components/ui/Toast.tsx
 * PURPOSE:
 *   Radix-based toast notification components with five semantic
 *   variants (default, success, destructive, warning, info), including
 *   provider, viewport, item, title, description, close, action, and an
 *   icon map.
 *
 * RESPONSIBILITIES:
 *   - Re-export Radix Toast Provider + render themed Viewport
 *   - Provide Toast item, title, description, close, and action wrappers
 *   - Export toastIconMap mapping variant -> lucide icon
 *
 * ARCHITECTURE ROLE:
 *   Presentational layer of the toast system; state lives in useToast.tsx.
 *
 * KEY ELEMENTS:
 *   - ToastProvider, ToastViewport, Toast, ToastTitle, ToastDescription
 *   - ToastClose, ToastAction, toastIconMap
 *   - ToastProps / ToastActionElement types
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-toast
 *   - class-variance-authority (cva)
 *   - lucide-react (X, CheckCircle, AlertTriangle, AlertCircle, Info)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Radix toast props + variant
 *   Output:
 *     Rendered toast markup with variant-specific styling
 *
 * CHANGE NOTES:
 *   - 2026-10-22: Semantic variants use opaque theme-flipping surfaces and
 *     readable foreground text; semantic borders/icons remain status accents.
 *   - Viewport stacks bottom-right on desktop, full-width bottom on mobile
 *   - Migrated raw green/red/amber/blue to semantic state-* tokens (state-success/error/warning/info) per design system
 *   - Icon map and destructive group styles now use state-error tokens
 *   - 2026-12-21: Migrated toast surface, border, action, and close controls to
 *     semantic theme tokens (bg-elevated, border-border-default, text-fg-primary,
 *     text-fg-secondary, bg-muted) to eliminate dark-mode double-inversion.
 *
 * AI AGENT NOTES:
 *   - Add new variants to the cva variants map + toastIconMap together
 * ============================================================
 */

import * as React from 'react';
import * as ToastPrimitives from '@radix-ui/react-toast';
import { cva, type VariantProps } from 'class-variance-authority';
import { X, CheckCircle, AlertTriangle, AlertCircle, Info } from 'lucide-react';
import { cn } from '@/lib/utils';

const ToastProvider = ToastPrimitives.Provider;

const ToastViewport = React.forwardRef<
  React.ComponentRef<typeof ToastPrimitives.Viewport>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Viewport>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Viewport
    ref={ref}
    className={cn(
      'fixed top-0 z-toast flex max-h-screen w-full flex-col-reverse p-4 sm:bottom-0 sm:right-0 sm:top-auto sm:flex-col md:max-w-[420px]',
      className
    )}
    {...props}
  />
));
ToastViewport.displayName = ToastPrimitives.Viewport.displayName;

const toastVariants = cva(
  'group pointer-events-auto relative flex w-full items-center justify-between space-x-4 overflow-hidden rounded-lg border p-4 pr-8 shadow-lg transition-all data-[swipe=cancel]:translate-x-0 data-[swipe=end]:translate-x-[var(--radix-toast-swipe-end-x)] data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=move]:transition-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[swipe=end]:animate-out data-[state=closed]:fade-out-80 data-[state=closed]:slide-out-to-right-full data-[state=open]:slide-in-from-top-full data-[state=open]:sm:slide-in-from-bottom-full',
  {
    variants: {
      variant: {
        default: 'border-border-default bg-elevated text-fg-primary',
        success: 'border-state-success/40 bg-elevated text-fg-primary',
        destructive: 'border-state-error/40 bg-elevated text-fg-primary',
        warning: 'border-state-warning/40 bg-elevated text-fg-primary',
        info: 'border-state-info/40 bg-elevated text-fg-primary',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

const Toast = React.forwardRef<
  React.ComponentRef<typeof ToastPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Root> & VariantProps<typeof toastVariants>
>(({ className, variant, ...props }, ref) => {
  return (
    <ToastPrimitives.Root
      ref={ref}
      className={cn(toastVariants({ variant }), className)}
      {...props}
    />
  );
});
Toast.displayName = ToastPrimitives.Root.displayName;

const ToastAction = React.forwardRef<
  React.ComponentRef<typeof ToastPrimitives.Action>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Action>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Action
    ref={ref}
    className={cn(
      'inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-border-default bg-transparent px-3 text-sm font-medium text-fg-primary transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-focus-ring disabled:pointer-events-none disabled:opacity-50 group-[.destructive]:border-state-error/20 group-[.destructive]:hover:bg-state-error/10 group-[.destructive]:hover:text-state-error group-[.destructive]:focus:ring-state-error',
      className
    )}
    {...props}
  />
));
ToastAction.displayName = ToastPrimitives.Action.displayName;

const ToastClose = React.forwardRef<
  React.ComponentRef<typeof ToastPrimitives.Close>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Close>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Close
    ref={ref}
    aria-label="Close notification"
    className={cn(
      'absolute right-2 top-2 rounded-md p-1 min-h-[32px] min-w-[32px] inline-flex items-center justify-center text-fg-secondary opacity-0 transition-opacity hover:text-fg-primary focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring group-hover:opacity-100 group-[.destructive]:text-state-error/80 group-[.destructive]:hover:text-state-error group-[.destructive]:focus-visible:ring-state-error',
      className
    )}
    toast-close=""
    {...props}
  >
    <X className="h-4 w-4" aria-hidden="true" />
    <span className="sr-only">Close</span>
  </ToastPrimitives.Close>
));
ToastClose.displayName = ToastPrimitives.Close.displayName;

const ToastTitle = React.forwardRef<
  React.ComponentRef<typeof ToastPrimitives.Title>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Title>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Title ref={ref} className={cn('text-sm font-semibold', className)} {...props} />
));
ToastTitle.displayName = ToastPrimitives.Title.displayName;

const ToastDescription = React.forwardRef<
  React.ComponentRef<typeof ToastPrimitives.Description>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Description>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Description
    ref={ref}
    className={cn('text-sm opacity-90', className)}
    {...props}
  />
));
ToastDescription.displayName = ToastPrimitives.Description.displayName;

type ToastProps = React.ComponentPropsWithoutRef<typeof Toast>;
type ToastActionElement = React.ReactElement<typeof ToastAction>;

// Toast icon helper — uses semantic state-* tokens per design system
const toastIconMap = {
  default: null,
  success: <CheckCircle className="h-5 w-5 text-state-success" aria-hidden="true" />,
  destructive: <AlertCircle className="h-5 w-5 text-state-error" aria-hidden="true" />,
  warning: <AlertTriangle className="h-5 w-5 text-state-warning" aria-hidden="true" />,
  info: <Info className="h-5 w-5 text-state-info" aria-hidden="true" />,
};

export {
  type ToastProps,
  type ToastActionElement,
  ToastProvider,
  ToastViewport,
  Toast,
  ToastTitle,
  ToastDescription,
  ToastClose,
  ToastAction,
  toastIconMap,
};
