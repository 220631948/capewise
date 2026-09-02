/**
 * ============================================================
 * FILE: src/components/ui/Skeleton.tsx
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
 *
 * AI AGENT NOTES:
 *   - Prefer SkeletonBlock when line/rounded control is needed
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
      className={cn("animate-pulse rounded-md bg-surface-200", className)}
      {...props}
    />
  )
}

export { Skeleton }
