/**
 * ============================================================
 * FILE: src/components/ui/ConfirmDialog.tsx
 * PURPOSE:
 *   Accessible confirmation modal that replaces window.confirm()
 *   calls across the app, built on the AlertDialog primitives.
 *
 * RESPONSIBILITIES:
 *   - Render a controlled confirm/cancel dialog with focus trapping
 *   - Support default and destructive variants
 *   - Expose onConfirm/onCancel callbacks, custom copy, and optional focus restoration
 *
 * ARCHITECTURE ROLE:
 *   Composition layer over AlertDialog; consumed by pages needing
 *   destructive or blocking confirmations.
 *
 * KEY ELEMENTS:
 *   - ConfirmDialog component
 *   - ConfirmDialogProps interface (open, onOpenChange, title, description, confirmText, cancelText, variant, isLoading, onConfirm, onCancel)
 *
 * DEPENDENCIES:
 *   - @/components/ui/AlertDialog (all subcomponents)
 *   - lucide-react (Loader2)
 *
 * DATA FLOW:
 *   Input:
 *     open/onOpenChange + title/description + confirm/cancel text + callbacks
 *   Output:
 *     Rendered AlertDialog modal; fires onConfirm/onCancel on button press
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Capture deletion focus context on open and fall back to
 *     adjacent sibling or ancestor landmark on close when opener unmounts;
 *     keep dialog open while async onConfirm promises are in flight.
 *   - 2026-10-22: Capture the ordinary opener before focus enters a controlled
 *     dialog; restore it on close unless a caller supplies its own handler.
 *   - 2026-10-17: Forward optional onCloseAutoFocus for confirmations opened
 *     without an AlertDialogTrigger; existing consumers retain default behavior.
 *   - All props are fully controlled via open/onOpenChange
 *   - Destructive variant overrides the action button to red
 *   - 2026-11-07: Destructive variant changed from bg-red-600 / text-white /
 *     hover:bg-red-500 (raw red, not in the token system) to bg-state-error /
 *     text-surface-50 / hover:bg-state-error/90 so it uses only sanctioned
 *     design tokens and flips correctly in dark mode.
 *   - 2026-12-21: Destructive action text migrated to semantic text-fg-on-primary.
 *
 * AI AGENT NOTES:
 *   - Prefer this component over window.confirm() in new code
 * ============================================================
 */

import * as React from "react";
import { Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/AlertDialog";
import {
  captureDeletionFocusContext,
  restoreDeletionFocus,
  type DeletionFocusContext,
} from "@/lib/focusFallback";

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  variant?: "default" | "destructive";
  isLoading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel?: () => void;
  onCloseAutoFocus?: React.ComponentPropsWithoutRef<typeof AlertDialogContent>["onCloseAutoFocus"];
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title = "Are you sure?",
  description = "This action cannot be undone.",
  confirmText = "Continue",
  cancelText = "Cancel",
  variant = "default",
  isLoading = false,
  onConfirm,
  onCancel,
  onCloseAutoFocus,
}: ConfirmDialogProps) {
  const openerRef = React.useRef<HTMLElement | null>(null);
  const focusContextRef = React.useRef<DeletionFocusContext | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        ref={contentRef}
        aria-busy={isLoading}
        onOpenAutoFocus={() => {
          const active = document.activeElement;
          openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
          focusContextRef.current = captureDeletionFocusContext(openerRef.current);
        }}
        onCloseAutoFocus={(event) => {
          if (onCloseAutoFocus) {
            onCloseAutoFocus(event);
            return;
          }
          if (openerRef.current?.isConnected) {
            event.preventDefault();
            openerRef.current.focus({ preventScroll: true });
            return;
          }
          if (focusContextRef.current?.triggerEl) {
            event.preventDefault();
            const closingModalEl =
              contentRef.current ??
              (event.target instanceof HTMLElement ? event.target : null);
            restoreDeletionFocus(focusContextRef.current, null, {
              ignoreModalEl: closingModalEl,
              ignoreModalAriaHidden: true,
            });
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel
            disabled={isLoading}
            onClick={() => {
              if (isLoading) return;
              onCancel?.();
              onOpenChange(false);
            }}
          >
            {cancelText}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={isLoading}
            className={variant === "destructive" ? "bg-state-error-solid text-state-error-on-solid hover:bg-state-error-solid/90" : undefined}
            onClick={(e) => {
              if (isLoading) {
                e.preventDefault();
                return;
              }
              const result = onConfirm();
              if (
                result !== null &&
                result !== undefined &&
                typeof (result as PromiseLike<unknown>).then === "function"
              ) {
                // Keep the dialog open while the async confirmation runs so any
                // deleted row unmounts before onCloseAutoFocus restores focus.
                e.preventDefault();
                void Promise.resolve(result).then(
                  () => {
                    onOpenChange(false);
                  },
                  () => {
                    onOpenChange(false);
                  },
                );
                return;
              }
              // If not controlled by external isLoading state, close the dialog immediately.
              // When isLoading is true, the dialog remains open displaying the spinner until loading completes.
              if (!isLoading) {
                onOpenChange(false);
              }
            }}
          >
            {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin shrink-0" aria-hidden="true" />}
            {confirmText}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
