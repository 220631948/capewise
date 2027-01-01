/**
 * ============================================================
 * FILE: src/components/planning/AviationAirspaceCard.tsx
 * PURPOSE:
 *   Interactive parcel-level SACAA Part 139 Obstacle Limitation Surface (OLS),
 *   registered helipad obstacle cone, and SACAA Part 101 RPAS pre-screening
 *   card rendered inside ParcelPlanningTab on /app/map.
 *
 * RESPONSIBILITIES:
 *   - Reuse the parcel ground elevation in meters AMSL surfaced by PropertyTab
 *   - Allow instant-feedback entry of proposed building height (m) and temporary
 *     tower crane height (m) without debouncing
 *   - Display deterministic OLS ceiling AMSL, effective AGL cap, and DMS vs
 *     aviation height cap comparison (including GB5/GB6/GB7/MU3/CO2 helipad flags)
 *   - Display SACAA Part 101 RPAS zone classification and nearest aerodrome/helipad
 *     distances
 *   - Fail closed visibly to UNKNOWN_COVERAGE when ground elevation AMSL is
 *     missing or coordinates are invalid/out-of-coverage
 *   - Always render the mandatory SACAA/ATNS statutory advisory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Planning intelligence presentation component mounted inside
 *   `src/components/planning/ParcelPlanningTab.tsx`.
 *
 * KEY ELEMENTS:
 *   - AviationAirspaceCard (exported React.FC)
 *   - AviationAirspaceCardProps
 *   - resolveParcelElevationAmslM()
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/types/spatial (ErfRecord)
 *   - @/services/planning/AviationAirspaceScreeningService
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk)
 *
 * DATA FLOW:
 *   Input:
 *     feature: ErfRecord, optional elevationAmslM?: number | null, user height inputs
 *   Output:
 *     Deterministic aviation OLS, helipad, and RPAS pre-screening UI card
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created using semantic CSS tokens only (surface-*, primary-*,
 *     state-*, fg-*, border-default, bg-elevated, bg-muted, focus-ring).
 *
 * AI AGENT NOTES:
 *   - Never use raw hex colors, white/black/slate/zinc/indigo classes, or
 *     state-text opacity dimming so `npm run ui:tokens` stays green.
 *   - Maintain >=44px interactive targets and accessible labels for WCAG AA.
 * ============================================================
 */

import React, { useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Info,
  Plane,
  Radio,
  ShieldAlert,
} from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import {
  AviationAirspaceScreeningService,
  type AviationAirspaceScreeningResult,
  type AviationOverallVerdict,
} from '@/services/planning/AviationAirspaceScreeningService';
import { calculateStatutoryBulk } from '@/services/ZoningEnvelopeMassingService';

export interface AviationAirspaceCardProps {
  feature: ErfRecord;
  /** Parcel ground elevation in meters AMSL (reused from drawer DEM/elevation fetch) */
  elevationAmslM?: number | null;
  /** Optional initial proposed building height in meters AGL */
  initialProposedHeightM?: number;
  /** Optional initial temporary crane height in meters AGL */
  initialCraneHeightM?: number;
  className?: string;
}

