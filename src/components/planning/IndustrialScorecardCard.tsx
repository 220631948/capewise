/**
 * ============================================================
 * FILE: src/components/planning/IndustrialScorecardCard.tsx
 * PURPOSE:
 *   Pure presentation card rendering the single-parcel Industrial &
 *   Data-Centre Siting Scorecard: DMS 2015 zoning bulk & yard/turning
 *   checks, live substation MVA & spare breakers (or Eskom caveat),
 *   truck freight drive times to port/airport/rail/arterials, PM10
 *   air-quality context, deterministic NEMA EIA flags, and mandatory
 *   statutory notices.
 *
 * RESPONSIBILITIES:
 *   - Style strictly with semantic theme tokens from src/index.css
 *     (bg-elevated, bg-muted, text-fg-primary, text-fg-secondary,
 *     border-border-default, primary-*, state-*) for light and dark modes
 *   - Render fail-closed states for Eskom direct-supply areas and
 *     unavailable/timed-out freight routing without synthetic radii
 *   - Always render mandatory statutory & engineering sign-off notices
 *
 * ARCHITECTURE ROLE:
 *   Pure presenter mounted by IndustrialScorecardSection inside
 *   ParcelPlanningTab next to GridCapacitySection.
 *
 * KEY ELEMENTS:
 *   - IndustrialScorecardCard
 *   - IndustrialScorecardCardProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/lib/utils (cn)
 *   - @/types/industrialScorecard
 *
 * DATA FLOW:
 *   Input: IndustrialSitingScorecard
 *   Output: Accessible WCAG AA scorecard section
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for Industrial and Data-Centre Parcel Scorecard.
 * ============================================================
 */

import React from 'react';
import { Link, useInRouterContext } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Factory,
  FileText,
  Info,
  Key,
  ShieldCheck,
  Truck,
  Wind,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import type {
  IndustrialEiaFlag,
  IndustrialSitingScorecard,
} from '@/types/industrialScorecard';

export interface IndustrialScorecardCardProps {
  scorecard: IndustrialSitingScorecard;
  onOrderQualificationPack?: () => void;
  onExportDossier?: () => void;
  className?: string;
}

function fmtSqm(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Not recorded';
  return `${Math.round(value).toLocaleString('en-ZA')} m²`;
}

function fmtPct(ratio: number | null | undefined): string {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return 'Not recorded';
  return `${Math.round(ratio * 100)}%`;
}

function fmtMva(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Not recorded';
  return `${value} MVA`;
}

function fmtCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Not recorded';
  return String(value);
}

function fmtDriveTime(minutes: number | null, distanceKm: number | null): string {
  if (minutes === null) return 'Unavailable';
  const minStr = `${minutes} min`;
  if (distanceKm !== null) {
    return `${minStr} (${distanceKm} km)`;
  }
  return minStr;
}

function severityBadgeClass(severity: IndustrialEiaFlag['severity']): string {
  switch (severity) {
    case 'required':
      return 'border-state-warning/50 bg-state-warning/15 text-fg-primary';
    case 'threshold_advisory':
      return 'border-border-default bg-muted text-fg-primary';
    case 'clear':
      return 'border-state-success/40 bg-state-success/10 text-fg-primary';
  }
}

function severityLabel(severity: IndustrialEiaFlag['severity']): string {
  switch (severity) {
    case 'required':
      return 'Action required';
    case 'threshold_advisory':
      return 'Threshold check';
    case 'clear':
      return 'Within threshold';
  }
}

