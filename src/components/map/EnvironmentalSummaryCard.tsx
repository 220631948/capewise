/**
 * ============================================================
 * FILE: src/components/map/EnvironmentalSummaryCard.tsx
 * PURPOSE:
 *   Compact summary card showing live Copernicus Sentinel-2 L2A NDVI
 *   vegetation health for a selected parcel or suburb center, alongside
 *   solar/elevation context and explicit unavailable states for environmental
 *   feeds that are not yet configured.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] coordinates before fetching
 *   - Query GET /api/context/earth-observation for live Sentinel-2 NDVI
 *   - Style measured NDVI using canonical thresholds (>0.5, >=0.3, >=0.1, <0.1)
 *   - Render explicit unavailable states when coordinates are missing, pixels
 *     are masked, upstream returns 503, or a metric feed is unconfigured
 *
 * ARCHITECTURE ROLE:
 *   Environmental summary widget used on EnvironmentTab (map drawer) and
 *   AreaDetailPage (/app/areas/:areaId Environment tab).
 *
 * KEY ELEMENTS:
 *   - EnvironmentalSummaryCard component
 *   - EnvironmentalSummaryCardProps interface
 *
 * DEPENDENCIES:
 *   - React, lucide-react
 *   - @/components/ui (Card, Button)
 *   - @/components/env (SolarPotentialPanel, ElevationPanel)
 *   - @/utils/ndviVisualScale (getNdviVisualTokens)
 *   - @/services/geospatialProviders/StacSentinelProvider (PropertyEarthObservationSummary type)
 *
 * DATA FLOW:
 *   Input:
 *     feature (with center/centroid) and/or explicit EPSG:4326 [lng, lat] coordinates
 *   Output:
 *     Live Sentinel-2 NDVI summary and explicit unavailable states for unconfigured feeds.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Removed hardcoded NDVI (0.42), Landsat LST heat, water context,
 *     SRTM slope values, and fabricated Google Earth Engine copy; wired live
 *     GET /api/context/earth-observation with canonical NDVI thresholds and
 *     explicit unavailable states.
 *
 * AI AGENT NOTES:
 *   - Never fabricate or fall back to static environmental scores when live
 *     feeds are unconfigured or unavailable.
 * ============================================================
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Activity, Droplets, Mountain, ThermometerSun, Info, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SolarPotentialPanel } from '../env/SolarPotentialPanel';
import { ElevationPanel } from '../env/ElevationPanel';
import { getNdviVisualTokens } from '@/utils/ndviVisualScale';
import type { PropertyEarthObservationSummary } from '@/services/geospatialProviders/StacSentinelProvider';

type CenterInput = [number, number] | { lat: number; lng: number } | null | undefined;

export interface EnvironmentalSummaryCardProps {
  featureId?: string;
  feature?: {
    center?: CenterInput;
    centroidLng?: number;
    centroidLat?: number;
    [key: string]: unknown;
  } | null;
  /** Optional explicit EPSG:4326 [longitude, latitude] coordinates (e.g. suburb center). */
  coordinates?: [number, number] | null;
  /** Optional pre-loaded Sentinel-2 Earth Observation summary. */
  earthObservation?: PropertyEarthObservationSummary | null;
  onLinkToMap?: () => void;
}

type EoLoadState =
  | { status: 'no-coords' }
  | { status: 'loading' }
  | { status: 'ready'; observation: PropertyEarthObservationSummary }
  | { status: 'unavailable'; reason: string };

function isValidLngLatPair(lon: number, lat: number): boolean {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return false;
  if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) return false;
  return true;
}

function extractLngLat(
  coordinates: [number, number] | null | undefined,
  feature: EnvironmentalSummaryCardProps['feature'],
): [number, number] | null {
  if (Array.isArray(coordinates) && coordinates.length === 2) {
    const lon = Number(coordinates[0]);
    const lat = Number(coordinates[1]);
    if (isValidLngLatPair(lon, lat)) return [lon, lat];
  }

  const center = feature?.center;
  if (Array.isArray(center) && center.length === 2) {
    const lon = Number(center[0]);
    const lat = Number(center[1]);
    if (isValidLngLatPair(lon, lat)) return [lon, lat];
  } else if (center && typeof center === 'object' && !Array.isArray(center)) {
    const lon = Number(center.lng);
    const lat = Number(center.lat);
    if (isValidLngLatPair(lon, lat)) return [lon, lat];
  }

  if (typeof feature?.centroidLng === 'number' && typeof feature?.centroidLat === 'number') {
    if (isValidLngLatPair(feature.centroidLng, feature.centroidLat)) {
      return [feature.centroidLng, feature.centroidLat];
    }
  }

  return null;
}

