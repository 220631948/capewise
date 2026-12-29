/**
 * ============================================================
 * FILE: src/components/hospitality/HospitalitySensitivityMatrix.tsx
 * PURPOSE:
 *   Interactive Room-Count & Municipal Rates Reclassification Sensitivity
 *   Matrix for /app/hospitality. Adjusts guest rooms (1-8), resident-operator
 *   status, ADR, Cape Town seasonal occupancy bands, operating expense ratio,
 *   and Item 137 parking zone with instant (non-debounced) recalculation.
 *
 * RESPONSIBILITIES:
 *   - Render instant-feedback controls for room count, resident-operator toggle,
 *     ADR, peak/shoulder/off-peak occupancy, OpEx %, and parking zone
 *   - Compute side-by-side FY2026/27 & FY2025 Residential vs Commercial rates
 *     deltas via computeHospitalityRatesDelta (delegating to municipalRatesService)
 *   - Highlight exact room-count thresholds where Section 42(i) Consent Use,
 *     Section 42(a) Rezoning, or Commercial Rates Reclassification activate
 *   - Compare STR net yield against fail-closed long-term rental baseline
 *
 * ARCHITECTURE ROLE:
 *   View 2 of src/pages/app/HospitalityStudioPage.tsx.
 *
 * KEY ELEMENTS:
 *   - HospitalitySensitivityMatrix
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - @/services/hospitality/HospitalityScreeningEngine
 *   - @/types/hospitality
 *
 * DATA FLOW:
 *   Input:  Focal parcel + current underwriting assumptions + onAssumptionsChange
 *   Output: Instant sensitivity grid & FY2026/27 vs FY2025 rates comparison cards
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for /app/hospitality sensitivity view.
 * ============================================================
 */

import React, { useMemo } from 'react';
import { AlertTriangle, Building2, Car, TrendingUp } from 'lucide-react';
import {
  buildRoomCountSensitivityMatrix,
  computeHospitalityRatesDelta,
  computeSeasonalStrYield,
  evaluateHospitalityCompliance,
} from '@/services/hospitality/HospitalityScreeningEngine';
import type {
  HospitalityParcelInput,
  ParkingZoneCode,
  SeasonalYieldAssumptions,
} from '@/types/hospitality';
import { cn } from '@/lib/utils';

interface HospitalitySensitivityMatrixProps {
  parcels: readonly HospitalityParcelInput[];
  focalParcelId: string | null;
  onSelectFocalParcel: (erfId: string) => void;
  assumptions: SeasonalYieldAssumptions;
  onAssumptionsChange: (next: SeasonalYieldAssumptions) => void;
}

function formatZar(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  const sign = value < 0 ? '-' : '';
  return `${sign}R ${Math.round(Math.abs(value)).toLocaleString('en-ZA')}`;
}

function formatPct(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  return `${value.toFixed(2)}%`;
}