export const IndustrialScorecardCard: React.FC<IndustrialScorecardCardProps> = ({
  scorecard,
  onOrderQualificationPack,
  onExportDossier,
  className = '',
}) => {
  const inRouter = useInRouterContext();
  const { zoning, grid, freight, airQualityPm10, eiaFlags, statutoryNotices } = scorecard;
  const yard = zoning.industrialYard;
  const qualificationTier = DOSSIER_TIERS.SITE_SITING_QUALIFICATION;
  const enterprisePlan = PLAN_CATALOG.enterprise;

  const renderNavLink = (to: string, label: React.ReactNode, linkClassName: string, testId?: string) =>
    inRouter ? (
      <Link to={to} className={linkClassName} data-testid={testId}>
        {label}
      </Link>
    ) : (
      <a href={to} className={linkClassName} data-testid={testId}>
        {label}
      </a>
    );

  const turningBadge =
    yard?.heavyVehicleTurningEnvelope.status === 'adequate'
      ? {
          label: 'Articulated turning adequate',
          className: 'border-state-success/40 bg-state-success/10 text-fg-primary',
        }
      : yard?.heavyVehicleTurningEnvelope.status === 'tight'
        ? {
            label: 'Articulated turning tight',
            className: 'border-state-warning/40 bg-state-warning/10 text-fg-primary',
          }
        : {
            label: 'Turning apron constrained',
            className: 'border-state-error/40 bg-state-error/10 text-fg-primary',
          };

  const gridBadge =
    grid.evidenceTier === 'TIER_1_OFFICIAL_GRID_CAPACITY'
      ? {
          label: grid.primarySubstationName ?? 'Mapped substation',
          className: 'border-primary-500/40 bg-primary-500/10 text-primary-600 dark:text-primary-400',
        }
      : grid.evidenceTier === 'NO_MAPPED_CAPACITY_ZONE'
        ? {
            label: 'Possible Eskom direct supply',
            className: 'border-state-warning/40 bg-state-warning/10 text-fg-primary',
          }
        : {
            label: 'Grid register unavailable',
            className: 'border-border-default bg-muted text-fg-secondary',
          };

  const freightBadge =
    freight.status === 'available'
      ? {
          label: `Truck routing (${freight.availableContourBandsMinutes.join('/') || 'matrix'} min)`,
          className: 'border-primary-500/40 bg-primary-500/10 text-primary-600 dark:text-primary-400',
        }
      : freight.status === 'timeout'
        ? {
            label: 'Routing timed out',
            className: 'border-state-warning/40 bg-state-warning/10 text-fg-primary',
          }
        : {
            label: 'Routing unavailable',
            className: 'border-border-default bg-muted text-fg-secondary',
          };

  return (
    <section
      aria-labelledby="industrial-scorecard-heading"
      data-testid="industrial-scorecard-card"
      data-zoning-code={zoning.resolvedCode}
      data-freight-status={freight.status}
      data-grid-tier={grid.evidenceTier}
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-5 shadow-sm space-y-5',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default pb-3">
        <div className="flex items-center gap-2">
          <Factory className="h-5 w-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
          <div>
            <h3
              id="industrial-scorecard-heading"
              className="text-base font-semibold text-fg-primary tracking-tight"
            >
              Industrial &amp; Data-Centre Siting Scorecard
            </h3>
            <p className="text-xs text-fg-secondary">{zoning.zoneName}</p>
          </div>
        </div>
        <span className="inline-flex items-center rounded-full border border-primary-500/40 bg-primary-500/10 px-3 py-1 text-xs font-semibold font-mono text-primary-600 dark:text-primary-400">
          {zoning.resolvedCode} · {zoning.category}
        </span>
      </div>

      {/* 1. DMS Zoning Envelope & Yard / Truck Turning */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
            DMS 2015 Envelope &amp; Heavy-Vehicle Yard
          </h4>
          {yard && (
            <span
              className={cn(
                'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                turningBadge.className
              )}
            >
              {turningBadge.label}
            </span>
          )}
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs rounded-lg border border-border-default bg-muted p-3">
          <div>
            <dt className="text-fg-secondary">Max Footprint</dt>
            <dd className="font-mono tabular-nums font-semibold text-fg-primary">
              {fmtSqm(yard?.maxFootprintSqm ?? zoning.maxCoverageSqm)}
            </dd>
          </div>
          <div>
            <dt className="text-fg-secondary">Max Coverage / FAR</dt>
            <dd className="font-mono tabular-nums font-semibold text-fg-primary">
              {zoning.coveragePct}% · FAR {zoning.far}
            </dd>
          </div>
          <div>
            <dt className="text-fg-secondary">Max Height</dt>
            <dd className="font-mono tabular-nums font-semibold text-fg-primary">
              {zoning.maxHeight.split(' ')[0]}
            </dd>
          </div>
          <div>
            <dt className="text-fg-secondary">Open Yard Ratio</dt>
            <dd className="font-mono tabular-nums font-semibold text-fg-primary">
              {yard ? `${fmtPct(yard.minOpenYardRatio)} (${fmtSqm(yard.remainingOpenYardSqm)})` : 'N/A'}
            </dd>
          </div>
        </dl>

        {yard && (
          <p className="text-xs text-fg-secondary leading-relaxed">
            {yard.heavyVehicleTurningEnvelope.note}
          </p>
        )}
      </div>

      {/* 2. Electrical Power Capacity */}
      <div className="space-y-3 border-t border-border-default pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
            <Zap className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            Substation Power Capacity
          </h4>
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
              gridBadge.className
            )}
          >
            {gridBadge.label}
          </span>
        </div>

        {grid.evidenceTier === 'TIER_1_OFFICIAL_GRID_CAPACITY' ? (
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs rounded-lg border border-border-default bg-muted p-3">
            <div>
              <dt className="text-fg-secondary">Installed MVA</dt>
              <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                {fmtMva(grid.installedMva)}
              </dd>
            </div>
            <div>
              <dt className="text-fg-secondary">Firm MVA</dt>
              <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                {fmtMva(grid.firmMva)}
              </dd>
            </div>
            <div>
              <dt className="text-fg-secondary">Spare Breakers</dt>
              <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                {fmtCount(grid.spareBreakers)}
              </dd>
            </div>
            <div>
              <dt className="text-fg-secondary">Voltage</dt>
              <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                {grid.voltageLabel ?? 'Not recorded'}
              </dd>
            </div>
          </dl>
        ) : (
          <div className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-3 text-xs text-fg-primary flex items-start gap-2">
            <Info className="h-4 w-4 text-fg-secondary shrink-0 mt-0.5" aria-hidden="true" />
            <span>{grid.supplyAreaNote}</span>
          </div>
        )}
      </div>

      {/* 3. Freight Corridor Drive Times */}
      <div className="space-y-3 border-t border-border-default pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
            <Truck className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            Freight &amp; Logistics Access
          </h4>
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
              freightBadge.className
            )}
          >
            {freightBadge.label}
          </span>
        </div>

        {freight.status !== 'available' && freight.unavailableReason && (
          <p className="rounded-lg border border-border-default bg-muted px-3 py-2 text-xs text-fg-secondary">
            {freight.unavailableReason}
          </p>
        )}

        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          {freight.destinations.map((dest) => (
            <li
              key={dest.id}
              className="rounded-lg border border-border-default bg-muted p-3 flex flex-col gap-1"
            >
              <span className="font-semibold text-fg-primary">
                {dest.label}
                {dest.featureName ? ` · ${dest.featureName}` : ''}
              </span>
              <div className="flex items-center justify-between gap-2 text-fg-secondary">
                <span>Truck drive time</span>
                <span className="font-mono tabular-nums font-semibold text-fg-primary">
                  {fmtDriveTime(dest.truckDriveMinutes, dest.truckDistanceKm)}
                </span>
              </div>
              {dest.straightLineKm !== null && (
                <div className="flex items-center justify-between gap-2 text-fg-secondary">
                  <span>Direct proximity</span>
                  <span className="font-mono tabular-nums text-fg-secondary">
                    {dest.straightLineKm} km
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>

      {/* 4. Air Quality (PM10) & NEMA EIA / Hazardous-Substance Screening */}
      <div className="space-y-3 border-t border-border-default pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 text-state-warning" aria-hidden="true" />
            NEMA EIA, Hazardous Storage &amp; PM10 Screening
          </h4>
          <span className="inline-flex items-center gap-1 text-xs text-fg-secondary">
            <Wind className="h-3.5 w-3.5" aria-hidden="true" />
            {airQualityPm10.status === 'available' && airQualityPm10.annualMeanUgM3 !== null
              ? `PM10 ${airQualityPm10.annualMeanUgM3} µg/m³`
              : airQualityPm10.status === 'available' && airQualityPm10.stationName
                ? `PM10 station: ${airQualityPm10.stationName}`
                : 'PM10 context unavailable'}
          </span>
        </div>

        <ul className="space-y-2">
          {eiaFlags.map((flag) => (
            <li
              key={flag.id}
              className="rounded-lg border border-border-default bg-muted p-3 space-y-1.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-fg-primary">{flag.title}</span>
                <span
                  className={cn(
                    'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                    severityBadgeClass(flag.severity)
                  )}
                >
                  {severityLabel(flag.severity)}
                </span>
              </div>
              <p className="text-fg-secondary leading-relaxed">{flag.thresholdSummary}</p>
              <p className="text-fg-primary leading-relaxed">{flag.actionRequired}</p>
              <p className="text-[11px] font-mono text-fg-secondary">{flag.statutoryReference}</p>
            </li>
          ))}
        </ul>
      </div>

      {/* 5. B2B Conversion Hooks: Qualification Pack, Enterprise Seats & API Access */}
      <div
        data-testid="industrial-scorecard-conversion-bar"
        className="border-t border-border-default pt-4 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
            Qualification Pack &amp; Team Rollout
          </h4>
          <span className="text-[11px] font-mono text-fg-secondary">
            {qualificationTier.shortLabel} · Enterprise R{enterprisePlan.monthlyPriceZar.toLocaleString('en-ZA')}/mo
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(onOrderQualificationPack || onExportDossier) && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={onOrderQualificationPack ?? onExportDossier}
              data-testid="industrial-order-qualification-pack"
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Order {qualificationTier.title} ({qualificationTier.shortLabel})
            </Button>
          )}
          {renderNavLink(
            '/app/settings?tab=billing',
            <>
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                Enterprise Seats ({enterprisePlan.maxUsers} seats · R{enterprisePlan.monthlyPriceZar.toLocaleString('en-ZA')}/mo)
              </span>
            </>,
            'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-control bg-muted hover:bg-elevated px-3 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
            'industrial-enterprise-upgrade-link',
          )}
          {renderNavLink(
            '/developers',
            <>
              <Key className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Request cw_live_* API Access</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </>,
            'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-default bg-elevated hover:bg-muted px-3 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
            'industrial-developers-api-link',
          )}
        </div>
      </div>

      {/* 6. Mandatory Statutory & Advisory Notices */}
      <div className="border-t border-border-default pt-3 space-y-2 text-xs text-fg-secondary">
        <p className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{statutoryNotices.dmsZoningNotice}</span>
        </p>
        <p className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{statutoryNotices.gridCapacityNotice}</span>
        </p>
        <p className="flex items-start gap-2">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{statutoryNotices.eskomDirectSupplyNotice}</span>
        </p>
        <p className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{statutoryNotices.nemaEiaSignOffNotice}</span>
        </p>
      </div>
    </section>
  );
};
