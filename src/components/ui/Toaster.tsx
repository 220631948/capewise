/**
 * ============================================================
 * FILE: src/components/ui/Toaster.tsx
 * PURPOSE:
 *   Mount-point that renders the active toast queue read from the
 *   useToast() reducer state.
 *
 * RESPONSIBILITIES:
 *   - Render ToastProvider wrapping each active toast
 *   - Attach variant icons, title/description, action, and close affordance
 *
 * ARCHITECTURE ROLE:
 *   UI shell for the toast notification system; place once at app root.
 *
 * KEY ELEMENTS:
 *   - Toaster component
 *
 * DEPENDENCIES:
 *   - @/components/ui/Toast (Toast, ToastClose, ToastDescription, ToastProvider, ToastTitle, ToastViewport, toastIconMap)
 *   - @/components/ui/useToast (useToast)
 *
 * DATA FLOW:
 *   Input:
 *     toasts from useToast()
 *   Output:
 *     Rendered toast stack in a ToastViewport
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Pre-mounted ToastProvider and ToastViewport unconditionally
 *     at app root (removed React.lazy and toasts.length === 0 early return) so
 *     assistive technologies observe an already-mounted live region on first
 *     toast trigger (WCAG 2.2 SC 4.1.3).
 *   - Maximum queue size is managed by useToast; dismissal timing and pause
 *     controls are delegated to Radix ToastProvider / Toast.
 *
 * AI AGENT NOTES:
 *   - Keep Toaster mounted once at root to avoid duplicate providers
 * ============================================================
 */

import React from "react";
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  toastIconMap,
} from "@/components/ui/Toast";
import { useToast } from "@/components/ui/useToast";

export function Toaster() {
  const { toasts } = useToast();

  return (
    <ToastProvider>
      {toasts.map(({ id, title, description, action, variant, ...props }) => (
        <Toast key={id} variant={variant} {...props}>
          <div className="flex items-start gap-3">
            {variant && toastIconMap[variant]}
            <div className="grid gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && <ToastDescription>{description}</ToastDescription>}
            </div>
          </div>
          {action}
          <ToastClose />
        </Toast>
      ))}
      <ToastViewport />
    </ToastProvider>
  );
}
