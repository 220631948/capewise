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
 *   - Expose onConfirm/onCancel callbacks and custom copy
 *
 * ARCHITECTURE ROLE:
 *   Composition layer over AlertDialog; consumed by pages needing
 *   destructive or blocking confirmations.
 *
 * KEY ELEMENTS:
 *   - ConfirmDialog component
 *   - ConfirmDialogProps interface (open, onOpenChange, title, description, confirmText, cancelText, variant, onConfirm, onCancel)
 *
 * DEPENDENCIES:
 *   - @/components/ui/AlertDialog (all subcomponents)
 *
 * DATA FLOW:
 *   Input:
 *     open/onOpenChange + title/description + confirm/cancel text + callbacks
 *   Output:
 *     Rendered AlertDialog modal; fires onConfirm/onCancel on button press
 *
 * CHANGE NOTES:
 *   - All props are fully controlled via open/onOpenChange
 *   - Destructive variant overrides the action button to red
 *
 * AI AGENT NOTES:
 *   - Prefer this component over window.confirm() in new code
 * ============================================================
 */

import * as React from "react";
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

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  variant?: "default" | "destructive";
  onConfirm: () => void;
  onCancel?: () => void;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title = "Are you sure?",
  description = "This action cannot be undone.",
  confirmText = "Continue",
  cancelText = "Cancel",
  variant = "default",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel
            onClick={() => {
              onCancel?.();
              onOpenChange(false);
            }}
          >
            {cancelText}
          </AlertDialogCancel>
          <AlertDialogAction
            className={variant === "destructive" ? "bg-red-600 text-white hover:bg-red-500" : undefined}
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {confirmText}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
