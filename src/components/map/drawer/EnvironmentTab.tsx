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
 *   - 2026-12-28: Wired NdviVegetationCard and EnvironmentalSummaryCard to live
 *     /api/raster/stac/ndvi and /api/context/earth-observation fetches via
 *     useParcelAsyncFetch with AbortController cancellation.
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

import React, { useMemo } from 'react';
import { Layers, Activity, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import { PropertySpatialContextCard } from '@/components/map/PropertySpatialContextCard';
import { EnvironmentalHazardCard } from '@/components/planning/EnvironmentalHazardCard';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import type { EnvironmentalHazardResult } from '@/types/environmentalHazard';
import { WildfireRiskCard } from '@/components/environmental/WildfireRiskCard';
import { NdviVegetationCard } from '@/components/environmental/NdviVegetationCard';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';
import type { NormalizedStacScene } from '@/types/earthObservation';
import type { PropertyEarthObservationSummary } from '@/services/geospatialProviders/StacSentinelProvider';
import { FloodWaterTableRiskCard } from './FloodWaterTableRiskCard';
import { EnvironmentalSummaryCard } from '@/components/map/EnvironmentalSummaryCard';
import { SolarPotentialPanel } from '@/components/env/SolarPotentialPanel';
import { AirQualityPanel } from '@/components/env/AirQualityPanel';
import { NeighborhoodProfile } from '@/components/neighborhood/NeighborhoodProfile';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

export const EnvironmentTab: React.FC<DrawerTabComponentProps> = ({
  feature,
  elevation,
  showBuffer,
  setShowBuffer,
  bufferResults,
  isAnalyzingBuffer,
  onSaveBufferToDrawings,
  isSavingBuffer,
  className,
}) => {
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

  const { data: wildfireAssessment, isLoading: isWildfireLoading } =
    useParcelAsyncFetch<EnvironmentalRiskResult>({
      parcelKey: String(feature?.id ?? sg26Code ?? ''),
      enabled: Boolean(wildfireCoords && sg26Code),
      deps: [sg26Code, wildfireLng, wildfireLat],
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

  interface ParcelNdviFetchResult {
    ndviScore: number | null;
    sceneDate: string | null;
    cloudCoverPct: number | null;
    unavailableReason: string | null;
    earthObservation: PropertyEarthObservationSummary | null;
  }

  const { data: parcelNdviData, isLoading: isNdviLoading } =
    useParcelAsyncFetch<ParcelNdviFetchResult>({
      parcelKey: String(feature?.id ?? sg26Code ?? ''),
      enabled: Boolean(wildfireCoords),
      deps: [wildfireLng, wildfireLat],
      fetcher: async (signal) => {
        if (!wildfireCoords) return null;
        const [lng, lat] = wildfireCoords;
        const bufferDeg = 0.002;
        const bbox = [
          Math.max(-180, lng - bufferDeg).toFixed(5),
          Math.max(-90, lat - bufferDeg).toFixed(5),
          Math.min(180, lng + bufferDeg).toFixed(5),
          Math.min(90, lat + bufferDeg).toFixed(5),
        ].join(',');

        const endDate = new Date();
        const startDate = new Date(endDate.getTime() - 90 * 24 * 60 * 60 * 1000);
        const dateParam = `${startDate.toISOString().slice(0, 10)}/${endDate.toISOString().slice(0, 10)}`;

        const [stacRes, eoRes] = await Promise.allSettled([
          fetch(
            `/api/raster/stac/ndvi?bbox=${encodeURIComponent(bbox)}&date=${encodeURIComponent(dateParam)}&maxCloudCover=15`,
            { signal }
          ),
          fetch(
            `/api/context/earth-observation?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}`,
            { signal }
          ),
        ]);

        let stacScene: NormalizedStacScene | null = null;
        if (stacRes.status === 'fulfilled' && stacRes.value.ok) {
          const stacPayload = (await stacRes.value.json().catch(() => null)) as
            | { scenes?: NormalizedStacScene[] }
            | null;
          if (Array.isArray(stacPayload?.scenes) && stacPayload.scenes.length > 0) {
            stacScene = stacPayload.scenes[0];
          }
        }

        let eoObs: PropertyEarthObservationSummary | null = null;
        if (eoRes.status === 'fulfilled' && eoRes.value.ok) {
          const eoPayload = (await eoRes.value.json().catch(() => null)) as
            | { data?: PropertyEarthObservationSummary | null }
            | PropertyEarthObservationSummary
            | null;
          if (eoPayload && typeof eoPayload === 'object') {
            eoObs = 'data' in eoPayload ? (eoPayload.data ?? null) : (eoPayload as PropertyEarthObservationSummary);
          }
        }

        const hasLiveNdvi =
          Boolean(eoObs?.indexComputed) &&
          typeof eoObs?.ndvi === 'number' &&
          Number.isFinite(eoObs.ndvi);

        const sceneDate = stacScene?.acquisitionDate ?? eoObs?.acquisitionDate ?? null;
        const cloudCoverPct =
          typeof stacScene?.cloudCoverPercent === 'number'
            ? stacScene.cloudCoverPercent
            : typeof eoObs?.cloudCoverPercent === 'number'
            ? eoObs.cloudCoverPercent
            : null;

        const unavailableReason = hasLiveNdvi
          ? null
          : eoObs?.indexUnavailableReason ??
            (sceneDate
              ? 'Live B04/B08 pixel sampling is unavailable for this scene.'
              : 'No recent low-cloud Sentinel-2 scene found for this parcel.');

        return {
          ndviScore: hasLiveNdvi ? (eoObs?.ndvi ?? null) : null,
          sceneDate,
          cloudCoverPct,
          unavailableReason,
          earthObservation: eoObs,
        };
      },
    });

  return (
    <div className={cn("space-y-4 animate-in fade-in", className)}>
      {/* Real-time Environmental & Spatial Context Dossier */}
      <PropertySpatialContextCard feature={feature} />

      {/* PBI-016: Statutory Flood & Coastal Setback Screener */}
      <EnvironmentalHazardCard
        assessment={hazardAssessment}
        parcelSg26={sg26Code}
      />

      {/* PBI-052: Wildfire Exposure & Fynbos WUI Screener */}
      <WildfireRiskCard
        assessment={wildfireAssessment}
        isLoading={isWildfireLoading}
      />

      {/* PBI-054: Sentinel-2 STAC Dynamic NDVI Vegetation Health */}
      <NdviVegetationCard
        ndviScore={parcelNdviData?.ndviScore ?? null}
        sceneDate={parcelNdviData?.sceneDate ?? null}
        cloudCoverPct={parcelNdviData?.cloudCoverPct ?? null}
        unavailableReason={parcelNdviData?.unavailableReason ?? null}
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
      <EnvironmentalSummaryCard
        feature={feature}
        earthObservation={parcelNdviData?.earthObservation ?? null}
        elevationMeters={typeof elevation === 'number' ? elevation : null}
      />
      <NeighborhoodProfile feature={feature} />
    </div>
  );
};
