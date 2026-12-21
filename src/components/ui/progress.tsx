/**
 * ============================================================
 * FILE: src/components/ui/progress.tsx
 * PURPOSE:
 *   Horizontal progress bar primitive that fills based on a numeric
 *   value, built with a simple translated inner bar.
 *
 * RESPONSIBILITIES:
 *   - Render a track with an inner bar translated to reflect value %
 *
 * ARCHITECTURE ROLE:
 *   Standard progress indicator primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Progress component (forwardRef, value 0-100)
 *
 * DEPENDENCIES:
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     value (percent), className
 *   Output:
 *     Track + filled bar markup
 *
 * CHANGE NOTES:
 *   - Inner bar uses primary-600 color in current styling
 *   - Added dark:bg-surface-800 track variant; uses valid surface-* shades only
 *   - Added role=progressbar and aria-valuenow/min/max for WCAG 2.1 4.1.2 compliance (Workstream E, 2026-09-04)
 *
 * AI AGENT NOTES:
 *   - value drives translateX via style transform; clamp 0-100 at call sites
 * ============================================================
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

const Progress = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { value?: number }
>(({ className, value, ...props }, ref) => (
  <div
    ref={ref}
    role="progressbar"
    aria-valuenow={value ?? 0}
    aria-valuemin={0}
    aria-valuemax={100}
    className={cn(
      'relative h-2 w-full overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800',
      className
    )}
    {...props}
  >
    <div
      className="h-full w-full flex-1 bg-primary-600 transition-all"
      style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
    />
  </div>
));
Progress.displayName = 'Progress';

export { Progress };