function normalizeLatLngObject(center: CenterInput): { lat: number; lng: number } | null {
  if (Array.isArray(center)) {
    if (center.length !== 2) return null;
    const lng = Number(center[0]);
    const lat = Number(center[1]);
    if (isValidLngLatPair(lng, lat)) return { lat, lng };
    return null;
  }
  if (center && typeof center === 'object') {
    const lng = Number(center.lng);
    const lat = Number(center.lat);
    if (isValidLngLatPair(lng, lat)) return { lat, lng };
  }
  return null;
}

function extractObservationPayload(raw: unknown): PropertyEarthObservationSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (record.state === 'UNAVAILABLE' || record.status === 'unavailable') return null;
  const candidate =
    record.data && typeof record.data === 'object'
      ? (record.data as Record<string, unknown>)
      : record;
  if (typeof candidate.sceneId === 'string' && typeof candidate.acquisitionDate === 'string') {
    return candidate as unknown as PropertyEarthObservationSummary;
  }
  return null;
}

export const EnvironmentalSummaryCard: React.FC<EnvironmentalSummaryCardProps> = ({
  featureId,
  feature,
  coordinates,
  earthObservation,
  onLinkToMap,
}) => {
  const resolvedCoords = useMemo(
    () => extractLngLat(coordinates, feature),
    [coordinates, feature],
  );
  const resolvedLon = resolvedCoords?.[0] ?? null;
  const resolvedLat = resolvedCoords?.[1] ?? null;

  const panelCenter = useMemo(
    () => normalizeLatLngObject(feature?.center),
    [feature?.center],
  );

  const [eoState, setEoState] = useState<EoLoadState>(() => {
    if (earthObservation) {
      return { status: 'ready', observation: earthObservation };
    }
    return resolvedLon !== null && resolvedLat !== null
      ? { status: 'loading' }
      : { status: 'no-coords' };
  });
  const [retryTick, setRetryTick] = useState(0);

  const handleRetry = useCallback(() => {
    setRetryTick((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (earthObservation) {
      setEoState({ status: 'ready', observation: earthObservation });
      return;
    }

    if (resolvedLon === null || resolvedLat === null) {
      setEoState({ status: 'no-coords' });
      return;
    }

    const controller = new AbortController();
    let active = true;

    const loadObservation = async () => {
      setEoState({ status: 'loading' });
      try {
        const params = new URLSearchParams({
          lat: String(resolvedLat),
          lon: String(resolvedLon),
        });
        const response = await fetch(`/api/context/earth-observation?${params.toString()}`, {
          signal: controller.signal,
        });

        const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        if (!active || controller.signal.aborted) return;

        if (!response.ok) {
          const reason =
            typeof payload?.message === 'string' && payload.message.trim().length > 0
              ? payload.message
              : typeof payload?.error === 'string' && payload.error.trim().length > 0
                ? payload.error
                : `Sentinel-2 Earth Observation unavailable (HTTP ${response.status}).`;
          setEoState({ status: 'unavailable', reason });
          return;
        }

        const observation = extractObservationPayload(payload);
        if (!observation) {
          setEoState({
            status: 'unavailable',
            reason: 'Sentinel-2 Earth Observation data is currently unavailable.',
          });
          return;
        }

        setEoState({ status: 'ready', observation });
      } catch (err: unknown) {
        if (!active || controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        setEoState({
          status: 'unavailable',
          reason: 'Unable to reach Sentinel-2 Earth Observation service.',
        });
      }
    };

    void loadObservation();

    return () => {
      active = false;
      controller.abort();
    };
  }, [earthObservation, resolvedLon, resolvedLat, retryTick, featureId]);

  const observation = eoState.status === 'ready' ? eoState.observation : null;
  const measuredNdvi =
    observation && observation.indexComputed && typeof observation.ndvi === 'number'
      ? observation.ndvi
      : null;
  const ndviTokens = getNdviVisualTokens(measuredNdvi);

  return (
    <div className="space-y-4">
      {panelCenter && (
        <>
          <SolarPotentialPanel center={panelCenter} />
          <ElevationPanel center={panelCenter} />
        </>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
          <div className="flex items-center justify-between gap-1 mb-2 text-surface-500">
            <div className="flex items-center gap-2 min-w-0">
              <Activity className="h-4 w-4 shrink-0" />
              <h4 className="text-[10px] font-bold uppercase tracking-wider truncate">
                Vegetation (NDVI)
              </h4>
            </div>
            {eoState.status === 'unavailable' && resolvedCoords && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleRetry}
                className="h-6 min-h-6 px-1.5 text-[10px] text-primary-600 dark:text-primary-400"
                aria-label="Retry Sentinel-2 NDVI"
              >
                <RefreshCw className="h-3 w-3 mr-1" />
                Retry
              </Button>
            )}
          </div>

          {eoState.status === 'loading' ? (
            <>
              <p className="text-sm font-semibold text-fg-secondary">Loading Sentinel-2…</p>
              <div className="mt-2 text-caption text-fg-secondary">
                Querying Copernicus Sentinel-2 L2A
              </div>
            </>
          ) : eoState.status === 'no-coords' ? (
            <>
              <p className="text-sm font-semibold text-fg-secondary">Unavailable</p>
              <div className="mt-2 text-caption text-fg-secondary">
                Valid coordinates required for Sentinel-2 NDVI
              </div>
            </>
          ) : eoState.status === 'unavailable' ? (
            <>
              <p className="text-sm font-semibold text-fg-secondary">Unavailable</p>
              <div className="mt-2 text-caption text-fg-secondary">
                {eoState.reason}
              </div>
            </>
          ) : measuredNdvi !== null && observation ? (
            <>
              <p className={`text-sm font-semibold ${ndviTokens.textClass}`}>
                {measuredNdvi.toFixed(2)} — {ndviTokens.label}
              </p>
              <div className="mt-2 text-caption text-fg-secondary">
                Source: Copernicus Sentinel-2 L2A ({new Date(observation.acquisitionDate).toLocaleDateString()})
              </div>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-fg-secondary">Unavailable</p>
              <div className="mt-2 text-caption text-fg-secondary">
                {observation?.canopyHealthDescription || 'Clear Sentinel-2 pixels unavailable for this scene'}
              </div>
            </>
          )}
        </Card>

        <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
          <div className="flex items-center gap-2 mb-2 text-surface-500">
            <ThermometerSun className="h-4 w-4 text-surface-400" />
            <h4 className="text-[10px] font-bold uppercase tracking-wider">Heat Exposure</h4>
          </div>
          <p className="text-sm font-semibold text-fg-secondary">Unavailable</p>
          <div className="mt-2 text-caption text-fg-secondary">
            Live thermal surface feed not configured
          </div>
        </Card>

        <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
          <div className="flex items-center gap-2 mb-2 text-surface-500">
            <Droplets className="h-4 w-4 text-surface-400" />
            <h4 className="text-[10px] font-bold uppercase tracking-wider">Water Context</h4>
          </div>
          <p className="text-sm font-semibold text-fg-secondary">Unavailable</p>
          <div className="mt-2 text-caption text-fg-secondary">
            Live surface water feed not configured
          </div>
        </Card>

        <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
          <div className="flex items-center gap-2 mb-2 text-surface-500">
            <Mountain className="h-4 w-4 text-surface-400" />
            <h4 className="text-[10px] font-bold uppercase tracking-wider">Terrain</h4>
          </div>
          <p className="text-sm font-semibold text-fg-secondary">Unavailable</p>
          <div className="mt-2 text-caption text-fg-secondary">
            Live terrain slope feed not configured
          </div>
        </Card>
      </div>

      <div className="bg-surface-50 p-4 border border-surface-200 rounded-lg">
        <h4 className="text-sm font-semibold text-surface-900 mb-2 flex items-center gap-1.5">
          <Info className="h-4 w-4 text-surface-400" /> Provenance
        </h4>
        <p className="text-xs text-surface-600 leading-relaxed mb-3">
          Vegetation metrics are sampled live from Copernicus Sentinel-2 L2A (ESA) 10m imagery via Element84 Earth Search STAC COGs.
          Indicators without an active live feed display as unavailable rather than estimated.
          This output is analytical and does not replace official cadastral, zoning, or planning records.
        </p>
        {onLinkToMap && (
          <Button variant="outline" size="sm" className="w-full" onClick={onLinkToMap}>
            View in Map Workspace
          </Button>
        )}
      </div>
    </div>
  );
};
