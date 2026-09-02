/**
 * ============================================================
 * FILE: src/components/ui/SkeletonBlock.tsx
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
 * FILE: src/components/ui/SkeletonBlock.tsx
 * PURPOSE:
 *   Flexible skeleton loading block that can render as a single
 *   placeholder or as multiple text lines, with configurable size and
 *   rounding.
 *
 * RESPONSIBILITIES:
 *   - Render one or more pulsing placeholder blocks
 *   - Support width/height/rounded/lines props and reduced-motion handling
 *
 * ARCHITECTURE ROLE:
 *   Loading-state primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - SkeletonBlock component
 *   - SkeletonBlockProps interface (className, width, height, rounded, lines)
 *
 * DEPENDENCIES:
 *   - motion/react (useReducedMotion)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     width/height/rounded/lines + className
 *   Output:
 *     Rendered pulsing placeholder block(s)
 *
 * CHANGE NOTES:
 *   - Pulse animation disabled when prefers-reduced-motion is set
 *
 * AI AGENT NOTES:
 *   - lines > 0 renders stacked rows; last row is 2/3 width
 * ============================================================
 */
import React from 'react';
import { cn } from '@/lib/utils';
import { useReducedMotion } from 'motion/react';

interface SkeletonBlockProps {
  className?: string;
  width?: string | number;
  height?: string | number;
  rounded?: 'sm' | 'md' | 'lg' | 'full';
  lines?: number;
}

export const SkeletonBlock = ({ 
  className, 
  width, 
  height, 
  rounded = 'md',
  lines = 0
}: SkeletonBlockProps) => {
  const prefersReducedMotion = useReducedMotion();
  
  const baseClasses = cn(
    "bg-surface-800", 
    !prefersReducedMotion && "animate-pulse",
    {
      'rounded-sm': rounded === 'sm',
      'rounded-md': rounded === 'md',
      'rounded-lg': rounded === 'lg',
      'rounded-full': rounded === 'full',
    },
    className
  );

  const style = { width, height };

  if (lines > 0) {
    return (
      <div className="flex flex-col gap-2 w-full">
        {Array.from({ length: lines }).map((_, i) => (
          <div 
            key={i} 
            className={cn(baseClasses, "h-4", i === lines - 1 ? "w-2/3" : "w-full")}
            style={style}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      className={baseClasses}
      style={style}
    />
  );
};
