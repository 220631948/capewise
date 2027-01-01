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
 *   - 2026-12-30: Attached Firebase Bearer Authorization header to
 *     POST /api/environmental/risk and unwrapped { data } response envelopes
 *     for WildfireRiskCard.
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

import React, { useCallback, useMemo, useState } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router';
import { Layers, Activity, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { buildAuthRouteUrl } from '@/utils/returnPath';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import { PropertySpatialContextCard } from '@/components/map/PropertySpatialContextCard';
import { EnvironmentalHazardCard } from '@/components/planning/EnvironmentalHazardCard';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import type { EnvironmentalHazardResult } from '@/types/environmentalHazard';
import { WildfireRiskCard } from '@/components/environmental/WildfireRiskCard';
import { UrbanForestryBioNetCard } from '@/components/environmental/UrbanForestryBioNetCard';
import {
  SpectralVegetationSection,
  type SpectralVegetationSectionProps,
} from '@/components/environmental/SpectralVegetationSection';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';
import type { NormalizedStacScene } from '@/types/earthObservation';
import {
  computeFeatureBboxLngLat,
  isProvincialFarmProperties,
} from '@/services/provincialFarmService';
import { FloodWaterTableRiskCard } from './FloodWaterTableRiskCard';
import { EnvironmentalSummaryCard } from '@/components/map/EnvironmentalSummaryCard';
import { SolarPotentialPanel } from '@/components/env/SolarPotentialPanel';
import { AirQualityPanel } from '@/components/env/AirQualityPanel';
import { NeighborhoodProfile } from '@/components/neighborhood/NeighborhoodProfile';
import { auth } from '@/lib/firebase';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

const RouterWiredSpectralSection: React.FC<
  Omit<SpectralVegetationSectionProps, 'onSignIn' | 'onSignUp'>
> = (props) => {
  const navigate = useNavigate();
  const location = useLocation();

  const handleSignIn = useCallback(() => {
    navigate(buildAuthRouteUrl('/sign-in', { returnTo: location }), {
      state: { from: location },
    });
  }, [location, navigate]);

  const handleSignUp = useCallback(() => {
    navigate(buildAuthRouteUrl('/sign-up', { returnTo: location }), {
      state: { from: location },
    });
  }, [location, navigate]);

  return (
    <SpectralVegetationSection
      {...props}
      onSignIn={handleSignIn}
      onSignUp={handleSignUp}
    />
  );
};

export const EnvironmentTab: React.FC<DrawerTabComponentProps> = ({
  feature,
  elevation,
  showBuffer,
  setShowBuffer,
  bufferResults,
  isAnalyzingBuffer,
  onSaveBufferToDrawings,
  isSavingBuffer,
  onOpenCommercialCheckout,
  className,
}) => {
  const inRouter = useInRouterContext();
  // PBI-016: Quad-state environmental hazard evaluation (Floodlines & Coastal Setback)
  const hazardAssessment = useMemo<EnvironmentalHazardResult>(() => {
    if (feature?.geometry && (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')) {
      try {
        return EnvironmentalHazardService.evaluateParcelGeometry(feature as any);
      } catch {
        // Fall back to coordinate evaluation
      }
    }

    const coords: [number, number] | null = feature?.center
      ? (Array.isArray(feature.center)
          ? [feature.center[0], feature.center[1]]
          : [feature.center.lng, feature.center.lat])
      : (feature as any)?.centroidLng && (feature as any)?.centroidLat
      ? [(feature as any).centroidLng, (feature as any).centroidLat]
      : null;

    return EnvironmentalHazardService.evaluateCoordinate(coords);
  }, [feature]);

  const sg26Code = feature.sg26 || (feature.properties as any)?.sg26 || feature.id;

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
      parcelKey: String(feature?.id ?? sg26Code ?? ''),
      enabled: Boolean(wildfireCoords && sg26Code),
      deps: [sg26Code, wildfireLng, wildfireLat, wildfireRetryTick],
      fetcher: async (signal) => {
        if (!wildfireCoords || !sg26Code) return null;
        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) {
          headers['Authorization'] = `Bearer ${idToken}`;
        }
        const res = await fetch('/api/environmental/risk', {
          method: 'POST',
          headers,
          body: JSON.stringify({ parcelSg26: String(sg26Code), coordinates: wildfireCoords }),
          signal,
        });
        if (!res.ok) return null;
        const payload = (await res.json()) as
          | { data?: EnvironmentalRiskResult | null }
          | EnvironmentalRiskResult
          | null;
        const data =
          payload && typeof payload === 'object' && 'data' in payload
            ? (payload?.data ?? null)
            : (payload as EnvironmentalRiskResult | null);
        return data && typeof data === 'object' ? data : null;
      },
    });

  interface NdviStacFetchState {
    scenes: NormalizedStacScene[];
    retrievedAt: string;
    unavailableReason?: string | null;
  }

  const { data: ndviState, isLoading: isNdviLoading } =
    useParcelAsyncFetch<NdviStacFetchState>({
      parcelKey: String(feature?.id ?? sg26Code ?? ''),
      enabled: Boolean(ndviBboxParam),
      deps: [ndviBboxParam, ndviRetryTick],
      fetcher: async (signal) => {
        if (!ndviBboxParam) return null;
        const endDate = new Date();
        const startDate = new Date(endDate.getTime() - 180 * 24 * 60 * 60 * 1000);
        const dateParam = `${startDate.toISOString().slice(0, 10)}/${endDate.toISOString().slice(0, 10)}`;
        const url = `/api/raster/stac/ndvi?bbox=${encodeURIComponent(ndviBboxParam)}&date=${encodeURIComponent(dateParam)}&maxCloudCover=30`;
        const res = await fetch(url, { signal });
        const retrievedAt = new Date().toISOString();
        if (!res.ok) {
          return {
            scenes: [],
            retrievedAt,
            unavailableReason: `Sentinel-2 STAC service returned HTTP ${res.status}.`,
          };
        }
        const payload = (await res.json()) as { scenes?: NormalizedStacScene[] } | null;
        const scenes = Array.isArray(payload?.scenes) ? payload.scenes : [];
        return {
          scenes,
          retrievedAt,
          unavailableReason:
            scenes.length === 0
              ? 'No cloud-cleared Sentinel-2 L2A scenes matched this parcel in the last 180 days.'
              : null,
        };
      },
    });

  const latestNdviScene = ndviState?.scenes?.[0] ?? null;
  const previousNdviScene = ndviState?.scenes?.[1] ?? null;

  return (
    <div className={cn("space-y-4", className)}>
      {/* Real-time Environmental & Spatial Context Dossier */}
      <PropertySpatialContextCard feature={feature} hazardAssessment={hazardAssessment} />

      {/* PBI-016: Statutory Flood & Coastal Setback Screener */}
      <EnvironmentalHazardCard
        assessment={hazardAssessment}
        parcelSg26={sg26Code}
      />

      {/* Live Western Cape BioNet & Municipal LiDAR Tree Canopy Screener */}
      <UrbanForestryBioNetCard
        feature={feature}
        ndviSceneDate={latestNdviScene?.acquisitionDate ?? null}
      />

      {/* Wildfire Exposure & Veld / WUI Screener */}
      <WildfireRiskCard
        assessment={wildfireAssessment}
        isLoading={isWildfireLoading}
        isProvincialFarm={isProvincialFarm}
        onRetry={() => setWildfireRetryTick((n) => n + 1)}
      />

      {/* Sentinel-2 STAC Dynamic NDVI Vegetation Health */}
      {inRouter ? (
        <RouterWiredSpectralSection
          feature={feature}
          isProvincialFarm={isProvincialFarm}
          fallbackSceneDate={latestNdviScene?.acquisitionDate ?? null}
          fallbackCloudCoverPct={latestNdviScene?.cloudCoverPercent ?? null}
          fallbackSceneId={latestNdviScene?.id ?? null}
          fallbackSceneCount={ndviState?.scenes?.length ?? null}
          fallbackPreviousSceneDate={previousNdviScene?.acquisitionDate ?? null}
          fallbackPreviousCloudCoverPct={previousNdviScene?.cloudCoverPercent ?? null}
          fallbackRetrievedAt={latestNdviScene?.provenance?.retrievedAt ?? ndviState?.retrievedAt ?? null}
          fallbackUnavailableReason={
            !ndviBboxParam
              ? 'Valid EPSG:4326 parcel coordinates are required to query Sentinel-2 STAC scenes.'
              : (ndviState?.unavailableReason ?? null)
          }
          onRetryMetadata={ndviBboxParam ? () => setNdviRetryTick((n) => n + 1) : undefined}
          isMetadataLoading={isNdviLoading}
          onExportDossier={onOpenCommercialCheckout ? () => onOpenCommercialCheckout() : undefined}
        />
      ) : (
        <SpectralVegetationSection
          feature={feature}
          isProvincialFarm={isProvincialFarm}
          fallbackSceneDate={latestNdviScene?.acquisitionDate ?? null}
          fallbackCloudCoverPct={latestNdviScene?.cloudCoverPercent ?? null}
          fallbackSceneId={latestNdviScene?.id ?? null}
          fallbackSceneCount={ndviState?.scenes?.length ?? null}
          fallbackPreviousSceneDate={previousNdviScene?.acquisitionDate ?? null}
          fallbackPreviousCloudCoverPct={previousNdviScene?.cloudCoverPercent ?? null}
          fallbackRetrievedAt={latestNdviScene?.provenance?.retrievedAt ?? ndviState?.retrievedAt ?? null}
          fallbackUnavailableReason={
            !ndviBboxParam
              ? 'Valid EPSG:4326 parcel coordinates are required to query Sentinel-2 STAC scenes.'
              : (ndviState?.unavailableReason ?? null)
          }
          onRetryMetadata={ndviBboxParam ? () => setNdviRetryTick((n) => n + 1) : undefined}
          isMetadataLoading={isNdviLoading}
          onExportDossier={onOpenCommercialCheckout ? () => onOpenCommercialCheckout() : undefined}
        />
      )}

      {/* Catchment Basin & Groundwater Intelligence (unified with canonical hazard verdict) */}
      <FloodWaterTableRiskCard
        feature={feature}
        elevationM={elevation}
        hazardAssessment={hazardAssessment}
      />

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
