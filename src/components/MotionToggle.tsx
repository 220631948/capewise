/**
 * ============================================================
 * FILE: src/components/MotionToggle.tsx
 * PURPOSE:
 *   Reusable, accessible global reduced-motion toggle button.
 *   Allows any visitor or workspace user to pause or resume all
 *   decorative animations and camera motion across public and
 *   authenticated routes (WCAG 2.2 Level A SC 2.2.2).
 *
 * RESPONSIBILITIES:
 *   - Provide a 1-click pause/resume motion button with >=44x44px touch target
 *   - Expose aria-pressed and descriptive accessible labels ("Pause animations" / "Resume animations")
 *   - Render high-contrast icons and visible keyboard focus indicators on both
 *     workspace (AppLayout) and dark editorial (PublicLayout) headers
 *
 * ARCHITECTURE ROLE:
 *   Global accessibility control mounted in PublicLayout.tsx and AppLayout.tsx,
 *   modeled on ThemeToggle.tsx and backed by MotionPreferenceContext.
 *
 * KEY ELEMENTS:
 *   - MotionToggle — React.FC<MotionToggleProps> (named export)
 *   - MotionToggleProps — { surface?: 'app' | 'public', className?: string }
 *
 * DEPENDENCIES:
 *   - react
 *   - @/contexts/MotionPreferenceContext (useMotionPreference)
 *   - lucide-react (Pause, Play)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     isMotionReduced and toggleMotion from useMotionPreference(); optional surface and className props
 *   Output:
 *     Toggles persisted motion preference via MotionPreferenceContext
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created global MotionToggle modeled on ThemeToggle with 44x44px target
 *     and aria-pressed state for WCAG 2.2 SC 2.2.2 compliance.
 *
 * AI AGENT NOTES:
 *   - Uses surface-*, primary-*, state-warning, and focus-ring design tokens only.
 *   - Never hardcode raw hex or use surface-950 in shared components.
 *   - Minimum touch target is 44x44px to satisfy WCAG 2.5.5 / 2.5.8.
 * ============================================================
 */

import React from 'react';
import { Pause, Play } from 'lucide-react';
import { useMotionPreference } from '@/contexts/MotionPreferenceContext';
import { cn } from '@/lib/utils';

export interface MotionToggleProps {
  surface?: 'app' | 'public';
  className?: string;
}

export const MotionToggle: React.FC<MotionToggleProps> = ({
  surface = 'app',
  className = '',
}) => {
  const { isMotionReduced, toggleMotion } = useMotionPreference();
  const label = isMotionReduced ? 'Resume animations' : 'Pause animations';

  return (
    <button
      type="button"
      onClick={toggleMotion}
      aria-label={label}
      aria-pressed={isMotionReduced}
      title={label}
      data-testid="motion-toggle"
      className={cn(
        'inline-flex min-h-[44px] min-w-[44px] items-center justify-center p-2.5 rounded-lg border relative transition-colors duration-150 cursor-pointer shrink-0',
        surface === 'public'
          ? 'border-surface-700 bg-surface-900 text-surface-100 hover:bg-surface-800 hover:text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]'
          : 'border-surface-200 bg-surface-50 hover:bg-surface-100 text-surface-600 hover:text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
        isMotionReduced &&
          (surface === 'public'
            ? 'border-primary-500/60 text-primary-300'
            : 'border-primary-500/50 text-primary-700 dark:text-primary-300'),
        className
      )}
    >
      {isMotionReduced ? (
        <Play className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Pause className="h-4 w-4" aria-hidden="true" />
      )}
      <span className="sr-only">{label}</span>
    </button>
  );
};
