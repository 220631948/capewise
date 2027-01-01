/**
 * ============================================================
 * FILE: src/components/environmental/UrbanForestryBioNetCard.tsx
 * PURPOSE:
 *   Parcel-level Urban Forestry & Western Cape BioNet screening card for
 *   EnvironmentTab in RightDetailDrawer. Queries live WCG Biodiversity Network
 *   (Conservation MapServer/8) and CoCT LiDAR Tree Canopies (FeatureServer/1).
 *
 * RESPONSIBILITIES:
 *   - Display measured parcel tree canopy area (m²), canopy share (%), and
 *     deterministic tree-replacement estimator for proposed canopy clearance.
 *   - Display Western Cape BioNet conservation class (CBA 1a–1c, CBA 2, ESA 1–2,
 *     ONA, or No Mapped Overlay with statutory caveat) and deterministic offset ratio.
 *   - Display optional Sentinel-2 NDVI vegetation context when supplied.
 *   - Implement all 10 CapeWise UI states: Loading, Success, Empty, Error,
 *     Unauthorized, Forbidden, Offline, Slow network, Retry, and Partial failure.
 *   - Enforce fail-closed UNKNOWN_COVERAGE with zero fabricated metrics and
 *     strictly prohibit "Clear" or "Biodiversity-Clear" badges.
 *   - Style exclusively with semantic design tokens from src/index.css.
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside src/components/map/drawer/EnvironmentTab.tsx alongside
 *   EnvironmentalHazardCard and SpectralVegetationSection.
 *
 * KEY ELEMENTS:
 *   - UrbanForestryBioNetCard (stateful 10-state container)
 *   - UrbanForestryBioNetCardView (pure presentational renderer for tests & reuse)
 *   - UrbanForestryBioNetCardProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Button, @/components/ui/ParcelSectionStatusCard
 *   - @/hooks/useParcelIntelligenceQuery
 *   - @/services/planning/forestryBiodiversityAdapter
 *   - @/utils/coordinateGuards, @/lib/utils
 *
 * DATA FLOW:
 *   Input:  ErfRecord feature + optional Sentinel-2 NDVI context + optional adapterDeps
 *   Output: Accessible 10-state BioNet & canopy screening card
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to deliver live urban forestry and BioNet offset
 *     screening inside the parcel Environment tab.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import type { MultiPolygon, Polygon } from 'geojson';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
  RefreshCw,
  ShieldAlert,
  Trees,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ParcelSectionStatusCard } from '@/components/ui/ParcelSectionStatusCard';
import {
  useParcelIntelligenceQuery,
  type ParcelIntelligenceOutcome,
  type ParcelSectionState,
} from '@/hooks/useParcelIntelligenceQuery';
import {
  calculateTreeReplacementCount,
  evaluateForestryBiodiversityLive,
  type ForestryBiodiversityDeps,
  type ForestryBiodiversityResult,
} from '@/services/planning/forestryBiodiversityAdapter';
import type { ErfRecord } from '@/types/spatial';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';
import { cn } from '@/lib/utils';

const FORESTRY_STATUS_MESSAGES = {
  empty:
    'Valid parcel coordinates are missing or outside coverage. Live BioNet and tree canopy screening cannot run (UNKNOWN_COVERAGE).',
  slow: 'Provincial biodiversity and municipal canopy services are responding slowly — still verifying parcel intersections…',
  unauthorized:
    'Sign in to run live Western Cape BioNet and municipal tree canopy screening for this parcel.',
  forbidden:
    'Your account does not have access to live biodiversity and canopy screening for this parcel.',
  offline:
    'You appear to be offline. Live BioNet and tree canopy screening will load when your connection returns.',
};

export interface UrbanForestryBioNetCardProps {
  feature: ErfRecord;
  ndviScore?: number | null;
  ndviSceneDate?: string | null;
  adapterDeps?: ForestryBiodiversityDeps;
  stateOverride?: ParcelSectionState<ForestryBiodiversityResult>;
  onRetryOverride?: () => void;
  className?: string;
}

export interface UrbanForestryBioNetCardViewProps {
  state: ParcelSectionState<ForestryBiodiversityResult>;
  onRetry: () => void;
  ndviScore?: number | null;
  ndviSceneDate?: string | null;
  className?: string;
}

function extractFeatureCenter(feature: ErfRecord): [number, number] | null {
  const fAny = feature as unknown as Record<string, unknown>;
  const fromCenter = extractValidLngLat(feature.center as [number, number] | { lat: number; lng: number } | undefined, NULL_ISLAND_EPSILON_1E4);
  if (fromCenter) return fromCenter;
  if (typeof fAny.centroidLng === 'number' && typeof fAny.centroidLat === 'number') {
    return extractValidLngLat([fAny.centroidLng, fAny.centroidLat], NULL_ISLAND_EPSILON_1E4);
  }
  if (typeof fAny.longitude === 'number' && typeof fAny.latitude === 'number') {
    return extractValidLngLat([fAny.longitude, fAny.latitude], NULL_ISLAND_EPSILON_1E4);
  }
  return null;
}

function extractParcelGeometry(feature: ErfRecord): Polygon | MultiPolygon | null {
  const geom = (feature as unknown as { geometry?: { type?: string; coordinates?: unknown } }).geometry;
  if (geom && (geom.type === 'Polygon' || geom.type === 'MultiPolygon')) {
    return geom as Polygon | MultiPolygon;
  }
  return null;
}

function classifyHttpStatus(errorMsg: string | null): number | null {
  if (!errorMsg) return null;
  const match = /\bHTTP\s+(\d{3})\b/i.exec(errorMsg);
  return match ? Number(match[1]) : null;
}

export const UrbanForestryBioNetCardView: React.FC<UrbanForestryBioNetCardViewProps> = ({
  state,
  onRetry,
  ndviScore = null,
  ndviSceneDate = null,
  className,
}) => {
  const [showProvenance, setShowProvenance] = useState(false);
  const [clearedCanopyInput, setClearedCanopyInput] = useState<string>('');

  if (state.kind !== 'ready') {
    return (
      <ParcelSectionStatusCard
        state={state}
        onRetry={onRetry}
        messages={FORESTRY_STATUS_MESSAGES}
        forbiddenTestId="urban-forestry-bionet-forbidden"
        className={className}
      />
    );
  }

  const result = state.result;
  const isUnknown = result.verdict === 'UNKNOWN_COVERAGE';
  const isProtected = result.verdict === 'BIONET_PROTECTED';
  const isPartial = result.partialFailure;

  const badgeConfig = isProtected
    ? {
        text: `BioNet: ${result.bioNetCategory} Protected`,
        badgeClass:
          result.offsetGuidance?.severity === 'critical' || result.offsetGuidance?.severity === 'high'
            ? 'bg-state-error-bg text-state-error border-state-error-border'
            : 'bg-state-warning-bg text-state-warning border-state-warning-border',
        icon: ShieldAlert,
        iconClass:
          result.offsetGuidance?.severity === 'critical' || result.offsetGuidance?.severity === 'high'
            ? 'text-state-error'
            : 'text-state-warning',
      }
    : isUnknown
      ? {
          text: isPartial
            ? 'Partial Coverage (UNKNOWN_COVERAGE)'
            : 'Coverage Unverified (UNKNOWN_COVERAGE)',
          badgeClass: 'bg-state-warning-bg text-state-warning border-state-warning-border',
          icon: AlertTriangle,
          iconClass: 'text-state-warning',
        }
      : {
          text:
            result.bioNetCategory === 'ONA'
              ? 'BioNet: ONA (Caveat Applies)'
              : 'BioNet: No Mapped Overlay (Caveat Applies)',
          badgeClass: 'bg-muted text-fg-primary border-border-default',
          icon: Trees,
          iconClass: 'text-primary-600 dark:text-primary-400',
        };

  const BadgeIcon = badgeConfig.icon;
  const parsedClearedSqm = Number(clearedCanopyInput);
  const validClearedSqm =
    clearedCanopyInput.trim().length > 0 && Number.isFinite(parsedClearedSqm) && parsedClearedSqm > 0
      ? parsedClearedSqm
      : null;
  const replacementPreview =
    validClearedSqm !== null
      ? calculateTreeReplacementCount(validClearedSqm, result.bioNetCategory)
      : null;

  const hasNdviScore = typeof ndviScore === 'number' && Number.isFinite(ndviScore);

  return (
    <section
      aria-labelledby="urban-forestry-bionet-heading"
      data-testid="urban-forestry-bionet-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-5 shadow-sm space-y-4 transition-colors',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <BadgeIcon className={cn('h-5 w-5 shrink-0', badgeConfig.iconClass)} aria-hidden="true" />
          <div className="min-w-0">
            <h3
              id="urban-forestry-bionet-heading"
              className="text-base font-semibold text-fg-primary tracking-tight"
            >
              Urban Forestry &amp; BioNet Screener
            </h3>
            <p className="text-[11px] text-fg-secondary">
              Western Cape BioNet &amp; Municipal LiDAR Tree Canopies
            </p>
          </div>
        </div>

        <span
          data-testid="urban-forestry-verdict-badge"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold',
            badgeConfig.badgeClass
          )}
        >
          {badgeConfig.text}
        </span>
      </div>

      {/* Partial Failure Banner */}
      {isPartial && (
        <div
          role="alert"
          data-testid="urban-forestry-partial-failure"
          className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs text-state-warning space-y-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold">Partial Screening Failure</p>
              <p className="leading-relaxed">
                {result.provenanceNote} Only verified metrics from the responding service are shown below.
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            className="min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            onClick={onRetry}
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
            Retry Unverified Source
          </Button>
        </div>
      )}

      {/* Full Unknown Coverage Banner */}
      {isUnknown && !isPartial && (
        <div
          role="alert"
          data-testid="urban-forestry-unknown-coverage"
          className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3.5 text-xs text-state-warning space-y-2.5"
        >
          <p className="font-semibold">Ecological Screening Incomplete (UNKNOWN_COVERAGE)</p>
          <p className="leading-relaxed">{result.provenanceNote}</p>
          <Button
            variant="secondary"
            size="sm"
            className="min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            onClick={onRetry}
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
            Retry Screening
          </Button>
        </div>
      )}

      {/* Measured Metrics Grid (zero fabricated numbers when source unavailable) */}
      {(!isUnknown || isPartial) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Tree Canopy Card */}
          <div className="rounded-lg border border-border-default bg-muted/60 p-3 space-y-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
              Measured Tree Canopy
            </span>
            {result.canopy ? (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="text-lg font-bold font-mono tabular-nums text-fg-primary">
                    {result.canopy.canopyAreaSqm.toLocaleString()} m²
                  </span>
                  <span className="text-xs font-mono tabular-nums text-primary-600 dark:text-primary-400 font-semibold">
                    {result.canopy.canopyCoveragePct}% of parcel
                  </span>
                </div>
                <p className="text-[11px] text-fg-secondary">
                  {result.canopy.canopyPolygonCount} canopy polygon
                  {result.canopy.canopyPolygonCount === 1 ? '' : 's'} across{' '}
                  {result.canopy.parcelAreaSqm.toLocaleString()} m² extent
                </p>
              </>
            ) : (
              <p className="text-xs text-fg-secondary">
                Tree canopy layer unavailable — not measured.
              </p>
            )}
          </div>

          {/* BioNet Classification & Offset Ratio Card */}
          <div className="rounded-lg border border-border-default bg-muted/60 p-3 space-y-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
              BioNet Class &amp; Offset Ratio
            </span>
            {result.sourceStatus.bioNet === 'live' && result.bioNetCategory ? (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-base font-bold text-fg-primary">
                    {result.bioNetCategory === 'NONE_MAPPED'
                      ? 'No Mapped BioNet'
                      : result.bioNetCategory}
                  </span>
                  <span className="rounded bg-primary-500/10 px-2 py-0.5 text-xs font-mono font-bold tabular-nums text-primary-600 dark:text-primary-400">
                    {result.offsetGuidance?.offsetRatio
                      ? `Offset ${result.offsetGuidance.offsetRatio}`
                      : 'Site Check Required'}
                  </span>
                </div>
                <p className="text-[11px] text-fg-secondary">
                  {result.bioNetSiteName
                    ? `${result.bioNetSiteName}${result.vegetationType ? ` — ${result.vegetationType}` : ''}`
                    : 'No CBA or ESA polygon mapped at parcel extent.'}
                </p>
              </>
            ) : (
              <p className="text-xs text-fg-secondary">
                Western Cape BioNet layer unavailable — class unverified.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Optional Sentinel-2 NDVI Context */}
      {(hasNdviScore || ndviSceneDate) && (
        <div className="rounded-lg border border-border-default bg-muted/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-fg-secondary">Sentinel-2 NDVI Context</span>
          <span className="font-mono tabular-nums text-fg-primary">
            {hasNdviScore ? `NDVI ${(ndviScore as number).toFixed(2)}` : 'Scene available'}
            {ndviSceneDate ? ` (${ndviSceneDate})` : ''}
          </span>
        </div>
      )}

      {/* Instant Tree-Replacement Estimator (when canopy is live) */}
      {result.canopy && (
        <div className="rounded-lg border border-border-default bg-muted/40 p-3 space-y-2">
          <label
            htmlFor="proposed-cleared-canopy-input"
            className="block text-xs font-medium text-fg-primary"
          >
            Indicative Tree-Replacement Estimator (proposed cleared canopy in m²)
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="proposed-cleared-canopy-input"
              type="number"
              min={0}
              step={5}
              inputMode="decimal"
              value={clearedCanopyInput}
              onChange={(e) => setClearedCanopyInput(e.target.value)}
              placeholder="e.g. 50"
              className="w-32 min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-1.5 text-xs font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
            <span className="text-xs text-fg-secondary">
              {replacementPreview
                ? `${replacementPreview.replacementTrees} indigenous replacement trees (${replacementPreview.ratio}:1 ratio)`
                : `Ratio: ${result.canopy.replacementRatioUsed}:1 per 25m² canopy unit`}
            </span>
          </div>
        </div>
      )}

      {/* BioNet Offset Guidance Summary */}
      {result.offsetGuidance && (
        <p className="text-xs leading-relaxed text-fg-secondary">
          {result.offsetGuidance.summary}
        </p>
      )}

      {/* Statutory Advisory Notice */}
      <div className="rounded-lg bg-muted/80 p-3 text-xs text-fg-secondary">
        <div className="flex items-start gap-2">
          <Info className="h-4 w-4 shrink-0 text-fg-secondary mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium text-fg-primary">Statutory Pre-Screening Notice</p>
            <p className="leading-relaxed">{result.statutoryNotice}</p>
          </div>
        </div>
      </div>

      {/* Source Provenance Accordion */}
      <div className="border-t border-border-default pt-3">
        <button
          type="button"
          onClick={() => setShowProvenance((prev) => !prev)}
          aria-expanded={showProvenance}
          className="min-h-[44px] flex w-full items-center justify-between text-xs font-medium text-fg-secondary hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-md px-1"
        >
          <span>Data Sources &amp; Provenance</span>
          {showProvenance ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>

        {showProvenance && (
          <div className="mt-2 space-y-2 text-[11px] text-fg-secondary">
            <div className="rounded bg-muted/70 p-2 space-y-1">
              <p className="font-semibold text-fg-primary">
                Western Cape Biodiversity Network ({result.sourceStatus.bioNet})
              </p>
              <p className="break-all font-mono">{result.endpoints.bioNetUrl}</p>
            </div>
            <div className="rounded bg-muted/70 p-2 space-y-1">
              <p className="font-semibold text-fg-primary">
                City of Cape Town LiDAR Tree Canopies ({result.sourceStatus.treeCanopies})
              </p>
              <p className="break-all font-mono">{result.endpoints.treeCanopiesUrl}</p>
            </div>
            <p className="text-[10px] text-fg-secondary">
              Checked: {result.retrievedAt}
            </p>
          </div>
        )}
      </div>
    </section>
  );
};

