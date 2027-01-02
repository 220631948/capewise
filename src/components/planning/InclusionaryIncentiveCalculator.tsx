/**
 * ============================================================
 * FILE: src/components/planning/InclusionaryIncentiveCalculator.tsx
 * PURPOSE:
 *   Interactive parcel-level Inclusionary Housing and Social Housing
 *   Restructuring Zone (SHRZ) incentive-stacking calculator. Compares
 *   statutory DMS 2015 base zoning rights against draft inclusionary
 *   density bonuses, PT1/PT2 public transport parking relief, six-service
 *   MPBL Item 139 Development Charge (DC) rebates, and SARS Section
 *   13quat(3A)(a) 7-year low-cost residential tax depreciation NPV.
 *
 * RESPONSIBILITIES:
 *   - Render fail-closed Unavailable states when parcel zoning, erf area,
 *     or WGS84 coordinates are missing, invalid, or ineligible
 *   - Provide accessible interactive controls for draft policy assumptions
 *     (set-aside share, bonus floor factor uplift, average unit size),
 *     statutory parking zone (Standard / PT1 / PT2), affordable DC exemption
 *     toggle, and estimated construction cost per m² (excl. land)
 *   - Display an explicit stacked incentive summary (base vs bonus GFA,
 *     market vs affordable unit split, parking bay delta, DC rebate ZAR,
 *     and 7-year UDZ tax NPV ZAR)
 *   - Display SHRZ and UDZ indicative boundary checks separately with
 *     boundaryQuality and gazette verification provenance notices
 *   - Display itemized six-service CoCT DC charges with mandatory MPBL
 *     Item 139 advisory disclaimer
 *   - Display 7-year Section 13quat(3A)(a) tax schedule when inside UDZ
 *     or Unavailable with nearest-boundary distance when outside
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded tab panel mounted in ParcelDetailPage.tsx ('inclusionary'
 *   tab) and deep-linked from ParcelPlanningTab.tsx.
 *
 * KEY ELEMENTS:
 *   - InclusionaryIncentiveCalculator (named & default React.FC export)
 *   - InclusionaryIncentiveCalculatorProps
 *
 * DEPENDENCIES:
 *   - @/services/planning/InclusionaryIncentiveService
 *   - @/utils/formatters (formatZar)
 *   - @/components/ui/Badge, @/components/ui/Button
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input:  Parcel context props (erfNumber, suburb, zoning, areaSqm, coordinates)
 *   Output: Deterministic stacked incentive comparison and provenance disclosures
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for Inclusionary Housing and SHRZ
 *     Incentive-Stacking Calculator.
 *   - 2027-01-01: Added Section 1(1) low-cost rental cap confirmation,
 *     Section 13quat(5) 31 March 2030 bring-into-use date, explicit 11-year
 *     Section 13quat(3)(a) new-erection fallback toggle, National Government
 *     Gazette SHRZ provenance display, and hardened checkout metadata handoff.
 *
 * AI AGENT NOTES:
 *   - Uses strictly semantic CSS tokens from src/index.css (bg-canvas,
 *     bg-elevated, bg-muted, text-fg-primary, text-fg-secondary,
 *     border-border-default, border-border-control, state-*, primary-*).
 *   - Never use raw hex colors, slate/zinc, or legacy surface-* utilities.
 *   - Always fail closed on missing/invalid parcel attributes.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  Car,
  CheckCircle2,
  Info,
  Landmark,
  Layers,
  MapPin,
  RotateCcw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Switch } from '@/components/ui/Switch';
import { formatZar } from '@/utils/formatters';
import {
  DEFAULT_INCLUSIONARY_ASSUMPTIONS,
  InclusionaryIncentiveService,
  type InclusionaryParkingZone,
  type InclusionaryUdzSchedulePreference,
} from '@/services/planning/InclusionaryIncentiveService';
import {
  InclusionaryConversionRail,
  type ShrzVerificationStatus,
} from '@/components/planning/InclusionaryConversionRail';

export interface InclusionaryParcelContext {
  erfNumber?: string | null;
  suburb?: string | null;
  allotmentArea?: string | null;
  zoning?: string | null;
  areaSqm?: number | null;
  coordinates?: [number, number] | null;
}

export interface InclusionaryScenarioSyncState {
  setAsideSharePct: number;
  bonusFloorFactorPct: number;
  parkingZone: InclusionaryParkingZone;
}

export interface InclusionaryIncentiveCalculatorProps {
  parcel: InclusionaryParcelContext | null;
  initialAssumptions?: Partial<InclusionaryScenarioSyncState>;
  onAssumptionsChange?: (assumptions: InclusionaryScenarioSyncState) => void;
  sourceRoute?: string;
  checkoutSuburb?: string;
  hideConversionRail?: boolean;
}

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

const PARKING_ZONE_OPTIONS: ReadonlyArray<{
  value: InclusionaryParkingZone;
  label: string;
  hint: string;
}> = [
  { value: 'Standard', label: 'Standard Area', hint: 'Full DMS 2015 parking minimum' },
  { value: 'PT1', label: 'PT1 Zone', hint: 'Reduced public transport ratio' },
  { value: 'PT2', label: 'PT2 Zone', hint: 'Zero off-street minimum' },
];

export const InclusionaryIncentiveCalculator: React.FC<InclusionaryIncentiveCalculatorProps> = ({
  parcel,
  initialAssumptions,
  onAssumptionsChange,
  sourceRoute = '/app/parcel',
  checkoutSuburb,
  hideConversionRail = false,
}) => {
  const [setAsideSharePct, setSetAsideSharePct] = useState<number>(
    initialAssumptions?.setAsideSharePct ?? DEFAULT_INCLUSIONARY_ASSUMPTIONS.setAsideSharePct
  );
  const [bonusFloorFactorPct, setBonusFloorFactorPct] = useState<number>(
    initialAssumptions?.bonusFloorFactorPct ?? DEFAULT_INCLUSIONARY_ASSUMPTIONS.bonusFloorFactorPct
  );
  const [averageUnitSizeSqm, setAverageUnitSizeSqm] = useState<number>(
    DEFAULT_INCLUSIONARY_ASSUMPTIONS.averageUnitSizeSqm
  );
  const [parkingZone, setParkingZone] = useState<InclusionaryParkingZone>(
    initialAssumptions?.parkingZone ?? DEFAULT_INCLUSIONARY_ASSUMPTIONS.parkingZone
  );
  const [applyAffordableDcExemption, setApplyAffordableDcExemption] = useState<boolean>(
    DEFAULT_INCLUSIONARY_ASSUMPTIONS.applyAffordableDcExemption
  );
  const [estimatedBuildCostPerSqmZar, setEstimatedBuildCostPerSqmZar] = useState<number>(
    DEFAULT_INCLUSIONARY_ASSUMPTIONS.estimatedBuildCostPerSqmZar
  );
  const [udzTaxSchedulePreference, setUdzTaxSchedulePreference] =
    useState<InclusionaryUdzSchedulePreference>(
      DEFAULT_INCLUSIONARY_ASSUMPTIONS.udzTaxSchedulePreference
    );
  const [lowCostRentalCapConfirmed, setLowCostRentalCapConfirmed] = useState<boolean>(
    DEFAULT_INCLUSIONARY_ASSUMPTIONS.lowCostRentalCapConfirmed
  );
  const [bringIntoUseDate, setBringIntoUseDate] = useState<string>(
    DEFAULT_INCLUSIONARY_ASSUMPTIONS.bringIntoUseDate
  );

  useEffect(() => {
    onAssumptionsChange?.({
      setAsideSharePct,
      bonusFloorFactorPct,
      parkingZone,
    });
  }, [setAsideSharePct, bonusFloorFactorPct, parkingZone, onAssumptionsChange]);

  const suburbLabel = parcel?.suburb || parcel?.allotmentArea || 'Cape Town';
  const parcelLabel = parcel?.erfNumber ? `ERF ${parcel.erfNumber}` : 'Selected Parcel';

  const result = useMemo(
    () =>
      InclusionaryIncentiveService.evaluateInclusionaryIncentives({
        zoningCode: parcel?.zoning ?? null,
        erfAreaSqm: parcel?.areaSqm ?? null,
        coordinates: parcel?.coordinates ?? null,
        parcelLabel: parcel?.erfNumber ?? null,
        suburb: suburbLabel,
        setAsideSharePct,
        bonusFloorFactorPct,
        averageUnitSizeSqm,
        parkingZone,
        applyAffordableDcExemption,
        estimatedBuildCostPerSqmZar,
        udzTaxSchedulePreference,
        lowCostRentalCapConfirmed,
        bringIntoUseDate,
      }),
    [
      parcel?.zoning,
      parcel?.areaSqm,
      parcel?.coordinates,
      parcel?.erfNumber,
      suburbLabel,
      setAsideSharePct,
      bonusFloorFactorPct,
      averageUnitSizeSqm,
      parkingZone,
      applyAffordableDcExemption,
      estimatedBuildCostPerSqmZar,
      udzTaxSchedulePreference,
      lowCostRentalCapConfirmed,
      bringIntoUseDate,
    ]
  );

  const handleResetDefaults = () => {
    setSetAsideSharePct(DEFAULT_INCLUSIONARY_ASSUMPTIONS.setAsideSharePct);
    setBonusFloorFactorPct(DEFAULT_INCLUSIONARY_ASSUMPTIONS.bonusFloorFactorPct);
    setAverageUnitSizeSqm(DEFAULT_INCLUSIONARY_ASSUMPTIONS.averageUnitSizeSqm);
    setParkingZone(DEFAULT_INCLUSIONARY_ASSUMPTIONS.parkingZone);
    setApplyAffordableDcExemption(DEFAULT_INCLUSIONARY_ASSUMPTIONS.applyAffordableDcExemption);
    setEstimatedBuildCostPerSqmZar(DEFAULT_INCLUSIONARY_ASSUMPTIONS.estimatedBuildCostPerSqmZar);
    setUdzTaxSchedulePreference(DEFAULT_INCLUSIONARY_ASSUMPTIONS.udzTaxSchedulePreference);
    setLowCostRentalCapConfirmed(DEFAULT_INCLUSIONARY_ASSUMPTIONS.lowCostRentalCapConfirmed);
    setBringIntoUseDate(DEFAULT_INCLUSIONARY_ASSUMPTIONS.bringIntoUseDate);
  };

  return (
    <section
      aria-label="Inclusionary Housing and SHRZ Incentive-Stacking Calculator"
      className="space-y-6 text-fg-primary"
    >
      {/* Header & Provenance Banner */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-border-default pb-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-fg-primary flex items-center gap-2">
              <Calculator className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              Inclusionary Housing &amp; SHRZ Incentive Calculator
            </h2>
            <Badge
              variant="outline"
              className="bg-state-warning-bg text-state-warning border-state-warning-border text-xs font-semibold"
            >
              Draft Policy + Statutory Stack
            </Badge>
          </div>
          <p className="text-sm text-fg-secondary">
            {parcelLabel} • {suburbLabel}
            {parcel?.zoning ? ` • Zoning ${parcel.zoning}` : ''}
            {typeof parcel?.areaSqm === 'number' && parcel.areaSqm > 0
              ? ` • ${Math.round(parcel.areaSqm).toLocaleString('en-ZA')} m²`
              : ''}
          </p>
        </div>
        {result.status === 'available' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleResetDefaults}
            className="min-h-[44px] shrink-0 border-border-control bg-canvas text-fg-primary hover:bg-muted"
          >
            <RotateCcw className="w-4 h-4 mr-1.5" aria-hidden="true" />
            Reset Assumptions
          </Button>
        )}
      </div>

      {/* Fail-Closed Unavailable / Ineligible State */}
      {result.status !== 'available' ? (
        <div
          role="status"
          className="rounded-xl border border-state-warning-border bg-state-warning-bg p-5 space-y-4"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1 min-w-0">
              <h3 className="text-base font-bold text-fg-primary">
                Unavailable —{' '}
                {result.status === 'ineligible_zoning'
                  ? 'Zoning Not Eligible for Inclusionary Housing Modeling'
                  : 'Required Parcel Attributes Missing or Invalid'}
              </h3>
              <p className="text-sm text-fg-secondary">
                CapeWise fails closed when zoning, cadastral extent, or valid WGS84 coordinates are
                missing rather than substituting guessed defaults.
              </p>
            </div>
          </div>

          <ul className="list-disc pl-6 space-y-1 text-sm text-fg-primary">
            {result.unavailableReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>

          <div className="rounded-lg border border-border-default bg-elevated p-3 text-xs text-fg-secondary space-y-2">
            <p>
              <strong className="text-fg-primary">{result.provenance.draftPolicyLabel}:</strong>{' '}
              {result.provenance.draftPolicyNote}
            </p>
            <p>
              <strong className="text-fg-primary">{result.provenance.statutoryRulesLabel}:</strong>{' '}
              {result.provenance.statutoryRulesNote}
            </p>
            <p>
              <strong className="text-fg-primary">
                {result.provenance.spatialBoundariesLabel}:
              </strong>{' '}
              {result.provenance.spatialBoundariesNote}
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* 1. Stacked Incentive Summary KPI Strip */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold uppercase tracking-wider text-fg-secondary">
                Stacked Incentive Summary
              </h3>
              <span className="text-xs font-mono text-fg-secondary">
                DMS {result.dmsScheduleVersion} • CoCT DC {result.developmentCharges.financialYear}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {/* Base vs Bonus GFA */}
              <div className="p-4 rounded-xl border border-border-default bg-canvas space-y-1 min-w-0">
                <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
                  Base vs Bonus GFA
                </span>
                <div className="text-base font-bold text-fg-primary font-mono break-words">
                  {result.stackedSummary.baseGfaSqm.toLocaleString('en-ZA')} →{' '}
                  {result.stackedSummary.bonusGfaSqm.toLocaleString('en-ZA')} m²
                </div>
                <span className="text-xs text-state-success font-medium block">
                  +{result.stackedSummary.additionalGfaSqm.toLocaleString('en-ZA')} m² bonus bulk
                </span>
              </div>

              {/* Market vs Affordable Units */}
              <div className="p-4 rounded-xl border border-border-default bg-canvas space-y-1 min-w-0">
                <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
                  Unit Split (Mkt / Aff)
                </span>
                <div className="text-base font-bold text-fg-primary font-mono break-words">
                  {result.stackedSummary.marketUnits} / {result.stackedSummary.affordableUnits} units
                </div>
                <span className="text-xs text-fg-secondary block">
                  {result.stackedSummary.totalBonusScenarioUnits} total ({result.scenario.effectiveSetAsidePct}% affordable)
                </span>
              </div>

              {/* Parking Bay Delta */}
              <div className="p-4 rounded-xl border border-border-default bg-canvas space-y-1 min-w-0">
                <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
                  Parking Bay Delta
                </span>
                <div className="text-base font-bold text-fg-primary font-mono break-words">
                  {result.stackedSummary.parkingBayDeltaVsBase >= 0 ? '+' : ''}
                  {result.stackedSummary.parkingBayDeltaVsBase} bays
                </div>
                <span className="text-xs text-state-info font-medium block">
                  {result.parking.parkingZone}: {result.stackedSummary.parkingBaySavingsFromTransitZone} bays saved vs Standard
                </span>
              </div>

              {/* DC Rebate */}
              <div className="p-4 rounded-xl border border-state-success-border bg-state-success-bg space-y-1 min-w-0">
                <span className="text-xs font-semibold uppercase tracking-wide text-state-success block">
                  6-Service DC Rebate
                </span>
                <div className="text-base font-bold text-fg-primary font-mono break-words">
                  {formatZar(result.stackedSummary.dcRebateZar, WHOLE_ZAR_OPTIONS)}
                </div>
                <span className="text-xs text-fg-secondary block">
                  {result.developmentCharges.applyAffordableDcExemption
                    ? 'MPBL Item 139 exemption active'
                    : 'Exemption toggled off'}
                </span>
              </div>

              {/* UDZ Section 13quat Tax NPV */}
              <div className="p-4 rounded-xl border border-border-default bg-canvas space-y-1 min-w-0">
                <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary block">
                  {result.udz.s13quatScheduleApplied === 'new_erection'
                    ? '11-Yr UDZ Tax NPV'
                    : '7-Yr UDZ Tax NPV'}
                </span>
                <div className="text-base font-bold text-fg-primary font-mono break-words">
                  {result.udz.eligibility.isEligible
                    ? formatZar(result.stackedSummary.udzTaxNpvZar, WHOLE_ZAR_OPTIONS)
                    : 'Unavailable'}
                </div>
                <span className="text-xs text-fg-secondary block">
                  {!result.udz.eligibility.isEligible
                    ? `${result.udz.eligibility.distanceMeters.toLocaleString('en-ZA')} m outside UDZ`
                    : result.udz.s13quatScheduleApplied === 'low_cost_residential'
                      ? 'Section 13quat(3A)(a) NPV'
                      : result.udz.s13quatScheduleApplied === 'new_erection'
                        ? 'Section 13quat(3)(a) 11-yr NPV'
                        : 'Exceeds s13quat(3A)(a) caps (R 0)'}
                </span>
              </div>
            </div>
          </div>

          {/* 2. Interactive Controls Grid */}
          <div className="rounded-xl border border-border-default bg-canvas p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-default pb-3">
              <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                <Layers className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                Scenario &amp; Incentive Parameters
              </h3>
              <Badge
                variant="outline"
                className="bg-state-warning-bg text-state-warning border-state-warning-border text-xs"
              >
                Draft Policy Modeling Assumptions
              </Badge>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Set-aside % */}
              <div className="space-y-1.5">
                <label
                  htmlFor="inclusionary-set-aside-input"
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Affordable Set-Aside Share (%)
                </label>
                <input
                  id="inclusionary-set-aside-input"
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={setAsideSharePct}
                  onChange={(e) => setSetAsideSharePct(Number(e.target.value))}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                <span className="block text-xs text-fg-secondary">
                  Draft municipal policy assumption (0–100%)
                </span>
              </div>

              {/* Bonus floor factor uplift % */}
              <div className="space-y-1.5">
                <label
                  htmlFor="inclusionary-bonus-ff-input"
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Bonus Floor Factor Uplift (%)
                </label>
                <input
                  id="inclusionary-bonus-ff-input"
                  type="number"
                  min={0}
                  max={100}
                  step={5}
                  value={bonusFloorFactorPct}
                  onChange={(e) => setBonusFloorFactorPct(Number(e.target.value))}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                <span className="block text-xs text-fg-secondary">
                  Base FF {result.scenario.baseFloorFactor} → Bonus FF {result.scenario.bonusFloorFactor}
                </span>
              </div>

              {/* Average unit size m2 */}
              <div className="space-y-1.5">
                <label
                  htmlFor="inclusionary-unit-size-input"
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Average Unit Size (m² GFA)
                </label>
                <input
                  id="inclusionary-unit-size-input"
                  type="number"
                  min={20}
                  max={250}
                  step={5}
                  value={averageUnitSizeSqm}
                  onChange={(e) => setAverageUnitSizeSqm(Number(e.target.value))}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                <span className="block text-xs text-fg-secondary">
                  Micro-unit / social housing sizing (20–250 m²)
                </span>
              </div>

              {/* Parking Zone selector */}
              <div className="space-y-1.5">
                <label
                  htmlFor="inclusionary-parking-zone-select"
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Public Transport Parking Zone (DMS 2015)
                </label>
                <select
                  id="inclusionary-parking-zone-select"
                  value={parkingZone}
                  onChange={(e) => setParkingZone(e.target.value as InclusionaryParkingZone)}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {PARKING_ZONE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} — {opt.hint}
                    </option>
                  ))}
                </select>
                <span className="block text-xs text-fg-secondary">
                  Promulgated DMS ratio: {result.parking.activeRatioPerUnit} bays/unit
                </span>
              </div>

              {/* Build Cost / m2 (excl. land) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="inclusionary-build-cost-input"
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Est. Construction Cost (ZAR/m², excl. land)
                </label>
                <input
                  id="inclusionary-build-cost-input"
                  type="number"
                  min={0}
                  max={100000}
                  step={500}
                  value={estimatedBuildCostPerSqmZar}
                  onChange={(e) => setEstimatedBuildCostPerSqmZar(Number(e.target.value))}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                <span className="block text-xs text-fg-secondary">
                  Qualifying UDZ capex excludes land per Section 13quat(1)
                </span>
              </div>

              {/* Affordable Housing DC Exemption Switch */}
              <div className="space-y-1.5 flex flex-col justify-between">
                <span className="block text-xs font-semibold text-fg-primary">
                  MPBL Item 139 Affordable DC Exemption
                </span>
                <label
                  htmlFor="inclusionary-dc-exemption-switch"
                  className={`w-full min-h-[44px] rounded-lg border px-3 py-2 text-sm font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    applyAffordableDcExemption
                      ? 'border-state-success-border bg-state-success-bg text-state-success'
                      : 'border-border-control bg-elevated text-fg-secondary'
                  }`}
                >
                  <span>
                    {applyAffordableDcExemption
                      ? 'Exemption Applied to Affordable Units'
                      : 'Exemption Disabled (Full DC)'}
                  </span>
                  <Switch
                    id="inclusionary-dc-exemption-switch"
                    checked={applyAffordableDcExemption}
                    onCheckedChange={setApplyAffordableDcExemption}
                    aria-label="Toggle MPBL Item 139 affordable housing development charges exemption"
                  />
                </label>
                <span className="block text-xs text-fg-secondary">
                  Rebates all 6 engineering services on {result.scenario.affordableUnits} affordable unit(s)
                </span>
              </div>

              {/* Bring-into-Use Date (Section 13quat(5) Sunset) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="inclusionary-bring-into-use-input"
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Projected Bring-Into-Use Date (s13quat(5))
                </label>
                <input
                  id="inclusionary-bring-into-use-input"
                  type="date"
                  value={bringIntoUseDate}
                  onChange={(e) => setBringIntoUseDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                <span className="block text-xs text-fg-secondary">
                  Must be on or before 31 March 2030 statutory sunset
                </span>
              </div>

              {/* 1% Monthly Rental Cap Confirmation (Section 1(1)) */}
              <div className="space-y-1.5 flex flex-col justify-between md:col-span-2">
                <span className="block text-xs font-semibold text-fg-primary">
                  Income Tax Act Section 1(1) 1% Monthly Rental Cap
                </span>
                <label
                  htmlFor="inclusionary-rental-cap-switch"
                  className={`w-full min-h-[44px] rounded-lg border px-3 py-2 text-sm font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    lowCostRentalCapConfirmed
                      ? 'border-state-success-border bg-state-success-bg text-state-success'
                      : 'border-border-control bg-elevated text-fg-secondary'
                  }`}
                >
                  <span>
                    {lowCostRentalCapConfirmed
                      ? 'Confirmed: Monthly Rental Does Not Exceed 1% of Unit Cost'
                      : 'Unconfirmed: Confirm 1% Monthly Rental Cap for Low-Cost Relief'}
                  </span>
                  <Switch
                    id="inclusionary-rental-cap-switch"
                    checked={lowCostRentalCapConfirmed}
                    onCheckedChange={setLowCostRentalCapConfirmed}
                    aria-label="Confirm Income Tax Act Section 1(1) 1 percent monthly rental cap"
                  />
                </label>
                <span className="block text-xs text-fg-secondary">
                  Computed unit cost: {formatZar(result.udz.unitCostZar, WHOLE_ZAR_OPTIONS)} vs R 350,000 Section 1(1) apartment cap
                </span>
              </div>
            </div>
          </div>

          {/* 3. Side-by-Side Base Rights vs Inclusionary Bonus Comparison */}
          <div className="rounded-xl border border-border-default bg-canvas p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                <Building2 className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                Base Rights vs Inclusionary Bonus Comparison
              </h3>
              <span className="text-xs text-fg-secondary">
                Zone {result.zoningCode} ({result.zoningCategory}) • Coverage ceiling{' '}
                {result.developmentRights.coveragePct}%
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <caption className="sr-only">
                  Side-by-side comparison of statutory base zoning rights and inclusionary density
                  bonus scenario
                </caption>
                <thead>
                  <tr className="border-b border-border-default text-left text-xs uppercase tracking-wider text-fg-secondary">
                    <th scope="col" className="py-2.5 pr-4 font-semibold">
                      Metric
                    </th>
                    <th scope="col" className="py-2.5 px-4 font-semibold text-right">
                      Base Rights (DMS 2015)
                    </th>
                    <th scope="col" className="py-2.5 px-4 font-semibold text-right">
                      Inclusionary Bonus (Draft)
                    </th>
                    <th scope="col" className="py-2.5 pl-4 font-semibold text-right">
                      Delta
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  <tr>
                    <td className="py-2.5 pr-4 font-medium text-fg-primary">Floor Factor</td>
                    <td className="py-2.5 px-4 text-right font-mono text-fg-secondary">
                      {result.scenario.baseFloorFactor.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-fg-primary">
                      {result.scenario.bonusFloorFactor.toFixed(2)}
                    </td>
                    <td className="py-2.5 pl-4 text-right font-mono text-state-success">
                      +{(result.scenario.bonusFloorFactor - result.scenario.baseFloorFactor).toFixed(2)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-medium text-fg-primary">
                      Permissible Gross Floor Area
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-fg-secondary">
                      {result.scenario.baseGfaSqm.toLocaleString('en-ZA')} m²
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-fg-primary">
                      {result.scenario.bonusGfaSqm.toLocaleString('en-ZA')} m²
                    </td>
                    <td className="py-2.5 pl-4 text-right font-mono text-state-success">
                      +{result.scenario.additionalGfaSqm.toLocaleString('en-ZA')} m²
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-medium text-fg-primary">
                      Estimated Total Units (@ {result.scenario.averageUnitSizeSqm} m²)
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-fg-secondary">
                      {result.scenario.baseUnits}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-fg-primary">
                      {result.scenario.totalBonusScenarioUnits}
                    </td>
                    <td className="py-2.5 pl-4 text-right font-mono text-state-success">
                      +{result.scenario.netUnitGain}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-medium text-fg-primary">
                      Market / Affordable Split
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-fg-secondary">
                      {result.scenario.baseUnits} / 0
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-fg-primary">
                      {result.scenario.marketUnits} / {result.scenario.affordableUnits}
                    </td>
                    <td className="py-2.5 pl-4 text-right font-mono text-fg-secondary">
                      {result.scenario.effectiveSetAsidePct}% affordable
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-medium text-fg-primary">
                      Parking Bays Required ({result.parking.parkingZone})
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-fg-secondary">
                      {result.parking.baseScenarioBaysActive}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-fg-primary">
                      {result.parking.bonusScenarioBaysActive}
                    </td>
                    <td className="py-2.5 pl-4 text-right font-mono text-state-info">
                      {result.parking.parkingBayDeltaVsBase >= 0 ? '+' : ''}
                      {result.parking.parkingBayDeltaVsBase} ({result.parking.parkingBaySavingsFromTransitZone} saved vs Std)
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="rounded-lg border border-border-default bg-muted px-3.5 py-2.5 text-xs text-fg-secondary flex items-start gap-2">
              <Car className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{result.parking.transitContextNote}</span>
            </div>
          </div>

          {/* 4. Separate Indicative Spatial Overlap Cards: SHRZ vs UDZ */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* SHRZ Card */}
            <div className="rounded-xl border border-border-default bg-canvas p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                  Social Housing Restructuring Zone (SHRZ)
                </h3>
                <Badge
                  variant="outline"
                  className={
                    result.shrz.isEligible
                      ? 'bg-state-success-bg text-state-success border-state-success-border text-xs font-semibold'
                      : 'bg-muted text-fg-secondary border-border-default text-xs font-semibold'
                  }
                >
                  {result.shrz.isEligible ? 'Inside Gazetted SHRZ' : 'Outside Gazetted SHRZ'}
                </Badge>
              </div>

              <div className="text-sm text-fg-primary space-y-1">
                {result.shrz.isEligible ? (
                  <>
                    <p className="font-medium flex items-center gap-1.5 text-state-success">
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      Matched zone: {result.shrz.zoneName}
                    </p>
                    {result.shrz.gazetteNotice && (
                      <p className="text-xs text-fg-secondary">
                        Gazette reference:{' '}
                        <span className="font-semibold text-fg-primary">
                          {result.shrz.gazetteNotice}
                        </span>
                        {result.shrz.effectiveDate ? ` (effective ${result.shrz.effectiveDate})` : ''}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-fg-secondary">
                    Nearest gazetted SHRZ:{' '}
                    <span className="font-semibold text-fg-primary">
                      {result.shrz.nearestZoneName}
                    </span>{' '}
                    ({result.shrz.distanceMeters.toLocaleString('en-ZA')} m away)
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-state-info-border bg-state-info-bg p-3 text-xs text-fg-secondary space-y-1">
                <span className="font-semibold text-state-info block">
                  Gazetted SHRZ boundary ({result.shrz.boundaryQuality}) • {result.shrz.authority}
                </span>
                <p>{result.shrz.provenanceNote}</p>
              </div>
            </div>

            {/* UDZ Card */}
            <div className="rounded-xl border border-border-default bg-canvas p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                  Urban Development Zone (UDZ — Section 13quat)
                </h3>
                <Badge
                  variant="outline"
                  className={
                    result.udz.eligibility.isEligible
                      ? 'bg-state-success-bg text-state-success border-state-success-border text-xs font-semibold'
                      : 'bg-muted text-fg-secondary border-border-default text-xs font-semibold'
                  }
                >
                  {result.udz.eligibility.isEligible
                    ? 'Inside Indicative UDZ'
                    : 'Outside Indicative UDZ'}
                </Badge>
              </div>

              <div className="text-sm text-fg-primary space-y-1">
                {result.udz.eligibility.isEligible ? (
                  <p className="font-medium flex items-center gap-1.5 text-state-success">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Matched zone: {result.udz.eligibility.zoneName}
                  </p>
                ) : (
                  <p className="text-fg-secondary">
                    Nearest indicative UDZ:{' '}
                    <span className="font-semibold text-fg-primary">
                      {result.udz.eligibility.nearestZoneName}
                    </span>{' '}
                    ({result.udz.eligibility.distanceMeters.toLocaleString('en-ZA')} m away)
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs text-fg-secondary space-y-1">
                <span className="font-semibold text-state-warning block">
                  Indicative approximate boundary ({result.udz.eligibility.boundaryQuality})
                </span>
                <p>{result.udz.eligibility.provenanceNote}</p>
              </div>
            </div>
          </div>

          {/* 5. Six-Service Development Charges Rebate Breakdown */}
          <div className="rounded-xl border border-border-default bg-canvas p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-state-success" aria-hidden="true" />
                Six-Service Bulk Development Charges &amp; Affordable Exemption
              </h3>
              <Badge
                variant="outline"
                className="bg-state-info-bg text-state-info border-state-info-border text-xs font-mono"
              >
                Effective {result.developmentCharges.tariffEffectiveDate} (
                {result.developmentCharges.financialYear})
              </Badge>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <caption className="sr-only">
                  City of Cape Town six-service bulk engineering Development Charges and affordable
                  housing exemption breakdown
                </caption>
                <thead>
                  <tr className="border-b border-border-default text-left text-xs uppercase tracking-wider text-fg-secondary">
                    <th scope="col" className="py-2.5 pr-4 font-semibold">
                      Municipal Engineering Service
                    </th>
                    <th scope="col" className="py-2.5 px-4 font-semibold text-right">
                      Full Scheme Gross (ZAR)
                    </th>
                    <th scope="col" className="py-2.5 px-4 font-semibold text-right">
                      Affordable Rebate (ZAR)
                    </th>
                    <th scope="col" className="py-2.5 pl-4 font-semibold text-right">
                      Net Payable Excl. VAT (ZAR)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {result.developmentCharges.fullSchemeEstimate.items.map((item, idx) => {
                    const affordableItem =
                      result.developmentCharges.affordableExemptionEstimate.items[idx];
                    const rebate = result.developmentCharges.applyAffordableDcExemption
                      ? (affordableItem?.exemptionDiscountZar ?? 0)
                      : 0;
                    const netCharge = Math.max(0, item.grossChargeZar - rebate);
                    return (
                      <tr key={item.serviceId}>
                        <td className="py-2.5 pr-4">
                          <span className="font-medium text-fg-primary block">
                            {item.serviceLabel}
                          </span>
                          <span className="text-xs text-fg-secondary">{item.demandDriver}</span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-fg-secondary">
                          {formatZar(item.grossChargeZar, WHOLE_ZAR_OPTIONS)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-state-success">
                          -{formatZar(rebate, WHOLE_ZAR_OPTIONS)}
                        </td>
                        <td className="py-2.5 pl-4 text-right font-mono font-semibold text-fg-primary">
                          {formatZar(netCharge, WHOLE_ZAR_OPTIONS)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border-default font-bold">
                    <td className="py-2.5 pr-4 text-fg-primary">Total (Excl. VAT)</td>
                    <td className="py-2.5 px-4 text-right font-mono text-fg-secondary">
                      {formatZar(result.developmentCharges.fullSchemeGrossDcZar, WHOLE_ZAR_OPTIONS)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-state-success">
                      -{formatZar(result.developmentCharges.affordableExemptionRebateZar, WHOLE_ZAR_OPTIONS)}
                    </td>
                    <td className="py-2.5 pl-4 text-right font-mono text-fg-primary">
                      {formatZar(result.developmentCharges.netPayableDcExclVatZar, WHOLE_ZAR_OPTIONS)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="rounded-lg border border-border-default bg-muted p-3 text-xs text-fg-secondary flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
              <p>{result.developmentCharges.disclaimer}</p>
            </div>
          </div>

          {/* 6. SARS Section 13quat UDZ Tax Allowance */}
          <div className="rounded-xl border border-border-default bg-canvas p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                <Landmark className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                {result.udz.s13quatScheduleApplied === 'new_erection'
                  ? 'Section 13quat(3)(a) 11-Year Standard New-Erection Tax Relief'
                  : 'Section 13quat(3A)(a) 7-Year Low-Cost Residential Tax Relief'}
              </h3>
              <Badge
                variant="outline"
                className="bg-state-info-bg text-state-info border-state-info-border text-xs font-semibold"
              >
                Promulgated Income Tax Act Schedule
              </Badge>
            </div>

            {result.udz.eligibility.isEligible && (
              <div
                className="flex flex-wrap items-center gap-2"
                role="group"
                aria-label="Select Section 13quat UDZ depreciation schedule"
              >
                <Button
                  type="button"
                  size="sm"
                  variant={udzTaxSchedulePreference === 'low_cost_residential' ? 'default' : 'outline'}
                  onClick={() => setUdzTaxSchedulePreference('low_cost_residential')}
                  className="min-h-[44px]"
                >
                  7-Year Low-Cost (s13quat(3A)(a))
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={udzTaxSchedulePreference === 'new_erection' ? 'default' : 'outline'}
                  onClick={() => setUdzTaxSchedulePreference('new_erection')}
                  className="min-h-[44px]"
                >
                  11-Year Standard New Erection (s13quat(3)(a))
                </Button>
              </div>
            )}

            {result.udz.eligibility.isEligible && result.udz.amortization ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-lg border border-border-default bg-elevated p-3">
                    <span className="text-xs text-fg-secondary block">
                      Qualifying Affordable Capex (Excl. Land)
                    </span>
                    <span className="text-base font-bold font-mono text-fg-primary">
                      {formatZar(result.udz.qualifyingCapexZar, WHOLE_ZAR_OPTIONS)}
                    </span>
                  </div>
                  <div className="rounded-lg border border-border-default bg-elevated p-3">
                    <span className="text-xs text-fg-secondary block">
                      Total {result.udz.amortization.annualSchedule.length}-Year Cash Tax Savings (@{' '}
                      {result.assumptions.marginalTaxRatePercent}%)
                    </span>
                    <span className="text-base font-bold font-mono text-fg-primary">
                      {formatZar(result.udz.totalTaxSavingsZar, WHOLE_ZAR_OPTIONS)}
                    </span>
                  </div>
                  <div className="rounded-lg border border-state-success-border bg-state-success-bg p-3">
                    <span className="text-xs text-state-success block">
                      {result.udz.amortization.annualSchedule.length}-Year Tax Savings NPV (@{' '}
                      {result.assumptions.discountRatePercent}% disc.)
                    </span>
                    <span className="text-base font-bold font-mono text-fg-primary">
                      {formatZar(result.udz.npvTaxSavingsZar, WHOLE_ZAR_OPTIONS)}
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <caption className="sr-only">
                      {result.udz.s13quatScheduleApplied === 'new_erection'
                        ? 'Section 13quat(3)(a) 11-year standard new-erection depreciation and tax savings schedule'
                        : 'Section 13quat(3A)(a) 7-year low-cost residential depreciation and tax savings schedule'}
                    </caption>
                    <thead>
                      <tr className="border-b border-border-default text-left text-xs uppercase tracking-wider text-fg-secondary">
                        <th scope="col" className="py-2 pr-4 font-semibold">
                          Year
                        </th>
                        <th scope="col" className="py-2 px-4 font-semibold text-right">
                          Allowance Rate
                        </th>
                        <th scope="col" className="py-2 px-4 font-semibold text-right">
                          Annual Write-Off
                        </th>
                        <th scope="col" className="py-2 px-4 font-semibold text-right">
                          Cash Tax Saving
                        </th>
                        <th scope="col" className="py-2 pl-4 font-semibold text-right">
                          Discounted PV
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-default">
                      {result.udz.amortization.annualSchedule.map((row) => (
                        <tr key={row.year}>
                          <td className="py-2 pr-4 font-mono text-fg-primary">Year {row.year}</td>
                          <td className="py-2 px-4 text-right font-mono text-fg-secondary">
                            {row.ratePercent}%
                          </td>
                          <td className="py-2 px-4 text-right font-mono text-fg-secondary">
                            {formatZar(row.writeOffZar, WHOLE_ZAR_OPTIONS)}
                          </td>
                          <td className="py-2 px-4 text-right font-mono text-fg-primary">
                            {formatZar(row.taxSavingsZar, WHOLE_ZAR_OPTIONS)}
                          </td>
                          <td className="py-2 pl-4 text-right font-mono font-semibold text-state-success">
                            {formatZar(row.discountedSavingsZar, WHOLE_ZAR_OPTIONS)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <p className="text-xs text-fg-secondary">{result.udz.amortization.disclaimer}</p>
              </>
            ) : result.udz.eligibility.isEligible ? (
              <div
                role="status"
                className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1 min-w-0">
                    <p className="text-sm font-semibold text-fg-primary">
                      R 0 — Ineligible for Section 13quat(3A)(a) 7-Year Low-Cost Residential Relief
                    </p>
                    <p className="text-xs text-fg-secondary">
                      Computed unit cost is{' '}
                      <span className="font-mono font-semibold text-fg-primary">
                        {formatZar(result.udz.unitCostZar, WHOLE_ZAR_OPTIONS)}
                      </span>{' '}
                      (Income Tax Act Section 1(1) low-cost apartment cap:{' '}
                      <span className="font-mono font-semibold text-fg-primary">
                        {formatZar(result.udz.lowCostEligibility.costCapZar, WHOLE_ZAR_OPTIONS)}
                      </span>
                      ; statutory sunset: 31 March 2030).
                    </p>
                  </div>
                </div>

                {result.udz.lowCostEligibility.ineligibleReasons.length > 0 && (
                  <ul className="list-disc pl-6 space-y-1 text-xs text-fg-primary">
                    {result.udz.lowCostEligibility.ineligibleReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                )}

                {result.udz.canFallbackToNewErection && (
                  <div className="pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setUdzTaxSchedulePreference('new_erection')}
                      className="min-h-[44px] border-border-control bg-canvas text-fg-primary hover:bg-muted"
                    >
                      Model Standard 11-Year Section 13quat(3)(a) New-Erection Schedule Instead
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1.5">
                <p className="text-sm font-semibold text-fg-primary">
                  Unavailable — Zero UDZ Tax Benefit (Outside Indicative UDZ Boundary)
                </p>
                <p className="text-xs text-fg-secondary">{result.udz.scheduleSummary}</p>
              </div>
            )}
          </div>

          {/* 7. Provenance & Statutory Disclaimers Footer */}
          <div className="rounded-xl border border-border-default bg-muted p-4 space-y-2.5 text-xs text-fg-secondary">
            <div className="flex items-center gap-2 text-fg-primary font-bold">
              <Info className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              Provenance &amp; Statutory Governance Disclaimers
            </div>
            <p>
              <strong className="text-fg-primary">{result.provenance.draftPolicyLabel}:</strong>{' '}
              {result.provenance.draftPolicyNote}
            </p>
            <p>
              <strong className="text-fg-primary">{result.provenance.statutoryRulesLabel}:</strong>{' '}
              {result.provenance.statutoryRulesNote}
            </p>
            <p>
              <strong className="text-fg-primary">
                {result.provenance.spatialBoundariesLabel}:
              </strong>{' '}
              {result.provenance.spatialBoundariesNote}
            </p>
          </div>
        </>
      )}

      {!hideConversionRail && (
        <InclusionaryConversionRail
          erfNumber={parcel?.erfNumber?.trim() ?? ''}
          suburb={
            checkoutSuburb !== undefined
              ? checkoutSuburb.trim()
              : parcel?.suburb?.trim() || parcel?.allotmentArea?.trim() || ''
          }
          metadata={{
            sourceRoute,
            zoningCode: result.zoningCode,
            zoningEligible: result.status === 'available',
            shrzZoneId: result.status === 'available' ? result.shrz.zoneId : null,
            shrzVerificationStatus: (result.status === 'available'
              ? result.shrz.isEligible
                ? 'gazetted_zone_match'
                : 'outside_gazetted_zones'
              : 'unverified_unavailable') as ShrzVerificationStatus,
            shrzGazetteNotice: result.status === 'available' ? result.shrz.gazetteNotice : null,
            shrzBoundaryQuality:
              result.status === 'available' ? result.shrz.boundaryQuality : null,
            s13quatLowCostEligible:
              result.status === 'available' ? result.udz.s13quatLowCostEligible : false,
            s13quatScheduleApplied:
              result.status === 'available' ? result.udz.s13quatScheduleApplied : 'none',
            setAsideSharePct,
            bonusFloorFactorPct,
            parkingZone,
          }}
        />
      )}
    </section>
  );
};

export default InclusionaryIncentiveCalculator;
