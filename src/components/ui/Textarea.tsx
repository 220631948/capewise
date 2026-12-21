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
 *   - Added focus-visible:ring-2 focus:ring-focus-ring; placeholder AA (surface-500/400) (2026-09)
 *
 * AI AGENT NOTES:
 *   - Keep consistent with Input.tsx styling conventions
 *   - 80px min-h ensures touch + content; focus ring uses --focus-ring
 * ============================================================
 */
import React, { forwardRef } from 'react';
import { cn } from '@/lib/utils';
import { useFormField, mergeAriaDescribedBy } from './FormField';

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      className,
      id,
      'aria-invalid': ariaInvalid,
      'aria-describedby': ariaDescribedBy,
      'aria-required': ariaRequired,
      ...props
    },
    ref
  ) => {
    const field = useFormField();
    const resolvedId = id ?? field?.controlId;
    const resolvedAriaInvalid =
      ariaInvalid !== undefined ? ariaInvalid : field?.invalid ? true : undefined;
    const resolvedAriaDescribedBy = mergeAriaDescribedBy(
      ariaDescribedBy,
      field?.describedBy
    );
    const resolvedAriaRequired =
      ariaRequired !== undefined ? ariaRequired : field?.required ? true : undefined;

    return (
      <textarea
        id={resolvedId}
        aria-invalid={resolvedAriaInvalid}
        aria-describedby={resolvedAriaDescribedBy}
        aria-required={resolvedAriaRequired}
        className={cn(
          "flex min-h-[80px] w-full rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 px-3 py-2 text-sm shadow-sm text-surface-900 dark:text-surface-50 placeholder:text-surface-500 dark:placeholder:text-surface-400 disabled:cursor-not-allowed disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-0 focus-visible:border-primary-500",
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
