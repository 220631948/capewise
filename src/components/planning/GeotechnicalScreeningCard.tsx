/**
 * ============================================================
 * FILE: src/components/planning/GeotechnicalScreeningCard.tsx
 * PURPOSE:
 *   Reusable interactive geotechnical and basement excavation screening
 *   card powered by GeotechnicalScreeningService. Displays indicative
 *   Cape Town bedrock lithology, NHBRC / SANS 10400-H site class, shoring
 *   method advisories, wellpoint dewatering alerts, PermitWise statutory
 *   gates, and fail-closed UNKNOWN_COVERAGE safe-harbor guidance.
 *
 * RESPONSIBILITIES:
 *   - Evaluate parcel coordinates, suburb, excavation depth, basement levels,
 *     retaining height, and terrain slope deterministically via
 *     GeotechnicalScreeningService.screenParcel()
 *   - Expose accessible form controls with semantic theme tokens
 *   - Render explicit PrEng / PrSciNat safe-harbor notice without ever
 *     emitting clearance badges
 *   - Support both standalone (/geotechnical) and embedded (ParcelDetailPage)
 *     modes, emitting state snapshots for URL query sync
 *
 * ARCHITECTURE ROLE:
 *   Shared planning/geotechnical UI component mounted in
 *   GeotechnicalScreenerPage (/geotechnical) and ParcelDetailPage.
 *
 * KEY ELEMENTS:
 *   - GeotechnicalScreeningCard (exported React.FC)
 *   - GeotechnicalStateSnapshot, GeotechnicalScreeningCardProps
 *   - CAPE_TOWN_GEOTECH_PRESETS
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/services/permitwise/GeotechnicalScreeningService
 *   - @/utils/geotechnicalScreenerUrl
 *
 * DATA FLOW:
 *   Input:  Initial coordinates, suburb, sg26, erf, excavation parameters,
 *           optional onStateChange callback
 *   Output: Deterministic geotechnical screening report and interactive controls
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created reusable GeotechnicalScreeningCard for /geotechnical
 *     and ParcelDetailPage.
 *
 * AI AGENT NOTES:
 *   - Use only semantic CSS tokens (bg-canvas, bg-elevated, bg-muted,
 *     text-fg-primary, text-fg-secondary, border-border-default,
 *     border-border-control, surface-*, primary-*, state-*, --focus-ring).
 *   - Never use border-border-default on <button> elements; use border-border-control.
 *   - Never display clearance badges or internal engineering jargon.
 * ============================================================
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowUpRight,
  Compass,
  Droplets,
  Info,
  Layers,
  Mountain,
  ShieldAlert,
  Shovel,
} from 'lucide-react';
import {
  GeotechnicalScreeningService,
  type DewateringSeverity,
  type GeotechnicalScreeningResult,
} from '@/services/permitwise/GeotechnicalScreeningService';
import { buildGeotechnicalPath } from '@/utils/geotechnicalScreenerUrl';

export interface GeotechnicalPreset {
  readonly id: string;
  readonly label: string;
  readonly suburb: string;
  readonly coordinates: readonly [number, number];
  readonly elevationM: number;
  readonly slopePercentage: number;
  readonly excavationDepthM: number;
  readonly basementLevels: number;
  readonly retainingHeightM: number;
}

export const CAPE_TOWN_GEOTECH_PRESETS: readonly GeotechnicalPreset[] = [
  {
    id: 'sea-point',
    label: 'Sea Point (Malmesbury Shale)',
    suburb: 'Sea Point',
    coordinates: [18.389, -33.917],
    elevationM: 18,
    slopePercentage: 12,
    excavationDepthM: 6.4,
    basementLevels: 2,
    retainingHeightM: 1.8,
  },
  {
    id: 'claremont',
    label: 'Claremont (Residual Clay)',
    suburb: 'Claremont',
    coordinates: [18.464, -33.98],
    elevationM: 28,
    slopePercentage: 6,
    excavationDepthM: 6.0,
    basementLevels: 2,
    retainingHeightM: 1.2,
  },
  {
    id: 'philippi-cape-flats',
    label: 'Philippi / Cape Flats Sand',
    suburb: 'Philippi',
    coordinates: [18.56, -34.015],
    elevationM: 14,
    slopePercentage: 2,
    excavationDepthM: 3.5,
    basementLevels: 1,
    retainingHeightM: 0.5,
  },
  {
    id: 'camps-bay',
    label: 'Camps Bay (Granite / Steep Slope)',
    suburb: 'Camps Bay',
    coordinates: [18.378, -33.951],
    elevationM: 65,
    slopePercentage: 28,
    excavationDepthM: 4.5,
    basementLevels: 1,
    retainingHeightM: 2.4,
  },
  {
    id: 'rural-wc',
    label: 'Rural Western Cape (Unmapped)',
    suburb: 'Worcester',
    coordinates: [19.44, -33.65],
    elevationM: 220,
    slopePercentage: 8,
    excavationDepthM: 3.0,
    basementLevels: 1,
    retainingHeightM: 1.0,
  },
];

export interface GeotechnicalStateSnapshot {
  sg26?: string;
  erf?: string;
  suburb?: string;
  depth: number;
  basements: number;
  retaining: number;
  slope: number;
  lng: number | null;
  lat: number | null;
}

export interface GeotechnicalScreeningCardProps {
  initialCoordinates?: readonly [number, number] | null;
  initialSuburb?: string;
  initialSg26?: string;
  initialErf?: string;
  initialElevationM?: number | null;
  initialSlopePercentage?: number;
  initialExcavationDepthM?: number;
  initialBasementLevels?: number;
  initialRetainingHeightM?: number;
  /** Compact embedded mode for ParcelDetailPage with deep link to /geotechnical. */
  embedded?: boolean;
  onStateChange?: (snapshot: GeotechnicalStateSnapshot) => void;
}

