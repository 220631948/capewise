/**
 * ============================================================
 * FILE: src/components/ui/Textarea.tsx
 * PURPOSE:
 *   Styled multi-line text input primitive with theme-aware styling.
 *
 * RESPONSIBILITIES:
 *   - Render a <textarea> with consistent border/focus styling and ref forwarding
 *
 * ARCHITECTURE ROLE:
 *   Standard form-control primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Textarea component
 *   - TextareaProps type (React.ComponentProps<"textarea">)
 *
 * DEPENDENCIES:
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard textarea HTML attributes + className
 *   Output:
 *     Themed <textarea> element
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Removed double-inverted dark:* overrides and migrated to
 *     canonical semantic tokens (bg-elevated, text-fg-primary, border-border-control,
 *     placeholder:text-fg-placeholder) for WCAG 2.2 AA.
 *   - Min-height 80px; dark-mode styling via semantic tokens
 *   - Added focus-visible:ring-2 focus:ring-focus-ring; placeholder AA (2026-09)
 *
 * AI AGENT NOTES:
 *   - Keep consistent with Input.tsx styling conventions
 *   - 80px min-h ensures touch + content; focus ring uses --focus-ring
 * ============================================================
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

export type TextareaProps = React.ComponentProps<'textarea'>;

const Textarea = ({ className, ref, ...props }: TextareaProps) => {
  return (
    <textarea
      className={cn(
        "flex min-h-[80px] w-full rounded-lg border border-border-control bg-elevated px-3 py-2 text-sm shadow-elevation-1 text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 disabled:cursor-not-allowed disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-0 focus-visible:border-primary-500",
        className
      )}
      ref={ref}
      {...props}
    />
  );
};
Textarea.displayName = "Textarea";

export { Textarea };
