/**
 * ============================================================
 * FILE: src/components/map/EnvironmentalSummaryCard.tsx
 * PURPOSE:
 *   Compact summary card showing headline environmental metrics for a parcel
 *   or area: live Sentinel-2 L2A vegetation (NDVI) and canopy-derived heat
 *   resilience when parcel coordinates exist, and explicit unavailable states
 *   for unmeasured feeds (Landsat LST, water context, SRTM terrain slope).
 *
 * RESPONSIBILITIES:
 *   - Fetch live Sentinel-2 L2A parcel observations from /api/context/earth-observation
 *     when valid EPSG:4326 parcel coordinates are available (rejecting [0, 0])
 *   - Bind Vegetation (NDVI) and Heat Resilience tiles to measured Sentinel-2 data
 *     using shared canonical thresholds (src/utils/ndviThresholds.ts)
 *   - Display explicit unavailable states (with retry when applicable) instead
 *     of hardcoded fallback values for unmeasured or failing environmental feeds
 *
 * ARCHITECTURE ROLE:
 *   Environmental summary card rendered in EnvironmentTab (RightDetailDrawer)
 *   and AreaDetailPage.
 *
 * KEY ELEMENTS:
 *   - EnvironmentalSummaryCardProps
 *   - EnvironmentalSummaryCard
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Card, @/components/ui/Button
 *   - @/utils/ndviThresholds (classifyNdviPresentation, formatSignedNdvi)
 *   - @/utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - @/services/geospatialProviders/StacSentinelProvider (PropertyEarthObservationSummary)
 *   - ./EarthEngineStatusBanner, ../env/SolarPotentialPanel, ../env/ElevationPanel
 *
 * DATA FLOW:
 *   Input:  feature (with optional center / centroid coordinates), optional preloaded earthObservation
 *   Output: Live Sentinel-2 NDVI/heat tiles or explicit unavailable states + factual provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Removed all hardcoded static metrics (0.42 - Moderate, Elevated (LST),
 *     Dry Surface, 4% Slope, static Google Earth Engine copy), wired live Sentinel-2
 *     /api/context/earth-observation sampling, and applied unified NDVI thresholds.
 *
 * AI AGENT NOTES:
 *   - Zero-Mock Policy: never render fabricated NDVI, LST, water, or slope values.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { EarthEngineStatusBanner } from './EarthEngineStatusBanner';
import { Activity, Droplets, Mountain, ThermometerSun, Info, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SectionHeading } from '@/components/ui/SectionHeading';
import { SolarPotentialPanel } from '../env/SolarPotentialPanel';
import { ElevationPanel } from '../env/ElevationPanel';
import { cn } from '@/lib/utils';
import { classifyNdviPresentation, formatSignedNdvi } from '@/utils/ndviThresholds';
import { extractValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';
import type { PropertyEarthObservationSummary } from '@/services/geospatialProviders/StacSentinelProvider';

export interface EnvironmentalSummaryCardProps {
  featureId?: string;
  feature?: {
    id?: string;
    center?: [number, number] | { lng?: number; lon?: number; lat?: number };
    centroidLng?: number;
    centroidLat?: number;
  } | null;
  earthObservation?: PropertyEarthObservationSummary | null;
  onLinkToMap?: () => void;
}

interface EarthObservationEnvelope {
  data?: PropertyEarthObservationSummary | null;
  state?: string;
  message?: string;
  status?: string;
}

function resolveFeatureLngLat(
  feature: EnvironmentalSummaryCardProps['feature'],
): [number, number] | null {
  if (!feature) return null;
  const candidate =
    feature.center ??
    (feature.centroidLng !== undefined && feature.centroidLat !== undefined
      ? [feature.centroidLng, feature.centroidLat]
      : null);
  return extractValidLngLat(candidate, NULL_ISLAND_EPSILON_1E4);
}

function heatResilienceTone(tier: string): string {
  switch (tier) {
    case 'HIGH':
      return 'text-state-success';
    case 'MODERATE':
      return 'text-primary-600 dark:text-primary-400';
    case 'LOW':
      return 'text-state-warning';
    case 'VULNERABLE':
      return 'text-state-error';
    default:
      return 'text-fg-secondary';
  }
}

export const EnvironmentalSummaryCard: React.FC<EnvironmentalSummaryCardProps> = ({
  featureId,
  feature,
  earthObservation: providedObservation,
  onLinkToMap,
}) => {
  const coords = useMemo(() => resolveFeatureLngLat(feature), [feature]);
  const lon = coords?.[0] ?? null;
  const lat = coords?.[1] ?? null;

  const [fetchedObservation, setFetchedObservation] = useState<PropertyEarthObservationSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const hasProvidedObservation = providedObservation !== undefined;

  useEffect(() => {
    if (hasProvidedObservation) {
      setIsLoading(false);
      setFetchError(null);
      return;
    }

    if (lon === null || lat === null) {
      setFetchedObservation(null);
      setIsLoading(false);
      setFetchError(null);
      return;
    }

    let isCurrent = true;
    const controller = new AbortController();
    setIsLoading(true);
    setFetchError(null);

    const queryUrl = `/api/context/earth-observation?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lon))}`;

    fetch(queryUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!isCurrent || controller.signal.aborted) return;
        let payload: EarthObservationEnvelope | PropertyEarthObservationSummary | null = null;
        try {
          payload = (await res.json()) as EarthObservationEnvelope | PropertyEarthObservationSummary;
        } catch {
          payload = null;
        }

        if (!res.ok) {
          const message =
            payload && typeof payload === 'object' && 'message' in payload && typeof payload.message === 'string'
              ? payload.message
              : `Sentinel-2 observation unavailable (HTTP ${res.status}).`;
          setFetchedObservation(null);
          setFetchError(message);
          return;
        }

        const obs: PropertyEarthObservationSummary | null =
          payload && typeof payload === 'object' && 'data' in payload
            ? (payload.data ?? null)
            : (payload as PropertyEarthObservationSummary | null);

        setFetchedObservation(obs);
        setFetchError(null);
      })
      .catch((err: unknown) => {
        if (!isCurrent || controller.signal.aborted) return;
        setFetchedObservation(null);
        setFetchError(
          err instanceof Error && err.message
            ? err.message
            : 'Sentinel-2 observation could not be loaded.',
        );
      })
      .finally(() => {
        if (isCurrent && !controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => {
      isCurrent = false;
      controller.abort();
    };
  }, [hasProvidedObservation, lon, lat, retryTick]);

  const observation = hasProvidedObservation ? (providedObservation ?? null) : fetchedObservation;
  const hasMeasuredNdvi =
    typeof observation?.ndvi === 'number' && Number.isFinite(observation.ndvi);
  const ndviPresentation = hasMeasuredNdvi && observation?.ndvi !== null && observation?.ndvi !== undefined
    ? classifyNdviPresentation(observation.ndvi)
    : null;
  const heatTier = hasMeasuredNdvi ? observation?.urbanHeatResilienceIndex ?? null : null;
  const acquisitionDateLabel = observation?.acquisitionDate
    ? observation.acquisitionDate.slice(0, 10)
    : null;

  const panelCenter = useMemo(() => {
    if (!feature?.center) return null;
    if (Array.isArray(feature.center)) {
      return { lng: feature.center[0], lat: feature.center[1] };
    }
    if (typeof feature.center.lat === 'number' && typeof (feature.center.lng ?? feature.center.lon) === 'number') {
      return { lng: (feature.center.lng ?? feature.center.lon) as number, lat: feature.center.lat };
    }
    return null;
  }, [feature?.center]);

  return (
    <div className="space-y-4" data-testid="environmental-summary-card" data-feature-id={featureId ?? undefined}>
      {panelCenter && (
        <>
          <SolarPotentialPanel center={panelCenter} />
          <ElevationPanel center={panelCenter} />
        </>
      )}

      <EarthEngineStatusBanner />

      <div className="grid grid-cols-2 gap-3">
        {/* 1. Vegetation (NDVI) — live Sentinel-2 L2A or explicit unavailable */}
        <Card className="p-3 bg-elevated border border-border-default shadow-none">
          <div className="flex items-center gap-2 mb-2 text-fg-secondary">
            <Activity className="h-4 w-4 shrink-0" aria-hidden="true" />
            <SectionHeading className="text-[10px] font-bold uppercase tracking-wider">Vegetation (NDVI)</SectionHeading>
          </div>
          {isLoading ? (
            <p className="text-sm font-semibold text-fg-secondary">Sampling…</p>
          ) : hasMeasuredNdvi && ndviPresentation && observation?.ndvi !== null && observation?.ndvi !== undefined ? (
            <p className={cn('text-sm font-semibold font-mono tabular-nums', ndviPresentation.textClass)}>
              {formatSignedNdvi(observation.ndvi)} — {ndviPresentation.shortLabel}
            </p>
          ) : (
            <p className="text-sm font-semibold text-fg-secondary">Unavailable</p>
          )}
          <div className="mt-2 text-caption text-fg-secondary">
            {hasMeasuredNdvi
              ? `Source: Sentinel-2 L2A${acquisitionDateLabel ? ` (${acquisitionDateLabel})` : ''}`
              : coords
                ? (fetchError ?? 'Sentinel-2 pixel sample unavailable')
                : 'Select a parcel with coordinates'}
          </div>
        </Card>

        {/* 2. Heat Resilience — derived from live Sentinel-2 NDVI; Landsat LST not connected */}
        <Card className="p-3 bg-elevated border border-border-default shadow-none">
          <div className="flex items-center gap-2 mb-2 text-fg-secondary">
            <ThermometerSun className="h-4 w-4 text-state-warning shrink-0" aria-hidden="true" />
            <SectionHeading className="text-[10px] font-bold uppercase tracking-wider">Heat Resilience</SectionHeading>
          </div>
          {isLoading ? (
            <p className="text-sm font-semibold text-fg-secondary">Sampling…</p>
          ) : heatTier ? (
            <p className={cn('text-sm font-semibold uppercase', heatResilienceTone(heatTier))}>
              {heatTier}
            </p>
          ) : (
            <p className="text-sm font-semibold text-fg-secondary">Unavailable</p>
          )}
          <div className="mt-2 text-caption text-fg-secondary">
            {heatTier
              ? 'Sentinel-2 canopy proxy · Landsat LST unavailable'
              : 'Landsat LST telemetry not connected'}
          </div>
        </Card>

        {/* 3. Water Context — explicit unavailable state */}
        <Card className="p-3 bg-elevated border border-border-default shadow-none">
          <div className="flex items-center gap-2 mb-2 text-fg-secondary">
            <Droplets className="h-4 w-4 text-primary-500 shrink-0" aria-hidden="true" />
            <SectionHeading className="text-[10px] font-bold uppercase tracking-wider">Water Context</SectionHeading>
          </div>
          <p className="text-sm font-semibold text-fg-secondary">Unavailable</p>
          <div className="mt-2 text-caption text-fg-secondary">
            Surface water telemetry not connected
          </div>
        </Card>

        {/* 4. Terrain Slope — explicit unavailable state */}
        <Card className="p-3 bg-elevated border border-border-default shadow-none">
          <div className="flex items-center gap-2 mb-2 text-fg-secondary">
            <Mountain className="h-4 w-4 shrink-0" aria-hidden="true" />
            <SectionHeading className="text-[10px] font-bold uppercase tracking-wider">Terrain Slope</SectionHeading>
          </div>
          <p className="text-sm font-semibold text-fg-secondary">Unavailable</p>
          <div className="mt-2 text-caption text-fg-secondary">
            SRTM slope telemetry not connected
          </div>
        </Card>
      </div>

      {!hasProvidedObservation && coords && !isLoading && !hasMeasuredNdvi && (
        <Button
          variant="outline"
          size="sm"
          className="w-full min-h-[44px] text-xs font-semibold cursor-pointer"
          onClick={() => setRetryTick((n) => n + 1)}
        >
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          Retry Sentinel-2 Observation
        </Button>
      )}

      <div className="bg-muted p-4 border border-border-default rounded-lg">
        <SectionHeading className="text-sm font-semibold text-fg-primary mb-2 flex items-center gap-1.5">
          <Info className="h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
          Provenance
        </SectionHeading>
        <p className="text-xs text-fg-secondary leading-relaxed mb-3">
          Vegetation (NDVI) and canopy-based heat resilience are sampled on demand from Copernicus Sentinel-2 L2A (10m)
          Cloud-Optimized GeoTIFFs via Element84 Earth Search STAC when parcel coordinates are available. Landsat thermal
          LST, surface water, and SRTM terrain slope feeds are not connected and are shown as unavailable rather than
          estimated.
        </p>
        {onLinkToMap && (
          <Button variant="outline" size="sm" className="w-full min-h-[44px]" onClick={onLinkToMap}>
            View in Map Workspace
          </Button>
        )}
      </div>
    </div>
  );
};
