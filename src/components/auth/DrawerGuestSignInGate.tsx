/**
 * ============================================================
 * FILE: src/components/auth/DrawerGuestSignInGate.tsx
 * PURPOSE:
 *   Shared guest sign-in gate rendered inside parcel drawer intelligence
 *   cards when an unauthenticated visitor hits an auth-protected feature
 *   or receives HTTP 401.
 *
 * RESPONSIBILITIES:
 *   - Render a clear locked-state heading and concise explanation.
 *   - Provide an interactive primary Sign in button, secondary Create
 *     account button, and optional Retry button with >=44px touch targets.
 *   - Use canonical semantic design tokens for WCAG AA light/dark contrast.
 *
 * ARCHITECTURE ROLE:
 *   Shared presentational gate consumed by DevelopmentPrecedentSection,
 *   DevelopmentPipelineSection, GridCapacitySection, CadDxfExportCard, and
 *   SpectralVegetationSection.
 *
 * KEY ELEMENTS:
 *   - DrawerGuestSignInGate (exported React.FC)
 *   - DrawerGuestSignInGateProps (exported interface)
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Lock, RefreshCw)
 *   - @/components/ui/Button
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: heading, description, optional auth/retry callbacks and labels
 *   Output: accessible locked-card UI with >=44px interactive controls
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to replace static dead-end lock notices across
 *     drawer parcel intelligence cards.
 * ============================================================
 */

import React from 'react';
import { Lock, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

export interface DrawerGuestSignInGateProps {
  heading: string;
  description: string;
  signInLabel?: string;
  signUpLabel?: string;
  retryLabel?: string;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onRetry?: () => void;
  headingLevel?: 'h4' | 'h5' | 'h6';
  testId?: string;
  className?: string;
}

export const DrawerGuestSignInGate: React.FC<DrawerGuestSignInGateProps> = ({
  heading,
  description,
  signInLabel = 'Sign in',
  signUpLabel = 'Create account',
  retryLabel = 'Retry',
  onSignIn,
  onSignUp,
  onRetry,
  headingLevel = 'h4',
  testId,
  className,
}) => {
  const HeadingTag = headingLevel;
  const hasActions = Boolean(onSignIn || onSignUp || onRetry);

  return (
    <div
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-4 space-y-3',
        className,
      )}
      data-testid={testId}
    >
      <div className="flex items-start gap-3">
        <Lock
          className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0"
          aria-hidden="true"
        />
        <div className="space-y-1 min-w-0">
          <HeadingTag className="text-xs font-bold uppercase tracking-wider text-fg-primary">
            {heading}
          </HeadingTag>
          <p className="text-xs text-fg-secondary leading-relaxed">
            {description}
          </p>
        </div>
      </div>

      {hasActions && (
        <div className="flex flex-wrap items-center gap-2">
          {onSignIn && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={onSignIn}
              className="min-h-[44px] sm:min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              {signInLabel}
            </Button>
          )}
          {onSignUp && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onSignUp}
              className="min-h-[44px] sm:min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              {signUpLabel}
            </Button>
          )}
          {onRetry && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={onRetry}
              className="min-h-[44px] sm:min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              {retryLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
