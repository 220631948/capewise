/**
 * ============================================================
 * FILE: src/components/ui/Textarea.tsx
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