export function resolveParcelElevationAmslM(
  feature: ErfRecord,
  propElevation?: number | null,
): number | null {
  if (typeof propElevation === 'number' && Number.isFinite(propElevation)) {
    return propElevation;
  }
  const featAny = feature as unknown as Record<string, unknown>;
  const props = feature.properties as Record<string, unknown> | undefined;
  const candidate =
    featAny.elevationAmslM ??
    featAny.elevation ??
    props?.elevationAmslM ??
    props?.elevation ??
    null;
  if (typeof candidate === 'number' && Number.isFinite(candidate)) {
    return candidate;
  }
  if (typeof candidate === 'string' && candidate.trim() !== '') {
    const parsed = Number(candidate.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function resolveParcelCoord(feature: ErfRecord): [number, number] | null {
  const featAny = feature as unknown as Record<string, unknown>;
  const lng =
    feature.center?.lng ??
    (typeof featAny.centroidLng === 'number' ? featAny.centroidLng : undefined) ??
    (Array.isArray(featAny.lngLat) ? (featAny.lngLat[0] as number | undefined) : undefined);
  const lat =
    feature.center?.lat ??
    (typeof featAny.centroidLat === 'number' ? featAny.centroidLat : undefined) ??
    (Array.isArray(featAny.lngLat) ? (featAny.lngLat[1] as number | undefined) : undefined);
  if (typeof lng === 'number' && typeof lat === 'number' && Number.isFinite(lng) && Number.isFinite(lat)) {
    return [lng, lat];
  }
  return null;
}

function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }
  return `${Math.round(meters)} m`;
}

function formatRpasZoneLabel(zoneClass: AviationAirspaceScreeningResult['rpas']['zoneClass']): string {
  switch (zoneClass) {
    case 'AERODROME_EXCLUSION_10KM':
      return '10 km Aerodrome Exclusion';
    case 'HELIPAD_BUFFER_RESTRICTED':
      return 'Helipad Buffer Restricted';
    case 'RESTRICTED_AIRSPACE':
      return 'Restricted No-Drone Zone';
    case 'STANDARD_PART_101_120M_AGL':
      return 'Standard Part 101 (120 m AGL)';
    case 'UNKNOWN_COVERAGE':
    default:
      return 'UNKNOWN_COVERAGE';
  }
}

const VERDICT_META: Record<
  AviationOverallVerdict,
  {
    badgeLabel: string;
    badgeClass: string;
    icon: typeof ShieldAlert;
    iconClass: string;
  }
> = {
  CONSTRAINT_IDENTIFIED: {
    badgeLabel: 'OLS / Cone Breach',
    badgeClass: 'bg-state-error-bg text-state-error border-state-error-border',
    icon: ShieldAlert,
    iconClass: 'text-state-error',
  },
  REVIEW_REQUIRED: {
    badgeLabel: 'SACAA / ATNS Review',
    badgeClass: 'bg-state-warning-bg text-state-warning border-state-warning-border',
    icon: AlertTriangle,
    iconClass: 'text-state-warning',
  },
  WITHIN_LIMITS: {
    badgeLabel: 'Within Modeled Limits',
    badgeClass: 'bg-state-success-bg text-state-success border-state-success-border',
    icon: CheckCircle2,
    iconClass: 'text-state-success',
  },
  UNKNOWN_COVERAGE: {
    badgeLabel: 'UNKNOWN_COVERAGE',
    badgeClass: 'bg-muted text-fg-secondary border-border-default',
    icon: HelpCircle,
    iconClass: 'text-fg-secondary',
  },
};

export const AviationAirspaceCard: React.FC<AviationAirspaceCardProps> = ({
  feature,
  elevationAmslM,
  initialProposedHeightM = 15,
  initialCraneHeightM = 0,
  className = '',
}) => {
  const buildingInputId = useId();
  const craneInputId = useId();
  const headingId = useId();

  const [proposedHeightInput, setProposedHeightInput] = useState<string>(
    String(initialProposedHeightM),
  );
  const [craneHeightInput, setCraneHeightInput] = useState<string>(String(initialCraneHeightM));

  const parsedBuildingHeightM = useMemo(() => {
    const val = Number(proposedHeightInput);
    return Number.isFinite(val) && val >= 0 ? val : 0;
  }, [proposedHeightInput]);

  const parsedCraneHeightM = useMemo(() => {
    const val = Number(craneHeightInput);
    return Number.isFinite(val) && val >= 0 ? val : 0;
  }, [craneHeightInput]);

  const resolvedElevation = useMemo(
    () => resolveParcelElevationAmslM(feature, elevationAmslM),
    [feature, elevationAmslM],
  );

  const resolvedCoord = useMemo(() => resolveParcelCoord(feature), [feature]);
  const zoningCode = feature.zoning ?? feature.zoningCategory ?? null;

  const screening = useMemo(() => {
    const featAny = feature as unknown as Record<string, unknown>;
    const geom =
      featAny.geometry &&
      typeof featAny.geometry === 'object' &&
      ((featAny.geometry as { type?: string }).type === 'Polygon' ||
        (featAny.geometry as { type?: string }).type === 'MultiPolygon')
        ? (featAny.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon)
        : null;

    return AviationAirspaceScreeningService.screenParcel({
      coordinates: resolvedCoord,
      geometry: geom,
      groundElevationAmslM: resolvedElevation,
      proposedHeightM: parsedBuildingHeightM,
      proposedCraneHeightM: parsedCraneHeightM,
      zoningCode,
    });
  }, [feature, resolvedCoord, resolvedElevation, parsedBuildingHeightM, parsedCraneHeightM, zoningCode]);

  const bulkSummary = useMemo(() => {
    const areaCandidate =
      feature.areaSqm ??
      (feature.properties as Record<string, unknown> | undefined)?.['SHAPE.STArea()'];
    const parsedArea =
      typeof areaCandidate === 'number' && Number.isFinite(areaCandidate) && areaCandidate > 0
        ? areaCandidate
        : 500;
    if (!zoningCode) return null;
    try {
      return calculateStatutoryBulk({
        parcelAreaM2: parsedArea,
        zoningCode,
        groundElevationAmslM: resolvedElevation,
        coordinates: resolvedCoord,
      });
    } catch {
      return null;
    }
  }, [feature.areaSqm, feature.properties, zoningCode, resolvedElevation, resolvedCoord]);

  const meta = VERDICT_META[screening.overallVerdict];
  const StatusIcon = meta.icon;

  return (
    <section
      aria-labelledby={headingId}
      className={`rounded-xl border border-border-default bg-elevated p-4 space-y-3 text-xs ${className}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-default pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Plane className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
          <h3
            id={headingId}
            className="text-xs font-bold uppercase tracking-wider text-fg-primary whitespace-normal break-words"
          >
            Aviation Airspace &amp; RPAS Screening
          </h3>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
        >
          <StatusIcon className={`h-3.5 w-3.5 ${meta.iconClass}`} aria-hidden="true" />
          <span>{meta.badgeLabel}</span>
        </span>
      </div>

      {/* Instant-feedback height inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="space-y-1">
          <label
            htmlFor={buildingInputId}
            className="block text-[11px] font-medium text-fg-secondary"
          >
            Proposed Building Height (m AGL)
          </label>
          <input
            id={buildingInputId}
            type="number"
            min={0}
            max={300}
            step={1}
            value={proposedHeightInput}
            onChange={(e) => setProposedHeightInput(e.target.value)}
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-xs font-mono tabular-nums text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor={craneInputId}
            className="block text-[11px] font-medium text-fg-secondary"
          >
            Tower Crane Height (m AGL)
          </label>
          <input
            id={craneInputId}
            type="number"
            min={0}
            max={300}
            step={1}
            value={craneHeightInput}
            onChange={(e) => setCraneHeightInput(e.target.value)}
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-xs font-mono tabular-nums text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>
      </div>

      {/* Key AMSL / OLS / AGL metrics */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-border-default bg-muted p-2.5">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
            Ground Elevation
          </span>
          <span className="mt-0.5 block font-mono text-xs font-bold tabular-nums text-fg-primary">
            {screening.groundElevationAmslM !== null
              ? `${screening.groundElevationAmslM.toFixed(1)} m AMSL`
              : 'Unavailable (UNKNOWN_COVERAGE)'}
          </span>
        </div>

        <div className="rounded-lg border border-border-default bg-muted p-2.5">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
            Governing OLS Ceiling
          </span>
          <span className="mt-0.5 block font-mono text-xs font-bold tabular-nums text-fg-primary">
            {screening.ols.governingOlsCeilingAmslM !== null
              ? `${screening.ols.governingOlsCeilingAmslM.toFixed(1)} m AMSL`
              : screening.ols.verdict === 'UNKNOWN_COVERAGE'
                ? 'UNKNOWN_COVERAGE'
                : 'Outside Modeled OLS'}
          </span>
        </div>

        <div className="rounded-lg border border-border-default bg-muted p-2.5">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
            Effective AGL Cap
          </span>
          <span className="mt-0.5 block font-mono text-xs font-bold tabular-nums text-fg-primary">
            {screening.ols.effectiveAglCapM !== null
              ? `${screening.ols.effectiveAglCapM.toFixed(1)} m AGL`
              : bulkSummary
                ? `${bulkSummary.maxPermissibleHeightMeters.toFixed(1)} m (DMS)`
                : 'Unavailable'}
          </span>
        </div>

        <div className="rounded-lg border border-border-default bg-muted p-2.5">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
            Proposed Top Elevation
          </span>
          <span className="mt-0.5 block font-mono text-xs font-bold tabular-nums text-fg-primary">
            {screening.ols.proposedTopAmslM !== null
              ? `${screening.ols.proposedTopAmslM.toFixed(1)} m AMSL`
              : `${screening.governingProposedHeightM.toFixed(1)} m AGL`}
          </span>
        </div>
      </div>

      {/* DMS vs Aviation Cap & Helipad Consent Notice (GB5, GB6, GB7, MU3, CO2) */}
      {bulkSummary && (bulkSummary.isAviationHeightCapped || bulkSummary.helipadConsentRequired) && (
        <div className="rounded-lg border border-border-default bg-muted p-2.5 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-fg-primary">
              DMS ({bulkSummary.zoningCode}) vs Aviation Ceiling
            </span>
            <span className="font-mono tabular-nums text-fg-secondary">
              DMS {bulkSummary.maxPermissibleHeightMeters.toFixed(1)}m / Effective{' '}
              {(bulkSummary.effectiveHeightCapMeters ?? bulkSummary.maxPermissibleHeightMeters).toFixed(1)}m AGL
            </span>
          </div>
          {bulkSummary.aviationHeightConstraintNote && (
            <p className="text-[11px] text-fg-secondary leading-relaxed">
              {bulkSummary.aviationHeightConstraintNote}
            </p>
          )}
          {bulkSummary.helipadConsentRequired && (
            <p className="text-[11px] text-primary-700 dark:text-primary-300 leading-relaxed">
              {bulkSummary.zoningCode} lists{' '}
              {bulkSummary.helipadConsentUseLabels?.join(' / ') || 'Helipad / Helistop'} as a
              municipal consent use — any rooftop heliport also requires SACAA Part 139 Subpart 3
              licensing.
            </p>
          )}
        </div>
      )}

      {/* OLS & Helipad Detail Summary */}
      <div className="space-y-1.5 rounded-lg border border-border-default bg-muted p-2.5">
        <p className="text-[11px] text-fg-primary leading-relaxed">{screening.ols.reason}</p>
        {screening.helipad.governingHelipad && (
          <p className="text-[11px] text-fg-secondary leading-relaxed">
            Helipad cone ({screening.helipad.governingHelipad.name},{' '}
            {formatDistance(screening.helipad.governingHelipad.distanceM)}): ceiling{' '}
            <span className="font-mono tabular-nums">
              {screening.helipad.governingHelipad.coneCeilingAmslM.toFixed(1)} m AMSL
            </span>
            .
          </p>
        )}
      </div>

      {/* SACAA Part 101 RPAS Zone Status */}
      <div className="rounded-lg border border-border-default bg-muted p-2.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-fg-primary">
            <Radio className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
            <span>SACAA Part 101 RPAS Zone</span>
          </span>
          <span className="font-mono text-[11px] font-semibold text-fg-primary">
            {formatRpasZoneLabel(screening.rpas.zoneClass)}
          </span>
        </div>
        <p className="text-[11px] text-fg-secondary leading-relaxed">{screening.rpas.reason}</p>
        {(screening.nearestAerodrome || screening.nearestHelipad) && (
          <div className="flex flex-wrap gap-3 pt-1 text-[10px] font-mono text-fg-secondary">
            {screening.nearestAerodrome && (
              <span>
                Nearest aerodrome: {screening.nearestAerodrome.code} (
                {formatDistance(screening.nearestAerodrome.distanceM)})
              </span>
            )}
            {screening.nearestHelipad && (
              <span>
                Nearest helipad: {screening.nearestHelipad.name} (
                {formatDistance(screening.nearestHelipad.distanceM)})
              </span>
            )}
          </div>
        )}
      </div>

      {/* Mandatory Statutory Advisory Disclaimer */}
      <div className="flex items-start gap-2 rounded-lg border border-border-default bg-muted p-2.5 text-[10px] text-fg-secondary leading-relaxed">
        <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
        <div className="space-y-1">
          <p>{screening.advisoryDisclaimer}</p>
          <p className="font-mono">
            Catalog: {screening.catalogVersion} • CRS: {screening.catalogMetadata.crs}
          </p>
        </div>
      </div>
    </section>
  );
};
