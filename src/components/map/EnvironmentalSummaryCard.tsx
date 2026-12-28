/**
 * ============================================================
 * FILE: src/components/map/EnvironmentalSummaryCard.tsx
 * PURPOSE:
 *   Compact summary card showing headline environmental metrics for a property,
 *   such as solar potential rating, elevation, and exposure summary. Used as a
 *   quick-glance insight inside property popups or dashboards.
 *
 * RESPONSIBILITIES:
 *   - Render headline environmental metric(s)
 *   - Present a concise, scannable summary
 *
 * ARCHITECTURE ROLE:
 *   Lightweight presentational card fed by environmental context values.
 *
 * KEY ELEMENTS:
 *   - EnvironmentalSummaryCard component
 *
 * DEPENDENCIES:
 *   - React
 *   - UI primitives (Card)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     Environmental metrics/props.
 *   Output:
 *     Summary card UI.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed hardcoded Sentinel-2 NDVI, Landsat 8 LST, water context,
 *     and SRTM slope strings; bound metrics to live parcel data or explicit
 *     unavailable indicators.
 * ============================================================
 */
import React, { useMemo } from 'react';
import { Card } from '@/components/ui/Card';
import { EarthEngineStatusBanner } from './EarthEngineStatusBanner';
import { useEarthEngineAccess } from '@/hooks/useEarthEngineAccess';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import type { PropertyEarthObservationSummary } from '@/services/geospatialProviders/StacSentinelProvider';
import { Activity, Droplets, Mountain, ThermometerSun, Info } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SolarPotentialPanel } from '../env/SolarPotentialPanel';
import { ElevationPanel } from '../env/ElevationPanel';

export interface EnvironmentalSummaryCardProps {
  featureId?: string;
  feature?: any;
  earthObservation?: PropertyEarthObservationSummary | null;
  elevationMeters?: number | null;
  onLinkToMap?: () => void;
}

function formatLiveNdvi(val: number): string {
  const fixed = val.toFixed(2);
  if (Object.is(Number(fixed), -0) || fixed === '-0.00') return '0.00';
  return val > 0 ? `+${fixed}` : fixed;
}

