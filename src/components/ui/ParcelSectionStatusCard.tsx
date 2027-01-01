/**
 * ============================================================
 * FILE: src/components/ui/ParcelSectionStatusCard.tsx
 * PURPOSE:
 *   Shared status card renderer for non-ready states (empty, loading,
 *   unauthorized, forbidden, offline, error) across parcel intelligence
 *   inspector sections.
 *
 * RESPONSIBILITIES:
 *   - Render the empty message card when parcel identity/coordinates are missing.
 *   - Render the 3-bar animate-pulse loading skeleton with aria-busy="true",
 *     aria-live="polite", and optional slow-network notice.
 *   - Render Lock cards for unauthorized and forbidden states.
 *   - Render WifiOff offline card with a 44px minimum height Retry button.
 *   - Render role="alert" error card with a 44px minimum height Retry button.
 *
 * ARCHITECTURE ROLE:
 *   Shared presentational UI primitive consumed by GridCapacitySection,
 *   DevelopmentPipelineSection, SpectralVegetationSection, and
 *   DevelopmentPrecedentSection.
 *
 * KEY ELEMENTS:
 *   - ParcelSectionStatusMessages
 *   - ParcelSectionStatusCardProps
 *   - ParcelSectionStatusCard
 *
 * DEPENDENCIES:
 *   - react, lucide-react, @/components/ui/Button
 *   - @/hooks/useParcelIntelligenceQuery (ParcelSectionStatusState)
 *
 * DATA FLOW:
 *   Input:  state (ParcelSectionStatusState), onRetry, messages
 *   Output: accessible status card JSX
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted shared status chrome from the four parcel
 *     inspector sections and standardized min-h-[44px] Retry buttons.
 * ============================================================
 */

import React from 'react';
import { Lock, RefreshCw, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { ParcelSectionStatusState } from '@/hooks/useParcelIntelligenceQuery';

export interface ParcelSectionStatusMessages {
  empty?: string;
  slow?: string;
  unauthorized: string;
  forbidden: string;
  offline: string;
}

export interface ParcelSectionStatusCardProps {
  state: ParcelSectionStatusState;
  onRetry: () => void;
  messages: ParcelSectionStatusMessages;
  forbiddenTestId?: string;
  className?: string;
}

export const ParcelSectionStatusCard: React.FC<ParcelSectionStatusCardProps> = ({
  state,
  onRetry,
  messages,
  forbiddenTestId,
  className,
}) => {
  if (state.kind === 'empty') {
    return (
      <div className={cn('rounded-xl border border-border-default bg-elevated p-4 text-sm text-fg-secondary', className)}>
        {messages.empty}
      </div>
    );
  }

  if (state.kind === 'loading') {
    return (
      <div
        className={cn('rounded-xl border border-border-default bg-elevated p-4', className)}
        aria-busy="true"
        aria-live="polite"
      >
        <div className="h-4 w-2/5 rounded bg-muted animate-pulse" />
        <div className="mt-3 h-3 w-4/5 rounded bg-muted animate-pulse" />
        <div className="mt-2 h-3 w-3/5 rounded bg-muted animate-pulse" />
        {state.slow && messages.slow && (
          <p className="mt-3 text-xs text-fg-secondary">
            {messages.slow}
          </p>
        )}
      </div>
    );
  }

  if (state.kind === 'unauthorized' || state.kind === 'forbidden') {
    return (
      <div
        className={cn(
          'rounded-xl border border-border-default bg-elevated p-4 flex items-start gap-3',
          className,
        )}
        data-testid={state.kind === 'forbidden' ? forbiddenTestId : undefined}
      >
        <Lock className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
        <p className="text-sm text-fg-secondary">
          {state.kind === 'unauthorized' ? messages.unauthorized : messages.forbidden}
        </p>
      </div>
    );
  }

  if (state.kind === 'offline') {
    return (
      <div className={cn('rounded-xl border border-border-default bg-elevated p-4', className)}>
        <div className="flex items-start gap-3">
          <WifiOff className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
          <p className="text-sm text-fg-secondary">
            {messages.offline}
          </p>
        </div>
        <Button variant="secondary" size="sm" className="mt-3 min-h-[44px]" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
        </Button>
      </div>
    );
  }

  return (
    <div className={cn('rounded-xl border border-state-error/40 bg-elevated p-4', className)} role="alert">
      <p className="text-sm text-state-error">{state.message}</p>
      <Button variant="secondary" size="sm" className="mt-3 min-h-[44px]" onClick={onRetry}>
        <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
      </Button>
    </div>
  );
};
