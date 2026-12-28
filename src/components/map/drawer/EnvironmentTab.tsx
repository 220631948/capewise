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

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layers, Activity, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import { useParcelPropertyDossier } from '@/hooks/useParcelPropertyDossier';
import { useParcelEnvironmentalHazard } from '@/hooks/useParcelEnvironmentalHazard';
import { PropertySpatialContextCard } from '@/components/map/PropertySpatialContextCard';
import { EnvironmentalHazardCard } from '@/components/planning/EnvironmentalHazardCard';
import { WildfireRiskCard } from '@/components/environmental/WildfireRiskCard';
import {
  NdviVegetationCard,
  type NdviTileStatus,
} from '@/components/environmental/NdviVegetationCard';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';
import { FloodWaterTableRiskCard } from './FloodWaterTableRiskCard';
import { EnvironmentalSummaryCard } from '@/components/map/EnvironmentalSummaryCard';
import { SolarPotentialPanel } from '@/components/env/SolarPotentialPanel';
import { AirQualityPanel } from '@/components/env/AirQualityPanel';
import { NeighborhoodProfile } from '@/components/neighborhood/NeighborhoodProfile';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

function lngLatToTileCoords(lng: number, lat: number, zoom = 12): { z: number; x: number; y: number } {
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const n = 2 ** zoom;
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { z: zoom, x, y };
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
  isNdviLayerActive,
  onToggleLayer,
  className,
}) => {
  // Coverage-aware floodline/coastal screening + live metro-wide CoCT wetlands
  const { assessment: hazardAssessment, isWetlandsLoading } =
    useParcelEnvironmentalHazard(feature);

  // Shared property dossier fetch (feeds both PropertySpatialContextCard and NdviVegetationCard)
  const dossierState = useParcelPropertyDossier(feature);
  const eo = dossierState.dossier?.environmentalContext?.earthObservation ?? null;

  const sg26Code = feature.sg26 || (feature.properties as any)?.sg26 || feature.id;
  const parcelResetKey = String(feature?.id ?? sg26Code ?? '');

  // Local fallback toggle state when EnvironmentTab is mounted without a map layer controller
  const [localNdviLayerActive, setLocalNdviLayerActive] = useState(false);
  const [ndviTileStatus, setNdviTileStatus] = useState<NdviTileStatus>('idle');
  const [ndviTileMessage, setNdviTileMessage] = useState<string | null>(null);
  const tileProbeAbortRef = useRef<AbortController | null>(null);

  const effectiveNdviLayerActive =
    onToggleLayer && isNdviLayerActive !== undefined
      ? isNdviLayerActive
      : localNdviLayerActive;

  // Reset tile probe state and abort any in-flight tile check when switching parcels or unmounting
  useEffect(() => {
    tileProbeAbortRef.current?.abort();
    tileProbeAbortRef.current = null;
    setNdviTileStatus('idle');
    setNdviTileMessage(null);
    return () => {
      tileProbeAbortRef.current?.abort();
      tileProbeAbortRef.current = null;
    };
  }, [parcelResetKey]);

  const handleToggleNdviOverlay = useCallback(() => {
    const nextActive = !effectiveNdviLayerActive;
    if (onToggleLayer) {
      onToggleLayer('sentinel2_ndvi');
    } else {
      setLocalNdviLayerActive(nextActive);
    }

    tileProbeAbortRef.current?.abort();
    tileProbeAbortRef.current = null;

    if (!nextActive) {
      setNdviTileStatus('idle');
      setNdviTileMessage(null);
      return;
    }

    // Probe raster tile proxy to surface a plain-language notice when TiTiler is offline (HTTP 503)
    const controller = new AbortController();
    tileProbeAbortRef.current = controller;
    setNdviTileStatus('checking');
    setNdviTileMessage(null);

    const hasValidProbeCoords =
      typeof dossierState.centerLon === 'number' &&
      typeof dossierState.centerLat === 'number' &&
      Number.isFinite(dossierState.centerLon) &&
      Number.isFinite(dossierState.centerLat) &&
      !(Math.abs(dossierState.centerLon) < 0.001 && Math.abs(dossierState.centerLat) < 0.001);

    const tile = hasValidProbeCoords
      ? lngLatToTileCoords(dossierState.centerLon as number, dossierState.centerLat as number, 12)
      : { z: 12, x: 2257, y: 2458 };

    void (async () => {
      try {
        let signal: AbortSignal = controller.signal;
        try {
          if (
            typeof AbortSignal !== 'undefined' &&
            typeof (AbortSignal as { any?: unknown }).any === 'function' &&
            typeof AbortSignal.timeout === 'function'
          ) {
            signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
          }
        } catch {
          signal = controller.signal;
        }

        const res = await fetch(
          `/api/raster/stac/tiles/${tile.z}/${tile.x}/${tile.y}.png?expression=(B08-B04)/(B08%2BB04)`,
          { method: 'GET', signal }
        );
        if (controller.signal.aborted) return;

        if (res.status === 503) {
          let serverMessage: string | null = null;
          try {
            const payload = (await res.json()) as { message?: string };
            if (payload?.message && typeof payload.message === 'string') {
              serverMessage = payload.message;
            }
          } catch {
            // Fall back to default message
          }
          setNdviTileStatus('unavailable');
          setNdviTileMessage(
            serverMessage ||
              'Dynamic Sentinel-2 NDVI map tiles are currently offline. Parcel vegetation metrics remain shown when available.'
          );
          return;
        }

        if (!res.ok && res.status !== 400) {
          setNdviTileStatus('unavailable');
          setNdviTileMessage(
            'Dynamic Sentinel-2 NDVI map tiles are temporarily unavailable. Parcel vegetation metrics remain shown when available.'
          );
          return;
        }

        setNdviTileStatus('available');
        setNdviTileMessage(null);
      } catch {
        if (controller.signal.aborted) return;
        setNdviTileStatus('unavailable');
        setNdviTileMessage(
          'Dynamic Sentinel-2 NDVI map tiles are currently offline or unreachable. Parcel vegetation metrics remain shown when available.'
        );
      }
    })();
  }, [effectiveNdviLayerActive, onToggleLayer, dossierState.centerLon, dossierState.centerLat]);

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

  return (
    <div className={cn("space-y-4", className)}>
      {/* Real-time Environmental & Spatial Context Dossier */}
      <PropertySpatialContextCard feature={feature} dossierState={dossierState} />

      {/* Statutory Flood, Coastal Setback & Metro-Wide CoCT Wetlands Screener */}
      <EnvironmentalHazardCard
        assessment={hazardAssessment}
        parcelSg26={sg26Code}
        isWetlandsLoading={isWetlandsLoading}
      />

      {/* Wildfire Exposure & Fynbos WUI Screener */}
      <WildfireRiskCard
        assessment={wildfireAssessment}
        isLoading={isWildfireLoading}
      />

      {/* Sentinel-2 STAC Dynamic NDVI Vegetation Health */}
      <NdviVegetationCard
        ndviScore={eo?.ndvi ?? null}
        sceneDate={eo?.acquisitionDate ?? null}
        cloudCoverPct={eo?.cloudCoverPercent ?? null}
        isLoading={dossierState.isLoading}
        isLayerActive={effectiveNdviLayerActive}
        onToggleLayer={handleToggleNdviOverlay}
        tileStatus={ndviTileStatus}
        tileStatusMessage={ndviTileMessage}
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
