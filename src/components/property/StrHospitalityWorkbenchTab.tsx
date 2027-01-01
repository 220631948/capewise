/**
 * ============================================================
 * FILE: src/components/property/StrHospitalityWorkbenchTab.tsx
 * PURPOSE:
 *   Lazy-loaded Short-Term Rental (STR) & Hospitality Underwriting Workbench
 *   tab mounted inside ParcelDetailPage (/app/parcel/:parcelId).
 *
 * RESPONSIBILITIES:
 *   - Evaluate deterministic CoCT DMS 2015 hospitality compliance and Item 137
 *     parking requirements via StrHospitalityComplianceService (fail-closed on
 *     missing/unknown zoning).
 *   - Display CoCT FY2026/27 Residential vs Commercial municipal rates
 *     reclassification delta via canonical computeStrRatesReclassificationDelta().
 *   - Provide fail-closed seasonal hospitality yield underwriting (Cape Town
 *     Peak / Shoulder / Off-Peak) via calculateStrSeasonalYield() without
 *     fabricating ADR or occupancy benchmarks.
 *   - Display canonical Planning Profession Act 36 of 2002 Section 16 / CPA 68 of 2008 Section 41
 *     advisory notice and High Court SAPOA disclosures.
 *
 * ARCHITECTURE ROLE:
 *   Secondary parcel-detail tab panel loaded on demand via React.lazy() in
 *   ParcelDetailPage.tsx so initial summary-tab visits remain lightweight.
 *
 * KEY ELEMENTS:
 *   - StrHospitalityWorkbenchTab (named React.FC export)
 *   - StrHospitalityWorkbenchTabProps
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/StrHospitalityComplianceService
 *   - @/services/municipalRatesService
 *   - @/services/strYieldService
 *   - @/utils/formatters (formatZar)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: parcel zoning, officialRollValue, erfNumber, suburb
 *   Output: Interactive STR compliance verdict, Item 137 parking schedule,
 *     FY2026/27 rates reclassification delta, and side-by-side seasonal yield
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for STR Compliance, Commercial Rates Delta &
 *     Seasonal Yield Workbench (ParcelDetailPage lazy tab).
 *
 * AI AGENT NOTES:
 *   - Use only design tokens (surface-50..900, primary-*, state-*, focus-ring).
 *   - Never fabricate ADR/occupancy benchmarks or default zoning when missing.
 *   - Never render governance markers (§N); spell out statutory sections.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  Car,
  CheckCircle2,
  Info,
  Scale,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  evaluateStrHospitalityCompliance,
  type StrComplianceStatus,
  type StrParkingZone,
} from '@/services/permitwise/StrHospitalityComplianceService';
import { computeStrRatesReclassificationDelta } from '@/services/municipalRatesService';
import {
  calculateStrSeasonalYield,
  CAPE_TOWN_SEASONAL_NIGHTS,
} from '@/services/strYieldService';
import { formatZar } from '@/utils/formatters';
import { LiquorComplianceCard } from './LiquorComplianceCard';

export interface StrHospitalityWorkbenchTabProps {
  zoningCode?: string | null;
  officialRollValue?: number | null;
  erfNumber?: string | null;
  suburb?: string | null;
  coordinates?: [number, number] | null;
}

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

const PARKING_AREA_OPTIONS: Array<{ value: StrParkingZone; label: string }> = [
  { value: 'Standard', label: 'Standard Area (Full DMS Item 137 bays)' },
  { value: 'PT1', label: 'PT1 (Public Transport 1 — Reduced ratio)' },
  { value: 'PT2', label: 'PT2 (Public Transport 2 — Zero minimum bays)' },
];

function getVerdictStyle(status: StrComplianceStatus): {
  badgeClass: string;
  label: string;
} {
  switch (status) {
    case 'PERMITTED_PRIMARY':
      return {
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        label: 'Primary Right',
      };
    case 'PERMITTED_ADDITIONAL':
      return {
        badgeClass: 'bg-state-info/10 text-state-info border border-state-info/30',
        label: 'Additional Use (Conditional)',
      };
    case 'CONSENT_USE_REQUIRED':
      return {
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        label: 'Consent Use Required (Section 42(i))',
      };
    case 'REZONING_OR_DEPARTURE_REQUIRED':
      return {
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Rezoning / Departure Required',
      };
    case 'PROHIBITED':
      return {
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Prohibited in Base Zone',
      };
    case 'ZONING_UNAVAILABLE':
    default:
      return {
        badgeClass: 'bg-surface-200 text-surface-700 border border-surface-300',
        label: 'Zoning Unavailable (Fail-Closed)',
      };
  }
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export const StrHospitalityWorkbenchTab: React.FC<StrHospitalityWorkbenchTabProps> = ({
  zoningCode,
  officialRollValue,
  erfNumber,
  suburb,
  coordinates = null,
}) => {
  // 1. Compliance & DMS Item 137 Parking controls
  const [guestBedrooms, setGuestBedrooms] = useState<number>(3);
  const [payingGuests, setPayingGuests] = useState<number>(6);
  const [residentOperator, setResidentOperator] = useState<boolean>(true);
  const [parkingZone, setParkingZone] = useState<StrParkingZone>('Standard');

  // 2. Indicative valuation override when municipal roll value is missing
  const hasOfficialValuation =
    typeof officialRollValue === 'number' &&
    Number.isFinite(officialRollValue) &&
    officialRollValue > 0;
  const [customValuationInput, setCustomValuationInput] = useState<string>('');

  // 3. Fail-closed seasonal yield inputs (initially empty — never fabricated)
  const [nightlyAdrInput, setNightlyAdrInput] = useState<string>('');
  const [peakOccInput, setPeakOccInput] = useState<string>('');
  const [shoulderOccInput, setShoulderOccInput] = useState<string>('');
  const [offPeakOccInput, setOffPeakOccInput] = useState<string>('');
  const [operatingExpensePctInput, setOperatingExpensePctInput] = useState<string>('');

  // Deterministic STR compliance + Item 137 parking evaluation
  const compliance = useMemo(
    () =>
      evaluateStrHospitalityCompliance({
        zoningCode,
        guestBedrooms,
        payingGuests,
        residentOperator,
        parkingZone,
      }),
    [zoningCode, guestBedrooms, payingGuests, residentOperator, parkingZone]
  );

  // Effective market valuation for rates & yield
  const parsedCustomValuation = parseOptionalNumber(customValuationInput);
  const effectiveValuationZar = hasOfficialValuation
    ? officialRollValue!
    : parsedCustomValuation !== null &&
        Number.isFinite(parsedCustomValuation) &&
        parsedCustomValuation > 0
      ? parsedCustomValuation
      : null;

  // Deterministic FY2026/27 residential vs commercial rates delta
  const ratesDelta = useMemo(() => {
    if (effectiveValuationZar === null) return null;
    try {
      return computeStrRatesReclassificationDelta(effectiveValuationZar);
    } catch {
      return null;
    }
  }, [effectiveValuationZar]);

  // Deterministic fail-closed seasonal hospitality yield
  const yieldEvaluation = useMemo(() => {
    const parsedOpex = parseOptionalNumber(operatingExpensePctInput);
    return calculateStrSeasonalYield({
      marketValueZar: effectiveValuationZar ?? 0,
      nightlyAdrZar: parseOptionalNumber(nightlyAdrInput),
      peakOccupancyPct: parseOptionalNumber(peakOccInput),
      shoulderOccupancyPct: parseOptionalNumber(shoulderOccInput),
      offPeakOccupancyPct: parseOptionalNumber(offPeakOccInput),
      operatingExpenseRatioPct: parsedOpex === null ? 0 : parsedOpex,
    });
  }, [
    effectiveValuationZar,
    nightlyAdrInput,
    peakOccInput,
    shoulderOccInput,
    offPeakOccInput,
    operatingExpensePctInput,
  ]);

  const verdictStyle = getVerdictStyle(compliance.status);

  return (
    <div className="space-y-6">
      {/* Section 1: Compliance & DMS Item 137 Parking */}
      <section
        aria-labelledby="str-compliance-heading"
        className="bg-surface-50 rounded-lg border border-surface-200 p-6 shadow-sm space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="str-compliance-heading"
              className="text-lg font-semibold text-surface-900 flex items-center gap-2"
            >
              <Scale className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
              <span>Short-Term Rental (STR) Compliance &amp; DMS Item 137 Parking</span>
            </h2>
            <p className="text-xs text-surface-600 mt-1">
              Deterministic CoCT DMS 2015 hospitality screening
              {erfNumber ? ` for ERF ${erfNumber}` : ''}
              {suburb ? ` (${suburb})` : ''}.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${verdictStyle.badgeClass}`}
          >
            {compliance.status === 'PERMITTED_PRIMARY' ||
            compliance.status === 'PERMITTED_ADDITIONAL' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{verdictStyle.label}</span>
          </span>
        </div>

        {/* Interactive STR Parameters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label
              htmlFor="str-guest-bedrooms"
              className="block text-xs font-semibold text-surface-700 mb-1"
            >
              Guest Bedrooms
            </label>
            <input
              id="str-guest-bedrooms"
              type="number"
              min={1}
              max={60}
              step={1}
              value={guestBedrooms}
              onChange={(e) => {
                const next = Math.max(1, Math.min(60, Math.floor(Number(e.target.value) || 1)));
                setGuestBedrooms(next);
              }}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 font-mono text-sm text-surface-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="str-paying-guests"
              className="block text-xs font-semibold text-surface-700 mb-1"
            >
              Max Paying Guests
            </label>
            <input
              id="str-paying-guests"
              type="number"
              min={1}
              max={120}
              step={1}
              value={payingGuests}
              onChange={(e) => {
                const next = Math.max(1, Math.min(120, Math.floor(Number(e.target.value) || 1)));
                setPayingGuests(next);
              }}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 font-mono text-sm text-surface-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="str-parking-area"
              className="block text-xs font-semibold text-surface-700 mb-1"
            >
              DMS Item 137 Parking Area
            </label>
            <select
              id="str-parking-area"
              value={parkingZone}
              onChange={(e) => setParkingZone(e.target.value as StrParkingZone)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {PARKING_AREA_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col justify-end">
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-surface-300 bg-surface-100/60 px-3 py-2 text-xs font-medium text-surface-800">
              <input
                type="checkbox"
                checked={residentOperator}
                onChange={(e) => setResidentOperator(e.target.checked)}
                className="h-4 w-4 rounded border-surface-400 text-primary-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
              <span>Resident owner / operator on site</span>
            </label>
          </div>
        </div>

        {/* Verdict & Parking Summary */}
        {compliance.status === 'ZONING_UNAVAILABLE' ? (
          <div
            role="status"
            className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 flex items-start gap-3 text-sm text-state-warning"
          >
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-bold">Zoning Unavailable — Fail-Closed Screening</p>
              <p className="text-xs">{compliance.summary}</p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg border border-surface-200 bg-surface-100/50 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-surface-600">
                  Statutory Classification
                </span>
                <span className="font-mono text-xs font-bold text-primary-700">
                  Zone: {compliance.zoningCode}
                </span>
              </div>
              <p className="text-sm font-semibold text-surface-900">
                {compliance.applicableUseCategory}
              </p>
              <p className="text-xs text-surface-700 leading-relaxed">
                {compliance.summary}
              </p>
              <div className="pt-2 border-t border-surface-200 text-[11px] font-mono text-surface-600 space-y-0.5">
                <p>By-law Reference: {compliance.policyReference}</p>
                {compliance.requiredApplication && (
                  <p>Application Pathway: {compliance.requiredApplication}</p>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-surface-200 bg-surface-100/50 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-1.5">
                  <Car className="w-4 h-4 text-primary-600" aria-hidden="true" />
                  <span>DMS Item 137 Off-Street Parking</span>
                </span>
                <span className="font-mono text-xs font-semibold text-surface-600">
                  {parkingZone}
                </span>
              </div>
              {compliance.parking ? (
                <>
                  <p className="text-2xl font-extrabold font-mono text-surface-900">
                    {compliance.parking.totalBaysRequired}{' '}
                    <span className="text-sm font-semibold text-surface-600">
                      {compliance.parking.totalBaysRequired === 1 ? 'bay required' : 'bays required'}
                    </span>
                  </p>
                  <p className="text-xs text-surface-700">
                    {compliance.parking.rationale}
                  </p>
                  <p className="text-[11px] font-mono text-surface-600">
                    Guest bays: {compliance.parking.guestRoomBays} • Resident/operator bays:{' '}
                    {compliance.parking.operatorDwellingBays}
                  </p>
                </>
              ) : (
                <p className="text-xs text-surface-600">
                  Parking bays unavailable without verified zoning classification.
                </p>
              )}
            </div>
          </div>
        )}

        {compliance.conditions.length > 0 && (
          <div className="rounded-lg border border-surface-200 bg-surface-50 p-3.5 space-y-1.5">
            <p className="text-xs font-bold uppercase tracking-wider text-surface-600">
              Statutory Conditions &amp; Thresholds
            </p>
            <ul className="space-y-1 text-xs text-surface-700">
              {compliance.conditions.map((cond, idx) => (
                <li key={idx}>• {cond}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Section 1b: Collapsible Liquor Licensing, Trading Hours & 500m Proximity */}
      <LiquorComplianceCard
        liquorScreening={compliance.liquorScreening}
        coordinates={coordinates}
        erfNumber={erfNumber}
        suburb={suburb}
      />

      {/* Section 2: Commercial Rates Reclassification Delta */}
      <section
        aria-labelledby="str-rates-delta-heading"
        className="bg-surface-50 rounded-lg border border-surface-200 p-6 shadow-sm space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="str-rates-delta-heading"
              className="text-lg font-semibold text-surface-900 flex items-center gap-2"
            >
              <Building2 className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
              <span>CoCT FY2026/27 Commercial Rates Reclassification Delta</span>
            </h2>
            <p className="text-xs text-surface-600 mt-1">
              Side-by-side Residential vs Commercial municipal property rates impact using canonical
              CoCT FY2026/27 post-SAPOA factors.
            </p>
          </div>
          <span className="font-mono text-xs font-semibold text-surface-600 bg-surface-100 border border-surface-200 rounded px-2.5 py-1">
            {hasOfficialValuation
              ? `Roll Value: ${formatZar(officialRollValue!, WHOLE_ZAR_OPTIONS)}`
              : 'Roll Value Unavailable'}
          </span>
        </div>

        {!hasOfficialValuation && (
          <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 space-y-2.5">
            <p className="text-xs font-semibold text-state-warning">
              Official municipal valuation (OFFICIAL_VALUE) is unavailable for this parcel. Enter an
              indicative market value below to model rates reclassification and yield (no value is
              assumed automatically).
            </p>
            <div className="max-w-xs">
              <label
                htmlFor="str-custom-valuation"
                className="block text-xs font-semibold text-surface-800 mb-1"
              >
                Indicative Property Valuation (ZAR)
              </label>
              <input
                id="str-custom-valuation"
                type="number"
                min={1}
                step={50000}
                value={customValuationInput}
                onChange={(e) => setCustomValuationInput(e.target.value)}
                placeholder="e.g. 5000000"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 font-mono text-sm text-surface-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>
          </div>
        )}

        {ratesDelta ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-lg border border-surface-200 bg-surface-100/50 p-4">
                <p className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                  Residential (FY2026/27)
                </p>
                <p className="mt-1 text-xl font-extrabold font-mono text-surface-900">
                  {formatZar(ratesDelta.fy2026_27.residential.annualRatesZar, WHOLE_ZAR_OPTIONS)}/yr
                </p>
                <p className="text-xs font-mono text-surface-600">
                  {formatZar(ratesDelta.fy2026_27.residential.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}/mo • Factor{' '}
                  {ratesDelta.fy2026_27.residential.rateFactor}
                </p>
              </div>

              <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4">
                <p className="text-xs font-semibold text-state-warning uppercase tracking-wider">
                  Commercial (FY2026/27)
                </p>
                <p className="mt-1 text-xl font-extrabold font-mono text-state-warning">
                  {formatZar(ratesDelta.fy2026_27.commercial.annualRatesZar, WHOLE_ZAR_OPTIONS)}/yr
                </p>
                <p className="text-xs font-mono text-surface-700">
                  {formatZar(ratesDelta.fy2026_27.commercial.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}/mo • Factor{' '}
                  {ratesDelta.fy2026_27.commercial.rateFactor}
                </p>
              </div>

              <div className="rounded-lg border border-primary-tint bg-primary-tint p-4">
                <p className="text-xs font-semibold text-fg-primary-tint uppercase tracking-wider">
                  Annual Reclassification Delta
                </p>
                <p className="mt-1 text-xl font-extrabold font-mono text-fg-primary-tint">
                  +{formatZar(ratesDelta.fy2026_27.annualDeltaZar, WHOLE_ZAR_OPTIONS)}/yr
                </p>
                <p className="text-xs font-mono text-surface-700">
                  +{formatZar(ratesDelta.fy2026_27.monthlyDeltaZar, WHOLE_ZAR_OPTIONS)}/mo
                  {ratesDelta.fy2026_27.rateMultiplier !== null
                    ? ` • ${ratesDelta.fy2026_27.rateMultiplier.toFixed(2)}x`
                    : ''}
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-surface-200 bg-surface-100/40 p-3 text-[11px] text-surface-600 space-y-1">
              {ratesDelta.notices.map((note, idx) => (
                <p key={idx}>• {note}</p>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-xs text-surface-600">
            Enter a positive ZAR valuation above to compute the residential-to-commercial rates
            reclassification delta.
          </p>
        )}
      </section>

      {/* Section 3: Fail-Closed Seasonal Hospitality Yield Underwriting */}
      <section
        aria-labelledby="str-yield-heading"
        className="bg-surface-50 rounded-lg border border-surface-200 p-6 shadow-sm space-y-5"
      >
        <div>
          <h2
            id="str-yield-heading"
            className="text-lg font-semibold text-surface-900 flex items-center gap-2"
          >
            <TrendingUp className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
            <span>Seasonal STR Yield Underwriting (User-Supplied Inputs)</span>
          </h2>
          <p className="text-xs text-surface-600 mt-1">
            Cape Town 3-season calendar: Peak ({CAPE_TOWN_SEASONAL_NIGHTS.peak} nights, Dec–Mar),
            Shoulder ({CAPE_TOWN_SEASONAL_NIGHTS.shoulder} nights, Apr–May &amp; Oct–Nov), Off-Peak (
            {CAPE_TOWN_SEASONAL_NIGHTS.offPeak} nights, Jun–Sep). No ADR or occupancy benchmarks are
            fabricated.
          </p>
        </div>

        {/* User-Supplied ADR & Seasonal Occupancy Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label htmlFor="str-nightly-adr" className="block text-xs font-semibold text-surface-700 mb-1">
              Nightly ADR (ZAR)
            </label>
            <input
              id="str-nightly-adr"
              type="number"
              min={1}
              step={50}
              value={nightlyAdrInput}
              onChange={(e) => setNightlyAdrInput(e.target.value)}
              placeholder="e.g. 2500"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-1.5 font-mono text-sm text-surface-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label htmlFor="str-peak-occ" className="block text-xs font-semibold text-surface-700 mb-1">
              Peak Occ. % ({CAPE_TOWN_SEASONAL_NIGHTS.peak}n)
            </label>
            <input
              id="str-peak-occ"
              type="number"
              min={0}
              max={100}
              step={1}
              value={peakOccInput}
              onChange={(e) => setPeakOccInput(e.target.value)}
              placeholder="0 – 100"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-1.5 font-mono text-sm text-surface-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label htmlFor="str-shoulder-occ" className="block text-xs font-semibold text-surface-700 mb-1">
              Shoulder Occ. % ({CAPE_TOWN_SEASONAL_NIGHTS.shoulder}n)
            </label>
            <input
              id="str-shoulder-occ"
              type="number"
              min={0}
              max={100}
              step={1}
              value={shoulderOccInput}
              onChange={(e) => setShoulderOccInput(e.target.value)}
              placeholder="0 – 100"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-1.5 font-mono text-sm text-surface-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label htmlFor="str-offpeak-occ" className="block text-xs font-semibold text-surface-700 mb-1">
              Off-Peak Occ. % ({CAPE_TOWN_SEASONAL_NIGHTS.offPeak}n)
            </label>
            <input
              id="str-offpeak-occ"
              type="number"
              min={0}
              max={100}
              step={1}
              value={offPeakOccInput}
              onChange={(e) => setOffPeakOccInput(e.target.value)}
              placeholder="0 – 100"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-1.5 font-mono text-sm text-surface-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label htmlFor="str-opex-pct" className="block text-xs font-semibold text-surface-700 mb-1">
              Opex Ratio % (Opt.)
            </label>
            <input
              id="str-opex-pct"
              type="number"
              min={0}
              max={95}
              step={1}
              value={operatingExpensePctInput}
              onChange={(e) => setOperatingExpensePctInput(e.target.value)}
              placeholder="0"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-1.5 font-mono text-sm text-surface-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>
        </div>

        {/* Yield Results or Fail-Closed Prompt */}
        {yieldEvaluation.status === 'COMPUTED' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg border border-surface-200 bg-surface-100/50 p-3">
                <span className="block text-surface-600">Gross Annual Revenue</span>
                <span className="mt-0.5 block font-mono font-bold text-surface-900 text-sm">
                  {formatZar(yieldEvaluation.grossAnnualRevenueZar, WHOLE_ZAR_OPTIONS)}
                </span>
              </div>
              <div className="rounded-lg border border-surface-200 bg-surface-100/50 p-3">
                <span className="block text-surface-600">Booked Nights / Yr</span>
                <span className="mt-0.5 block font-mono font-bold text-surface-900 text-sm">
                  {yieldEvaluation.bookedNights.total} nights ({yieldEvaluation.blendedOccupancyPct}%)
                </span>
              </div>
              <div className="rounded-lg border border-surface-200 bg-surface-100/50 p-3">
                <span className="block text-surface-600">Opex (Excl. Rates)</span>
                <span className="mt-0.5 block font-mono font-bold text-surface-900 text-sm">
                  {formatZar(yieldEvaluation.totalOperatingExpensesExRatesZar, WHOLE_ZAR_OPTIONS)}
                </span>
              </div>
              <div className="rounded-lg border border-surface-200 bg-surface-100/50 p-3">
                <span className="block text-surface-600">Commercial Rates Drag</span>
                <span className="mt-0.5 block font-mono font-bold text-state-warning text-sm">
                  -{formatZar(yieldEvaluation.annualNetIncomeImpactZar, WHOLE_ZAR_OPTIONS)}/yr
                </span>
              </div>
            </div>

            {/* Side-by-side Residential vs Commercial Net Yield */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                { label: 'Residential Rates Case', scenario: yieldEvaluation.residentialRatesCase },
                { label: 'Commercial Rates Case', scenario: yieldEvaluation.commercialRatesCase },
              ].map(({ label, scenario }) => {
                const isCommercial = scenario.ratingCategory === 'commercial';
                return (
                  <div
                    key={scenario.ratingCategory}
                    className={`rounded-lg border p-4 space-y-2 ${
                      isCommercial
                        ? 'border-state-warning-border bg-state-warning-bg'
                        : 'border-state-success-border bg-state-success-bg'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-surface-800">
                        {label}
                      </span>
                      <span className="font-mono text-sm font-extrabold text-surface-900">
                        {scenario.netYieldPct !== null
                          ? `${scenario.netYieldPct.toFixed(2)}% Net Yield`
                          : 'N/A'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs font-mono text-surface-800">
                      <div>
                        <span className="block text-[11px] font-sans text-surface-600">
                          Net Annual Income
                        </span>
                        <span className="font-bold">
                          {formatZar(scenario.netAnnualIncomeZar, WHOLE_ZAR_OPTIONS)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] font-sans text-surface-600">
                          Annual Municipal Rates
                        </span>
                        <span className="font-bold">
                          {formatZar(scenario.annualMunicipalRatesZar, WHOLE_ZAR_OPTIONS)}
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-surface-700">
                      Break-even occupancy (rates + opex):{' '}
                      <span className="font-mono font-bold">
                        {scenario.breakEvenOccupancyPct !== null
                          ? `${scenario.breakEvenOccupancyPct.toFixed(1)}%`
                          : 'N/A'}
                      </span>
                    </p>
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-surface-600">{yieldEvaluation.disclaimer}</p>
          </div>
        ) : (
          <div
            role="status"
            className="rounded-lg border border-surface-300 bg-surface-100/70 p-4 flex items-start gap-3 text-xs text-surface-700"
          >
            <Calculator className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold text-surface-900">
                Enter nightly ADR and seasonal occupancy percentages to compute net yield
              </p>
              <p>{yieldEvaluation.reason}</p>
              <p className="text-[11px] text-surface-600">{yieldEvaluation.disclaimer}</p>
            </div>
          </div>
        )}
      </section>

      {/* Statutory Safe-Harbor Disclaimer */}
      <div className="rounded-lg border border-surface-200 bg-surface-100/60 p-4 text-xs text-surface-600 flex items-start gap-2.5">
        <Info className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
        <p>{compliance.statutoryDisclaimer}</p>
      </div>
    </div>
  );
};
