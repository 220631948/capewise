/**
 * ============================================================
 * FILE: src/components/ui/Toaster.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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

import { Toast, ToastClose, ToastDescription, ToastProvider, ToastTitle, ToastViewport } from "@/components/ui/Toast";
import { useToast } from "@/components/ui/useToast";
import { toastIconMap } from "@/components/ui/Toast";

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
