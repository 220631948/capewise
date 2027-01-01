/**
 * ============================================================
 * FILE: src/components/planning/permitwise/PartialTakingSimulator.tsx
 * PURPOSE:
 *   Interactive parcel-level partial-taking, servitude corridor, bulk delta,
 *   and Expropriation Act 13 of 2024 compensation simulator mounted lazily
 *   inside `ParcelPlanningTab`.
 *
 * RESPONSIBILITIES:
 *   - Allow users to simulate a road-widening frontage strip or utility
 *     servitude corridor on any selected Cape Town parcel.
 *   - Display before-and-after parcel area, DMS 2015 GFA, coverage,
 *     buildable footprint, setback shifts, and uneconomic remnant warnings.
 *   - Display before-and-after market valuation, severed land value,
 *     injurious affection from bulk loss, and servitude encumbrance discounts.
 *   - Provide structured Expropriation Act 13 of 2024 Section 12(3)
 *     nil-compensation screening inputs, risk band, statutory citations,
 *     and Sections 7 to 11 procedural milestones.
 *   - Surface explicit provenance badges (`USER_SUPPLIED_UNVERIFIED` and
 *     `UNKNOWN_COVERAGE`) and a formal advisory disclaimer.
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded sub-view inside `src/components/planning/ParcelPlanningTab.tsx`
 *   via `React.lazy` + `Suspense` so Turf geometry and compensation logic do
 *   not bloat the initial landing or planning tab chunks.
 *
 * KEY ELEMENTS:
 *   - PartialTakingSimulator (exported React.FC)
 *   - Road-widening frontage strip vs. servitude corridor controls
 *   - Before-and-after DMS bulk, setback, and uneconomic remnant comparison
 *   - Compensation & encumbrance value delta breakdown
 *   - Expropriation Act 13 of 2024 Section 12(3) screener & Sections 7-11 milestones
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/components/ui/Checkbox
 *   - @/services/permitwise/PartialTakingService
 *   - @/services/permitwise/CompensationCalculatorService
 *   - ./parcelSimulatorKey
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input:  parcel: ErfRecord
 *   Output: Deterministic local simulation results rendered with semantic tokens
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created as lazy-loaded partial-taking and compensation simulator.
 *
 * AI AGENT NOTES:
 *   - Strictly adhere to semantic CSS tokens from `src/index.css` (no raw hex,
 *     no `surface-950`, no `slate-*`/`zinc-*`/`indigo-*`/`white`/`black`).
 *   - Keep sliders instant-feedback (no debounce).
 *   - Maintain clear advisory disclaimer and fail-closed provenance badges.
 * ============================================================
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import type { MultiPolygon, Polygon } from 'geojson';
import {
  AlertTriangle,
  Building2,
  Info,
  Landmark,
  RefreshCw,
  Scale,
  Scissors,
  ShieldAlert,
} from 'lucide-react';
import { Checkbox } from '@/components/ui/Checkbox';
import type { ErfRecord } from '@/types/spatial';
import {
  buildApproximateParcelPolygon,
  simulatePartialTaking,
  type FrontageEdge,
  type PartialTakingSimulationResult,
  type ServitudeAlignment,
} from '@/services/permitwise/PartialTakingService';
import {
  calculatePartialTakingCompensation,
  type NilCompensationScreeningInputs,
  type ServitudeType,
} from '@/services/permitwise/CompensationCalculatorService';
import { getParcelSimulatorIdentityKey } from './parcelSimulatorKey';

export interface PartialTakingSimulatorProps {
  parcel: ErfRecord;
}

type SimulatorMode = 'frontage_strip' | 'servitude_corridor';

const DEFAULT_CAPE_TOWN_CENTER: readonly [number, number] = [18.4241, -33.9249];

function formatZar(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return '—';
  return `R ${Math.round(amount).toLocaleString('en-ZA')}`;
}

function formatSqm(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${Math.round(value).toLocaleString('en-ZA')} m²`;
}

function extractParcelAreaSqm(parcel: ErfRecord): number {
  const props = parcel.properties as Record<string, unknown> | undefined;
  const raw =
    parcel.areaSqm ??
    (typeof props?.['SHAPE.STArea()'] === 'number' ? props['SHAPE.STArea()'] : undefined) ??
    (typeof props?.extentM2 === 'number' ? props.extentM2 : undefined) ??
    (typeof props?.areaSqm === 'number' ? props.areaSqm : undefined);
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 650;
}

function extractBaselineValuationZar(parcel: ErfRecord): number {
  const props = parcel.properties as Record<string, unknown> | undefined;
  const parcelAny = parcel as unknown as Record<string, unknown>;
  const candidates = [
    parcelAny.municipalValuationZar,
    parcelAny.valuationZar,
    parcelAny.marketValueZar,
    props?.municipalValuationZar,
    props?.valuationZar,
    props?.GV_VALUE,
    props?.VALUATION,
  ];
  for (const val of candidates) {
    const num = typeof val === 'number' ? val : typeof val === 'string' ? Number(val) : NaN;
    if (Number.isFinite(num) && num > 0) return Math.round(num);
  }
  return 2_500_000;
}

function extractParcelPolygon(parcel: ErfRecord): {
  geometry: Polygon | MultiPolygon;
  isApproximateGeometry: boolean;
} {
  const parcelAny = parcel as unknown as {
    geometry?: { type?: string; coordinates?: unknown };
    centroidLng?: number;
    centroidLat?: number;
    lngLat?: [number, number];
  };

  if (
    parcelAny.geometry &&
    (parcelAny.geometry.type === 'Polygon' || parcelAny.geometry.type === 'MultiPolygon')
  ) {
    return {
      geometry: parcelAny.geometry as Polygon | MultiPolygon,
      isApproximateGeometry: false,
    };
  }

  const lng =
    parcel.center?.lng ??
    parcelAny.centroidLng ??
    (Array.isArray(parcelAny.lngLat) ? parcelAny.lngLat[0] : undefined) ??
    DEFAULT_CAPE_TOWN_CENTER[0];
  const lat =
    parcel.center?.lat ??
    parcelAny.centroidLat ??
    (Array.isArray(parcelAny.lngLat) ? parcelAny.lngLat[1] : undefined) ??
    DEFAULT_CAPE_TOWN_CENTER[1];

  const validLng = Number.isFinite(lng) && Math.abs(lng) > 1e-4 ? lng : DEFAULT_CAPE_TOWN_CENTER[0];
  const validLat = Number.isFinite(lat) && Math.abs(lat) > 1e-4 ? lat : DEFAULT_CAPE_TOWN_CENTER[1];

  return {
    geometry: buildApproximateParcelPolygon([validLng, validLat], extractParcelAreaSqm(parcel)),
    isApproximateGeometry: true,
  };
}

export const PartialTakingSimulator: React.FC<PartialTakingSimulatorProps> = ({ parcel }) => {
  const idPrefix = useId();
  const parcelKey = getParcelSimulatorIdentityKey(parcel);
  const rawZoning = String(parcel.zoning || parcel.zoningCategory || 'SR1').toUpperCase();
  const initialValuation = useMemo(() => extractBaselineValuationZar(parcel), [parcel]);

  const [mode, setMode] = useState<SimulatorMode>('frontage_strip');
  const [stripWidthMeters, setStripWidthMeters] = useState<number>(6);
  const [frontageEdge, setFrontageEdge] = useState<FrontageEdge>('south');
  const [corridorWidthMeters, setCorridorWidthMeters] = useState<number>(4);
  const [servitudeAlignment, setServitudeAlignment] = useState<ServitudeAlignment>('east_west');
  const [servitudeType, setServitudeType] = useState<ServitudeType>('stormwater');
  const [baselineValueZar, setBaselineValueZar] = useState<number>(initialValuation);

  const [screeningInputs, setScreeningInputs] = useState<NilCompensationScreeningInputs>({
    heldSolelyForSpeculation: false,
    organOfStateUnusedLand: false,
    ownerAbandonedLand: false,
    stateSubsidyExceedsMarketValue: false,
    posesHealthSafetyRisk: false,
  });

  useEffect(() => {
    setBaselineValueZar(initialValuation);
  }, [parcelKey, initialValuation]);

  const { geometry: parcelGeometry, isApproximateGeometry } = useMemo(
    () => extractParcelPolygon(parcel),
    [parcel],
  );

  const simulationOutcome = useMemo<{
    simulation: PartialTakingSimulationResult | null;
    error: string | null;
  }>(() => {
    try {
      const simulation = simulatePartialTaking({
        parcelGeometry,
        zoningCode: rawZoning,
        taking:
          mode === 'frontage_strip'
            ? {
                mode: 'frontage_strip',
                edge: frontageEdge,
                widthMeters: Math.max(0.5, stripWidthMeters),
              }
            : {
                mode: 'servitude_corridor',
                widthMeters: Math.max(0.5, corridorWidthMeters),
                alignment: servitudeAlignment,
              },
        evidenceStatus: 'USER_SUPPLIED_UNVERIFIED',
        authoritativeLayerCoverage: 'UNKNOWN_COVERAGE',
      });
      return { simulation, error: null };
    } catch (err) {
      return {
        simulation: null,
        error: err instanceof Error ? err.message : 'Unable to simulate parcel taking geometry.',
      };
    }
  }, [
    parcelGeometry,
    rawZoning,
    mode,
    frontageEdge,
    stripWidthMeters,
    corridorWidthMeters,
    servitudeAlignment,
  ]);

  const compensation = useMemo(() => {
    if (!simulationOutcome.simulation) return null;
    return calculatePartialTakingCompensation({
      simulation: simulationOutcome.simulation,
      valuation: {
        municipality: 'City of Cape Town',
        landValueZar: baselineValueZar > 0 ? baselineValueZar : undefined,
        servitudeType,
      },
      nilCompensationScreening: screeningInputs,
    });
  }, [simulationOutcome.simulation, baselineValueZar, servitudeType, screeningInputs]);

  const handleReset = () => {
    setMode('frontage_strip');
    setStripWidthMeters(6);
    setFrontageEdge('south');
    setCorridorWidthMeters(4);
    setServitudeAlignment('east_west');
    setServitudeType('stormwater');
    setBaselineValueZar(initialValuation);
    setScreeningInputs({
      heldSolelyForSpeculation: false,
      organOfStateUnusedLand: false,
      ownerAbandonedLand: false,
      stateSubsidyExceedsMarketValue: false,
      posesHealthSafetyRisk: false,
    });
  };

  const sim = simulationOutcome.simulation;
  const activeWidth = mode === 'frontage_strip' ? stripWidthMeters : corridorWidthMeters;
  const setActiveWidth = mode === 'frontage_strip' ? setStripWidthMeters : setCorridorWidthMeters;

  const riskBadgeClass =
    compensation?.nilCompensationScreening.riskBand === 'HIGH_STATUTORY_SCRUTINY'
      ? 'bg-state-error/15 text-state-error border-state-error/30'
      : compensation?.nilCompensationScreening.riskBand === 'ELEVATED'
        ? 'bg-state-warning/15 text-state-warning border-state-warning/30'
        : 'bg-state-success/15 text-state-success border-state-success/30';

  return (
    <section
      aria-label="Partial taking and compensation simulator"
      className="space-y-4 rounded-xl border border-border-default bg-elevated p-4"
    >
      {/* Header & Provenance Badges */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
            <Scissors className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Partial Taking &amp; Compensation Simulator</span>
          </div>
          <h3 className="mt-1 text-sm font-bold text-fg-primary">
            ERF {parcel.erfNumber || parcel.id} • {rawZoning}
          </h3>
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3 py-2 text-xs font-semibold text-fg-primary transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reset</span>
        </button>
      </div>

      {/* Fail-Closed Provenance Strip */}
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/30 bg-state-warning/10 px-2 py-0.5 font-semibold text-state-warning">
          USER_SUPPLIED_UNVERIFIED
        </span>
        <span className="inline-flex items-center gap-1 rounded-md border border-border-default bg-muted px-2 py-0.5 font-semibold text-fg-secondary">
          Municipal GIS Layer: UNKNOWN_COVERAGE
        </span>
        {isApproximateGeometry && (
          <span className="inline-flex items-center gap-1 rounded-md border border-primary-500/30 bg-primary-500/10 px-2 py-0.5 font-medium text-primary-600 dark:text-primary-400">
            Approximate rectangular erf envelope
          </span>
        )}
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Simulation mode">
        <button
          type="button"
          onClick={() => setMode('frontage_strip')}
          aria-pressed={mode === 'frontage_strip'}
          className={`min-h-[44px] rounded-lg border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] cursor-pointer ${
            mode === 'frontage_strip'
              ? 'border-primary-500 bg-primary-500 text-surface-50'
              : 'border-border-control bg-canvas text-fg-primary hover:bg-muted'
          }`}
        >
          Road-Widening Strip
        </button>
        <button
          type="button"
          onClick={() => setMode('servitude_corridor')}
          aria-pressed={mode === 'servitude_corridor'}
          className={`min-h-[44px] rounded-lg border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] cursor-pointer ${
            mode === 'servitude_corridor'
              ? 'border-primary-500 bg-primary-500 text-surface-50'
              : 'border-border-control bg-canvas text-fg-primary hover:bg-muted'
          }`}
        >
          Servitude Corridor
        </button>
      </div>

      {/* Geometric & Valuation Parameters */}
      <div className="space-y-3 rounded-lg border border-border-default bg-canvas p-3">
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor={`${idPrefix}-width`}
              className="text-xs font-semibold text-fg-primary"
            >
              {mode === 'frontage_strip' ? 'Road-Widening Strip Width (m)' : 'Servitude Corridor Width (m)'}
            </label>
            <span className="font-mono text-xs font-bold text-primary-600 dark:text-primary-400">
              {activeWidth.toFixed(1)} m
            </span>
          </div>
          <input
            id={`${idPrefix}-width`}
            type="range"
            min={1}
            max={25}
            step={0.5}
            value={activeWidth}
            onChange={(e) => setActiveWidth(Number(e.target.value))}
            className="w-full accent-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          />
          <div className="mt-1 flex justify-between text-[10px] text-fg-secondary">
            <span>1 m</span>
            <span>6 m (typical widening)</span>
            <span>25 m</span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {mode === 'frontage_strip' ? (
            <div>
              <label
                htmlFor={`${idPrefix}-edge`}
                className="mb-1 block text-xs font-semibold text-fg-primary"
              >
                Affected Frontage Edge
              </label>
              <select
                id={`${idPrefix}-edge`}
                value={frontageEdge}
                onChange={(e) => setFrontageEdge(e.target.value as FrontageEdge)}
                className="min-h-[44px] w-full rounded-lg border border-border-control bg-elevated px-2.5 text-xs text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <option value="south">South boundary</option>
                <option value="north">North boundary</option>
                <option value="east">East boundary</option>
                <option value="west">West boundary</option>
              </select>
            </div>
          ) : (
            <>
              <div>
                <label
                  htmlFor={`${idPrefix}-alignment`}
                  className="mb-1 block text-xs font-semibold text-fg-primary"
                >
                  Corridor Alignment
                </label>
                <select
                  id={`${idPrefix}-alignment`}
                  value={servitudeAlignment}
                  onChange={(e) => setServitudeAlignment(e.target.value as ServitudeAlignment)}
                  className="min-h-[44px] w-full rounded-lg border border-border-control bg-elevated px-2.5 text-xs text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <option value="east_west">East–West mid-parcel</option>
                  <option value="north_south">North–South mid-parcel</option>
                  <option value="boundary_south">Along South boundary</option>
                  <option value="boundary_north">Along North boundary</option>
                  <option value="boundary_east">Along East boundary</option>
                  <option value="boundary_west">Along West boundary</option>
                  <option value="diagonal">Diagonal traverse</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-servitude-type`}
                  className="mb-1 block text-xs font-semibold text-fg-primary"
                >
                  Servitude Type
                </label>
                <select
                  id={`${idPrefix}-servitude-type`}
                  value={servitudeType}
                  onChange={(e) => setServitudeType(e.target.value as ServitudeType)}
                  className="min-h-[44px] w-full rounded-lg border border-border-control bg-elevated px-2.5 text-xs text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <option value="stormwater">Stormwater (65% discount)</option>
                  <option value="electrical">Electrical (60% discount)</option>
                  <option value="sewer">Sewer (55% discount)</option>
                  <option value="right_of_way">Right of Way (50% discount)</option>
                  <option value="other">Other utility (50% discount)</option>
                </select>
              </div>
            </>
          )}

          <div>
            <label
              htmlFor={`${idPrefix}-baseline-value`}
              className="mb-1 block text-xs font-semibold text-fg-primary"
            >
              Baseline Market / Roll Value (ZAR)
            </label>
            <input
              id={`${idPrefix}-baseline-value`}
              type="number"
              min={0}
              step={50000}
              value={baselineValueZar}
              onChange={(e) => setBaselineValueZar(Math.max(0, Number(e.target.value) || 0))}
              className="min-h-[44px] w-full rounded-lg border border-border-control bg-elevated px-2.5 font-mono text-xs text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>
        </div>
      </div>

      {/* Simulation Error State */}
      {simulationOutcome.error && (
        <div
          role="alert"
          className="rounded-lg border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error"
        >
          {simulationOutcome.error}
        </div>
      )}

      {/* Results: Area, DMS Bulk & Setback Deltas */}
      {sim && compensation && (
        <div className="space-y-4">
          {sim.isUneconomicRemnant && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-state-error/40 bg-state-error/10 p-3 text-xs text-state-error"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-bold">Uneconomic Remnant Flagged</p>
                <ul className="list-disc pl-4 space-y-0.5 text-fg-primary">
                  {sim.uneconomicRemnantReasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Before-and-After Bulk Grid */}
          <div className="rounded-lg border border-border-default bg-canvas p-3 space-y-2.5">
            <h4 className="flex items-center gap-1.5 text-xs font-bold text-fg-primary">
              <Building2 className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <span>Before vs. After DMS 2015 Bulk &amp; Setbacks</span>
            </h4>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-md border border-border-default bg-elevated p-2">
                <p className="text-[10px] font-semibold uppercase text-fg-secondary">Severed / Encumbered</p>
                <p className="mt-0.5 font-mono text-sm font-bold text-state-error">
                  -{formatSqm(sim.severedAreaSqm)}
                </p>
                <p className="text-[11px] text-fg-secondary">
                  {sim.areaLossPct.toFixed(1)}% of {formatSqm(sim.originalAreaSqm)}
                </p>
              </div>

              <div className="rounded-md border border-border-default bg-elevated p-2">
                <p className="text-[10px] font-semibold uppercase text-fg-secondary">Residual Parcel Area</p>
                <p className="mt-0.5 font-mono text-sm font-bold text-fg-primary">
                  {formatSqm(sim.residualAreaSqm)}
                </p>
                <p className="text-[11px] text-fg-secondary">
                  Coverage: {formatSqm(sim.residualBulk?.maxCoverageFootprintM2 ?? 0)}
                </p>
              </div>

              <div className="rounded-md border border-border-default bg-elevated p-2">
                <p className="text-[10px] font-semibold uppercase text-fg-secondary">Permissible GFA Delta</p>
                <p className="mt-0.5 font-mono text-sm font-bold text-state-warning">
                  -{formatSqm(sim.gfaLossSqm)}
                </p>
                <p className="text-[11px] text-fg-secondary">
                  {formatSqm(sim.originalBulk.gfaM2)} → {formatSqm(sim.residualBulk?.gfaM2 ?? 0)} ({sim.gfaLossPct.toFixed(1)}%)
                </p>
              </div>

              <div className="rounded-md border border-border-default bg-elevated p-2">
                <p className="text-[10px] font-semibold uppercase text-fg-secondary">Buildable Footprint</p>
                <p className="mt-0.5 font-mono text-sm font-bold text-fg-primary">
                  {formatSqm(sim.residualFootprint?.buildableAreaSqm ?? 0)}
                </p>
                <p className="text-[11px] text-fg-secondary">
                  Before: {formatSqm(sim.originalFootprint.buildableAreaSqm)} (-{sim.buildableAreaLossPct.toFixed(1)}%)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-2.5 py-1.5 text-[11px] text-fg-secondary">
              <span>
                Street setback: <strong className="text-fg-primary">{sim.setbackShift.originalStreetM.toFixed(1)}m → {sim.setbackShift.residualStreetM !== null ? `${sim.setbackShift.residualStreetM.toFixed(1)}m` : 'N/A'}</strong>
              </span>
              <span>
                Common boundary: <strong className="text-fg-primary">{sim.setbackShift.originalCommonM.toFixed(1)}m → {sim.setbackShift.residualCommonM !== null ? `${sim.setbackShift.residualCommonM.toFixed(1)}m` : 'N/A'}</strong>
              </span>
            </div>
          </div>

          {/* Compensation & Value Impact */}
          <div className="rounded-lg border border-primary-500/30 bg-canvas p-3 space-y-2.5">
            <h4 className="flex items-center gap-1.5 text-xs font-bold text-fg-primary">
              <Landmark className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <span>
                {mode === 'servitude_corridor'
                  ? 'Estimated Servitude Encumbrance Discount'
                  : 'Estimated Expropriation Compensation (Before & After)'}
              </span>
            </h4>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-md border border-border-default bg-elevated p-2">
                <p className="text-[10px] font-semibold uppercase text-fg-secondary">Before Value</p>
                <p className="mt-0.5 font-mono text-sm font-bold text-fg-primary">
                  {formatZar(compensation.beforeMarketValueZar)}
                </p>
              </div>
              <div className="rounded-md border border-border-default bg-elevated p-2">
                <p className="text-[10px] font-semibold uppercase text-fg-secondary">After Value</p>
                <p className="mt-0.5 font-mono text-sm font-bold text-fg-primary">
                  {formatZar(compensation.afterMarketValueZar)}
                </p>
              </div>
            </div>

            <dl className="space-y-1.5 border-t border-border-default pt-2 text-xs">
              <div className="flex items-center justify-between">
                <dt className="text-fg-secondary">
                  {mode === 'servitude_corridor' ? 'Proportional Corridor Land Value' : 'Severed Land Value'}
                </dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {formatZar(compensation.severedLandValueZar)}
                </dd>
              </div>
              {mode === 'servitude_corridor' && compensation.servitudeDiscountFactor !== null && (
                <div className="flex items-center justify-between">
                  <dt className="text-fg-secondary">
                    Encumbrance Factor ({Math.round(compensation.servitudeDiscountFactor * 100)}%)
                  </dt>
                  <dd className="font-mono font-semibold text-fg-primary">
                    {formatZar(compensation.servitudeEncumbranceDiscountZar)}
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between">
                <dt className="text-fg-secondary">Injurious Affection (Bulk &amp; Setback Loss)</dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {formatZar(compensation.injuriousAffectionZar)}
                </dd>
              </div>
              <div className="flex items-center justify-between border-t border-border-default pt-1.5">
                <dt className="font-bold text-fg-primary">
                  {mode === 'servitude_corridor' ? 'Total Encumbrance Discount' : 'Total Estimated Compensation'}
                </dt>
                <dd className="font-mono text-sm font-extrabold text-primary-600 dark:text-primary-400">
                  {formatZar(compensation.totalEstimatedCompensationZar)}
                  {compensation.totalValueImpactPct !== null && (
                    <span className="ml-1 text-[11px] font-normal text-fg-secondary">
                      ({compensation.totalValueImpactPct.toFixed(1)}%)
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          </div>

          {/* Section 12(3) Nil-Compensation Risk Screening */}
          <div className="rounded-lg border border-border-default bg-canvas p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-xs font-bold text-fg-primary">
                <Scale className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                <span>Expropriation Act 13 of 2024 • Section 12(3) Screening</span>
              </h4>
              <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${riskBadgeClass}`}>
                {compensation.nilCompensationScreening.riskBand.replace(/_/g, ' ')}
              </span>
            </div>

            <div className="space-y-2 text-xs">
              {(
                [
                  ['heldSolelyForSpeculation', 'Section 12(3)(a): Held solely for appreciation without development/income use'],
                  ['organOfStateUnusedLand', 'Section 12(3)(b): Unused organ-of-state land not required for core functions'],
                  ['ownerAbandonedLand', 'Section 12(3)(c): Owner abandoned land by failing to exercise control'],
                  ['stateSubsidyExceedsMarketValue', 'Section 12(3)(d): Direct state investment/subsidy equals or exceeds market value'],
                  ['posesHealthSafetyRisk', 'Condition poses a public health, safety, or physical risk'],
                ] as const
              ).map(([field, label]) => {
                const checkboxId = `${idPrefix}-${field}`;
                return (
                  <label
                    key={field}
                    htmlFor={checkboxId}
                    className="flex items-start gap-2 rounded-md border border-border-default bg-elevated p-2 cursor-pointer"
                  >
                    <Checkbox
                      id={checkboxId}
                      checked={Boolean(screeningInputs[field])}
                      onCheckedChange={(checked) =>
                        setScreeningInputs((prev) => ({ ...prev, [field]: Boolean(checked) }))
                      }
                    />
                    <span className="text-xs leading-snug text-fg-primary">{label}</span>
                  </label>
                );
              })}
            </div>

            <p className="rounded-md bg-muted p-2 text-xs text-fg-secondary">
              {compensation.nilCompensationScreening.summary}
            </p>

            {/* Sections 7-11 Procedural Milestones */}
            <div className="space-y-1.5 border-t border-border-default pt-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-fg-secondary">
                Sections 7 to 11 Procedural Milestones
              </p>
              <ol className="space-y-1 text-xs">
                {compensation.nilCompensationScreening.proceduralMilestones.map((m) => (
                  <li key={m.section} className="rounded-md bg-elevated px-2.5 py-1.5 border border-border-default">
                    <span className="font-semibold text-primary-600 dark:text-primary-400">
                      {m.section}: {m.title}
                    </span>
                    <p className="mt-0.5 text-[11px] text-fg-secondary">{m.summary}</p>
                  </li>
                ))}
              </ol>
            </div>

            {/* Verified Statutory Citations */}
            <div className="space-y-1 border-t border-border-default pt-2 text-[11px] text-fg-secondary">
              <p className="font-semibold text-fg-primary">Applicable Statutory Framework:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {compensation.statutoryCitations.map((citation) => (
                  <li key={citation.key}>{citation.fullCitation}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Advisory Disclaimer */}
      <div className="flex items-start gap-2 rounded-lg border border-border-default bg-muted p-3 text-[11px] text-fg-secondary">
        {sim?.isUneconomicRemnant ? (
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-state-warning" aria-hidden="true" />
        ) : (
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
        )}
        <p>{compensation?.advisoryDisclaimer ?? sim?.advisoryDisclaimer}</p>
      </div>
    </section>
  );
};
