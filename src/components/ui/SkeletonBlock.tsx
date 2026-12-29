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
 *   - @/contexts/MotionPreferenceContext (useMotionPreference)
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
 *   - Fixed bg-surface-800→surface-200 with dark:bg-surface-800 for correct light/dark subtle placeholder
 *
 * AI AGENT NOTES:
 *   - lines > 0 renders stacked rows; last row is 2/3 width
 * ============================================================
 */
import React from 'react';
import { cn } from '@/lib/utils';
import { useMotionPreference } from '@/contexts/MotionPreferenceContext';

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
  const { isMotionReduced: prefersReducedMotion } = useMotionPreference();
  
  const baseClasses = cn(
    "bg-muted", 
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
