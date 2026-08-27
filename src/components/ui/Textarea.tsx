/**
 * ============================================================
 * FILE: src/components/ui/Textarea.tsx
 * PURPOSE:
 *   Styled multi-line text input primitive with theme-aware styling.
 *
 * RESPONSIBILITIES:
 *   - Render a forwardRef <textarea> with consistent border/focus styling
 *
 * ARCHITECTURE ROLE:
 *   Standard form-control primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Textarea component
 *   - TextareaProps type (React.TextareaHTMLAttributes<HTMLTextAreaElement>)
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
 *   - Min-height 80px; dark-mode styling via surface tokens
 *
 * AI AGENT NOTES:
 *   - Keep consistent with Input.tsx styling conventions
 * ============================================================
 */
import React, { forwardRef } from 'react';
import { cn } from '@/lib/utils';

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        className={cn(
          "flex min-h-[80px] w-full rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 px-3 py-2 text-sm shadow-sm text-surface-900 dark:text-surface-50 placeholder:text-surface-400 dark:placeholder:text-surface-500 disabled:cursor-not-allowed disabled:opacity-50 transition-colors",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Textarea.displayName = "Textarea";

export { Textarea };