function getDewateringBadgeClasses(severity: DewateringSeverity): string {
  switch (severity) {
    case 'CRITICAL':
      return 'bg-state-error/15 text-state-error border-state-error/40';
    case 'REQUIRED':
    case 'WATCH':
      return 'bg-state-warning/15 text-state-warning border-state-warning/40';
    case 'UNKNOWN':
      return 'bg-surface-200 text-fg-secondary border-border-default';
    default:
      return 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/30';
  }
}

function getSiteClassBadgeClasses(result: GeotechnicalScreeningResult): string {
  if (result.status === 'UNKNOWN_COVERAGE') {
    return 'bg-surface-200 text-fg-secondary border-border-default';
  }
  if (result.isHighRiskFoundation) {
    return 'bg-state-error/15 text-state-error border-state-error/40';
  }
  if (result.siteClass === 'R') {
    return 'bg-primary-500/15 text-primary-600 dark:text-primary-400 border-primary-500/30';
  }
  return 'bg-state-warning/15 text-state-warning border-state-warning/40';
}

export const GeotechnicalScreeningCard: React.FC<GeotechnicalScreeningCardProps> = ({
  initialCoordinates,
  initialSuburb,
  initialSg26,
  initialErf,
  initialElevationM = null,
  initialSlopePercentage = 8,
  initialExcavationDepthM = 3.5,
  initialBasementLevels = 1,
  initialRetainingHeightM = 1.0,
  embedded = false,
  onStateChange,
}) => {
  const idPrefix = useId();
  const [lngInput, setLngInput] = useState<string>(
    initialCoordinates ? String(initialCoordinates[0]) : '18.389'
  );
  const [latInput, setLatInput] = useState<string>(
    initialCoordinates ? String(initialCoordinates[1]) : '-33.917'
  );
  const [suburb, setSuburb] = useState<string>(initialSuburb ?? 'Sea Point');
  const [elevationM, setElevationM] = useState<number | null>(initialElevationM);
  const [excavationDepthM, setExcavationDepthM] = useState<number>(initialExcavationDepthM);
  const [basementLevels, setBasementLevels] = useState<number>(initialBasementLevels);
  const [retainingHeightM, setRetainingHeightM] = useState<number>(initialRetainingHeightM);
  const [slopePercentage, setSlopePercentage] = useState<number>(initialSlopePercentage);

  const parsedCoords = useMemo<[number, number] | null>(() => {
    const lng = Number(lngInput);
    const lat = Number(latInput);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    return [lng, lat];
  }, [lngInput, latInput]);

  const screening = useMemo(
    () =>
      GeotechnicalScreeningService.screenParcel({
        coordinates: parsedCoords,
        suburb: suburb.trim() || null,
        elevationM,
        slopePercentage,
        excavationDepthM,
        basementLevels,
        retainingHeightM,
      }),
    [
      parsedCoords,
      suburb,
      elevationM,
      slopePercentage,
      excavationDepthM,
      basementLevels,
      retainingHeightM,
    ]
  );

  useEffect(() => {
    if (!onStateChange) return;
    onStateChange({
      sg26: initialSg26,
      erf: initialErf,
      suburb: suburb.trim() || undefined,
      depth: excavationDepthM,
      basements: basementLevels,
      retaining: retainingHeightM,
      slope: slopePercentage,
      lng: parsedCoords ? parsedCoords[0] : null,
      lat: parsedCoords ? parsedCoords[1] : null,
    });
  }, [
    onStateChange,
    initialSg26,
    initialErf,
    suburb,
    excavationDepthM,
    basementLevels,
    retainingHeightM,
    slopePercentage,
    parsedCoords,
  ]);

  const applyPreset = (preset: GeotechnicalPreset) => {
    setLngInput(String(preset.coordinates[0]));
    setLatInput(String(preset.coordinates[1]));
    setSuburb(preset.suburb);
    setElevationM(preset.elevationM);
    setSlopePercentage(preset.slopePercentage);
    setExcavationDepthM(preset.excavationDepthM);
    setBasementLevels(preset.basementLevels);
    setRetainingHeightM(preset.retainingHeightM);
  };

  const fullScreenerHref = useMemo(
    () =>
      buildGeotechnicalPath({
        sg26: initialSg26,
        erf: initialErf,
        suburb: suburb.trim() || undefined,
        depth: excavationDepthM,
        basements: basementLevels,
        retaining: retainingHeightM,
        slope: slopePercentage,
        lng: parsedCoords ? parsedCoords[0] : undefined,
        lat: parsedCoords ? parsedCoords[1] : undefined,
      }),
    [
      initialSg26,
      initialErf,
      suburb,
      excavationDepthM,
      basementLevels,
      retainingHeightM,
      slopePercentage,
      parsedCoords,
    ]
  );

  return (
    <section
      aria-label="Geotechnical and basement excavation screening"
      className="rounded-xl border border-border-default bg-elevated p-5 sm:p-6 shadow-sm space-y-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-default pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Mountain className="w-5 h-5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <h2 className="text-lg font-display font-semibold text-fg-primary">
              Geotechnical &amp; Basement Excavation Screener
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-fg-secondary">
            Indicative Cape Town bedrock lithology, NHBRC / SANS 10400-H site class, shoring
            guidance, wellpoint dewatering triggers, and DMS Item 126 retaining wall screening.
          </p>
          {(initialErf || initialSg26) && (
            <p className="text-xs font-mono text-fg-secondary">
              {initialErf ? `Erf ${initialErf}` : ''}
              {initialErf && initialSg26 ? ' · ' : ''}
              {initialSg26 ? `SG26 ${initialSg26}` : ''}
              {suburb ? ` · ${suburb}` : ''}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${getSiteClassBadgeClasses(
              screening
            )}`}
          >
            {screening.status === 'UNKNOWN_COVERAGE'
              ? 'UNKNOWN_COVERAGE'
              : `Indicative Class ${screening.siteClass}`}
          </span>
          {embedded && (
            <Link
              to={fullScreenerHref}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3 py-2 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Open Full Screener
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>

      {/* Cape Town Quick Scenarios (shown in standalone mode) */}
      {!embedded && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
            Sample Cape Town Geological Profiles
          </p>
          <div className="flex flex-wrap gap-2">
            {CAPE_TOWN_GEOTECH_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                className="inline-flex min-h-[44px] items-center rounded-lg border border-border-control bg-canvas px-3 py-2 text-xs font-medium text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Interactive Excavation & Site Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {!embedded && (
          <>
            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-suburb`}
                className="block text-xs font-semibold text-fg-primary"
              >
                Suburb / Catchment
              </label>
              <input
                id={`${idPrefix}-suburb`}
                type="text"
                value={suburb}
                onChange={(e) => setSuburb(e.target.value)}
                placeholder="e.g. Sea Point, Claremont, Philippi"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-lng`}
                className="block text-xs font-semibold text-fg-primary"
              >
                Longitude (EPSG:4326)
              </label>
              <input
                id={`${idPrefix}-lng`}
                type="number"
                step="0.001"
                value={lngInput}
                onChange={(e) => setLngInput(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-lat`}
                className="block text-xs font-semibold text-fg-primary"
              >
                Latitude (EPSG:4326)
              </label>
              <input
                id={`${idPrefix}-lat`}
                type="number"
                step="0.001"
                value={latInput}
                onChange={(e) => setLatInput(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>
          </>
        )}

        <div className="space-y-1.5">
          <label
            htmlFor={`${idPrefix}-depth`}
            className="block text-xs font-semibold text-fg-primary"
          >
            Planned Excavation Depth (m)
          </label>
          <input
            id={`${idPrefix}-depth`}
            type="number"
            min={0}
            max={30}
            step={0.5}
            value={excavationDepthM}
            onChange={(e) => setExcavationDepthM(Math.max(0, Number(e.target.value) || 0))}
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={`${idPrefix}-basements`}
            className="block text-xs font-semibold text-fg-primary"
          >
            Basement Levels (0–6)
          </label>
          <input
            id={`${idPrefix}-basements`}
            type="number"
            min={0}
            max={6}
            step={1}
            value={basementLevels}
            onChange={(e) =>
              setBasementLevels(Math.min(6, Math.max(0, Math.floor(Number(e.target.value) || 0))))
            }
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={`${idPrefix}-retaining`}
            className="block text-xs font-semibold text-fg-primary"
          >
            Retaining Structure Height (m)
          </label>
          <input
            id={`${idPrefix}-retaining`}
            type="number"
            min={0}
            max={20}
            step={0.2}
            value={retainingHeightM}
            onChange={(e) => setRetainingHeightM(Math.max(0, Number(e.target.value) || 0))}
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={`${idPrefix}-slope`}
            className="block text-xs font-semibold text-fg-primary"
          >
            Terrain Slope (% Grade)
          </label>
          <input
            id={`${idPrefix}-slope`}
            type="number"
            min={0}
            max={100}
            step={1}
            value={slopePercentage}
            onChange={(e) =>
              setSlopePercentage(Math.min(100, Math.max(0, Number(e.target.value) || 0)))
            }
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          />
        </div>
      </div>

      {/* Fail-Closed UNKNOWN_COVERAGE Alert */}
      {screening.status === 'UNKNOWN_COVERAGE' && (
        <div
          role="status"
          className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-4 space-y-2"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-fg-primary">
            <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" aria-hidden="true" />
            <span>Unmapped Geological Coverage (Fail-Closed Status: UNKNOWN_COVERAGE)</span>
          </div>
          <p className="text-xs text-fg-secondary leading-relaxed">
            {screening.siteClassRationale} {screening.foundationGuidance}
          </p>
        </div>
      )}

      {/* Summary Metric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Bedrock & Lithology */}
        <div className="rounded-lg border border-border-default bg-canvas p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-secondary">
            <Layers className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <span>Regional Geological Formation</span>
          </div>
          <p className="text-base font-semibold text-fg-primary">
            {screening.geologicalUnit ? screening.geologicalUnit.name : 'Unmapped Outside Cape Town'}
          </p>
          <p className="text-xs text-fg-secondary leading-relaxed">
            {screening.geologicalUnit
              ? screening.geologicalUnit.lithologySummary
              : 'Commission a site-specific PrEng or PrSciNat geotechnical investigation to establish local lithology and bedrock depth.'}
          </p>
          {screening.geologicalUnit && (
            <p className="text-xs font-mono text-fg-secondary">
              Typical bedrock horizon: {screening.geologicalUnit.typicalBedrockDepthM}
            </p>
          )}
        </div>

        {/* NHBRC / SANS 10400-H Site Class */}
        <div className="rounded-lg border border-border-default bg-canvas p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-secondary">
            <Compass className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <span>Indicative NHBRC / SANS 10400-H Site Class</span>
          </div>
          <p className="text-base font-semibold text-fg-primary">{screening.siteClassLabel}</p>
          <p className="text-xs text-fg-secondary leading-relaxed">
            {screening.siteClassRationale}
          </p>
          <p className="text-xs text-fg-primary font-medium">{screening.foundationGuidance}</p>
        </div>

        {/* Shoring Method Guidance */}
        <div className="rounded-lg border border-border-default bg-canvas p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-secondary">
            <Shovel className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <span>Shoring &amp; Lateral Support Advisory</span>
          </div>
          <p className="text-base font-semibold text-fg-primary">
            {screening.shoringAdvisory.label}
          </p>
          <p className="text-xs text-fg-secondary leading-relaxed">
            {screening.shoringAdvisory.rationale}
          </p>
          <ul className="space-y-1 pt-1">
            {screening.shoringAdvisory.monitoringNotes.map((note, idx) => (
              <li key={idx} className="text-xs text-fg-secondary flex items-start gap-1.5">
                <span aria-hidden="true">&bull;</span>
                <span>{note}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Dewatering Alert */}
        <div className="rounded-lg border border-border-default bg-canvas p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-secondary">
              <Droplets
                className="w-4 h-4 text-primary-600 dark:text-primary-400"
                aria-hidden="true"
              />
              <span>Water Table &amp; Dewatering Risk</span>
            </div>
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getDewateringBadgeClasses(
                screening.dewateringAlert.severity
              )}`}
            >
              {screening.dewateringAlert.severity}
            </span>
          </div>
          <p className="text-xs font-mono text-fg-secondary">
            Estimated water table:{' '}
            {screening.dewateringAlert.estimatedWaterTableDepthM !== null
              ? `~${screening.dewateringAlert.estimatedWaterTableDepthM.toFixed(1)} m (${screening.dewateringAlert.waterTableDepthBand})`
              : screening.dewateringAlert.waterTableDepthBand}
          </p>
          <p className="text-xs text-fg-secondary leading-relaxed">
            {screening.dewateringAlert.summary}
          </p>
          <ul className="space-y-1 pt-1">
            {screening.dewateringAlert.recommendations.map((rec, idx) => (
              <li key={idx} className="text-xs text-fg-secondary flex items-start gap-1.5">
                <span aria-hidden="true">&bull;</span>
                <span>{rec}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* PermitWise Statutory Gates */}
      <div className="rounded-lg border border-border-default bg-canvas p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-secondary">
          <ShieldAlert className="w-4 h-4 text-state-warning" aria-hidden="true" />
          <span>PermitWise Statutory Gates ({screening.statutoryTriggers.length})</span>
        </div>

        {screening.statutoryTriggers.length === 0 ? (
          <p className="text-xs text-fg-secondary leading-relaxed">
            No additional DMS Item 126 retaining (&gt;1.5 m), steep slope (&gt;25%), or dewatering
            conditional gates triggered by the current inputs. Site-specific PrEng / PrSciNat
            geotechnical verification under SANS 10400-H remains mandatory prior to plan submission.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {screening.statutoryTriggers.map((trigger) => (
              <li
                key={trigger.code}
                className="rounded-lg border border-state-warning/35 bg-state-warning/10 p-3 space-y-1"
              >
                <p className="text-xs font-semibold text-fg-primary">{trigger.title}</p>
                <p className="text-xs font-mono text-fg-secondary">{trigger.statute}</p>
                <p className="text-xs text-fg-secondary leading-relaxed">{trigger.notice}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Explicit Safe-Harbor Disclaimer */}
      <div className="rounded-lg border border-border-default bg-muted p-4 flex items-start gap-3">
        <Info className="w-4 h-4 text-fg-secondary shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-xs text-fg-secondary leading-relaxed">{screening.safeHarborNotice}</p>
      </div>
    </section>
  );
};
