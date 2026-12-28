/**
 * ============================================================
 * FILE: src/components/3d/MassingSimulator.tsx
 * PURPOSE:
 *   3D Building Massing and Solar Envelope Simulator component for
 *   CapeWise Urban Planning and Architectural Due Diligence.
 *   Calculates statutory development envelopes under the City of Cape Town
 *   Development Management Scheme (DMS 2015), simulating buildable volume,
 *   setbacks, FAR, and Southern Hemisphere solar shadow projections via suncalc.
 *
 * RESPONSIBILITIES:
 *   - Simulate 3D massing based on DMS 2015 zoning rights (SR1, GR, GB, MU).
 *   - Calculate GFA using typicalStoreyHeightMeters and enforce maxFloorSpaceCapM2.
 *   - Compute dynamic height slider ceilings with departure headroom (GB6 45m, GB7 60m+).
 *   - Bind street and common boundary setbacks to sliders and footprint/GFA math.
 *   - Compute Cape Town SAST solar altitude/azimuth via suncalc from parcel EPSG:4326 coords.
 *   - Lift live simulation state via onSimulationChange to drive MapLibre 3D layers & shadows.
 *   - Reset all overrides automatically when parcelId, parcelAreaM2, or zoningCode changes.
 *   - Display mandatory non-authoritative statutory disclaimer badge: ESTIMATE.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in Planning3DMassingView inside RightDetailDrawer, connected to MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - MassingSimulator (main exported component)
 *   - DMS 2015 bulk math & suncalc solar vector integration
 * ============================================================
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Sun, Building, RotateCcw, AlertTriangle } from 'lucide-react';
import { calculateStatutoryBulk, getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';
import {
  buildMassingSimulationState,
  calculateCapeTownSolarPosition,
  calculateSimulatedMassingBulk,
  computeHeightSliderMax,
  DEFAULT_SOLAR_HOUR,
  DEFAULT_SOLAR_MONTH,
  type MassingSimulationState,
} from '@/services/massingSimulation';
import { cn } from '@/lib/utils';

export interface MassingSimulatorProps {
  parcelId?: string;
  parcelAreaM2?: number;
  zoningCode?: string;
  erfNumber?: string;
  /** Parcel centroid coordinates in EPSG:4326 [lng, lat] */
  parcelCoordinates?: [number, number] | null;
  /** Live callback emitted immediately on every slider change, reset, or parcel switch */
  onSimulationChange?: (state: MassingSimulationState) => void;
  className?: string;
}

const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun (Winter Solstice)',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec (Summer Solstice)',
] as const;

