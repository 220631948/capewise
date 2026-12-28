/**
 * ============================================================
 * FILE: src/components/3d/MassingSimulator.tsx
 * PURPOSE:
 *   3D Building Massing and Solar Envelope Simulator component for
 *   CapeWise Urban Planning and Architectural Due Diligence.
 *   Calculates statutory development envelopes under the City of Cape Town
 *   Development Management Scheme (DMS 2015), simulating buildable volume,
 *   directional setbacks, podium stepbacks, FAR, and Southern Hemisphere
 *   solstice/equinox solar shadow projections synchronized live with MapPage.
 *
 * RESPONSIBILITIES:
 *   - Simulate 3D massing based on DMS 2015 zoning rights (SR1, GR, GB, MU)
 *   - Synchronize height, coverage, directional street/common setbacks, street
 *     frontage edge, and solar date/hour with useMassingSimulationStore so
 *     MapPage 3D extrusions and ground-plane shadows update within one frame
 *   - Incorporate setback-constrained buildable footprint and podium stepbacks
 *     into simulated GFA and FAR calculations
 *   - Provide solstice/equinox preset buttons (Jun 21, Dec 21, Mar 20, Sep 22)
 *     and a continuous time-of-day scrubber for Cape Town (-33.92°, 18.42°)
 *   - Display mandatory non-authoritative statutory disclaimer badge: ESTIMATE
 *
 * ARCHITECTURE ROLE:
 *   Mounted in Planning3DMassingView / RightDetailDrawer 3D Massing workflow.
 *   Writes live simulation state to src/store/massingSimulationStore.ts.
 *
 * KEY ELEMENTS:
 *   - MassingSimulator (main exported component)
 *   - MassingSimulatorProps interface
 *   - formatSolarHour(hour) helper
 *
 * DEPENDENCIES:
 *   - react (useEffect, useMemo)
 *   - lucide-react (Sun, Building, RotateCcw, AlertTriangle, Compass, Eye, EyeOff)
 *   - @/services/ZoningEnvelopeMassingService
 *   - @/services/SolarShadowService
 *   - @/store/massingSimulationStore
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: parcelAreaM2, zoningCode, erfNumber, optional GeoJSON geometry
 *   Output: Live updates to useMassingSimulationStore + simulated bulk & solar metrics
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Connected to useMassingSimulationStore, added directional
 *     street/common setback sliders & street edge selector, added setback-constrained
 *     multi-tier GFA math, and replaced 3-bucket text shadows with deterministic
 *     Cape Town solstice/equinox presets and continuous time scrubber.
 * ============================================================
 */

import React, { useEffect, useMemo } from 'react';
import { Sun, Building, RotateCcw, AlertTriangle, Compass, Eye, EyeOff } from 'lucide-react';
import type { Polygon, MultiPolygon } from 'geojson';
import {
  calculateBuildableFootprint,
  calculateStatutoryBulk,
  getDmsZoningParams,
  parseDmsStepbackRule,
} from '@/services/ZoningEnvelopeMassingService';
import {
  calculateSolarPosition,
  SOLAR_DATE_PRESETS,
} from '@/services/SolarShadowService';
import { useMassingSimulationStore } from '@/store/massingSimulationStore';
import { cn } from '@/lib/utils';

export interface MassingSimulatorProps {
  parcelAreaM2?: number;
  zoningCode?: string;
  erfNumber?: string;
  geometry?: Polygon | MultiPolygon | null;
  className?: string;
}

/**
 * Formats a decimal SAST hour (e.g. 9.5) into HH:MM SAST (e.g. "09:30").
 */
