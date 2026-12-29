/**
 * ============================================================
 * FILE: src/components/heritage/HeritageUdzPanel.tsx
 * PURPOSE:
 *   Adaptive reuse Urban Development Zone (UDZ) refurbishment tax preview
 *   panel mounted inside `/app/heritage`. Evaluates live spatial UDZ
 *   eligibility via `UdzTaxService.checkEligibility`, computes an indicative
 *   SARS Section 13quat 5-year 20%/year refurbishment depreciation schedule via
 *   `UdzTaxService.calculateAmortization`, and provides one-click links to
 *   `UdzTaxSimulatorStudio` and map layer activation (`cct-udz-boundary`).
 *
 * RESPONSIBILITIES:
 *   - Display UDZ spatial eligibility status (zone name or distance to nearest UDZ).
 *   - Compute and display 5-year 20%/year SARS Section 13quat refurbishment schedule
 *     with editable indicative CapEx budget.
 *   - Navigate directly to `/app/parcel/:id?tab=tax_udz`, `/app/planning?tab=tax_udz`,
 *     and `/app/map` with `cct-udz-boundary` activated while preserving parcel context.
 *
 * ARCHITECTURE ROLE:
 *   Adaptive reuse financial incentive panel inside src/pages/app/HeritagePage.tsx.
 * ============================================================
 */

import React, { useId } from 'react';
import { Percent, ArrowUpRight, Map as MapIcon, CheckCircle2, Info } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { UdzAmortizationResult, UdzEligibilityResult } from '@/types/tax';

export interface HeritageUdzPanelProps {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  eligibility: UdzEligibilityResult | null;
  amortization: UdzAmortizationResult | null;
  capexZar: number;
  onChangeCapexZar: (nextCapex: number) => void;
  onOpenParcelUdzStudio: () => void;
  onOpenPlanningUdzStudio: () => void;
  onActivateUdzMapLayer: () => void;
}

function formatZar(amount: number): string {
  return `R ${Math.round(amount).toLocaleString('en-ZA')}`;
}

export const HeritageUdzPanel: React.FC<HeritageUdzPanelProps> = ({
  erfNumber,
  suburb,
  eligibility,
  amortization,
  capexZar,
  onChangeCapexZar,
  onOpenParcelUdzStudio,
  onOpenPlanningUdzStudio,
  onActivateUdzMapLayer,
}) => {
  const capexInputId = useId();

  return (
    <section
      aria-label="Adaptive Reuse UDZ Refurbishment Tax Incentive"
      className="p-5 rounded-2xl border border-border-default bg-elevated space-y-4"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-border-default pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Percent className="w-5 h-5 text-primary-600" aria-hidden="true" />
            <h3 className="text-base font-bold text-fg-primary">
              Adaptive Reuse UDZ Tax Incentive (SARS Section 13quat)
            </h3>
          </div>
          <p className="text-xs text-fg-secondary">
            Spatial eligibility and indicative 5-year refurbishment depreciation (20%/year) for Erf {erfNumber} ({suburb}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={onActivateUdzMapLayer}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>View UDZ Layer on Map</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={onOpenPlanningUdzStudio}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <span>Planning UDZ Studio</span>
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            onClick={onOpenParcelUdzStudio}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <span>Open UDZ Tax Simulator</span>
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {!eligibility ? (
        <div className="p-3 rounded-xl border border-border-default bg-muted/40 text-xs text-fg-secondary flex items-center gap-2">
          <Info className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
          <span>Valid EPSG:4326 parcel coordinates are required to evaluate CoCT Urban Development Zone eligibility.</span>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Eligibility Status Banner */}
          <div
            className={`p-4 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-3 ${
              eligibility.isEligible
                ? 'border-state-success/30 bg-state-success/10 text-state-success'
                : 'border-border-default bg-muted/50 text-fg-secondary'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {eligibility.isEligible ? (
                <CheckCircle2 className="w-5 h-5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <Info className="w-5 h-5 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="space-y-0.5 text-xs">
                <p className="font-bold text-sm">
                  {eligibility.isEligible
                    ? `UDZ Eligible — ${eligibility.zoneName}`
                    : `Outside Indicative CoCT UDZ Boundary (${eligibility.distanceMeters.toLocaleString()} m from ${eligibility.nearestZoneName})`}
                </p>
                <p className="opacity-90">{eligibility.qualifyingPeriod}</p>
                {eligibility.provenanceNote && (
                  <p className="text-[11px] opacity-80">{eligibility.provenanceNote}</p>
                )}
              </div>
            </div>

            <div className="md:w-56 shrink-0 space-y-1">
              <label htmlFor={capexInputId} className="text-[11px] font-semibold text-fg-secondary block">
                Indicative Refurbishment CapEx (ZAR)
              </label>
              <input
                id={capexInputId}
                type="number"
                min={0}
                step={250000}
                value={capexZar}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  onChangeCapexZar(Number.isFinite(v) && v >= 0 ? v : 0);
                }}
                placeholder="e.g. 5000000"
                className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring"
              />
            </div>
          </div>

          {/* 5-Year 20%/yr Refurbishment Schedule */}
          {amortization && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl border border-border-default bg-muted/30">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-surface-500 block">
                    Refurbishment Allowance
                  </span>
                  <span className="text-lg font-bold font-mono text-fg-primary">
                    20% / yr × 5 yrs
                  </span>
                  <span className="text-[11px] text-surface-500 block">
                    Total Write-Off: {formatZar(amortization.totalWriteOffZar)}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl border border-border-default bg-muted/30">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-surface-500 block">
                    Indicative Tax Savings (27% CIT)
                  </span>
                  <span className="text-lg font-bold font-mono text-fg-primary">
                    {formatZar(amortization.totalTaxSavingsZar)}
                  </span>
                  <span className="text-[11px] text-surface-500 block">
                    Advisory SARS Section 13quat(3)(b)
                  </span>
                </div>
                <div className="p-3.5 rounded-xl border border-border-default bg-muted/30">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-surface-500 block">
                    NPV of Tax Shield (10% WACC)
                  </span>
                  <span className="text-lg font-bold font-mono text-fg-primary">
                    {formatZar(amortization.npvTaxSavingsZar)}
                  </span>
                  <span className="text-[11px] text-surface-500 block">
                    {eligibility.isEligible ? 'Qualifying UDZ parcel' : 'Illustrative (outside UDZ)'}
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-border-default">
                <table
                  aria-label="SARS Section 13quat 5-year refurbishment depreciation schedule"
                  className="w-full text-xs text-left"
                >
                  <thead className="bg-muted/60 text-fg-secondary border-b border-border-default">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold">Year</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Allowance Rate</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Annual Write-Off</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Tax Savings (27%)</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Cumulative Savings</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default font-mono text-fg-primary">
                    {amortization.annualSchedule.map((row) => (
                      <tr key={row.year} className="bg-elevated">
                        <td className="px-3 py-2">Year {row.year}</td>
                        <td className="px-3 py-2">{row.ratePercent}%</td>
                        <td className="px-3 py-2">{formatZar(row.writeOffZar)}</td>
                        <td className="px-3 py-2">{formatZar(row.taxSavingsZar)}</td>
                        <td className="px-3 py-2">{formatZar(row.cumulativeTaxSavingsZar)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
