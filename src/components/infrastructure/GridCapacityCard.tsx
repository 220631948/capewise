/**
 * ============================================================
 * FILE: src/components/infrastructure/GridCapacityCard.tsx
 * PURPOSE:
 *   Pure presentation card for live City of Cape Town Electricity Transmission
 *   (132kV/66kV) and Distribution (main substation MVA) capacity polygons
 *   (DATA-032).
 *
 * RESPONSIBILITIES:
 * - Render TIER_1_OFFICIAL_GRID_CAPACITY, NO_MAPPED_CAPACITY_ZONE (with
 * explicit Eskom direct-supply caveat), and UPSTREAM_UNAVAILABLE states.
 * - Display substation name, voltage, installed/firm MVA, transformers,
 * spare breakers, and assessment year with tabular-nums formatting.
 * - Never display guaranteed-capacity or connection-approval badges.
 *
 * ARCHITECTURE ROLE:
 *   Pure presenter mounted by GridCapacitySection inside ParcelPlanningTab.
 *
 * KEY ELEMENTS:
 * - GridCapacityCard
 * - GridCapacityCardProps
 *
 * DEPENDENCIES:
 * - react, lucide-react
 * - @/types/gridCapacity
 * - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: GridCapacityResult
 *   Output: WCAG AA accessible card using surface-50..900 / primary-* / state-* tokens
 *
 * CHANGE NOTES:
 * - 2026-12-26: Created for Beyond Limits Cycle 3 (DATA-032).
 * ============================================================
 */

