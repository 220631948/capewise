/**
 * ============================================================
 * FILE: src/components/auth/ProgressiveAuthGateCard.tsx
 * PURPOSE:
 *   Reusable progressive disclosure auth-gate card for guest visitors in
 *   RightDetailDrawer intelligence sections. Displays coarse, anonymized
 *   teaser signals above parcel-preserving Sign in, Sign up, and optional
 *   Export Dossier actions.
 *
 * RESPONSIBILITIES:
 *   - Present redacted teaser metrics (count bands, capacity tiers, or
 *     coverage indicators) without exposing PII or gated full records.
 *   - Provide WCAG AA, min-44px touch-target CTAs for Sign in, Create free
 *     account, and Export Dossier.
 *   - Degrade cleanly to an interactive sign-in gate with no teaser metrics
 *     when public summary data is rate-limited or unavailable.
 *
 * ARCHITECTURE ROLE:
 *   Shared presentational gate consumed by DevelopmentPrecedentSection,
 *   DevelopmentPipelineSection, GridCapacitySection, CadDxfExportCard,
 *   and SpectralVegetationSection.
 *
 * KEY ELEMENTS:
 *   - ProgressiveAuthGateMetric
 *   - ProgressiveAuthGateCardProps
 *   - ProgressiveAuthGateCard
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Button
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  title, description, optional teaserMetrics, optional teaserNotice,
 *           and navigation / dossier checkout callbacks.
 *   Output: accessible progressive disclosure card with interactive CTAs.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial release replacing static dead-end sign-in notices
 *     across the five drawer intelligence cards.
 * ============================================================
 */

import React from 'react';
import { FileDown, Lock, LogIn, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SectionHeading } from '@/components/ui/SectionHeading';
import { cn } from '@/lib/utils';

export type ProgressiveAuthGateMetricTone = 'neutral' | 'info' | 'warning' | 'success';

export interface ProgressiveAuthGateMetric {
  label: string;
  value: string;
  tone?: ProgressiveAuthGateMetricTone;
}

export interface ProgressiveAuthGateCardProps {
  title: string;
  description: string;
  teaserMetrics?: ProgressiveAuthGateMetric[];
  teaserNotice?: string | null;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onExportDossier?: () => void;
  signInLabel?: string;
  signUpLabel?: string;
  exportDossierLabel?: string;
  compact?: boolean;
  testId?: string;
  className?: string;
}

function getMetricValueClass(tone: ProgressiveAuthGateMetricTone = 'neutral'): string {
  switch (tone) {
    case 'success':
      return 'text-state-success';
    case 'warning':
      return 'text-state-warning';
    case 'info':
      return 'text-state-info';
    default:
      return 'text-fg-primary';
  }
}

export const ProgressiveAuthGateCard: React.FC<ProgressiveAuthGateCardProps> = ({
  title,
  description,
  teaserMetrics,
  teaserNotice,
  onSignIn,
  onSignUp,
  onExportDossier,
  signInLabel = 'Sign in',
  signUpLabel = 'Create free account',
  exportDossierLabel = 'Export Dossier',
  compact = false,
  testId,
  className,
}) => {
  const hasMetrics = Array.isArray(teaserMetrics) && teaserMetrics.length > 0;
  const hasActions = Boolean(onSignIn || onSignUp || onExportDossier);

  return (
    <div
      data-testid={testId}
      className={cn(
        'rounded-xl border border-border-default bg-elevated space-y-3',
        compact ? 'p-3' : 'p-4',
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-default bg-muted text-fg-secondary">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {compact ? (
              <p className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                {title}
              </p>
            ) : (
              <SectionHeading className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                {title}
              </SectionHeading>
            )}
            {hasMetrics && (
              <span className="rounded-full border border-border-control bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                Preview
              </span>
            )}
          </div>
          <p className="text-xs text-fg-secondary leading-relaxed">{description}</p>
        </div>
      </div>

      {hasMetrics && (
        <dl
          data-testid={testId ? `${testId}-metrics` : undefined}
          className={cn(
            'grid gap-2',
            teaserMetrics.length === 1
              ? 'grid-cols-1'
              : teaserMetrics.length === 2
                ? 'grid-cols-2'
                : 'grid-cols-3',
          )}
        >
          {teaserMetrics.map((metric) => (
            <div
              key={metric.label}
              className="rounded-lg border border-border-default bg-muted px-2.5 py-2"
            >
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                {metric.label}
              </dt>
              <dd
                className={cn(
                  'mt-0.5 text-xs font-bold font-mono tabular-nums',
                  getMetricValueClass(metric.tone),
                )}
              >
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {hasActions && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {onSignIn && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={onSignIn}
              data-testid={testId ? `${testId}-sign-in` : undefined}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              <LogIn className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              {signInLabel}
            </Button>
          )}
          {onSignUp && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={onSignUp}
              data-testid={testId ? `${testId}-sign-up` : undefined}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              {signUpLabel}
            </Button>
          )}
          {onExportDossier && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onExportDossier}
              data-testid={testId ? `${testId}-export-dossier` : undefined}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              <FileDown className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              {exportDossierLabel}
            </Button>
          )}
        </div>
      )}

      {teaserNotice && (
        <p className="text-[11px] text-fg-secondary leading-snug border-t border-border-default pt-2">
          {teaserNotice}
        </p>
      )}
    </div>
  );
};