export const MassingSimulator: React.FC<MassingSimulatorProps> = ({
  parcelId,
  parcelAreaM2 = 540,
  zoningCode = 'SR1',
  erfNumber = '1029',
  parcelCoordinates = null,
  onSimulationChange,
  className,
}) => {
  const safeParcelAreaM2 =
    typeof parcelAreaM2 === 'number' && Number.isFinite(parcelAreaM2) && parcelAreaM2 > 0
      ? parcelAreaM2
      : 540;

  // Baseline DMS 2015 params
  const baseParams = useMemo(() => getDmsZoningParams(zoningCode), [zoningCode]);
  const baseBulk = useMemo(
    () => calculateStatutoryBulk({ parcelAreaM2: safeParcelAreaM2, zoningCode }),
    [safeParcelAreaM2, zoningCode]
  );

  // Dynamic height ceiling with departure headroom (never clips GB6 45m or GB7 60m at 40m)
  const heightSliderMax = useMemo(
    () => computeHeightSliderMax(baseBulk.maxPermissibleHeightMeters),
    [baseBulk.maxPermissibleHeightMeters]
  );

  const streetSetbackMax = useMemo(
    () => Math.max(10, Math.ceil(baseParams.setbacks.streetMeters * 2)),
    [baseParams.setbacks.streetMeters]
  );

  const commonSetbackMax = useMemo(
    () => Math.max(10, Math.ceil(baseParams.setbacks.commonBoundaryMeters * 2)),
    [baseParams.setbacks.commonBoundaryMeters]
  );

  // User simulation overrides
  const [simHeight, setSimHeight] = useState<number>(baseBulk.maxPermissibleHeightMeters);
  const [simCoverage, setSimCoverage] = useState<number>(baseBulk.maxCoveragePercent);
  const [streetSetback, setStreetSetback] = useState<number>(baseParams.setbacks.streetMeters);
  const [commonSetback, setCommonSetback] = useState<number>(baseParams.setbacks.commonBoundaryMeters);
  const [solarHour, setSolarHour] = useState<number>(DEFAULT_SOLAR_HOUR);
  const [solarMonth, setSolarMonth] = useState<number>(DEFAULT_SOLAR_MONTH);

  // Stable callback ref so parcel/slider sync never triggers infinite re-render loops
  const onSimulationChangeRef = useRef(onSimulationChange);
  onSimulationChangeRef.current = onSimulationChange;

  // Reset all simulator overrides whenever selected parcel ID, parcelAreaM2, or zoningCode changes
  useEffect(() => {
    setSimHeight(baseBulk.maxPermissibleHeightMeters);
    setSimCoverage(baseBulk.maxCoveragePercent);
    setStreetSetback(baseParams.setbacks.streetMeters);
    setCommonSetback(baseParams.setbacks.commonBoundaryMeters);
    setSolarHour(DEFAULT_SOLAR_HOUR);
    setSolarMonth(DEFAULT_SOLAR_MONTH);
  }, [
    parcelId,
    safeParcelAreaM2,
    zoningCode,
    baseBulk.maxPermissibleHeightMeters,
    baseBulk.maxCoveragePercent,
    baseParams.setbacks.streetMeters,
    baseParams.setbacks.commonBoundaryMeters,
  ]);

  // Recalculate simulated bulk using setbacks, typicalStoreyHeightMeters, and maxFloorSpaceCapM2
  const simBulk = useMemo(
    () =>
      calculateSimulatedMassingBulk({
        parcelAreaM2: safeParcelAreaM2,
        zoningCode,
        simHeight,
        simCoverage,
        streetSetback,
        commonSetback,
      }),
    [safeParcelAreaM2, zoningCode, simHeight, simCoverage, streetSetback, commonSetback]
  );

  // Southern Hemisphere Solar Calculation for Cape Town SAST via suncalc and parcel EPSG:4326 coords
  const solarPosition = useMemo(
    () =>
      calculateCapeTownSolarPosition({
        coordinates: parcelCoordinates,
        solarHour,
        solarMonth,
        buildingHeightMeters: simHeight,
      }),
    [parcelCoordinates, solarHour, solarMonth, simHeight]
  );

  // Emit live simulation state upstream immediately on any state or parcel change
  useEffect(() => {
    if (!onSimulationChangeRef.current) return;
    const nextState = buildMassingSimulationState({
      parcelId,
      parcelAreaM2: safeParcelAreaM2,
      zoningCode,
      simHeight,
      simCoverage,
      streetSetback,
      commonSetback,
      solarHour,
      solarMonth,
      coordinates: parcelCoordinates,
      isActive: true,
    });
    onSimulationChangeRef.current(nextState);
  }, [
    parcelId,
    safeParcelAreaM2,
    zoningCode,
    simHeight,
    simCoverage,
    streetSetback,
    commonSetback,
    solarHour,
    solarMonth,
    parcelCoordinates,
  ]);

  const handleReset = () => {
    setSimHeight(baseBulk.maxPermissibleHeightMeters);
    setSimCoverage(baseBulk.maxCoveragePercent);
    setStreetSetback(baseParams.setbacks.streetMeters);
    setCommonSetback(baseParams.setbacks.commonBoundaryMeters);
    setSolarHour(DEFAULT_SOLAR_HOUR);
    setSolarMonth(DEFAULT_SOLAR_MONTH);
  };

  const monthLabel = MONTH_LABELS[Math.max(0, Math.min(11, solarMonth - 1))];

  return (
    <div
      className={cn(
        'w-full flex flex-col gap-4 p-4 bg-elevated border border-border-default rounded-xl shadow-sm text-fg-primary',
        className
      )}
    >
      {/* Header with Statutory Advisory Badge */}
      <div className="flex items-center justify-between gap-2 border-b border-border-default pb-3">
        <div className="flex items-center gap-2">
          <Building className="w-5 h-5 text-primary-600" />
          <h3 className="font-semibold text-sm">3D Development Massing Simulator</h3>
        </div>
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-state-warning-bg text-state-warning text-xs font-semibold border border-state-warning-border">
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>ESTIMATE · NON-STATUTORY</span>
        </div>
      </div>

      {/* Target Parcel Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-muted/60 p-2.5 rounded-lg border border-border-default">
        <div>
          <span className="text-fg-secondary block">Target ERF</span>
          <span className="font-semibold font-mono">ERF {erfNumber}</span>
        </div>
        <div>
          <span className="text-fg-secondary block">Site Extent</span>
          <span className="font-semibold">{safeParcelAreaM2.toLocaleString()} m²</span>
        </div>
        <div>
          <span className="text-fg-secondary block">DMS Scheme</span>
          <span className="font-semibold text-primary-600">{baseParams.code} (CoCT)</span>
        </div>
        <div>
          <span className="text-fg-secondary block">Base Floor Factor</span>
          <span className="font-semibold">{baseBulk.floorFactor.toFixed(1)} FAR</span>
        </div>
      </div>

      {/* Bulk Metrics Comparison Matrix */}
      <div className="grid grid-cols-2 gap-3 text-xs">
        <div className="p-3 rounded-lg bg-muted/80 border border-border-default">
          <span className="text-fg-secondary font-medium block mb-1">DMS 2015 As-of-Right Envelope</span>
          <div className="space-y-1">
            <div className="flex justify-between">
              <span>Max Height:</span>
              <span className="font-bold font-mono">{baseBulk.maxPermissibleHeightMeters}m</span>
            </div>
            <div className="flex justify-between">
              <span>Coverage:</span>
              <span className="font-bold font-mono">
                {baseBulk.maxCoveragePercent}% ({baseBulk.maxCoverageFootprintM2.toLocaleString()}m²)
              </span>
            </div>
            <div className="flex justify-between">
              <span>Permissible GFA:</span>
              <span className="font-bold font-mono">{baseBulk.gfaM2.toLocaleString()} m²</span>
            </div>
          </div>
        </div>

        <div className="p-3 rounded-lg bg-primary-50 dark:bg-primary-950/40 border border-primary-200 dark:border-primary-800/60 text-primary-950 dark:text-primary-100">
          <span className="text-primary-700 dark:text-primary-300 font-medium block mb-1">Simulated Envelope</span>
          <div className="space-y-1">
            <div className="flex justify-between">
              <span>Height:</span>
              <span className="font-bold font-mono">{simHeight}m</span>
            </div>
            <div className="flex justify-between">
              <span>Effective Footprint:</span>
              <span className="font-bold font-mono">
                {simCoverage}% ({simBulk.effectiveFootprintM2.toLocaleString()}m²)
              </span>
            </div>
            <div className="flex justify-between">
              <span>Simulated GFA / FAR:</span>
              <span className="font-bold font-mono">
                {simBulk.simGfaM2.toLocaleString()} m² ({simBulk.simFar} FAR)
                {simBulk.isFloorSpaceCapped ? ' · cap' : ''}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Sliders */}
      <div className="space-y-3 pt-2 border-t border-border-default text-xs">
        <div>
          <div className="flex justify-between mb-1">
            <label htmlFor="massing-sim-height" className="font-medium">
              Building Height (m)
            </label>
            <span className="font-mono text-primary-600 font-semibold">
              {simHeight}m ({simBulk.simStoreys} {simBulk.simStoreys === 1 ? 'storey' : 'storeys'} @ {simBulk.typicalStoreyHeightMeters}m)
            </span>
          </div>
          <input
            id="massing-sim-height"
            type="range"
            min={4}
            max={heightSliderMax}
            step={1}
            value={simHeight}
            onChange={(e) => setSimHeight(Number(e.target.value))}
            className="w-full accent-primary-600 cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            aria-label="Simulate building height in metres"
          />
        </div>

        <div>
          <div className="flex justify-between mb-1">
            <label htmlFor="massing-sim-coverage" className="font-medium">
              Site Coverage (%)
            </label>
            <span className="font-mono text-primary-600 font-semibold">
              {simCoverage}% ({simBulk.effectiveFootprintM2.toLocaleString()} m² buildable)
            </span>
          </div>
          <input
            id="massing-sim-coverage"
            type="range"
            min={20}
            max={100}
            step={5}
            value={simCoverage}
            onChange={(e) => setSimCoverage(Number(e.target.value))}
            className="w-full accent-primary-600 cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            aria-label="Simulate site coverage percentage"
          />
        </div>

        {/* Building Line Setback Sliders */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="flex justify-between mb-1">
              <label htmlFor="massing-sim-street-setback" className="font-medium">
                Street Setback (m)
              </label>
              <span className="font-mono text-primary-600 font-semibold">{streetSetback.toFixed(1)}m</span>
            </div>
            <input
              id="massing-sim-street-setback"
              type="range"
              min={0}
              max={streetSetbackMax}
              step={0.5}
              value={streetSetback}
              onChange={(e) => setStreetSetback(Number(e.target.value))}
              className="w-full accent-primary-600 cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Simulate street boundary setback in metres"
            />
          </div>

          <div>
            <div className="flex justify-between mb-1">
              <label htmlFor="massing-sim-common-setback" className="font-medium">
                Common Setback (m)
              </label>
              <span className="font-mono text-primary-600 font-semibold">{commonSetback.toFixed(1)}m</span>
            </div>
            <input
              id="massing-sim-common-setback"
              type="range"
              min={0}
              max={commonSetbackMax}
              step={0.5}
              value={commonSetback}
              onChange={(e) => setCommonSetback(Number(e.target.value))}
              className="w-full accent-primary-600 cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Simulate common boundary setback in metres"
            />
          </div>
        </div>

        {/* Solar Shadow Simulation */}
        <div className="p-3 rounded-lg bg-muted/60 border border-border-default space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium text-state-warning">
              <Sun className="w-4 h-4 shrink-0" />
              <span>Cape Town Solar Shadow (SAST)</span>
            </div>
            <span className="font-mono text-xs">
              {solarPosition.solarAltitudeDeg}° alt · {solarPosition.solarAzimuthDeg}° az · {solarPosition.shadowDirectionLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="massing-sim-solar-hour" className="text-fg-secondary block mb-1">
                Time of Day ({solarHour}:00 SAST)
              </label>
              <input
                id="massing-sim-solar-hour"
                type="range"
                min={8}
                max={17}
                step={1}
                value={solarHour}
                onChange={(e) => setSolarHour(Number(e.target.value))}
                className="w-full accent-state-warning cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label="Simulate solar time of day"
              />
            </div>
            <div>
              <label htmlFor="massing-sim-solar-month" className="text-fg-secondary block mb-1">
                Season ({monthLabel})
              </label>
              <input
                id="massing-sim-solar-month"
                type="range"
                min={1}
                max={12}
                step={1}
                value={solarMonth}
                onChange={(e) => setSolarMonth(Number(e.target.value))}
                className="w-full accent-state-warning cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label="Simulate season month"
              />
            </div>
          </div>

          <div className="text-fg-secondary text-xs">
            Projected shadow length:{' '}
            <span className="font-semibold text-fg-primary font-mono">
              {solarPosition.shadowLengthMeters.toFixed(1)}m
            </span>{' '}
            ({solarPosition.shadowLengthMultiplier}× height) casting toward{' '}
            <span className="font-semibold text-fg-primary">
              {solarPosition.shadowDirectionLabel} ({solarPosition.shadowBearingDeg}°)
            </span>
            .
          </div>
        </div>
      </div>

      {/* Reset Affordance */}
      <div className="flex justify-end pt-2">
        <button
          type="button"
          onClick={handleReset}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium text-fg-secondary hover:text-fg-primary rounded-lg hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset to DMS 2015 Rights</span>
        </button>
      </div>
    </div>
  );
};