export const HospitalitySensitivityMatrix: React.FC<HospitalitySensitivityMatrixProps> = ({
  parcels,
  focalParcelId,
  onSelectFocalParcel,
  assumptions,
  onAssumptionsChange,
}) => {
  const focalParcel = useMemo(
    () => parcels.find((p) => p.erfId === focalParcelId) ?? parcels[0] ?? null,
    [parcels, focalParcelId]
  );

  const ratesDelta = useMemo(() => {
    if (!focalParcel?.marketValueZar || focalParcel.marketValueZar <= 0) return null;
    return computeHospitalityRatesDelta(focalParcel.marketValueZar);
  }, [focalParcel]);

  const rows = useMemo(() => {
    if (!focalParcel) return [];
    return buildRoomCountSensitivityMatrix({
      parcel: focalParcel,
      assumptions,
      minRooms: 1,
      maxRooms: 8,
    });
  }, [focalParcel, assumptions]);

  const currentCompliance = useMemo(() => {
    if (!focalParcel) return null;
    return evaluateHospitalityCompliance({
      zoningCode: focalParcel.zoningCode,
      guestRooms: assumptions.guestRooms,
      residentOperator: assumptions.residentOperator,
    });
  }, [focalParcel, assumptions.guestRooms, assumptions.residentOperator]);

  const currentYield = useMemo(() => {
    if (!focalParcel || !currentCompliance) return null;
    return computeSeasonalStrYield({
      parcel: focalParcel,
      assumptions,
      commercialRatesTriggered: currentCompliance.commercialRatesTriggered,
      ratesDelta,
    });
  }, [focalParcel, currentCompliance, assumptions, ratesDelta]);

  if (!focalParcel) {
    return (
      <div className="rounded-xl border border-border-subtle bg-elevated p-8 text-center">
        <Building2 className="w-8 h-8 mx-auto text-surface-400 mb-3" aria-hidden="true" />
        <h2 className="text-base font-semibold text-fg-primary">
          Add at least one candidate erf to run room-count sensitivity
        </h2>
        <p className="mt-1 text-sm text-fg-secondary">
          Search and add erven in the Batch Parcel Screener to compare 1-to-8 room compliance
          thresholds, Item 137 parking, and FY2026/27 commercial rates deltas.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Parcel selector & instant-feedback underwriting controls */}
      <section
        aria-labelledby="sensitivity-controls-heading"
        className="rounded-xl border border-border-subtle bg-elevated p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              id="sensitivity-controls-heading"
              className="text-base font-semibold text-fg-primary"
            >
              Room-Count &amp; Municipal Rates Sensitivity Controls
            </h2>
            <p className="text-xs text-fg-secondary">
              Adjust room count, operator residency, ADR, and Cape Town seasonal occupancy bands for
              instant recalculation.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label
              htmlFor="focal-parcel-select"
              className="text-xs font-medium text-fg-secondary"
            >
              Focal Erf
            </label>
            <select
              id="focal-parcel-select"
              value={focalParcel.erfId}
              onChange={(e) => onSelectFocalParcel(e.target.value)}
              className="min-h-[44px] rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm text-fg-primary focus-ring"
            >
              {parcels.map((p) => (
                <option key={p.erfId} value={p.erfId}>
                  Erf {p.erfNumber} — {p.suburb} ({p.zoningCode || 'No zone'})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="sensitivity-rooms-slider"
              className="flex items-center justify-between text-xs font-medium text-fg-secondary"
            >
              <span>Guest Rooms (1–8)</span>
              <span className="font-mono font-bold text-primary-600 dark:text-primary-400">
                {assumptions.guestRooms} rooms
              </span>
            </label>
            <input
              id="sensitivity-rooms-slider"
              type="range"
              min={1}
              max={8}
              step={1}
              value={Math.min(8, Math.max(1, assumptions.guestRooms))}
              onChange={(e) =>
                onAssumptionsChange({
                  ...assumptions,
                  guestRooms: Number(e.target.value),
                })
              }
              className="w-full accent-primary-500 cursor-pointer focus-ring"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="sensitivity-adr-input"
              className="block text-xs font-medium text-fg-secondary"
            >
              Nightly ADR per Room (ZAR)
            </label>
            <input
              id="sensitivity-adr-input"
              type="number"
              min={0}
              step={100}
              value={assumptions.adrZar ?? ''}
              placeholder="e.g. 2400"
              onChange={(e) => {
                const val = e.target.value === '' ? null : Number(e.target.value);
                onAssumptionsChange({
                  ...assumptions,
                  adrZar: val !== null && Number.isFinite(val) ? val : null,
                });
              }}
              className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-ring"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="sensitivity-parking-zone"
              className="block text-xs font-medium text-fg-secondary"
            >
              Item 137 Parking Zone
            </label>
            <select
              id="sensitivity-parking-zone"
              value={assumptions.parkingZone}
              onChange={(e) =>
                onAssumptionsChange({
                  ...assumptions,
                  parkingZone: e.target.value as ParkingZoneCode,
                })
              }
              className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm text-fg-primary focus-ring"
            >
              <option value="Standard">Standard Area</option>
              <option value="PT1">PT1 Public Transport Area</option>
              <option value="PT2">PT2 Public Transport Area (0 min bays)</option>
            </select>
          </div>

          <div className="flex items-end">
            <label className="min-h-[44px] w-full flex items-center gap-2.5 rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 cursor-pointer">
              <input
                type="checkbox"
                checked={assumptions.residentOperator}
                onChange={(e) =>
                  onAssumptionsChange({
                    ...assumptions,
                    residentOperator: e.target.checked,
                  })
                }
                className="h-4 w-4 rounded accent-primary-500 focus-ring"
              />
              <span className="text-xs font-medium text-fg-primary">
                Owner / Resident Operator on Erf
              </span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1">
            <label
              htmlFor="occ-peak-input"
              className="block text-xs font-medium text-fg-secondary"
            >
              Peak Occupancy % (Dec–Mar)
            </label>
            <input
              id="occ-peak-input"
              type="number"
              min={0}
              max={100}
              value={assumptions.peakOccupancyPct ?? ''}
              placeholder="e.g. 82"
              onChange={(e) =>
                onAssumptionsChange({
                  ...assumptions,
                  peakOccupancyPct: e.target.value === '' ? null : Number(e.target.value),
                })
              }
              className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-ring"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="occ-shoulder-input"
              className="block text-xs font-medium text-fg-secondary"
            >
              Shoulder Occupancy % (Apr/May/Oct/Nov)
            </label>
            <input
              id="occ-shoulder-input"
              type="number"
              min={0}
              max={100}
              value={assumptions.shoulderOccupancyPct ?? ''}
              placeholder="e.g. 60"
              onChange={(e) =>
                onAssumptionsChange({
                  ...assumptions,
                  shoulderOccupancyPct: e.target.value === '' ? null : Number(e.target.value),
                })
              }
              className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-ring"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="occ-offpeak-input"
              className="block text-xs font-medium text-fg-secondary"
            >
              Off-Peak Occupancy % (Jun–Sep)
            </label>
            <input
              id="occ-offpeak-input"
              type="number"
              min={0}
              max={100}
              value={assumptions.offPeakOccupancyPct ?? ''}
              placeholder="e.g. 38"
              onChange={(e) =>
                onAssumptionsChange({
                  ...assumptions,
                  offPeakOccupancyPct: e.target.value === '' ? null : Number(e.target.value),
                })
              }
              className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-ring"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="opex-pct-input"
              className="block text-xs font-medium text-fg-secondary"
            >
              Operating Expenses % of Gross
            </label>
            <input
              id="opex-pct-input"
              type="number"
              min={0}
              max={100}
              value={assumptions.operatingExpensePct}
              onChange={(e) =>
                onAssumptionsChange({
                  ...assumptions,
                  operatingExpensePct: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                })
              }
              className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-ring"
            />
          </div>
        </div>
      </section>

      {/* Side-by-side FY2026/27 & FY2025 Rates Delta + LTR Baseline */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <article className="rounded-xl border border-border-subtle bg-elevated p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase text-fg-secondary">
            <AlertTriangle className="w-4 h-4 text-state-warning" aria-hidden="true" />
            <h3>FY2026/27 Commercial Reclassification</h3>
          </div>
          {ratesDelta ? (
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-fg-secondary">Residential (0.007010)</dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {formatZar(ratesDelta.fy2026_27.residentialAnnualZar)}/yr
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-fg-secondary">Commercial (0.016910)</dt>
                <dd className="font-mono font-semibold text-state-error">
                  {formatZar(ratesDelta.fy2026_27.commercialAnnualZar)}/yr
                </dd>
              </div>
              <div className="flex justify-between border-t border-border-subtle pt-1.5">
                <dt className="font-medium text-fg-primary">Annual Impact</dt>
                <dd className="font-mono font-bold text-state-warning">
                  +{formatZar(ratesDelta.fy2026_27.annualDeltaZar)} (
                  {ratesDelta.fy2026_27.multiplier ?? 'N/A'}x)
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-fg-secondary">
              Supply municipal valuation (ZAR) on the parcel to compute FY2026/27 rates delta.
            </p>
          )}
        </article>

        <article className="rounded-xl border border-border-subtle bg-elevated p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase text-fg-secondary">
            <Car className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <h3>FY2025 Baseline Comparison</h3>
          </div>
          {ratesDelta ? (
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-fg-secondary">FY2025 Residential</dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {formatZar(ratesDelta.fy2025.residentialAnnualZar)}/yr
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-fg-secondary">FY2025 Commercial</dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {formatZar(ratesDelta.fy2025.commercialAnnualZar)}/yr
                </dd>
              </div>
              <div className="flex justify-between border-t border-border-subtle pt-1.5">
                <dt className="font-medium text-fg-primary">FY2025 Delta</dt>
                <dd className="font-mono font-bold text-primary-600 dark:text-primary-400">
                  +{formatZar(ratesDelta.fy2025.annualDeltaZar)}/yr
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-fg-secondary">
              FY2025 comparison requires municipal valuation.
            </p>
          )}
        </article>

        <article className="rounded-xl border border-border-subtle bg-elevated p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase text-fg-secondary">
            <TrendingUp className="w-4 h-4 text-state-success" aria-hidden="true" />
            <h3>Long-Term Rental Baseline</h3>
          </div>
          {currentYield ? (
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-fg-secondary">Method</dt>
                <dd className="font-medium text-fg-primary">
                  {currentYield.longTermRentalBaseline.estimationMethod}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-fg-secondary">Estimated Monthly LTR</dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {formatZar(currentYield.longTermRentalBaseline.estimatedMonthlyRentZar)}
                </dd>
              </div>
              <div className="flex justify-between border-t border-border-subtle pt-1.5">
                <dt className="font-medium text-fg-primary">LTR Net Yield</dt>
                <dd className="font-mono font-bold text-state-success">
                  {formatPct(currentYield.longTermRentalBaseline.netYieldPct)}
                </dd>
              </div>
            </dl>
          ) : null}
        </article>
      </div>

      {/* 1-to-8 Room Sensitivity Table */}
      <section
        aria-labelledby="sensitivity-table-heading"
        className="rounded-xl border border-border-subtle bg-elevated overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2">
          <h2
            id="sensitivity-table-heading"
            className="text-sm font-semibold text-fg-primary"
          >
            1-to-8 Guest Room Threshold Matrix — Erf {focalParcel.erfNumber} (
            {focalParcel.zoningCode || 'Zoning unavailable'})
          </h2>
          <span className="text-xs text-fg-secondary">
            Highlighted rows mark Section 42(i) Consent, Rezoning, or Commercial Rates activation
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <caption className="sr-only">
              Room-count sensitivity matrix from 1 to 8 guest rooms showing statutory compliance
              triggers, Item 137 parking bays, municipal rates, and net yield.
            </caption>
            <thead className="bg-muted text-xs uppercase tracking-wide text-fg-secondary">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">Rooms</th>
                <th scope="col" className="px-4 py-3 font-semibold">DMS Status</th>
                <th scope="col" className="px-4 py-3 font-semibold">Statutory Trigger</th>
                <th scope="col" className="px-4 py-3 font-semibold">Item 137 Bays</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Annual Rates</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Annual NOI</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Net Yield</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-200 dark:divide-surface-700">
              {rows.map((row) => {
                const isTrigger =
                  row.isConsentThreshold ||
                  row.isRezoningThreshold ||
                  row.isCommercialRatesThreshold;
                const isSelected = row.guestRooms === assumptions.guestRooms;
                return (
                  <tr
                    key={row.guestRooms}
                    className={cn(
                      'transition-colors',
                      isTrigger
                        ? 'bg-state-warning/10'
                        : isSelected
                          ? 'bg-primary-500/10'
                          : 'bg-elevated'
                    )}
                  >
                    <td className="px-4 py-3 font-mono font-semibold text-fg-primary">
                      {row.guestRooms} {row.guestRooms === 1 ? 'room' : 'rooms'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold',
                          row.complianceStatus === 'PRIMARY_RIGHT' &&
                            'bg-state-success/15 text-state-success',
                          row.complianceStatus === 'ADDITIONAL_USE' &&
                            'bg-primary-500/15 text-primary-700 dark:text-primary-300',
                          row.complianceStatus === 'CONSENT_REQUIRED' &&
                            'bg-state-warning/20 text-state-warning',
                          row.complianceStatus === 'REZONING_REQUIRED' &&
                            'bg-state-error/15 text-state-error',
                          row.complianceStatus === 'ZONING_UNAVAILABLE' &&
                            'bg-surface-200 bg-muted text-fg-secondary'
                        )}
                      >
                        {row.complianceStatus.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-fg-secondary">
                      {row.isRezoningThreshold
                        ? 'Section 42(a) Rezoning threshold activated'
                        : row.isConsentThreshold
                          ? 'Section 42(i) Consent Use threshold activated'
                          : row.isCommercialRatesThreshold
                            ? 'Commercial rates reclassification activated'
                            : row.applicationType ?? 'Within base / additional use rights'}
                    </td>
                    <td className="px-4 py-3 font-mono text-fg-primary">
                      {row.parkingBaysRequired} bays
                    </td>
                    <td className="px-4 py-3 font-mono text-right text-fg-primary">
                      {formatZar(row.effectiveAnnualRatesZar)}
                      {row.commercialRatesTriggered && (
                        <span className="ml-1.5 text-[10px] font-semibold uppercase text-state-warning">
                          Comm
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-right text-fg-primary">
                      {formatZar(row.netOperatingIncomeZar)}
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-right text-primary-600 dark:text-primary-400">
                      {formatPct(row.netYieldPct)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
