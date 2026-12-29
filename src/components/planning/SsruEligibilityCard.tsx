/**
 * ============================================================
 * FILE: src/components/planning/SsruEligibilityCard.tsx
 * PURPOSE:
 *   Reusable Small-Scale Rental Unit (SSRU) and residential infill
 *   eligibility screening card mounted in ParcelDetailPage (Zoning tab)
 *   and PlanningPage (Studio 2 housing & Studio 9 pre-screening).
 *
 * RESPONSIBILITIES:
 *   - Display deterministic second-dwelling, third-dwelling, and 8–12 unit
 *     SSRU caps for SR1, SR2, and GR2 erven across erf size bands
 *   - Show a clear non-applicable state for non-SSRU zones (GB, MU, GI, OS, etc.)
 *   - Surface coverage ceiling, 0.0m boundary fire-wall trigger note, and
 *     indicative Development Charges (DC) rebate indicator
 *   - Provide an interactive Standard / PT1 / PT2 parking assumption toggle
 *     with immediate bay recalculation and explicit unverified-override notice
 *   - Clearly label parking-zone hints as OPW_DESC-derived, default Standard,
 *     or user-selected override (never claiming live GIS-verified PT2 exemption)
 *   - Always render a plain statutory disclaimer requiring City of Cape Town confirmation
 *
 * ARCHITECTURE ROLE:
 *   Shared planning intelligence presenter consumed by ParcelDetailPage.tsx
 *   and PlanningPage.tsx over DevelopmentRightsService.
 *
 * KEY ELEMENTS:
 *   - SsruEligibilityCard (exported React.FC)
 *   - SsruEligibilityCardProps (interface)
 *
 * DEPENDENCIES:
 *   - @/services/planning/DevelopmentRightsService
 *   - @/lib/utils (cn)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input:
 *     zoningCode, erfAreaSqm, opwDesc?, existingGfaSqm?, initialEligibility?, erfLabel?
 *   Output:
 *     Accessible WCAG 2.2 AA SSRU eligibility card with live parking-zone toggle
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created shared SSRU eligibility screening card for parcel
 *     and planning views.
 *
 * AI AGENT NOTES:
 *   - Use only semantic Tailwind v4 tokens from src/index.css (surface-*,
 *     primary-*, state-*, border-border-default, bg-elevated, focus-ring).
 *   - Never claim verified PT2 exemption; keep explicit unverified notices and
 *     City of Cape Town confirmation disclaimers visible at all times.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Car,
  Flame,
  Info,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  Maximize2,
  Home,
} from 'lucide-react';
import {
  DevelopmentRightsService,
  type ParkingZone,
  type SsruEligibilityResult,
} from '@/services/planning/DevelopmentRightsService';
import { cn } from '@/lib/utils';

export interface SsruEligibilityCardProps {
  zoningCode: string;
  erfAreaSqm: number;
  opwDesc?: string | null;
  existingGfaSqm?: number;
  initialEligibility?: SsruEligibilityResult | null;
  erfLabel?: string;
  className?: string;
}

const PARKING_ZONE_OPTIONS: Array<{ value: ParkingZone; label: string; hint: string }> = [
  { value: 'Standard', label: 'Standard', hint: 'Full ratio' },
  { value: 'PT1', label: 'PT1', hint: 'Reduced ratio' },
  { value: 'PT2', label: 'PT2', hint: '0-bay model' },
];

export const SsruEligibilityCard: React.FC<SsruEligibilityCardProps> = ({
  zoningCode,
  erfAreaSqm,
  opwDesc = null,
  existingGfaSqm,
  initialEligibility = null,
  erfLabel,
  className = '',
}) => {
  const [userSelectedParkingZone, setUserSelectedParkingZone] = useState<ParkingZone | null>(null);

  // Reset manual override whenever the inspected parcel changes
  useEffect(() => {
    setUserSelectedParkingZone(null);
  }, [zoningCode, erfAreaSqm, opwDesc, existingGfaSqm]);

  const eligibility: SsruEligibilityResult = useMemo(() => {
    if (userSelectedParkingZone !== null) {
      return DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: zoningCode || 'Unspecified',
        erfAreaSqm,
        existingGfaSqm,
        opwDesc,
        parkingZone: userSelectedParkingZone,
        parkingZoneSource: 'user_override',
      }).ssruEligibility;
    }

    if (initialEligibility) {
      return initialEligibility;
    }

    return DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: zoningCode || 'Unspecified',
      erfAreaSqm,
      existingGfaSqm,
      opwDesc,
    }).ssruEligibility;
  }, [zoningCode, erfAreaSqm, existingGfaSqm, opwDesc, userSelectedParkingZone, initialEligibility]);

  const parkingSourceBadgeTone =
    eligibility.parking.source === 'user_override'
      ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
      : eligibility.parking.source === 'opw_desc_derived'
        ? 'bg-primary-500/10 text-primary-700 dark:text-primary-300 border-primary-500/20'
        : 'bg-surface-100 text-surface-700 border-surface-200';

  if (!eligibility.applicable) {
    return (
      <section
        aria-label="Small-Scale Rental Unit (SSRU) Eligibility"
        className={cn(
          'rounded-xl border border-border-default bg-elevated p-5 shadow-sm space-y-3',
          className,
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-surface-500 shrink-0" aria-hidden="true" />
            <h3 className="text-sm font-bold text-fg-primary">
              SSRU &amp; Residential Infill Eligibility
            </h3>
          </div>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold font-mono border bg-surface-100 text-surface-700 border-surface-200">
            Not Applicable ({eligibility.zoningCode || 'Unspecified'})
          </span>
        </div>

        <p className="text-xs text-fg-secondary leading-relaxed">
          {eligibility.ssruCap.rationale} Select an <span className="font-semibold text-fg-primary">SR1</span>,{' '}
          <span className="font-semibold text-fg-primary">SR2</span>, or{' '}
          <span className="font-semibold text-fg-primary">GR2</span> parcel to screen second-dwelling,
          third-dwelling, 8–12 unit SSRU caps, 0.0m boundary fire-wall triggers, and indicative DC rebates.
        </p>

        <p className="text-[11px] text-surface-600 bg-surface-100 border border-surface-200 rounded-lg px-3 py-2 flex items-start gap-2">
          <Info className="w-3.5 h-3.5 text-surface-500 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{eligibility.statutoryDisclaimer}</span>
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label="Small-Scale Rental Unit (SSRU) Eligibility"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-5 shadow-sm space-y-5',
        className,
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-border-default">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Home className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            <h3 className="text-sm font-bold text-fg-primary">
              SSRU &amp; Micro-Developer Eligibility Screening
            </h3>
            {erfLabel && (
              <span className="text-[11px] font-mono text-surface-600 bg-surface-100 border border-surface-200 px-2 py-0.5 rounded">
                {erfLabel}
              </span>
            )}
          </div>
          <p className="text-xs text-fg-secondary">
            Deterministic DMS 2015 screening for{' '}
            <span className="font-mono font-semibold text-fg-primary">{eligibility.zoningCode}</span>{' '}
            • Erf band:{' '}
            <span className="font-mono font-semibold text-fg-primary">{eligibility.erfSizeBandLabel}</span>
            {eligibility.erfAreaSqm > 0 && (
              <span> ({eligibility.erfAreaSqm.toLocaleString()} m²)</span>
            )}
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border bg-state-success-bg text-state-success border-state-success-border">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>SSRU Eligible • Up to {eligibility.ssruCap.maxUnits} Units</span>
        </span>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3.5 space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-surface-600 block">
            Max Permitted SSRU Cap
          </span>
          <div className="text-lg font-bold font-mono text-primary-700 dark:text-primary-300">
            {eligibility.ssruCap.maxUnits} units
          </div>
          <p className="text-[11px] text-surface-600">
            Band: {eligibility.ssruCap.minUnits}–12 SSRU units ({eligibility.ssruCap.asOfRightDwellings} dwellings as-of-right)
          </p>
        </div>

        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3.5 space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-surface-600 block">
            2nd &amp; 3rd Dwelling Rights
          </span>
          <div className="text-sm font-bold text-fg-primary">
            2nd &amp; 3rd Permitted
          </div>
          <p className="text-[11px] text-surface-600">
            Up to {eligibility.secondDwelling.maxFootprintSqm} m² floor cap ({eligibility.thirdDwelling.status.replace(/_/g, ' ')})
          </p>
        </div>

        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3.5 space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-surface-600 flex items-center gap-1">
            <Maximize2 className="w-3 h-3 text-surface-500" aria-hidden="true" />
            <span>Coverage Ceiling</span>
          </span>
          <div className="text-lg font-bold font-mono text-fg-primary">
            {eligibility.coverageCeilingPct}%
          </div>
          <p className="text-[11px] text-surface-600 font-mono">
            {eligibility.maxCoverageSqm > 0
              ? `${eligibility.maxCoverageSqm.toLocaleString()} m² max footprint`
              : 'Extent required for m² footprint'}
          </p>
        </div>

        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3.5 space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-surface-600 flex items-center gap-1">
            <Receipt className="w-3 h-3 text-surface-500" aria-hidden="true" />
            <span>DC Rebate Indicator</span>
          </span>
          <div className="text-xs font-bold text-state-success">
            {eligibility.dcRebate.indicativeEligible ? 'Indicative Rebate Eligible' : 'Standard DC Applies'}
          </div>
          <p className="text-[11px] text-surface-600 leading-snug">
            Subject to formal CoCT DC assessment
          </p>
        </div>
      </div>

      {/* Parking Zone Toggle & Bay Calculations */}
      <div className="rounded-lg border border-surface-200 bg-surface-50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Car className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-bold text-fg-primary">
              Parking-Zone Assumption
            </span>
          </div>
          <span
            className={cn(
              'inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border',
              parkingSourceBadgeTone,
            )}
          >
            {eligibility.parking.sourceLabel}
          </span>
        </div>

        <div
          role="group"
          aria-label="Select parking zone assumption"
          className="grid grid-cols-3 gap-2"
        >
          {PARKING_ZONE_OPTIONS.map((opt) => {
            const isActive = eligibility.parking.zone === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={isActive}
                onClick={() => setUserSelectedParkingZone(opt.value)}
                className={cn(
                  'min-h-[44px] px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer flex flex-col items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  isActive
                    ? 'bg-primary-600 text-surface-50 border-primary-600 shadow-xs'
                    : 'bg-elevated text-fg-primary border-border-default hover:bg-surface-100',
                )}
              >
                <span>{opt.label}</span>
                <span
                  className={cn(
                    'text-[10px] font-normal',
                    isActive ? 'text-surface-100' : 'text-surface-600',
                  )}
                >
                  {opt.hint}
                </span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
          <div className="rounded-md border border-border-default bg-elevated px-3 py-2">
            <span className="text-[11px] text-surface-600 block">Ratio ({eligibility.parking.zone})</span>
            <span className="font-mono font-bold text-fg-primary">
              {eligibility.parking.baysPerUnit.toFixed(2)} bays/unit
            </span>
          </div>
          <div className="rounded-md border border-border-default bg-elevated px-3 py-2">
            <span className="text-[11px] text-surface-600 block">3 Dwellings Required</span>
            <span className="font-mono font-bold text-fg-primary">
              {eligibility.parking.baysForThreeDwellings}{' '}
              {eligibility.parking.baysForThreeDwellings === 1 ? 'bay' : 'bays'}
            </span>
          </div>
          <div className="rounded-md border border-border-default bg-elevated px-3 py-2">
            <span className="text-[11px] text-surface-600 block">
              Max {eligibility.ssruCap.maxUnits} SSRU Units
            </span>
            <span className="font-mono font-bold text-fg-primary">
              {eligibility.parking.baysForMaxSsru}{' '}
              {eligibility.parking.baysForMaxSsru === 1 ? 'bay' : 'bays'}
            </span>
          </div>
        </div>

        <div
          role="status"
          className={cn(
            'rounded-md border px-3 py-2 text-[11px] flex items-start gap-2',
            eligibility.parking.source === 'user_override'
              ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
              : 'bg-elevated text-fg-secondary border-border-default',
          )}
        >
          <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{eligibility.parking.unverifiedNotice}</span>
        </div>
      </div>

      {/* Fire-Wall & DC Rebate Notes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div
          className={cn(
            'rounded-lg border p-3.5 space-y-1',
            eligibility.fireWallTrigger.triggered
              ? 'bg-state-warning-bg border-state-warning-border text-state-warning'
              : 'bg-surface-50 border-surface-200 text-fg-secondary',
          )}
        >
          <div className="flex items-center gap-1.5 font-bold">
            <Flame className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {eligibility.fireWallTrigger.triggered
                ? '0.0m Boundary Fire-Wall Triggered'
                : `Boundary Setback (${eligibility.fireWallTrigger.boundarySetbackM.toFixed(1)}m Common)`}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed">{eligibility.fireWallTrigger.note}</p>
        </div>

        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3.5 space-y-1 text-fg-secondary">
          <div className="flex items-center gap-1.5 font-bold text-fg-primary">
            <Receipt className="w-3.5 h-3.5 text-state-success shrink-0" aria-hidden="true" />
            <span>{eligibility.dcRebate.label}</span>
          </div>
          <p className="text-[11px] leading-relaxed">{eligibility.dcRebate.rationale}</p>
        </div>
      </div>

      {/* Statutory Disclaimer */}
      <p className="text-[11px] text-surface-600 bg-surface-100 border border-surface-200 rounded-lg px-3 py-2 flex items-start gap-2">
        <Info className="w-3.5 h-3.5 text-surface-500 shrink-0 mt-0.5" aria-hidden="true" />
        <span>{eligibility.statutoryDisclaimer}</span>
      </p>
    </section>
  );
};