export const EnvironmentalSummaryCard: React.FC<EnvironmentalSummaryCardProps> = ({
  featureId,
  feature,
  earthObservation,
  elevationMeters = null,
  onLinkToMap,
}) => {
  const { hasAccess, isChecking } = useEarthEngineAccess();

  const centerCoords = useMemo<{ lat: number; lng: number } | null>(() => {
    if (!feature?.center) return null;
    const raw = Array.isArray(feature.center)
      ? { lng: feature.center[0], lat: feature.center[1] }
      : { lng: feature.center.lng, lat: feature.center.lat };
    if (
      typeof raw.lat !== 'number' ||
      typeof raw.lng !== 'number' ||
      !Number.isFinite(raw.lat) ||
      !Number.isFinite(raw.lng) ||
      (Math.abs(raw.lng) < 0.001 && Math.abs(raw.lat) < 0.001)
    ) {
      return null;
    }
    return raw;
  }, [feature?.center]);

  const shouldFetchLiveEo = earthObservation === undefined && Boolean(centerCoords);

  const { data: fetchedEo } = useParcelAsyncFetch<PropertyEarthObservationSummary>({
    parcelKey: String(feature?.id ?? featureId ?? ''),
    enabled: shouldFetchLiveEo,
    deps: [centerCoords?.lng, centerCoords?.lat],
    fetcher: async (signal) => {
      if (!centerCoords) return null;
      const res = await fetch(
        `/api/context/earth-observation?lat=${encodeURIComponent(String(centerCoords.lat))}&lon=${encodeURIComponent(String(centerCoords.lng))}`,
        { signal }
      );
      if (!res.ok) return null;
      const payload = (await res.json().catch(() => null)) as
        | { data?: PropertyEarthObservationSummary | null }
        | PropertyEarthObservationSummary
        | null;
      if (!payload || typeof payload !== 'object') return null;
      return 'data' in payload ? (payload.data ?? null) : (payload as PropertyEarthObservationSummary);
    },
  });

  if (isChecking) return null;

  const liveEo = earthObservation !== undefined ? earthObservation : fetchedEo;
  const hasLiveNdvi =
    Boolean(liveEo?.indexComputed) &&
    typeof liveEo?.ndvi === 'number' &&
    Number.isFinite(liveEo.ndvi);

  const hasLiveElevation =
    typeof elevationMeters === 'number' && Number.isFinite(elevationMeters);

  const sceneDateLabel = liveEo?.acquisitionDate
    ? liveEo.acquisitionDate.slice(0, 10)
    : null;

  return (
    <div className="space-y-4">
      {centerCoords && (
        <>
          <SolarPotentialPanel center={centerCoords} />
          <ElevationPanel center={centerCoords} />
        </>
      )}

      {!hasAccess ? (
        <EarthEngineStatusBanner />
      ) : (
        <>
          <EarthEngineStatusBanner />

          <div className="grid grid-cols-2 gap-3" data-testid="environmental-summary-grid">
            <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
              <div className="flex items-center gap-2 mb-2 text-surface-500">
                <Activity className="h-4 w-4" />
                <h4 className="text-[10px] font-bold uppercase tracking-wider">Vegetation (NDVI)</h4>
              </div>
              {hasLiveNdvi && liveEo?.ndvi !== null && liveEo?.ndvi !== undefined ? (
                <>
                  <p className="text-sm font-semibold text-state-success font-mono">
                    {formatLiveNdvi(liveEo.ndvi)}
                    {liveEo.canopyHealthRating ? ` · ${liveEo.canopyHealthRating}` : ''}
                  </p>
                  <div className="mt-2 text-caption text-surface-500">
                    Source: Sentinel-2 L2A{sceneDateLabel ? ` (${sceneDateLabel})` : ''}
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-surface-500">Unavailable</p>
                  <div className="mt-2 text-caption text-surface-500">
                    {sceneDateLabel
                      ? `Sentinel-2 scene ${sceneDateLabel} · pixel sampling unavailable`
                      : 'Sentinel-2 live pixel sampling unavailable'}
                  </div>
                </>
              )}
            </Card>

            <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
              <div className="flex items-center gap-2 mb-2 text-surface-500">
                <ThermometerSun className="h-4 w-4 text-state-warning" />
                <h4 className="text-[10px] font-bold uppercase tracking-wider">Heat Resilience</h4>
              </div>
              {hasLiveNdvi && liveEo?.urbanHeatResilienceIndex ? (
                <>
                  <p className="text-sm font-semibold text-surface-900">
                    {liveEo.urbanHeatResilienceIndex}
                  </p>
                  <div className="mt-2 text-caption text-surface-500">
                    Derived from live Sentinel-2 canopy NDVI
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-surface-500">Unavailable</p>
                  <div className="mt-2 text-caption text-surface-500">
                    Live thermal / canopy index unavailable
                  </div>
                </>
              )}
            </Card>

            <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
              <div className="flex items-center gap-2 mb-2 text-surface-500">
                <Droplets className="h-4 w-4 text-primary-500" />
                <h4 className="text-[10px] font-bold uppercase tracking-wider">Water Context</h4>
              </div>
              <p className="text-sm font-semibold text-surface-500">Unavailable</p>
              <div className="mt-2 text-caption text-surface-500">
                Live surface-water index not connected
              </div>
            </Card>

            <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
              <div className="flex items-center gap-2 mb-2 text-surface-500">
                <Mountain className="h-4 w-4" />
                <h4 className="text-[10px] font-bold uppercase tracking-wider">Terrain</h4>
              </div>
              {hasLiveElevation && elevationMeters !== null ? (
                <>
                  <p className="text-sm font-semibold text-surface-900 font-mono">
                    {Math.round(elevationMeters)} m elevation
                  </p>
                  <div className="mt-2 text-caption text-surface-500">
                    Live parcel elevation lookup
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-surface-500">Unavailable</p>
                  <div className="mt-2 text-caption text-surface-500">
                    Terrain elevation data unavailable
                  </div>
                </>
              )}
            </Card>
          </div>

          <div className="bg-surface-50 p-4 border border-surface-200 rounded-lg">
            <h4 className="text-sm font-semibold text-surface-900 mb-2 flex items-center gap-1.5">
              <Info className="h-4 w-4 text-surface-400" /> Provenance
            </h4>
            <p className="text-xs text-surface-600 leading-relaxed mb-3">
              {liveEo?.sceneId && sceneDateLabel
                ? `Copernicus Sentinel-2 L2A via STAC (scene ${liveEo.sceneId}, acquired ${sceneDateLabel}). Unconfigured or offline environmental feeds are shown as unavailable.`
                : 'Environmental metrics are populated from live Copernicus Sentinel-2 STAC observations and elevation feeds when available; unconfigured feeds are shown as unavailable.'}
            </p>
            {onLinkToMap && (
              <Button variant="outline" size="sm" className="w-full" onClick={onLinkToMap}>
                View in Map Workspace
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
};
