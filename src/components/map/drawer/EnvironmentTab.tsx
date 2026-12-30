/**
 * ============================================================
 * FILE: src/components/map/drawer/EnvironmentTab.tsx
 * PURPOSE:
 *   Environmental risk intelligence, statutory floodline & coastal setback
 *   screening (PBI-016), groundwater table analysis, atmospheric monitoring,
 *   solar potential, and 500m catchment buffer analysis tab for RightDetailDrawer.
 *
 * RESPONSIBILITIES:
 *   - Render PropertySpatialContextCard (atmosphere, fire, seismic, NDVI)
 *   - Render EnvironmentalHazardCard (PBI-016 quad-state flood & coastal setback screener)
 *     Strictly enforces no false "clear" badge claims under PRAR-X Pattern 2
 *   - Render FloodWaterTableRiskCard (Cape Flats aquifer, groundwater depth)
 *   - Provide 500m walking catchment buffer trigger and vector results inspection
 *   - Host SolarPotentialPanel, AirQualityPanel, EnvironmentalSummaryCard, and NeighborhoodProfile
 *
 * ARCHITECTURE ROLE:
 *   Environmental and climate risk category tab inside RightDetailDrawer.
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Layers, Activity, Check, X)
 *   - @/components/ui/Button
 *   - @/components/planning/EnvironmentalHazardCard
 *   - @/services/spatial/EnvironmentalHazardService
 *   - @/components/map/PropertySpatialContextCard
 *   - @/components/map/EnvironmentalSummaryCard
 *   - @/components/env/SolarPotentialPanel
 *   - @/components/env/AirQualityPanel
 *   - @/components/neighborhood/NeighborhoodProfile
 *   - ./FloodWaterTableRiskCard
 *   - @/lib/utils (cn)
 *   - ./types (DrawerTabComponentProps)
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Migrated wildfire risk fetch to shared useParcelAsyncFetch hook
 *     so wildfireAssessment clears immediately on missing coordinates, parcel
 *     switches, and failed/empty responses with AbortController cancellation.
 *   - 2026-11-07: Wired PBI-016 EnvironmentalHazardCard with quad-state
 *     statutory screening (NWA §144, NEM:ICMA §15, CoCT Coastal By-Law 2020)
 *     and safe-harbor disclosures.
 *   - 2026-11-07: Refined Spatial Studio aesthetic: replaced non-compliant violet
 *     classes with canonical primary-* tokens; applied text-[10px] font-bold uppercase
 *     tracking-wider micro-labels; tabular-nums font-mono metrics; min-44px touch targets.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Layers, Activity, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import { PropertySpatialContextCard } from '@/components/map/PropertySpatialContextCard';
import { EnvironmentalHazardCard } from '@/components/planning/EnvironmentalHazardCard';
import {
  extractParcelHazardInput,
  fetchParcelEnvironmentalHazard,
  type EnvironmentalHazardFetchOutcome,
} from '@/services/spatial/environmentalHazardClient';
import { WildfireRiskCard } from '@/components/environmental/WildfireRiskCard';
import { NdviVegetationCard } from '@/components/environmental/NdviVegetationCard';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';
import type { NormalizedStacScene } from '@/types/earthObservation';
import { resolveApiUrl } from '@/utils/apiConfig';
import { auth } from '@/lib/firebase';
import {
  computeFeatureBboxLngLat,
  isProvincialFarmProperties,
} from '@/services/provincialFarmService';
import { FloodWaterTableRiskCard } from './FloodWaterTableRiskCard';
import { EnvironmentalSummaryCard } from '@/components/map/EnvironmentalSummaryCard';
import { SolarPotentialPanel } from '@/components/env/SolarPotentialPanel';
import { AirQualityPanel } from '@/components/env/AirQualityPanel';
import { NeighborhoodProfile } from '@/components/neighborhood/NeighborhoodProfile';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

interface ParcelNdviSummary {
  ndviScore: number | null;
  sceneDate: string | null;
  cloudCoverPct: number | null;
  sceneId: string | null;
  sceneCount: number;
  previousSceneDate: string | null;
  previousCloudCoverPct: number | null;
  retrievedAt: string;
  tileAssetUrl: string | null;
  unavailableReason: string | null;
}

export const EnvironmentTab: React.FC<DrawerTabComponentProps> = ({
  feature,
  elevation,
  showBuffer,
  setShowBuffer,
  bufferResults,
  isAnalyzingBuffer,
  onSaveBufferToDrawings,
  isSavingBuffer,
  activeLayers,
  onToggleLayer,
  onSelectNdviAssetUrl,
  className,
}) => {
  const sg26Code = feature.sg26 || (feature.properties as any)?.sg26 || feature.id;
  const parcelKey = String(feature?.id ?? sg26Code ?? '');

  // Async PostGIS environmental hazard evaluation (replaces static 7-box seed screening)
  const hazardInput = useMemo(() => extractParcelHazardInput(feature), [feature]);
  const hazardLng = hazardInput?.coordinates?.[0];
  const hazardLat = hazardInput?.coordinates?.[1];
  const hazardSg26 = hazardInput?.sg26 ?? '';

  const {
    data: hazardOutcome,
    isLoading: isHazardLoading,
    error: hazardError,
  } = useParcelAsyncFetch<EnvironmentalHazardFetchOutcome>({
    parcelKey,
    enabled: Boolean(hazardInput && hazardSg26),
    deps: [hazardSg26, hazardLng, hazardLat],
    fetcher: async (signal) => {
      if (!hazardInput) return null;
      return fetchParcelEnvironmentalHazard(hazardInput, signal);
    },
  });

  const featureCenter = feature?.center;
  const centroidLng = (feature as any)?.centroidLng as number | undefined;
  const centroidLat = (feature as any)?.centroidLat as number | undefined;

  const wildfireCoords = useMemo<[number, number] | null>(() => {
    const raw: [number, number] | null = featureCenter
      ? (Array.isArray(featureCenter)
          ? [featureCenter[0], featureCenter[1]]
          : [featureCenter.lng, featureCenter.lat])
      : typeof centroidLng === 'number' && typeof centroidLat === 'number'
      ? [centroidLng, centroidLat]
      : null;

    if (
      !raw ||
      typeof raw[0] !== 'number' ||
      typeof raw[1] !== 'number' ||
      !Number.isFinite(raw[0]) ||
      !Number.isFinite(raw[1]) ||
      (raw[0] === 0 && raw[1] === 0)
    ) {
      return null;
    }
    return raw;
  }, [featureCenter, centroidLng, centroidLat]);

  const wildfireLng = wildfireCoords?.[0];
  const wildfireLat = wildfireCoords?.[1];
  const isProvincialFarm = useMemo(() => isProvincialFarmProperties(feature), [feature]);
  const [wildfireRetryTick, setWildfireRetryTick] = useState(0);
  const [ndviRetryTick, setNdviRetryTick] = useState(0);

  const ndviBbox = useMemo(
    () => computeFeatureBboxLngLat(feature?.geometry as any, wildfireCoords),
    [feature?.geometry, wildfireCoords]
  );
  const ndviBboxParam = ndviBbox ? ndviBbox.map((n) => n.toFixed(6)).join(',') : null;

  const { data: wildfireAssessment, isLoading: isWildfireLoading } =
    useParcelAsyncFetch<EnvironmentalRiskResult>({
      parcelKey,
      enabled: Boolean(wildfireCoords && sg26Code),
      deps: [sg26Code, wildfireLng, wildfireLat, wildfireRetryTick],
      fetcher: async (signal) => {
        if (!wildfireCoords || !sg26Code) return null;
        const res = await fetch('/api/environmental/risk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parcelSg26: String(sg26Code), coordinates: wildfireCoords }),
          signal,
        });
        if (!res.ok) return null;
        const data = (await res.json()) as EnvironmentalRiskResult | null;
        return data && typeof data === 'object' ? data : null;
      },
    });

  // Live Sentinel-2 STAC scene metadata & parcel NDVI fetch (zero fabricated defaults)
  const {
    data: ndviSummary,
    isLoading: isNdviLoading,
    error: ndviError,
  } = useParcelAsyncFetch<ParcelNdviSummary>({
    parcelKey,
    enabled: Boolean(ndviBboxParam),
    deps: [ndviBboxParam, wildfireLng, wildfireLat, ndviRetryTick],
    fetcher: async (signal) => {
      if (!ndviBboxParam) return null;
      const endDate = new Date();
      const startDate = new Date(endDate.getTime() - 180 * 24 * 60 * 60 * 1000);
      const dateParam = `${startDate.toISOString().slice(0, 10)}/${endDate.toISOString().slice(0, 10)}`;

      const stacUrl = resolveApiUrl(
        `/api/raster/stac/ndvi?bbox=${encodeURIComponent(ndviBboxParam)}&date=${encodeURIComponent(dateParam)}&maxCloudCover=30`
      );

      let scenes: NormalizedStacScene[] = [];
      let stacUnavailableReason: string | null = null;
      let retrievedAt = new Date().toISOString();
      try {
        const stacRes = await fetch(stacUrl, { signal });
        retrievedAt = new Date().toISOString();
        if (stacRes.ok) {
          const payload = (await stacRes.json()) as { scenes?: NormalizedStacScene[] } | null;
          scenes = Array.isArray(payload?.scenes) ? payload.scenes : [];
          if (scenes.length === 0) {
            stacUnavailableReason =
              'No cloud-cleared Sentinel-2 L2A scenes matched this parcel in the last 180 days.';
          }
        } else {
          stacUnavailableReason = `Sentinel-2 STAC service returned HTTP ${stacRes.status}.`;
        }
      } catch (err) {
        if (signal.aborted) throw err;
      }

      const latestScene = scenes[0] ?? null;
      const previousScene = scenes[1] ?? null;

      // Fetch parcel-level NDVI metric from property-dossier when coordinates are present
      let parcelNdvi: number | null = null;
      let dossierSceneDate: string | null = null;
      let dossierCloudCover: number | null = null;
      if (wildfireCoords) {
        const [lng, lat] = wildfireCoords;
        try {
          const token = await auth.currentUser?.getIdToken().catch(() => null);
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (token) headers['Authorization'] = `Bearer ${token}`;
          const dossierRes = await fetch(resolveApiUrl('/api/context/property-dossier'), {
            method: 'POST',
            headers,
            body: JSON.stringify({
              erfNumber: feature?.erfNumber || feature?.id || 'UNKNOWN',
              coordinates: [lng, lat],
              address: feature?.address || '',
              suburb: feature?.suburb || 'City of Cape Town',
              zoningCode: feature?.zoning || 'R1',
              marketValuationZar: feature?.lastValuation || 0,
            }),
            signal,
          });
          if (dossierRes.ok) {
            const dossier = (await dossierRes.json()) as {
              environmentalContext?: {
                earthObservation?: {
                  ndvi?: number;
                  sceneDate?: string;
                  cloudCoverPercent?: number;
                } | null;
              };
            };
            const eo = dossier?.environmentalContext?.earthObservation;
            if (eo && typeof eo.ndvi === 'number' && Number.isFinite(eo.ndvi)) {
              parcelNdvi = eo.ndvi;
            }
            if (eo?.sceneDate) dossierSceneDate = eo.sceneDate;
            if (typeof eo?.cloudCoverPercent === 'number' && Number.isFinite(eo.cloudCoverPercent)) {
              dossierCloudCover = eo.cloudCoverPercent;
            }
          }
        } catch (err) {
          if (signal.aborted) throw err;
        }
      }

      const sceneDate = latestScene?.acquisitionDate ?? dossierSceneDate;
      const cloudCoverPct = latestScene?.cloudCoverPercent ?? dossierCloudCover;
      const tileAssetUrl = latestScene?.assets?.nir ?? latestScene?.assets?.red ?? null;

      return {
        ndviScore: parcelNdvi,
        sceneDate,
        cloudCoverPct,
        sceneId: latestScene?.id ?? null,
        sceneCount: scenes.length,
        previousSceneDate: previousScene?.acquisitionDate ?? null,
        previousCloudCoverPct: previousScene?.cloudCoverPercent ?? null,
        retrievedAt: latestScene?.provenance?.retrievedAt ?? retrievedAt,
        tileAssetUrl,
        unavailableReason:
          parcelNdvi === null
            ? (stacUnavailableReason ??
              'Live Sentinel-2 NDVI metrics are temporarily unavailable for this parcel.')
            : null,
      };
    },
  });

  useEffect(() => {
    onSelectNdviAssetUrl?.(ndviSummary?.tileAssetUrl ?? null);
  }, [ndviSummary?.tileAssetUrl, onSelectNdviAssetUrl]);

  const isNdviLayerActive = Boolean(activeLayers?.includes('sentinel2_ndvi'));
  const handleToggleNdviLayer = onToggleLayer
    ? () => {
        if (ndviSummary?.tileAssetUrl) {
          onSelectNdviAssetUrl?.(ndviSummary.tileAssetUrl);
        }
        onToggleLayer('sentinel2_ndvi');
      }
    : undefined;

  return (
    <div className={cn("space-y-4", className)}>
      {/* Real-time Environmental & Spatial Context Dossier */}
      <PropertySpatialContextCard feature={feature} />

      {/* Statutory Flood, Wetland & Coastal Setback Screener (PostGIS) */}
      <EnvironmentalHazardCard
        assessment={hazardOutcome?.assessment ?? null}
        parcelSg26={sg26Code}
        isLoading={isHazardLoading}
        isUnavailable={
          !isHazardLoading &&
          (!hazardOutcome || hazardOutcome.status !== 'ok' || Boolean(hazardError))
        }
        unavailableMessage={
          hazardOutcome?.unavailableMessage ??
          (hazardError ? hazardError.message : null) ??
          (!hazardInput ? 'Parcel coordinates are unavailable for spatial hazard screening.' : null)
        }
      />

      {/* Wildfire Exposure & Veld / WUI Screener */}
      <WildfireRiskCard
        assessment={wildfireAssessment}
        isLoading={isWildfireLoading}
        isProvincialFarm={isProvincialFarm}
        onRetry={() => setWildfireRetryTick((n) => n + 1)}
      />

      {/* Sentinel-2 STAC Dynamic NDVI Vegetation Health */}
      <NdviVegetationCard
        ndviScore={ndviSummary?.ndviScore ?? null}
        sceneDate={ndviSummary?.sceneDate ?? null}
        cloudCoverPct={ndviSummary?.cloudCoverPct ?? null}
        sceneId={ndviSummary?.sceneId ?? null}
        sceneCount={ndviSummary?.sceneCount ?? null}
        previousSceneDate={ndviSummary?.previousSceneDate ?? null}
        previousCloudCoverPct={ndviSummary?.previousCloudCoverPct ?? null}
        retrievedAt={ndviSummary?.retrievedAt ?? null}
        isProvincialFarm={isProvincialFarm}
        isUnavailable={!isNdviLoading && (Boolean(ndviError) || ndviSummary?.ndviScore == null)}
        unavailableReason={
          !ndviBboxParam
            ? 'Valid EPSG:4326 parcel coordinates are required to query Sentinel-2 STAC scenes.'
            : (ndviSummary?.unavailableReason ?? ndviError?.message ?? null)
        }
        onRetry={ndviBboxParam ? () => setNdviRetryTick((n) => n + 1) : undefined}
        isLayerActive={isNdviLayerActive}
        onToggleLayer={handleToggleNdviLayer}
        isLoading={isNdviLoading}
      />

      {/* Statutory Flood Risk, Catchment Basin & Groundwater Intelligence */}
      <FloodWaterTableRiskCard feature={feature} elevationM={elevation} />

      {/* 500m Geodesic Catchment Walking Buffer Scanner */}
      {setShowBuffer && (
        <div className="bg-elevated/80 backdrop-blur-xs p-4 rounded-xl border border-border-default/80 space-y-3 shadow-xs">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-lg bg-primary-100 dark:bg-primary-950 text-primary-600 dark:text-primary-400 flex items-center justify-center shrink-0 border border-primary-200/50 dark:border-primary-800/50">
                <Layers className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h5 className="text-sm font-semibold text-fg-primary">
                    500m Catchment Buffer
                  </h5>
                  <span className="text-[10px] font-bold uppercase tracking-wider bg-primary-100 dark:bg-primary-950 text-primary-700 dark:text-primary-300 px-2 py-0.5 rounded-full border border-primary-200/50 dark:border-primary-800/50">
                    ~6 min walk
                  </span>
                </div>
                <p className="text-xs text-fg-secondary leading-relaxed mt-0.5">
                  Geodesic walking catchment (0.785 km²) analyzing adjacent amenities, transit corridors, and zoning mix.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <Button
              variant={showBuffer ? "secondary" : "primary"}
              size="sm"
              className="flex-1 min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              onClick={() => setShowBuffer(!showBuffer)}
            >
              {showBuffer ? (
                <>
                  <X className="w-3.5 h-3.5 mr-1.5" />
                  Clear 500m Buffer
                </>
              ) : (
                <>
                  <Activity className="w-3.5 h-3.5 mr-1.5" />
                  Scan 500m Catchment
                </>
              )}
            </Button>

            {showBuffer && onSaveBufferToDrawings && (
              <Button
                variant="outline"
                size="sm"
                disabled={isSavingBuffer || isAnalyzingBuffer}
                className="min-h-[44px] text-xs font-semibold border-primary-500/30 text-primary-600 dark:text-primary-400 hover:bg-primary-500/10 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                onClick={() => onSaveBufferToDrawings()}
              >
                {isSavingBuffer ? (
                  <Activity className="w-3.5 h-3.5 animate-spin mr-1.5" />
                ) : (
                  <Check className="w-3.5 h-3.5 mr-1.5" />
                )}
                Save to Drawings
              </Button>
            )}
          </div>

          {showBuffer && (
            <div className="pt-2 border-t border-border-default/80 space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] font-bold text-surface-500 uppercase tracking-wider font-mono">
                  Catchment Intelligence
                </span>
                {isAnalyzingBuffer && (
                  <div className="flex items-center gap-1.5 text-[10px] text-primary-500 font-mono">
                    <Activity className="h-3 w-3 animate-spin" />
                    <span>Scanning vector layers…</span>
                  </div>
                )}
              </div>

              {bufferResults.length === 0 && !isAnalyzingBuffer ? (
                <div className="p-3 bg-muted/70 border border-border-default/70 rounded-lg text-center space-y-1">
                  <p className="text-xs font-medium text-fg-secondary">
                    No intersecting features detected in active layers.
                  </p>
                  <p className="text-[11px] text-fg-secondary">
                    Tip: Enable Infrastructure (Clinics, Schools) or Transport overlays in the left panel to detect specific amenities.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {bufferResults.map((group, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-lg border border-border-default/70 bg-muted/50 flex items-center justify-between text-xs min-w-0"
                    >
                      <span className="font-semibold text-fg-primary truncate max-w-[140px]" title={group.category}>
                        {group.category}
                      </span>
                      <span className="tabular-nums font-mono text-primary-600 dark:text-primary-400 font-bold shrink-0">
                        {group.count} features
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Solar Potential & Air Quality Panels */}
      {feature?.center && (() => {
        const centerCoords = Array.isArray(feature.center)
          ? { lat: (feature.center as unknown as [number, number])[1], lng: (feature.center as unknown as [number, number])[0] }
          : feature.center;
        return (
          <>
            <SolarPotentialPanel center={centerCoords} />
            <AirQualityPanel center={centerCoords} />
          </>
        );
      })()}

      {/* Environmental Summary Card & Neighborhood Profile */}
      <EnvironmentalSummaryCard feature={feature} />
      <NeighborhoodProfile feature={feature} />
    </div>
  );
};
