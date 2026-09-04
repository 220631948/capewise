/**
 * ============================================================
 * FILE: src/components/ui/Skeleton.tsx
 * PURPOSE:
 *   Simple pulsing skeleton placeholder used while content loads.
 *
 * RESPONSIBILITIES:
 *   - Render a pulse-animated rounded div placeholder
 *
 * ARCHITECTURE ROLE:
 *   Lightweight loading-state primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Skeleton component
 *
 * DEPENDENCIES:
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     HTML div attributes + className
 *   Output:
 *     Themed pulsing placeholder div
 *
 * CHANGE NOTES:
 *   - Uses surface-200 token for the placeholder fill
 *   - Added dark:bg-surface-800 variant for proper dark-mode contrast
 *   - Added role="status" aria-label for screen readers (2026-09)
 *
 * AI AGENT NOTES:
 *   - Prefer SkeletonBlock when line/rounded control is needed
 *   - Contrast intentional via surface tokens in both themes
 * ============================================================
 */
import React from 'react';
import { cn } from "@/lib/utils"

function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="status"
      aria-label="Loading"
      className={cn("animate-pulse rounded-md bg-surface-200 dark:bg-surface-800", className)}
      {...props}
    />
  )
}

export { Skeleton }