import React from 'react';
import {
  CheckCircle2,
  Clock,
  Info,
  MapPin,
  ShieldCheck,
  XCircle,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { GridCapacityResult, ServingSubstationInfo, SupplyAuthority } from '@/types/gridCapacity';
import { evaluateWheelingEligibility } from '@/services/infrastructure/wheelingEligibilityService';

export interface GridCapacityCardProps {
  result: GridCapacityResult;
  zoning?: string | null;
  className?: string;
}

function fmtMva(value: number | null): string {
  return value === null ? 'Not recorded' : `${value} MVA`;
}

function fmtCount(value: number | null): string {
  return value === null ? 'Not recorded' : String(value);
}

function getSupplyAuthorityBadge(authority: SupplyAuthority): {
  label: string;
  badgeClass: string;
} {
  switch (authority) {
    case 'CCT':
      return {
        label: 'CoCT Supply (CCT)',
        badgeClass:
          'border-state-success/40 bg-state-success/10 text-state-success',
      };
    case 'ESKOM':
      return {
        label: 'Eskom Direct Supply',
        badgeClass:
          'border-state-warning/40 bg-state-warning/10 text-state-warning',
      };
    default:
      return {
        label: 'Supply Authority Unverified',
        badgeClass: 'border-border-default bg-muted text-fg-secondary',
      };
  }
}

export const GridCapacityCard: React.FC<GridCapacityCardProps> = ({
  result,
  zoning = null,
  className = '',
}) => {
  const isOfficial = result.evidenceTier === 'TIER_1_OFFICIAL_GRID_CAPACITY';
  const isUnavailable = result.evidenceTier === 'UPSTREAM_UNAVAILABLE';
  const supplyAuthority: SupplyAuthority = result.supplyAuthority ?? 'UNKNOWN';
  const supplyBadge = getSupplyAuthorityBadge(supplyAuthority);
  const servingSubstation: ServingSubstationInfo | null =
    result.servingSubstation ??
    (() => {
      const dx = result.distributionZones.find((z) => Boolean(z.mainSubstation));
      if (dx?.mainSubstation) {
        return {
          objectId: dx.objectId,
          name: dx.mainSubstation,
          voltageKv: dx.voltageKv,
          voltageLabel:
            dx.voltageLabel ?? (dx.voltageKv !== null ? `${dx.voltageKv} kV` : null),
          sourceLayer: 'ODP_SPLIT_12/FeatureServer/37',
          zoneType: 'distribution',
        };
      }
      const tx = result.transmissionZones.find((z) => Boolean(z.substation));
      if (tx?.substation) {
        return {
          objectId: tx.objectId,
          name: tx.substation,
          voltageKv: tx.voltageKv,
          voltageLabel: tx.voltageKv !== null ? `${tx.voltageKv} kV` : null,
          sourceLayer: 'ODP_SPLIT_12/FeatureServer/36',
          zoneType: 'transmission',
        };
      }
      return null;
    })();
  const wheeling = evaluateWheelingEligibility({
    supplyAuthority,
    zoning,
    transmissionZones: result.transmissionZones,
    distributionZones: result.distributionZones,
  });

  const wheelingBadgeConfig =
    wheeling.status === 'ELIGIBLE'
      ? {
          label: 'Wheeling Eligible',
          badgeClass:
            'border-state-success/40 bg-state-success/10 text-state-success',
        }
      : wheeling.status === 'INELIGIBLE'
        ? {
            label: 'Wheeling Ineligible',
            badgeClass:
              'border-state-error/40 bg-state-error/10 text-state-error',
          }
        : {
            label: 'Wheeling Conditional',
            badgeClass:
              'border-state-warning/40 bg-state-warning/10 text-state-warning',
          };

  const statusConfig = isUnavailable
    ? {
        badgeText: 'Grid capacity register unavailable',
        badgeClass: 'bg-muted text-fg-primary border-border-default',
        icon: Info,
        iconColor: 'text-fg-secondary',
        description:
          'The City of Cape Town electricity capacity register could not be reached. No substation or feeder capacity was inferred.',
      }
    : isOfficial
      ? {
          badgeText: `${result.transmissionZones.length} Tx · ${result.distributionZones.length} Dx zone${result.distributionZones.length === 1 ? '' : 's'}`,
          badgeClass:
            'bg-primary-50 text-primary-800 dark:bg-primary-950/40 dark:text-primary-300 border-primary-200 dark:border-primary-800',
          icon: Zap,
          iconColor: 'text-primary-600 dark:text-primary-400',
          description:
            'Official City of Cape Town switching-station transmission and main substation distribution capacity footprints intersecting this parcel.',
        }
      : {
          badgeText: 'No mapped capacity zone',
          badgeClass: 'bg-muted text-fg-primary border-border-default',
          icon: Info,
          iconColor: 'text-fg-secondary',
          description: result.supplyAreaNote,
        };

  const StatusIcon = statusConfig.icon;

  return (
    <section
      aria-labelledby="grid-capacity-heading"
      data-testid="grid-capacity-card"
      data-evidence-tier={result.evidenceTier}
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-5 shadow-sm space-y-4',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default pb-3">
        <div className="flex items-center gap-2">
          <StatusIcon className={cn('h-5 w-5', statusConfig.iconColor)} aria-hidden="true" />
          <h3
            id="grid-capacity-heading"
            className="text-base font-semibold text-fg-primary tracking-tight"
          >
            Electrical Grid Capacity
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="supply-authority-badge"
            data-supply-authority={supplyAuthority}
            className={cn(
              'inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold',
              supplyBadge.badgeClass,
            )}
          >
            {supplyBadge.label}
          </span>
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold',
              statusConfig.badgeClass,
            )}
          >
            {statusConfig.badgeText}
          </span>
        </div>
      </div>

      <p className="text-sm text-fg-primary">{statusConfig.description}</p>

      {servingSubstation && (
        <div
          data-testid="serving-substation-readout"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default bg-muted px-3 py-2 text-xs"
        >
          <div className="flex items-center gap-2 min-w-0">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <span className="text-fg-secondary">Serving substation capacity zone:</span>
            <span className="font-semibold text-fg-primary truncate">
              {servingSubstation.name}
            </span>
            {servingSubstation.voltageLabel && (
              <span className="font-mono text-fg-secondary">
                ({servingSubstation.voltageLabel})
              </span>
            )}
          </div>
          <span className="font-mono text-fg-secondary">
            {servingSubstation.zoneType === 'distribution'
              ? 'Distribution zone'
              : 'Transmission zone'}
          </span>
        </div>
      )}

      {result.provenance.partialWarning && (
        <p className="rounded-lg border border-state-warning/40 bg-state-warning/10 px-3 py-2 text-xs text-fg-primary">
          {result.provenance.partialWarning}
        </p>
      )}

      {!isUnavailable && (
        <div
          data-testid="wheeling-eligibility-gate"
          data-wheeling-status={wheeling.status}
          className="rounded-lg border border-border-default bg-muted p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              Municipal Wheeling Eligibility Gate
            </h4>
            <span
              className={cn(
                'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                wheelingBadgeConfig.badgeClass,
              )}
            >
              {wheelingBadgeConfig.label}
            </span>
          </div>
          <p className="text-xs text-fg-primary">{wheeling.summary}</p>
          <ul className="space-y-1.5">
            {wheeling.criteria.map((criterion) => {
              const CriterionIcon =
                criterion.status === 'met'
                  ? CheckCircle2
                  : criterion.status === 'unmet'
                    ? XCircle
                    : Clock;
              const iconTone =
                criterion.status === 'met'
                  ? 'text-state-success'
                  : criterion.status === 'unmet'
                    ? 'text-state-error'
                    : 'text-state-warning';
              return (
                <li key={criterion.id} className="flex items-start gap-2 text-xs">
                  <CriterionIcon
                    className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', iconTone)}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <span className="font-semibold text-fg-primary">{criterion.label}:</span>{' '}
                    <span className="text-fg-secondary">{criterion.detail}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {isOfficial && (
        <div className="space-y-4">
          {result.transmissionZones.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                Transmission (132kV / 66kV Switching Stations)
              </h4>
              <ul className="space-y-2">
                {result.transmissionZones.map((zone) => (
                  <li
 key={`tx-${zone.objectId}`}
 className="rounded-lg border border-border-default bg-muted p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-fg-primary">
                        {zone.substation ?? 'Switching station'}
                      </span>
                      <span className="text-[11px] font-mono text-fg-primary">
                        {zone.voltageKv !== null ? `${zone.voltageKv} kV` : 'kV not recorded'}
                        {zone.assessmentYear ? ` · ${zone.assessmentYear}` : ''}
                      </span>
                    </div>
                    <dl className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <dt className="text-fg-secondary">Installed</dt>
                        <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                          {fmtMva(zone.installedMva)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-fg-secondary">Spare breakers</dt>
                        <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                          {fmtCount(zone.spareBreakers)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-fg-secondary">Status</dt>
                        <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                          {zone.statusCode ?? 'Not recorded'}
                        </dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result.distributionZones.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                Distribution (Main Substations)
              </h4>
              <ul className="space-y-2">
                {result.distributionZones.map((zone) => (
                  <li
 key={`dx-${zone.objectId}`}
 className="rounded-lg border border-border-default bg-muted p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-fg-primary">
                        {zone.mainSubstation ?? 'Main substation'}
                      </span>
                      <span className="text-[11px] font-mono text-fg-primary">
                        {zone.voltageLabel ?? (zone.voltageKv !== null ? `${zone.voltageKv} kV` : 'kV not recorded')}
                        {zone.assessmentYear ? ` · ${zone.assessmentYear}` : ''}
                      </span>
                    </div>
                    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div>
                        <dt className="text-fg-secondary">Installed</dt>
                        <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                          {fmtMva(zone.installedMva)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-fg-secondary">Firm</dt>
                        <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                          {fmtMva(zone.firmMva)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-fg-secondary">Transformers</dt>
                        <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                          {fmtCount(zone.transformerCount)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-fg-secondary">Spare breakers</dt>
                        <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                          {fmtCount(zone.spareBreakers)}
                        </dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-xs text-fg-secondary">{result.supplyAreaNote}</p>
        </div>
      )}

      <div className="border-t border-border-default pt-3 space-y-1.5">
        <p className="flex items-start gap-2 text-xs text-fg-secondary">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{result.statutoryNotice}</span>
        </p>
        <p className="text-xs text-fg-secondary ">
          Source: {result.provenance.dataset} — {result.provenance.attribution}. Retrieved{' '}
          {result.provenance.retrievedAt}.
        </p>
      </div>
    </section>
  );
};