export function formatSolarHour(hour: number): string {
  const clamped = Math.max(0, Math.min(23.99, hour));
  const wholeHours = Math.floor(clamped);
  const minutes = Math.round((clamped - wholeHours) * 60);
  const hh = String(minutes === 60 ? wholeHours + 1 : wholeHours).padStart(2, '0');
  const mm = String(minutes === 60 ? 0 : minutes).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Estimates a rectangular setback-constrained footprint area when raw parcel
 * geometry is not supplied (e.g. standalone simulator preview).
 */
function estimateRectangularBuildableArea(
  parcelAreaM2: number,
  streetSetbackM: number,
  commonSetbackM: number,
  rearSetbackM: number
): number {
  const safeArea = Math.max(1, parcelAreaM2);
  const side = Math.sqrt(safeArea);
  const effectiveWidth = Math.max(0, side - 2 * Math.max(0, commonSetbackM));
  const effectiveDepth = Math.max(0, side - Math.max(0, streetSetbackM) - Math.max(0, rearSetbackM));
  return Math.round(effectiveWidth * effectiveDepth * 100) / 100;
}

export const MassingSimulator: React.FC<MassingSimulatorProps> = ({
  parcelAreaM2 = 540,
  zoningCode = 'SR1',
  erfNumber = '1029',
  geometry = null,
  className,
}) => {
  // Baseline DMS 2015 params
  const baseParams = useMemo(() => getDmsZoningParams(zoningCode), [zoningCode]);
  const baseBulk = useMemo(
    () => calculateStatutoryBulk({ parcelAreaM2, zoningCode }),
    [parcelAreaM2, zoningCode]
  );
  const stepbackRule = useMemo(() => parseDmsStepbackRule(baseParams.setbacks), [baseParams.setbacks]);

  const parcelKey = `${erfNumber}:${zoningCode}:${Math.round(parcelAreaM2)}`;
  const baselineDefaults = useMemo(
    () => ({
      height: baseBulk.maxPermissibleHeightMeters,
      coverage: baseBulk.maxCoveragePercent,
      streetSetback: baseParams.setbacks.streetMeters,
      commonSetback: baseParams.setbacks.commonBoundaryMeters,
    }),
    [
      baseBulk.maxPermissibleHeightMeters,
      baseBulk.maxCoveragePercent,
      baseParams.setbacks.streetMeters,
      baseParams.setbacks.commonBoundaryMeters,
    ]
  );

  // Shared simulation store (synchronized live with MapPage 3D layers)
  const storeHeight = useMassingSimulationStore((s) => s.simHeight);
  const storeCoverage = useMassingSimulationStore((s) => s.simCoverage);
  const storeStreetSetback = useMassingSimulationStore((s) => s.streetSetback);
  const storeCommonSetback = useMassingSimulationStore((s) => s.commonSetback);
  const streetEdgeIndex = useMassingSimulationStore((s) => s.streetEdgeIndex);
  const solarPreset = useMassingSimulationStore((s) => s.solarPreset);
  const solarMonth = useMassingSimulationStore((s) => s.solarMonth);
  const solarDay = useMassingSimulationStore((s) => s.solarDay);
  const solarHour = useMassingSimulationStore((s) => s.solarHour);
  const showShadows = useMassingSimulationStore((s) => s.showShadows);

  const syncParcelDefaults = useMassingSimulationStore((s) => s.syncParcelDefaults);
  const setSimHeight = useMassingSimulationStore((s) => s.setSimHeight);
  const setSimCoverage = useMassingSimulationStore((s) => s.setSimCoverage);
  const setStreetSetback = useMassingSimulationStore((s) => s.setStreetSetback);
  const setCommonSetback = useMassingSimulationStore((s) => s.setCommonSetback);
  const setStreetEdgeIndex = useMassingSimulationStore((s) => s.setStreetEdgeIndex);
  const setSolarPreset = useMassingSimulationStore((s) => s.setSolarPreset);
  const setSolarHour = useMassingSimulationStore((s) => s.setSolarHour);
  const setShowShadows = useMassingSimulationStore((s) => s.setShowShadows);
  const resetToBaseline = useMassingSimulationStore((s) => s.resetToBaseline);

  useEffect(() => {
    syncParcelDefaults(parcelKey, baselineDefaults);
  }, [parcelKey, baselineDefaults, syncParcelDefaults]);

  const simHeight = storeHeight ?? baselineDefaults.height;
  const simCoverage = storeCoverage ?? baselineDefaults.coverage;
  const streetSetback = storeStreetSetback ?? baselineDefaults.streetSetback;
  const commonSetback = storeCommonSetback ?? baselineDefaults.commonSetback;

  const maxHeightSlider = Math.max(40, Math.ceil((baseBulk.maxPermissibleHeightMeters + 20) / 5) * 5);

  // Directional setback-constrained podium and upper-storey footprints
  const {
    effectiveFootprintM2,
    upperFootprintM2,
    edgeCount,
    simGfa,
    simFar,
    hasUpperStepback,
  } = useMemo(() => {
    const coverageLimitM2 = (parcelAreaM2 * simCoverage) / 100;
    const storeyHeight = baseParams.typicalStoreyHeightMeters || 3.3;

    let podiumBuildableM2: number;
    let detectedEdgeCount = 4;

    if (geometry) {
      const podiumResult = calculateBuildableFootprint(geometry, zoningCode, parcelAreaM2, {
        streetSetbackM: streetSetback,
        commonSetbackM: commonSetback,
        rearSetbackM: stepbackRule ? commonSetback : Math.max(commonSetback, baseParams.setbacks.rearMeters),
        streetEdgeIndex,
      });
      podiumBuildableM2 = podiumResult.buildableAreaSqm;
      detectedEdgeCount = podiumResult.edgeCount ?? 4;
    } else {
      const rearM = stepbackRule ? commonSetback : Math.max(commonSetback, baseParams.setbacks.rearMeters);
      podiumBuildableM2 = estimateRectangularBuildableArea(
        parcelAreaM2,
        streetSetback,
        commonSetback,
        rearM
      );
    }

    const podiumFootprint = Math.min(coverageLimitM2, podiumBuildableM2);
    const hasStepback = Boolean(stepbackRule && simHeight > stepbackRule.podiumHeightMeters);

    if (hasStepback && stepbackRule) {
      const upperStreetM = Math.max(streetSetback, stepbackRule.upperStreetSetbackMeters ?? 0);
      const upperCommonM = Math.max(commonSetback, stepbackRule.upperCommonSetbackMeters);
      const upperRearM = Math.max(
        commonSetback,
        stepbackRule.upperRearSetbackMeters ?? stepbackRule.upperCommonSetbackMeters
      );

      let upperBuildableM2: number;
      if (geometry) {
        upperBuildableM2 = calculateBuildableFootprint(geometry, zoningCode, parcelAreaM2, {
          streetSetbackM: upperStreetM,
          commonSetbackM: upperCommonM,
          rearSetbackM: upperRearM,
          streetEdgeIndex,
        }).buildableAreaSqm;
      } else {
        upperBuildableM2 = estimateRectangularBuildableArea(
          parcelAreaM2,
          upperStreetM,
          upperCommonM,
          upperRearM
        );
      }

      const upperFootprint = Math.min(coverageLimitM2, upperBuildableM2);
      const podiumStoreys = Math.max(1, Math.floor(stepbackRule.podiumHeightMeters / storeyHeight));
      const upperStoreys = Math.max(
        1,
        Math.floor((simHeight - stepbackRule.podiumHeightMeters) / storeyHeight)
      );
      const totalGfa = Math.round(podiumFootprint * podiumStoreys + upperFootprint * upperStoreys);
      const far = parcelAreaM2 > 0 ? Math.round((totalGfa / parcelAreaM2) * 100) / 100 : 0;

      return {
        effectiveFootprintM2: Math.round(podiumFootprint),
        upperFootprintM2: Math.round(upperFootprint),
        edgeCount: detectedEdgeCount,
        simGfa: totalGfa,
        simFar: far,
        hasUpperStepback: true,
      };
    }

    const storeys = Math.max(1, Math.floor(simHeight / storeyHeight));
    const totalGfa = Math.round(podiumFootprint * storeys);
    const far = parcelAreaM2 > 0 ? Math.round((totalGfa / parcelAreaM2) * 100) / 100 : 0;

    return {
      effectiveFootprintM2: Math.round(podiumFootprint),
      upperFootprintM2: null,
      edgeCount: detectedEdgeCount,
      simGfa: totalGfa,
      simFar: far,
      hasUpperStepback: false,
    };
  }, [
    geometry,
    zoningCode,
    parcelAreaM2,
    simCoverage,
    simHeight,
    streetSetback,
    commonSetback,
    streetEdgeIndex,
    baseParams.typicalStoreyHeightMeters,
    baseParams.setbacks.rearMeters,
    stepbackRule,
  ]);

  // Deterministic Southern Hemisphere solar position for Cape Town (-33.92°, 18.42°, SAST)
  const solarPosition = useMemo(
    () =>
      calculateSolarPosition({
        month: solarMonth,
        day: solarDay,
        hour: solarHour,
      }),
    [solarMonth, solarDay, solarHour]
  );

  const estimatedShadowLengthM = useMemo(
    () => Math.round(simHeight * solarPosition.shadowLengthMultiplier * 10) / 10,
    [simHeight, solarPosition.shadowLengthMultiplier]
  );

  const handleReset = () => {
    resetToBaseline(baselineDefaults);
  };

  const handleCycleStreetEdge = () => {
    const nextEdge = (streetEdgeIndex + 1) % Math.max(3, edgeCount);
    setStreetEdgeIndex(nextEdge);
  };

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
          <span className="text-surface-500 block">Target ERF</span>
          <span className="font-semibold font-mono">ERF {erfNumber}</span>
        </div>
        <div>
          <span className="text-surface-500 block">Site Extent</span>
          <span className="font-semibold">{parcelAreaM2.toLocaleString()} m²</span>
        </div>
        <div>
          <span className="text-surface-500 block">DMS Scheme</span>
          <span className="font-semibold text-primary-600">{zoningCode} (CoCT)</span>
        </div>
        <div>
          <span className="text-surface-500 block">Base Floor Factor</span>
          <span className="font-semibold">{baseBulk.floorFactor.toFixed(1)} FAR</span>
        </div>
      </div>

      {/* Bulk Metrics Comparison Matrix */}
      <div className="grid grid-cols-2 gap-3 text-xs">
        <div className="p-3 rounded-lg bg-muted/80 border border-border-default">
          <span className="text-surface-500 font-medium block mb-1">DMS 2015 As-of-Right Envelope</span>
          <div className="space-y-1">
            <div className="flex justify-between">
              <span>Max Height:</span>
              <span className="font-bold font-mono">{baseBulk.maxPermissibleHeightMeters}m</span>
            </div>
            <div className="flex justify-between">
              <span>Coverage:</span>
              <span className="font-bold font-mono">{baseBulk.maxCoveragePercent}% ({baseBulk.maxCoverageFootprintM2}m²)</span>
            </div>
            <div className="flex justify-between">
              <span>Permissible GFA:</span>
              <span className="font-bold font-mono">{baseBulk.gfaM2.toLocaleString()} m²</span>
            </div>
            {stepbackRule && (
              <div className="flex justify-between text-surface-500">
                <span>Podium Stepback:</span>
                <span className="font-semibold font-mono">
                  {stepbackRule.podiumHeightMeters}m → {stepbackRule.upperCommonSetbackMeters}m
                </span>
              </div>
            )}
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
              <span>Buildable Footprint:</span>
              <span className="font-bold font-mono">{effectiveFootprintM2.toLocaleString()} m²</span>
            </div>
            {hasUpperStepback && upperFootprintM2 !== null && (
              <div className="flex justify-between">
                <span>Upper Tier Plate:</span>
                <span className="font-bold font-mono">{upperFootprintM2.toLocaleString()} m²</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Simulated GFA / FAR:</span>
              <span className="font-bold font-mono" data-testid="simulated-gfa-value">
                {simGfa.toLocaleString()} m² ({simFar} FAR)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Sliders */}
      <div className="space-y-3 pt-2 border-t border-border-default text-xs">
        <div>
          <div className="flex justify-between mb-1">
            <label htmlFor="massing-height-slider" className="font-medium">
              Building Height (m)
            </label>
            <span className="font-mono text-primary-600 font-semibold">
              {simHeight}m ({Math.max(1, Math.floor(simHeight / (baseParams.typicalStoreyHeightMeters || 3.3)))} storeys)
            </span>
          </div>
          <input
            id="massing-height-slider"
            type="range"
            min={4}
            max={maxHeightSlider}
            step={1}
            value={simHeight}
            onChange={(e) => setSimHeight(Number(e.target.value))}
            className="w-full accent-primary-600 cursor-pointer min-h-[44px]"
            aria-label="Simulate building height in metres"
          />
        </div>

        <div>
          <div className="flex justify-between mb-1">
            <label htmlFor="massing-coverage-slider" className="font-medium">
              Site Coverage (%)
            </label>
            <span className="font-mono text-primary-600 font-semibold">{simCoverage}%</span>
          </div>
          <input
            id="massing-coverage-slider"
            type="range"
            min={20}
            max={100}
            step={5}
            value={simCoverage}
            onChange={(e) => setSimCoverage(Number(e.target.value))}
            className="w-full accent-primary-600 cursor-pointer min-h-[44px]"
            aria-label="Simulate site coverage percentage"
          />
        </div>

        {/* Directional Setback Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <div className="flex justify-between mb-1">
              <label htmlFor="massing-street-setback-slider" className="font-medium">
                Street Setback (m)
              </label>
              <span className="font-mono text-primary-600 font-semibold">{streetSetback.toFixed(1)}m</span>
            </div>
            <input
              id="massing-street-setback-slider"
              type="range"
              min={0}
              max={12}
              step={0.5}
              value={streetSetback}
              onChange={(e) => setStreetSetback(Number(e.target.value))}
              className="w-full accent-primary-600 cursor-pointer min-h-[44px]"
              aria-label="Simulate street boundary setback in metres"
            />
          </div>

          <div>
            <div className="flex justify-between mb-1">
              <label htmlFor="massing-common-setback-slider" className="font-medium">
                Common Setback (m)
              </label>
              <span className="font-mono text-primary-600 font-semibold">{commonSetback.toFixed(1)}m</span>
            </div>
            <input
              id="massing-common-setback-slider"
              type="range"
              min={0}
              max={12}
              step={0.5}
              value={commonSetback}
              onChange={(e) => setCommonSetback(Number(e.target.value))}
              className="w-full accent-primary-600 cursor-pointer min-h-[44px]"
              aria-label="Simulate common boundary setback in metres"
            />
          </div>
        </div>

        {/* Street Frontage Edge Selector */}
        <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-muted/50 border border-border-default">
          <div className="flex items-center gap-1.5 text-fg-secondary">
            <Compass className="w-3.5 h-3.5 text-primary-600" />
            <span>Street Frontage Edge:</span>
            <span className="font-mono font-semibold text-fg-primary">
              Edge #{streetEdgeIndex + 1} of {Math.max(3, edgeCount)}
            </span>
          </div>
          <button
            type="button"
            onClick={handleCycleStreetEdge}
            className="px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-md border border-border-default bg-elevated hover:bg-muted text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            Rotate Street Edge
          </button>
        </div>

        {/* Solar Shadow Simulation */}
        <div className="p-3 rounded-lg bg-muted/60 border border-border-default space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium text-state-warning">
              <Sun className="w-4 h-4" />
              <span>Cape Town Solstice Shadow Study (-33.92°S)</span>
            </div>
            <button
              type="button"
              onClick={() => setShowShadows(!showShadows)}
              className={cn(
                'inline-flex items-center gap-1 px-2 py-1 min-h-[32px] rounded-md border text-xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
                showShadows
                  ? 'bg-primary-600 text-surface-50 border-primary-600'
                  : 'bg-elevated text-fg-secondary border-border-default hover:bg-muted'
              )}
              aria-label={showShadows ? 'Hide shadow polygons on map' : 'Show shadow polygons on map'}
            >
              {showShadows ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{showShadows ? 'Shadows On' : 'Shadows Off'}</span>
            </button>
          </div>

          {/* Solstice & Equinox Presets */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5" role="group" aria-label="Solar date presets">
            {SOLAR_DATE_PRESETS.map((preset) => {
              const isSelected = solarPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setSolarPreset(preset.id)}
                  aria-pressed={isSelected}
                  className={cn(
                    'px-2 py-1.5 min-h-[36px] rounded-md text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
                    isSelected
                      ? 'bg-primary-600 text-surface-50 border-primary-600'
                      : 'bg-elevated text-fg-secondary border-border-default hover:bg-muted hover:text-fg-primary'
                  )}
                >
                  {preset.shortLabel}
                </button>
              );
            })}
          </div>

          {/* Continuous Time-of-Day Scrubber */}
          <div>
            <div className="flex justify-between mb-1">
              <label htmlFor="massing-solar-hour-slider" className="text-surface-500 font-medium">
                Time of Day (SAST)
              </label>
              <span className="font-mono font-semibold text-fg-primary">
                {formatSolarHour(solarHour)} SAST · Alt {solarPosition.altitudeDeg.toFixed(1)}° · Az {solarPosition.azimuthDeg.toFixed(0)}°
              </span>
            </div>
            <input
              id="massing-solar-hour-slider"
              type="range"
              min={7}
              max={17.5}
              step={0.25}
              value={solarHour}
              onChange={(e) => setSolarHour(Number(e.target.value))}
              className="w-full accent-state-warning cursor-pointer min-h-[44px]"
              aria-label="Simulate solar time of day in SAST"
            />
          </div>

          <div className="text-fg-secondary text-xs">
            {solarPosition.isAboveHorizon && solarPosition.shadowLengthMultiplier > 0 ? (
              <>
                Cast shadow: <span className="font-semibold text-fg-primary font-mono">{estimatedShadowLengthM.toFixed(1)}m</span>{' '}
                ({solarPosition.shadowLengthMultiplier.toFixed(2)}× height) toward{' '}
                <span className="font-semibold text-fg-primary">
                  {solarPosition.shadowDirectionLabel} ({Math.round(solarPosition.shadowBearingDeg)}°)
                </span>.
              </>
            ) : (
              <span>Sun is near or below the horizon; no ground-plane shadow cast.</span>
            )}
          </div>
        </div>
      </div>

      {/* Reset Affordance */}
      <div className="flex justify-end pt-2">
        <button
          type="button"
          onClick={handleReset}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium text-fg-secondary hover:text-fg-primary rounded-lg hover:bg-muted transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset to DMS 2015 Rights</span>
        </button>
      </div>
    </div>
  );
};
