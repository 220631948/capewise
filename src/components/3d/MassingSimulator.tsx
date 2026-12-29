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

import React, { useEffect, useId, useMemo, useState } from 'react';
import { Sun, Building, RotateCcw, AlertTriangle, Compass } from 'lucide-react';
import { calculateStatutoryBulk, getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';
import { cn } from '@/lib/utils';
import { computeIsometricMassingScene, toSvgPoints } from './isometricMassingMath';

export interface MassingSimulatorProps {
  parcelAreaM2?: number;
  zoningCode?: string;
  erfNumber?: string;
  className?: string;
}

export const MassingSimulator: React.FC<MassingSimulatorProps> = ({
  parcelAreaM2 = 540,
  zoningCode = 'SR1',
  erfNumber = '1029',
  className,
}) => {
  const controlIdPrefix = useId();

  // Baseline DMS 2015 params
  const baseParams = useMemo(() => getDmsZoningParams(zoningCode), [zoningCode]);
  const baseBulk = useMemo(
    () => calculateStatutoryBulk({ parcelAreaM2, zoningCode }),
    [parcelAreaM2, zoningCode]
  );

  // User simulation overrides
  const [simHeight, setSimHeight] = useState<number>(baseBulk.maxPermissibleHeightMeters);
  const [simCoverage, setSimCoverage] = useState<number>(baseBulk.maxCoveragePercent);
  const [streetSetback, setStreetSetback] = useState<number>(baseParams.setbacks.streetMeters);
  const [commonSetback, setCommonSetback] = useState<number>(baseParams.setbacks.commonBoundaryMeters);
  const [solarHour, setSolarHour] = useState<number>(12); // Solar hour (12 = solar noon)
  const [solarMonth, setSolarMonth] = useState<number>(6); // 6 = June (Winter solstice, longest shadow)

  // Reset simulator sliders to statutory defaults whenever the target parcel changes
  useEffect(() => {
    setSimHeight(baseBulk.maxPermissibleHeightMeters);
    setSimCoverage(baseBulk.maxCoveragePercent);
    setStreetSetback(baseParams.setbacks.streetMeters);
    setCommonSetback(baseParams.setbacks.commonBoundaryMeters);
    setSolarHour(12);
    setSolarMonth(6);
  }, [
    erfNumber,
    parcelAreaM2,
    zoningCode,
    baseBulk.maxPermissibleHeightMeters,
    baseBulk.maxCoveragePercent,
    baseParams.setbacks.streetMeters,
    baseParams.setbacks.commonBoundaryMeters,
  ]);

  // Isometric SVG scene & setback-constrained footprint + Southern Hemisphere solar shadow
  const scene = useMemo(
    () =>
      computeIsometricMassingScene({
        parcelAreaM2,
        simHeightM: simHeight,
        statutoryHeightCapM: baseBulk.maxPermissibleHeightMeters,
        simCoveragePct: simCoverage,
        streetSetbackM: streetSetback,
        commonSetbackM: commonSetback,
        solarHour,
        solarMonth,
      }),
    [
      parcelAreaM2,
      simHeight,
      baseBulk.maxPermissibleHeightMeters,
      simCoverage,
      streetSetback,
      commonSetback,
      solarHour,
      solarMonth,
    ]
  );

  const { solarAltitudeDeg, shadowLengthMultiplier, shadowDirection } = scene.solar;

  // Recalculate simulated bulk using setback-constrained footprint
  const simStoreys = Math.max(1, Math.floor(simHeight / 3.0));
  const simGfa = useMemo(() => {
    return Math.round(scene.effectiveFootprintM2 * simStoreys);
  }, [scene.effectiveFootprintM2, simStoreys]);

  const simFar = useMemo(() => {
    return Math.round((simGfa / Math.max(1, parcelAreaM2)) * 100) / 100;
  }, [simGfa, parcelAreaM2]);

  const handleReset = () => {
    setSimHeight(baseBulk.maxPermissibleHeightMeters);
    setSimCoverage(baseBulk.maxCoveragePercent);
    setStreetSetback(baseParams.setbacks.streetMeters);
    setCommonSetback(baseParams.setbacks.commonBoundaryMeters);
    setSolarHour(12);
    setSolarMonth(6);
  };

  const svgAriaLabel = `Indicative schematic isometric 3D massing preview for ERF ${erfNumber} (${zoningCode}): building height ${simHeight} metres (${simStoreys} storeys) against ${baseBulk.maxPermissibleHeightMeters} metre statutory cap, effective site coverage ${scene.effectiveCoveragePct}% (${scene.effectiveFootprintM2} square metres) with ${streetSetback} metre street setback and ${commonSetback} metre common boundary setback, casting a ${scene.shadowLengthM} metre shadow toward ${shadowDirection}.`;

  const heightSliderId = `${controlIdPrefix}-height`;
  const coverageSliderId = `${controlIdPrefix}-coverage`;
  const streetSetbackSliderId = `${controlIdPrefix}-street-setback`;
  const commonSetbackSliderId = `${controlIdPrefix}-common-setback`;
  const solarHourSliderId = `${controlIdPrefix}-solar-hour`;
  const solarMonthSliderId = `${controlIdPrefix}-solar-month`;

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

      {/* Embedded Isometric 3D Schematic Massing Preview (Pure SVG) */}
      <div className="rounded-lg border border-border-default bg-surface-100 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-fg-primary">
            <Compass className="w-3.5 h-3.5 text-primary-600" />
            <span>Indicative Schematic Envelope</span>
          </div>
          <span className="text-caption font-mono text-fg-secondary">
            {scene.exceedsStatutoryHeight
              ? `+${(simHeight - baseBulk.maxPermissibleHeightMeters).toFixed(1)}m above DMS cap`
              : `Within ${baseBulk.maxPermissibleHeightMeters}m DMS cap`}
          </span>
        </div>

        <svg
          viewBox={`0 0 ${scene.viewWidth} ${scene.viewHeight}`}
          role="img"
          aria-label={svgAriaLabel}
          className="w-full h-auto max-h-56 rounded-md bg-surface-50 border border-border-default"
        >
          {/* Parcel Ground Plane */}
          <polygon
            data-testid="iso-parcel-boundary"
            points={toSvgPoints(scene.parcelPolygon)}
            className="fill-surface-200 stroke-surface-400"
            strokeWidth={1.25}
          />

          {/* Buildable Setback Envelope */}
          <polygon
            data-testid="iso-setback-boundary"
            points={toSvgPoints(scene.setbackPolygon)}
            className="fill-primary-500/10 stroke-primary-600"
            strokeWidth={1.1}
            strokeDasharray="4 3"
          />

          {/* Southern Hemisphere Ground Shadow Polygon */}
          <polygon
            data-testid="iso-shadow-polygon"
            points={toSvgPoints(scene.shadowPolygon)}
            className="fill-surface-800/25 stroke-surface-600/40"
            strokeWidth={0.75}
          />

          {/* Statutory Height Cap Vertical Reference Edges */}
          <g data-testid="iso-statutory-cap">
            {scene.statutoryCapVerticals.map(([p1, p2], idx) => (
              <line
                key={`cap-v-${idx}`}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                className="stroke-state-warning/60"
                strokeWidth={0.9}
                strokeDasharray="3 3"
              />
            ))}
          </g>

          {/* Extruded Building Left Facade */}
          <polygon
            data-testid="iso-building-left"
            points={toSvgPoints(scene.buildingLeftFace)}
            className={cn(
              scene.exceedsStatutoryHeight
                ? 'fill-state-warning/70 stroke-state-warning'
                : 'fill-primary-600/85 stroke-primary-800'
            )}
            strokeWidth={1}
          />

          {/* Extruded Building Right Facade */}
          <polygon
            data-testid="iso-building-right"
            points={toSvgPoints(scene.buildingRightFace)}
            className={cn(
              scene.exceedsStatutoryHeight
                ? 'fill-state-warning/50 stroke-state-warning'
                : 'fill-primary-500/80 stroke-primary-700'
            )}
            strokeWidth={1}
          />

          {/* Storey Horizontal Bands */}
          <g data-testid="iso-storey-bands">
            {scene.storeyBands.map((band, idx) => (
              <React.Fragment key={`storey-${idx}`}>
                <line
                  x1={band.left[0].x}
                  y1={band.left[0].y}
                  x2={band.left[1].x}
                  y2={band.left[1].y}
                  className="stroke-surface-50/50"
                  strokeWidth={0.85}
                />
                <line
                  x1={band.right[0].x}
                  y1={band.right[0].y}
                  x2={band.right[1].x}
                  y2={band.right[1].y}
                  className="stroke-surface-50/40"
                  strokeWidth={0.85}
                />
              </React.Fragment>
            ))}
          </g>

          {/* Extruded Building Roof Face */}
          <polygon
            data-testid="iso-building-top"
            points={toSvgPoints(scene.buildingTopFace)}
            className={cn(
              scene.exceedsStatutoryHeight
                ? 'fill-state-warning/35 stroke-state-warning'
                : 'fill-primary-300/90 stroke-primary-700'
            )}
            strokeWidth={1}
          />

          {/* Statutory Height Cap Top Wireframe */}
          <polygon
            data-testid="iso-statutory-cap-top"
            points={toSvgPoints(scene.statutoryCapTopPolygon)}
            fill="none"
            className="stroke-state-warning"
            strokeWidth={1.35}
            strokeDasharray="5 3"
          />

          {/* Street Edge Indicator */}
          <text
            x={scene.streetEdgeMidpoint.x}
            y={scene.streetEdgeMidpoint.y}
            textAnchor="middle"
            className="fill-surface-600 text-caption font-mono"
            fontSize="9"
          >
            STREET ({streetSetback.toFixed(1)}m)
          </text>

          {/* North Compass Arrow */}
          <g aria-hidden="true">
            <line
              x1={scene.northArrowOrigin.x}
              y1={scene.northArrowOrigin.y}
              x2={scene.northArrowTip.x}
              y2={scene.northArrowTip.y}
              className="stroke-primary-600"
              strokeWidth={1.5}
            />
            <circle
              cx={scene.northArrowTip.x}
              cy={scene.northArrowTip.y}
              r={2.2}
              className="fill-primary-600"
            />
            <text
              x={scene.northArrowTip.x + 6}
              y={scene.northArrowTip.y + 2}
              className="fill-surface-700 font-mono font-bold"
              fontSize="9"
            >
              N
            </text>
          </g>
        </svg>

        <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-fg-secondary">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-primary-500 inline-block" />
              <span>Mass ({simHeight}m)</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-0.5 border-t-2 border-dashed border-state-warning inline-block" />
              <span>DMS Cap ({baseBulk.maxPermissibleHeightMeters}m)</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-surface-800/30 inline-block" />
              <span>Shadow ({shadowDirection})</span>
            </span>
          </div>
          <span>Schematic proportion only · Not surveyed cadastre</span>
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
              <span className="font-bold">{baseBulk.maxPermissibleHeightMeters}m</span>
            </div>
            <div className="flex justify-between">
              <span>Coverage:</span>
              <span className="font-bold">{baseBulk.maxCoveragePercent}% ({baseBulk.maxCoverageFootprintM2}m²)</span>
            </div>
            <div className="flex justify-between">
              <span>Permissible GFA:</span>
              <span className="font-bold">{baseBulk.gfaM2} m²</span>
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
              <span className="font-bold">
                {scene.effectiveCoveragePct}% ({scene.effectiveFootprintM2}m²)
              </span>
            </div>
            <div className="flex justify-between">
              <span>Simulated GFA / FAR:</span>
              <span className="font-bold">{simGfa} m² ({simFar} FAR)</span>
            </div>
            <div className="flex justify-between">
              <span>Buildable Extent:</span>
              <span className="font-bold">{scene.buildableAreaM2} m²</span>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Sliders */}
      <div className="space-y-3 pt-2 border-t border-border-default text-xs">
        <div>
          <div className="flex justify-between mb-1">
            <label htmlFor={heightSliderId} className="font-medium">Building Height (m)</label>
            <span className="font-mono text-primary-600 font-semibold">{simHeight}m ({simStoreys} storeys)</span>
          </div>
          <input
            id={heightSliderId}
            type="range"
            min={4}
            max={40}
            step={1}
            value={simHeight}
            onChange={(e) => setSimHeight(Number(e.target.value))}
            className="w-full accent-primary-600 cursor-pointer min-h-[44px]"
            aria-label="Simulate building height in metres"
          />
        </div>

        <div>
          <div className="flex justify-between mb-1">
            <label htmlFor={coverageSliderId} className="font-medium">Site Coverage (%)</label>
            <span className="font-mono text-primary-600 font-semibold">
              {simCoverage}%{scene.isSetbackConstrained ? ` (${scene.effectiveCoveragePct}% net)` : ''}
            </span>
          </div>
          <input
            id={coverageSliderId}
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

        {/* Boundary Setback Sliders */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="flex justify-between mb-1">
              <label htmlFor={streetSetbackSliderId} className="font-medium">Street Setback (m)</label>
              <span className="font-mono text-primary-600 font-semibold">{streetSetback.toFixed(1)}m</span>
            </div>
            <input
              id={streetSetbackSliderId}
              type="range"
              min={0}
              max={10}
              step={0.5}
              value={streetSetback}
              onChange={(e) => setStreetSetback(Number(e.target.value))}
              className="w-full accent-primary-600 cursor-pointer min-h-[44px]"
              aria-label="Simulate street boundary setback in metres"
            />
          </div>

          <div>
            <div className="flex justify-between mb-1">
              <label htmlFor={commonSetbackSliderId} className="font-medium">Common Setback (m)</label>
              <span className="font-mono text-primary-600 font-semibold">{commonSetback.toFixed(1)}m</span>
            </div>
            <input
              id={commonSetbackSliderId}
              type="range"
              min={0}
              max={8}
              step={0.5}
              value={commonSetback}
              onChange={(e) => setCommonSetback(Number(e.target.value))}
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
              <label htmlFor={solarHourSliderId} className="text-surface-500 block mb-1">Time of Day (Hour: {solarHour}:00)</label>
              <input
                id={solarHourSliderId}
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
              <label htmlFor={solarMonthSliderId} className="text-surface-500 block mb-1">Season Month ({solarMonth === 6 ? 'Winter Solstice' : solarMonth === 12 ? 'Summer Solstice' : `Month ${solarMonth}`})</label>
              <input
                id={solarMonthSliderId}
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
            Estimated shadow length: <span className="font-semibold text-fg-primary font-mono">{scene.shadowLengthM.toFixed(1)}m</span> ({shadowLengthMultiplier}× height) casting toward {shadowDirection}.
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
