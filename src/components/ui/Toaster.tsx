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
 *   - Maximum queue size and dismiss timing are managed by useToast
 *
 * AI AGENT NOTES:
 *   - Keep Toaster mounted once at root to avoid duplicate providers
 * ============================================================
 */

import React, { lazy, Suspense } from 'react';
import { useToast } from '@/components/ui/useToast';

const LazyToastStack = lazy(() =>
  import('@/components/ui/Toast').then((mod) => ({
    default: function ToastStack({ toasts }: { toasts: ReturnType<typeof useToast>['toasts'] }) {
      const {
        Toast,
        ToastClose,
        ToastDescription,
        ToastProvider,
        ToastTitle,
        ToastViewport,
        toastIconMap,
      } = mod;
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
    },
  }))
);

export function Toaster() {
  const { toasts } = useToast();

  if (toasts.length === 0) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <LazyToastStack toasts={toasts} />
    </Suspense>
  );
}
