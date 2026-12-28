/**
 * ============================================================
 * FILE: src/components/3d/MassingSimulator.tsx
 * PURPOSE:
 *   3D Building Massing and Solar Envelope Simulator component for
 *   CapeWise Urban Planning and Architectural Due Diligence.
 *   Calculates statutory development envelopes under the City of Cape Town
 *   Development Management Scheme (DMS 2015), simulating buildable volume,
 *   setbacks, FAR, and Southern Hemisphere solar shadow projections.
 *
 * RESPONSIBILITIES:
 *   - Simulate 3D massing based on DMS 2015 zoning rights (SR1, GR, GB, MU).
 *   - Calculate GFA, FAR, coverage footprint m², and max height in metres.
 *   - Simulate Southern Hemisphere solar shadow azimuth and length for Cape Town (-33.92°S).
 *   - Display mandatory non-authoritative statutory disclaimer badge: ESTIMATE.
 *   - Provide interactive sliders for height relaxation, setback testing, and solar hour.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in RightDetailDrawer 3D Massing tab or as an interactive
 *   planning simulator canvas.
 *
 * KEY ELEMENTS:
 *   - MassingSimulator (main exported component)
 *   - DMS 2015 bulk math integration
 * ============================================================
 */

import React, { useEffect, useMemo } from 'react';
import { Sun, Building, RotateCcw, AlertTriangle } from 'lucide-react';
import {
  calculateSouthernHemisphereSolarPosition,
  calculateStatutoryBulk,
  getDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService';
import { useMassingStore } from '@/store/massingStore';
import { cn } from '@/lib/utils';

export interface SimulatedMassingMetrics {
  heightMeters: number;
  coveragePercent: number;
  footprintM2: number;
  gfaM2: number;
  far: number;
  streetSetbackMeters: number;
  commonSetbackMeters: number;
  solarHour: number;
  solarMonth: number;
  solarShadowEnabled: boolean;
}

export interface MassingSimulatorProps {
  parcelId?: string | null;
  parcelAreaM2?: number;
  zoningCode?: string;
  erfNumber?: string;
  onSimulationChange?: (metrics: SimulatedMassingMetrics) => void;
  className?: string;
}

export const MassingSimulator: React.FC<MassingSimulatorProps> = ({
  parcelId = null,
  parcelAreaM2 = 540,
  zoningCode = 'SR1',
  erfNumber = '1029',
  onSimulationChange,
  className,
}) => {
  const heightMode = useMassingStore((s) => s.heightMode);
  const heightOverrideMeters = useMassingStore((s) => s.heightOverrideMeters);
  const coverageOverridePercent = useMassingStore((s) => s.coverageOverridePercent);
  const streetSetbackOverrideMeters = useMassingStore((s) => s.streetSetbackOverrideMeters);
  const commonSetbackOverrideMeters = useMassingStore((s) => s.commonSetbackOverrideMeters);
  const solarHour = useMassingStore((s) => s.solarHour);
  const solarMonth = useMassingStore((s) => s.solarMonth);
  const solarShadowEnabled = useMassingStore((s) => s.solarShadowEnabled);

  const setHeightOverrideMeters = useMassingStore((s) => s.setHeightOverrideMeters);
  const setCoverageOverridePercent = useMassingStore((s) => s.setCoverageOverridePercent);
  const setStreetSetbackOverrideMeters = useMassingStore((s) => s.setStreetSetbackOverrideMeters);
  const setCommonSetbackOverrideMeters = useMassingStore((s) => s.setCommonSetbackOverrideMeters);
  const setSolarHour = useMassingStore((s) => s.setSolarHour);
  const setSolarMonth = useMassingStore((s) => s.setSolarMonth);
  const resetOverrides = useMassingStore((s) => s.resetOverrides);

  // Sync parcel ID so switching parcels resets overrides automatically
  useEffect(() => {
    if (parcelId !== null && parcelId !== undefined) {
      useMassingStore.getState().syncParcelId(parcelId);
    }
  }, [parcelId]);

  // Baseline DMS 2015 params
  const baseParams = useMemo(() => getDmsZoningParams(zoningCode), [zoningCode]);
  const baseBulk = useMemo(
    () => calculateStatutoryBulk({ parcelAreaM2, zoningCode, heightOption: heightMode }),
    [parcelAreaM2, zoningCode, heightMode]
  );

  const baseHeight =
    heightMode === 'roof'
      ? baseBulk.maxPermissibleHeightRoofMeters
      : baseBulk.maxPermissibleHeightMeters;

  // Effective values (store override or statutory baseline)
  const simHeight = heightOverrideMeters ?? baseHeight;
  const simCoverage = coverageOverridePercent ?? baseBulk.maxCoveragePercent;
  const streetSetback = streetSetbackOverrideMeters ?? baseParams.setbacks.streetMeters;
  const commonSetback = commonSetbackOverrideMeters ?? baseParams.setbacks.commonBoundaryMeters;

  const maxHeightSlider = Math.max(40, Math.ceil(baseBulk.maxPermissibleHeightRoofMeters + 15));

  // Recalculate simulated bulk
  const simFootprintM2 = useMemo(
    () => Math.round((parcelAreaM2 * simCoverage) / 100),
    [parcelAreaM2, simCoverage]
  );

  const simGfa = useMemo(() => {
    const stories = Math.max(1, Math.floor(simHeight / 3.0));
    return Math.round(simFootprintM2 * stories);
  }, [simFootprintM2, simHeight]);

  const simFar = useMemo(() => {
    return Math.round((simGfa / Math.max(1, parcelAreaM2)) * 100) / 100;
  }, [simGfa, parcelAreaM2]);

  // Notify parent (e.g. Planning3DMassingView) of live simulated deltas
  useEffect(() => {
    onSimulationChange?.({
      heightMeters: simHeight,
      coveragePercent: simCoverage,
      footprintM2: simFootprintM2,
      gfaM2: simGfa,
      far: simFar,
      streetSetbackMeters: streetSetback,
      commonSetbackMeters: commonSetback,
      solarHour,
      solarMonth,
      solarShadowEnabled,
    });
  }, [
    onSimulationChange,
    simHeight,
    simCoverage,
    simFootprintM2,
    simGfa,
    simFar,
    streetSetback,
    commonSetback,
    solarHour,
    solarMonth,
    solarShadowEnabled,
  ]);

  // Southern Hemisphere Solar Calculation for Cape Town (Latitude ≈ -33.92°)
  const { solarAltitudeDeg, shadowLengthMultiplier, shadowDirection } = useMemo(
    () => calculateSouthernHemisphereSolarPosition(solarHour, solarMonth, -33.92),
    [solarHour, solarMonth]
  );

  const handleReset = () => {
    resetOverrides();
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
              <span className="font-bold">{baseHeight}m</span>
            </div>
            <div className="flex justify-between">
              <span>Coverage:</span>
              <span className="font-bold">{baseBulk.maxCoveragePercent}% ({baseBulk.maxCoverageFootprintM2}m²)</span>
            </div>
            <div className="flex justify-between">
              <span>Permissible GFA:</span>
              <span className="font-bold">{baseBulk.gfaM2} m²</span>
            </div>
            <div className="flex justify-between">
              <span>Setbacks (St / Com):</span>
              <span className="font-bold">{baseParams.setbacks.streetMeters}m / {baseParams.setbacks.commonBoundaryMeters}m</span>
            </div>
          </div>
        </div>

        <div className="p-3 rounded-lg bg-primary-50 dark:bg-primary-950/40 border border-primary-200 dark:border-primary-800/60 text-primary-950 dark:text-primary-100">
          <span className="text-primary-700 dark:text-primary-300 font-medium block mb-1">Simulated Envelope</span>
          <div className="space-y-1">
            <div className="flex justify-between">
              <span>Height:</span>
              <span className="font-bold">{simHeight}m</span>
            </div>
            <div className="flex justify-between">
              <span>Coverage:</span>
              <span className="font-bold">{simCoverage}% ({simFootprintM2}m²)</span>
            </div>
            <div className="flex justify-between">
              <span>Simulated GFA / FAR:</span>
              <span className="font-bold">{simGfa} m² ({simFar} FAR)</span>
            </div>
            <div className="flex justify-between">
              <span>Setbacks (St / Com):</span>
              <span className="font-bold">{streetSetback.toFixed(1)}m / {commonSetback.toFixed(1)}m</span>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Sliders */}
      <div className="space-y-3 pt-2 border-t border-border-default text-xs">
        <div>
          <div className="flex justify-between mb-1">
            <label className="font-medium">Building Height (m)</label>
            <span className="font-mono text-primary-600 font-semibold">{simHeight}m ({Math.floor(simHeight / 3)} storeys)</span>
          </div>
          <input
            type="range"
            min={4}
            max={maxHeightSlider}
            step={1}
            value={simHeight}
            onChange={(e) => setHeightOverrideMeters(Number(e.target.value))}
            className="w-full accent-primary-600 cursor-pointer min-h-[44px]"
            aria-label="Simulate building height in metres"
          />
        </div>

        <div>
          <div className="flex justify-between mb-1">
            <label className="font-medium">Site Coverage (%)</label>
            <span className="font-mono text-primary-600 font-semibold">{simCoverage}%</span>
          </div>
          <input
            type="range"
            min={20}
            max={100}
            step={5}
            value={simCoverage}
            onChange={(e) => setCoverageOverridePercent(Number(e.target.value))}
            className="w-full accent-primary-600 cursor-pointer min-h-[44px]"
            aria-label="Simulate site coverage percentage"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <div className="flex justify-between mb-1">
              <label className="font-medium">Street Setback (m)</label>
              <span className="font-mono text-primary-600 font-semibold">{streetSetback.toFixed(1)}m</span>
            </div>
            <input
              type="range"
              min={0}
              max={15}
              step={0.5}
              value={streetSetback}
              onChange={(e) => setStreetSetbackOverrideMeters(Number(e.target.value))}
              className="w-full accent-primary-600 cursor-pointer min-h-[44px]"
              aria-label="Simulate street building line setback in metres"
            />
          </div>

          <div>
            <div className="flex justify-between mb-1">
              <label className="font-medium">Common Setback (m)</label>
              <span className="font-mono text-primary-600 font-semibold">{commonSetback.toFixed(1)}m</span>
            </div>
            <input
              type="range"
              min={0}
              max={10}
              step={0.5}
              value={commonSetback}
              onChange={(e) => setCommonSetbackOverrideMeters(Number(e.target.value))}
              className="w-full accent-primary-600 cursor-pointer min-h-[44px]"
              aria-label="Simulate common boundary setback in metres"
            />
          </div>
        </div>

        {/* Solar Shadow Simulation */}
        <div className="p-3 rounded-lg bg-muted/60 border border-border-default space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-medium text-state-warning">
              <Sun className="w-4 h-4" />
              <span>Southern Hemisphere Solar Shadow Angle (Cape Town)</span>
            </div>
            <span className="font-mono text-xs">{solarAltitudeDeg}° alt · {shadowDirection}</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-surface-500 block mb-1">Time of Day (Hour: {solarHour}:00)</label>
              <input
                type="range"
                min={8}
                max={17}
                step={1}
                value={solarHour}
                onChange={(e) => setSolarHour(Number(e.target.value))}
                className="w-full accent-state-warning cursor-pointer min-h-[44px]"
                aria-label="Simulate solar time of day"
              />
            </div>
            <div>
              <label className="text-surface-500 block mb-1">Season Month ({solarMonth === 6 ? 'Winter Solstice' : solarMonth === 12 ? 'Summer Solstice' : `Month ${solarMonth}`})</label>
              <input
                type="range"
                min={1}
                max={12}
                step={1}
                value={solarMonth}
                onChange={(e) => setSolarMonth(Number(e.target.value))}
                className="w-full accent-state-warning cursor-pointer min-h-[44px]"
                aria-label="Simulate season month"
              />
            </div>
          </div>

          <div className="text-fg-secondary text-xs">
            Estimated shadow length: <span className="font-semibold text-fg-primary font-mono">{(simHeight * shadowLengthMultiplier).toFixed(1)}m</span> ({shadowLengthMultiplier}× height) casting toward {shadowDirection}.
          </div>
        </div>
      </div>

      {/* Reset Affordance */}
      <div className="flex justify-end pt-2">
        <button
          type="button"
          onClick={handleReset}
          className="flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium text-fg-secondary hover:text-fg-primary rounded-lg hover:bg-muted transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset to DMS 2015 Rights</span>
        </button>
      </div>
    </div>
  );
};