export const UrbanForestryBioNetCard: React.FC<UrbanForestryBioNetCardProps> = ({
  feature,
  ndviScore = null,
  ndviSceneDate = null,
  adapterDeps,
  stateOverride,
  onRetryOverride,
  className,
}) => {
  const center = useMemo(() => extractFeatureCenter(feature), [feature]);
  const parcelGeometry = useMemo(() => extractParcelGeometry(feature), [feature]);
  const parcelAreaSqm = typeof feature.areaSqm === 'number' && feature.areaSqm > 0 ? feature.areaSqm : null;
  const lng = center?.[0] ?? null;
  const lat = center?.[1] ?? null;

  const { state, retry } = useParcelIntelligenceQuery<ForestryBiodiversityResult>({
    enabled: !stateOverride && lng !== null && lat !== null,
    deps: [feature.id, lng, lat, parcelAreaSqm],
    fetcher: async (signal): Promise<ParcelIntelligenceOutcome<ForestryBiodiversityResult>> => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { kind: 'offline' };
      }
      const result = await evaluateForestryBiodiversityLive(
        {
          center: [lng as number, lat as number],
          parcelGeometry,
          parcelAreaSqm,
        },
        {
          ...adapterDeps,
          signal,
        }
      );

      if (result.verdict === 'UNKNOWN_COVERAGE' && !result.partialFailure) {
        const bioStatus = classifyHttpStatus(result.sourceErrors.bioNet);
        const canopyStatus = classifyHttpStatus(result.sourceErrors.treeCanopies);
        if (bioStatus === 401 || canopyStatus === 401) {
          return { kind: 'unauthorized' };
        }
        if (bioStatus === 403 || canopyStatus === 403) {
          return { kind: 'forbidden' };
        }
      }

      return { kind: 'ok', result };
    },
    fallbackErrorMessage:
      'Live BioNet and tree canopy screening could not be completed. Retry to check coverage again.',
  });

  return (
    <UrbanForestryBioNetCardView
      state={stateOverride ?? state}
      onRetry={onRetryOverride ?? retry}
      ndviScore={ndviScore}
      ndviSceneDate={ndviSceneDate}
      className={className}
    />
  );
};
