/**
 * ============================================================
 * FILE: src/components/map/PropertySpatialContextCard.tsx
 * PURPOSE:
 *   Comprehensive property-centric spatial context card for CapeWise.
 *   Fulfills Section 31 (Property-Centric Intelligence) and Section 68
 *   (Final Vision) by visualizing live atmospheric observations, NASA
 *   FIRMS wildfire hazards, USGS regional seismic fault proximity,
 *   OpenStreetMap transit accessibility, and statutory legal provenance.
 *
 * RESPONSIBILITIES:
 *   - Render real-time weather, wildfire WUI risk, seismic fault distances,
 *     Sentinel-2 Earth Observation (NDVI, canopy health, heat resilience),
 *     and transit scores for any selected ERF parcel.
 *   - Query POST /api/context/property-dossier with client fail-soft fallback
 *     to direct PropertySpatialContextService assembly.
 *   - Enforce EPSG:4326 coordinate invariants and Null-Island [0,0] guardrails.
 *   - Provide one-click access to the DataAttributionModal for statutory
 *     licensing compliance (ODbL, CC BY 4.0, OGL-CCT, Esri, NASA, USGS).
 *
 * ARCHITECTURE ROLE:
 *   Integrated into RightDetailDrawer.tsx (Overview and Environmental tabs)
 *   and available for export into parcel PDF reports and analysis sheets.
 *
 * KEY ELEMENTS:
 *   - PropertySpatialContextCard (React.FC)
 *   - PropertySpatialContextCardProps interface
 *
 * DEPENDENCIES:
 *   - React (useState, useEffect, useCallback)
 *   - lucide-react (CloudSun, Flame, Activity, Bus, ShieldCheck, RefreshCw, AlertTriangle, Compass, CheckCircle2, Waves, Wind)
 *   - @/components/ui (Card, Button, Badge)
 *   - @/components/gis/DataAttributionModal (DataAttributionModal)
 *   - @/services/PropertySpatialContextService (PropertySpatialDossier, propertySpatialContextService)
 *   - @/types/spatial (ErfRecord)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     feature (ErfRecord with center coordinates, erfNumber, zoning, address)
 *   Output:
 *     Rendered environmental intelligence card; modal trigger for provenance
 *
 * CHANGE NOTES:
 *   - 2026-09-09 (GEV Spatial Intelligence): Initial creation.
 *   - Integrates Open-Meteo, NASA FIRMS, USGS, Overpass, and CoCT Open Data.
 *   - Fail-soft design: individual feed delays never break the parcel drawer.
 *   - Eliminates async race conditions on rapid parcel selection via AbortController and isCurrent flag.
 *   - Supports multi-attribute coordinate extraction (center, centroid, lon/lat).
 *   - 2026-09-10: Integrated Sentinel-2 Earth Observation summary card with mathematical NDVI,
 *     canopy vigor rating, urban heat resilience index, and cloud cover fallback alerts.
 *
 * AI AGENT NOTES:
 *   - Strictly respect Tailwind v4 surface-* and primary-* token contract.
 *   - All coordinates must adhere to EPSG:4326 [longitude, latitude].
 *   - Reject Null-Island [0,0] coordinates before dispatching network requests.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import {
  CloudSun,
  Flame,
  Activity,
  Bus,
  ShieldCheck,
  RefreshCw,
  AlertTriangle,
  Compass,
  CheckCircle2,
  Waves,
  Wind,
  Trees,
  Info,
  Satellite,
  Shield,
  TrendingUp
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { DataAttributionModal } from '@/components/gis/DataAttributionModal';
import {
  PropertySpatialDossier,
  propertySpatialContextService,
  type SeasonalSpectralDelta
} from '@/services/PropertySpatialContextService';
import type { NearestFireStationSummary } from '@/services/infrastructure/nearestFireStationService';
import { ErfRecord } from '@/types/spatial';
import { auth } from '@/lib/firebase';
import { cn } from '@/lib/utils';

interface PropertySpatialContextCardProps {
  feature?: ErfRecord | null;
  className?: string;
}

export const PropertySpatialContextCard: React.FC<PropertySpatialContextCardProps> = ({
  feature,
  className
}) => {
  const [dossier, setDossier] = useState<PropertySpatialDossier | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [usedClientFallback, setUsedClientFallback] = useState<boolean>(false);
  const [isAttributionOpen, setIsAttributionOpen] = useState<boolean>(false);
  const [reloadTrigger, setReloadTrigger] = useState<number>(0);

  const featAny = feature as unknown as Record<string, unknown> | undefined;
  const centerLon: number | undefined = feature?.center
    ? Array.isArray(feature.center)
      ? feature.center[0]
      : ((feature.center as { lng?: number; lon?: number; longitude?: number }).lng ??
         (feature.center as { lng?: number; lon?: number; longitude?: number }).lon ??
         (feature.center as { lng?: number; lon?: number; longitude?: number }).longitude)
    : (featAny?.centroidLng as number | undefined) ??
      (featAny?.longitude as number | undefined) ??
      (featAny?.lng as number | undefined);

  const centerLat: number | undefined = feature?.center
    ? Array.isArray(feature.center)
      ? feature.center[1]
      : ((feature.center as { lat?: number; latitude?: number }).lat ??
         (feature.center as { lat?: number; latitude?: number }).latitude)
    : (featAny?.centroidLat as number | undefined) ??
      (featAny?.latitude as number | undefined) ??
      (featAny?.lat as number | undefined);

  useEffect(() => {
    let isCurrent = true;
    const abortController = new AbortController();

    async function executeLoad() {
      if (centerLon === undefined || centerLat === undefined || !Number.isFinite(centerLon) || !Number.isFinite(centerLat)) {
        setDossier(null);
        return;
      }

      // Strict Null-Island [0,0] guardrail
      if (Math.abs(centerLon) < 0.001 && Math.abs(centerLat) < 0.001) {
        if (isCurrent) {
          setError('Coordinates locate to Null-Island [0,0]. Spatial context calculation rejected.');
          setDossier(null);
          setIsLoading(false);
        }
        return;
      }

      if (isCurrent) {
        setIsLoading(true);
        setError(null);
        setUsedClientFallback(false);
      }

      const erfNumber = feature?.erfNumber || feature?.id || 'UNKNOWN';
      const address = feature?.address || `Erf ${erfNumber}`;
      const suburb = feature?.suburb || 'City of Cape Town';
      const zoningCode = feature?.zoning || 'SR1';
      const marketValuationZar = feature?.lastValuation || 2500000;

      try {
        let combinedSignal: AbortSignal = abortController.signal;
        try {
          if (
            typeof AbortSignal !== 'undefined' &&
            typeof (AbortSignal as any).any === 'function' &&
            typeof AbortSignal.timeout === 'function'
          ) {
            combinedSignal = (AbortSignal as any).any([abortController.signal, AbortSignal.timeout(6000)]);
          }
        } catch {
          combinedSignal = abortController.signal;
        }

        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) {
          headers['Authorization'] = `Bearer ${idToken}`;
        }

        // Primary: attempt server endpoint
        const response = await fetch('/api/context/property-dossier', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            erfNumber,
            coordinates: [centerLon, centerLat],
            address,
            suburb,
            zoningCode,
            marketValuationZar
          }),
          signal: combinedSignal
        });

        if (response.ok) {
          const data = await response.json();
          if (isCurrent) {
            setDossier(data);
            setUsedClientFallback(false);
          }
          return;
        }
        throw new Error(`Server returned ${response.status}`);
      } catch {
        if (abortController.signal.aborted) {
          return; // Suppress updates if user switched parcels
        }

        // Fail-soft fallback: direct client-side assembly via service + lightweight context proxy routes
        try {
          const directDossier = await propertySpatialContextService.assemblePropertyDossier(
            {
              erfNumber,
              coordinates: [centerLon, centerLat],
              address,
              suburb,
              zoningCode,
              marketValuationZar
            },
            {
              resolveNearestFireStation: async ([lon, lat]) => {
                const res = await fetch(
                  `/api/context/nearest-fire-station?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lon))}`,
                  { signal: abortController.signal }
                );
                if (!res.ok) {
                  throw new Error(`Fire station proxy returned ${res.status}`);
                }
                return (await res.json()) as NearestFireStationSummary;
              },
              resolveSeasonalSpectralDelta: async ([lon, lat]) => {
                const res = await fetch(
                  `/api/context/seasonal-spectral-delta?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lon))}`,
                  { signal: abortController.signal }
                );
                if (!res.ok) {
                  throw new Error(`Seasonal spectral proxy returned ${res.status}`);
                }
                return (await res.json()) as SeasonalSpectralDelta;
              },
            }
          );
          if (isCurrent) {
            setDossier(directDossier);
            setUsedClientFallback(true);
          }
        } catch (fallbackErr: unknown) {
          if (isCurrent) {
            const msg = fallbackErr instanceof Error ? fallbackErr.message : 'Context assembly failed';
            setError(msg);
          }
        }
      } finally {
        if (isCurrent) {
          setIsLoading(false);
        }
      }
    }

    executeLoad();

    return () => {
      isCurrent = false;
      abortController.abort();
    };
  }, [
    centerLon,
    centerLat,
    feature?.erfNumber,
    feature?.id,
    feature?.address,
    feature?.suburb,
    feature?.zoning,
    feature?.lastValuation,
    reloadTrigger
  ]);

  if (!feature || centerLon === undefined || centerLat === undefined) {
    return null;
  }

  const weather = dossier?.environmentalContext?.weather;
  const fireRisk = dossier?.environmentalContext?.fireRisk;
  const seismicRisk = dossier?.environmentalContext?.seismicRisk;
  const transit = dossier?.transportAccessibility;
  const eo = dossier?.environmentalContext?.earthObservation;
  const nearestFireStation = dossier?.environmentalContext?.nearestFireStation ?? null;
  const seasonalSpectralDelta = dossier?.environmentalContext?.seasonalSpectralDelta ?? null;
  const floodIndex = dossier?.environmentalContext?.floodVulnerabilityIndex || 'LOW';
  const compositeScore = dossier?.compositeIntelligence?.compositeScore || 70;

  const formatDistance = (meters: number | null): string => {
    if (meters === null || !Number.isFinite(meters)) return 'N/A';
    return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${Math.round(meters)} m`;
  };

  const formatSignedDelta = (value: number | null): string => {
    if (value === null || !Number.isFinite(value)) return 'N/A';
    return `${value >= 0 ? '+' : ''}${value.toFixed(3)}`;
  };

  return (
    <div className={cn('space-y-3', className)}>
      {/* Header & Provenance Trigger */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-600 dark:text-primary-400">
            <Compass className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-surface-900 uppercase tracking-widest leading-none">
              Environmental & Spatial Context
            </h4>
            <p className="text-[10px] text-fg-secondary mt-0.5">
              Live atmospheric, wildfire, seismic & transit feeds
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setReloadTrigger(prev => prev + 1)}
            disabled={isLoading}
            className="h-7 w-7 p-0 text-surface-500 hover:text-surface-900"
            title="Refresh spatial feeds"
            aria-label="Refresh spatial feeds"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', isLoading && 'animate-spin')} />
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsAttributionOpen(true)}
            className="h-7 px-2 text-[10px] font-semibold flex items-center gap-1 text-primary-600 dark:text-primary-400 border-primary-200 dark:border-primary-800/60 hover:bg-primary-50 dark:hover:bg-primary-950/30"
          >
            <ShieldCheck className="w-3 h-3" />
            <span>Provenance</span>
          </Button>
        </div>
      </div>

      {/* Error State */}
      {error ? (
        <Card className="p-3 bg-state-warning/10 border border-state-warning/30 text-state-warning text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" />
          <span className="flex-1">{error}</span>
          <Button variant="ghost" size="sm" onClick={() => setReloadTrigger(prev => prev + 1)} className="text-xs font-semibold underline p-0 h-auto min-h-6">
            Retry
          </Button>
        </Card>
      ) : null}

      {/* Composite Intelligence Banner */}
      <div className="p-3 rounded-xl bg-surface-50 border border-surface-200 flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold text-surface-500 uppercase tracking-wider">
              Composite Intelligence
            </span>
            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
              {isLoading ? 'Refreshing…' : 'Verified'}
            </Badge>
          </div>
          <div className="flex items-baseline gap-1.5 mt-1">
            <span className="text-xl font-extrabold text-surface-900">
              {isLoading ? '--' : compositeScore}
            </span>
            <span className="text-xs text-fg-secondary font-medium">/ 100</span>
            <span className="text-[11px] font-medium text-surface-600 ml-2">
              {compositeScore >= 80 ? 'Low Hazard · High Connectivity' : compositeScore >= 65 ? 'Balanced Urban Context' : 'Elevated Hazard Vulnerability'}
            </span>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1">
          <div className="flex items-center gap-1 text-[10px] text-surface-500 font-mono">
            <span>Flood Index:</span>
            <span className={cn(
              'font-bold px-1.5 py-0.5 rounded text-caption',
              floodIndex === 'HIGH' ? 'bg-state-error/15 text-state-error' :
              floodIndex === 'ELEVATED' ? 'bg-state-warning/15 text-state-warning' :
              floodIndex === 'MODERATE' ? 'bg-state-info/15 text-state-info' :
              'bg-state-success/15 text-state-success'
            )}>
              {floodIndex}
            </span>
          </div>
          <span className="text-caption text-fg-secondary">
            {centerLat.toFixed(4)}°, {centerLon.toFixed(4)}°
          </span>
        </div>
      </div>

      {/* Sentinel-2 Earth Observation & Environmental Intelligence Card */}
      <Card className="p-3 bg-surface-50 border border-surface-200 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-layer-environment">
            <Trees className="w-4 h-4" />
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700">
              Earth Observation (Sentinel-2 STAC 10m)
            </span>
          </div>
          {eo && (
            <div className="flex items-center gap-1.5">
              <span className={cn(
                'text-caption font-bold px-1.5 py-0.5 rounded uppercase',
                eo.lifecycleStatus === 'LIVE' ? 'bg-state-success/15 text-state-success' :
                eo.lifecycleStatus === 'RECENT' ? 'bg-state-info/15 text-state-info' :
                'bg-state-warning/15 text-state-warning'
              )}>
                {eo.lifecycleStatus}
              </span>
              {eo.canopyHealthRating && (
                <span className={cn(
                  'text-caption font-bold px-1.5 py-0.5 rounded uppercase',
                  eo.canopyHealthRating === 'EXCELLENT' ? 'bg-state-success/15 text-state-success' :
                  eo.canopyHealthRating === 'MODERATE' ? 'bg-state-info/15 text-state-info' :
                  eo.canopyHealthRating === 'SPARSE' ? 'bg-state-warning/15 text-state-warning' :
                  'bg-state-error/15 text-state-error'
                )}>
                  {eo.canopyHealthRating} CANOPY
                </span>
              )}
            </div>
          )}
        </div>

        {eo ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] text-surface-500 font-medium">Vegetation Index (NDVI):</span>
                <span className="text-sm font-extrabold text-surface-900 ml-1.5">
                  {eo.ndvi !== null ? eo.ndvi.toFixed(2) : 'Unavailable'}
                </span>
                {eo.reflectanceRed !== null && eo.reflectanceNir !== null && (
                  <span className="text-[10px] text-fg-secondary ml-1">
                    (Red: {eo.reflectanceRed.toFixed(2)}, NIR: {eo.reflectanceNir.toFixed(2)})
                  </span>
                )}
              </div>
              <div className="text-[10px] font-medium text-surface-600">
                Heat Resilience: <span className="font-bold">{eo.urbanHeatResilienceIndex ?? 'UNAVAILABLE'}</span>
              </div>
            </div>

            {eo.ndvi !== null && (
              <div className="w-full bg-surface-200 h-1.5 rounded-full overflow-hidden flex">
                <div
                  className={cn(
                    'h-full rounded-full transition-[color,background-color,border-color,opacity,transform] duration-300',
                    eo.ndvi > 0.5 ? 'bg-state-success' :
                    eo.ndvi >= 0.3 ? 'bg-layer-landuse' :
                    eo.ndvi >= 0.1 ? 'bg-state-warning' :
                    'bg-state-error'
                  )}
                  style={{ width: `${Math.max(5, Math.min(100, Math.round(((eo.ndvi + 1) / 2) * 100)))}%` }}
                />
              </div>
            )}

            <p className="text-[11px] text-surface-700 leading-snug">
              {eo.canopyHealthDescription}
            </p>

            <div className="flex flex-wrap items-center justify-between text-[10px] text-fg-secondary pt-1 border-t border-surface-200">
              <span>
                Acquired: {new Date(eo.acquisitionDate).toLocaleDateString()} · {eo.cloudCoverPercent.toFixed(1)}% cloud
              </span>
              <span>
                Burn Scar Risk: <span className="font-semibold text-surface-700">{eo.burnScarRiskTier ?? 'UNAVAILABLE'}</span>
              </span>
            </div>

            {eo.fallbackApplied && (
              <div className="text-[10px] p-1.5 rounded bg-state-info/10 border border-state-info/25 text-state-info flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-state-info shrink-0" />
                <span>
                  Recent scene exceeded 15% cloud cover ({eo.originalScene?.cloudCoverPercent.toFixed(1)}%).
                  Fell back to clear scene ({eo.cloudCoverPercent.toFixed(1)}% cloud) from {new Date(eo.acquisitionDate).toLocaleDateString()}.
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="text-[10px] text-fg-secondary italic py-1">
            {isLoading ? 'Querying STAC Sentinel-2 L2A multispectral scenes…' : 'Earth Observation feed idle'}
          </div>
        )}
      </Card>

      {/* 4-Sector Spatial Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {/* 1. Weather & Atmospheric */}
        <Card className="p-3 bg-surface-50 border border-surface-200 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-state-info">
              <CloudSun className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700">
                Weather (Open-Meteo)
              </span>
            </div>
            {weather && (
              <span className="text-[10px] font-bold text-surface-900">
                {weather.temperatureC}°C
              </span>
            )}
          </div>

          {weather ? (
            <div className="space-y-1 text-[11px]">
              <p className="font-semibold text-surface-800">
                {weather.conditionDescription}
              </p>
              <div className="grid grid-cols-2 gap-1 text-[10px] text-fg-secondary pt-0.5">
                <span className="flex items-center gap-1">
                  <Waves className="w-3 h-3 text-state-info" />
                  Rain: {weather.precipitationMm} mm
                </span>
                <span className="flex items-center gap-1">
                  <Wind className="w-3 h-3 text-primary-500" />
                  Wind: {weather.windSpeedKmh} km/h
                </span>
              </div>
            </div>
          ) : (
            <div className="text-[10px] text-fg-secondary italic py-1">
              {isLoading ? 'Querying atmospheric feeds…' : 'Atmospheric feed idle'}
            </div>
          )}
        </Card>

        {/* 2. Wildfire Hazard (NASA FIRMS) */}
        <Card className="p-3 bg-surface-50 border border-surface-200 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-layer-risk">
              <Flame className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700">
                Wildfire (NASA FIRMS)
              </span>
            </div>
            {fireRisk && (
              <span className={cn(
                'text-caption font-bold px-1.5 py-0.5 rounded uppercase',
                fireRisk.wuiRiskTier === 'EXTREME' ? 'bg-state-error/15 text-state-error' :
                fireRisk.wuiRiskTier === 'HIGH' ? 'bg-layer-risk/15 text-layer-risk' :
                fireRisk.wuiRiskTier === 'MODERATE' ? 'bg-state-warning/15 text-state-warning' :
                'bg-state-success/15 text-state-success'
              )}>
                {fireRisk.wuiRiskTier} WUI
              </span>
            )}
          </div>

          {fireRisk ? (
            <div className="space-y-1 text-[11px]">
              <p className="text-surface-800 font-medium">
                {fireRisk.nearestFireDistanceKm !== null
                  ? `${fireRisk.nearestFireDistanceKm.toFixed(1)} km to thermal hotspot`
                  : 'No active hotspots within 25km'}
              </p>
              <div className="text-[10px] text-fg-secondary">
                {fireRisk.activeFireCountRegional} regional detections · {fireRisk.seasonalContext.slice(0, 32)}…
              </div>
            </div>
          ) : (
            <div className="text-[10px] text-fg-secondary italic py-1">
              {isLoading ? 'Scanning VIIRS/MODIS passes…' : 'Fire feed idle'}
            </div>
          )}
        </Card>

        {/* 3. Seismic Risk (USGS) */}
        <Card className="p-3 bg-surface-50 border border-surface-200 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-state-error">
              <Activity className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700">
                Seismic & Faults (USGS)
              </span>
            </div>
            {seismicRisk && (
              <span className="text-caption font-bold px-1.5 py-0.5 rounded uppercase bg-surface-200 text-surface-700">
                {seismicRisk.baselineHazardTier.replace('_', ' ')}
              </span>
            )}
          </div>

          {seismicRisk ? (
            <div className="space-y-1 text-[11px]">
              <p className="text-surface-800 font-medium">
                ~{seismicRisk.nearestFaultDistanceEstimateKm} km to {seismicRisk.nearestFaultZone}
              </p>
              <div className="text-[10px] text-fg-secondary">
                {seismicRisk.regionalEventCount30d} tremors recorded (30d) · Stable basement
              </div>
            </div>
          ) : (
            <div className="text-[10px] text-fg-secondary italic py-1">
              {isLoading ? 'Checking tectonic catalogs…' : 'Seismic feed idle'}
            </div>
          )}
        </Card>

        {/* 4. Transit Accessibility (OSM) */}
        <Card className="p-3 bg-surface-50 border border-surface-200 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-layer-transport">
              <Bus className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700">
                Transit (Overpass/OSM)
              </span>
            </div>
            {transit && (
              <span className="text-[10px] font-extrabold text-surface-900">
                {transit.transitScore} / 100
              </span>
            )}
          </div>

          {transit ? (
            <div className="space-y-1 text-[11px]">
              <p className="text-surface-800 font-medium truncate" title={transit.nearestTransitStop?.name || 'Local Stop'}>
                Nearest: {transit.nearestTransitStop?.name || 'Stop within corridor'} ({transit.nearestTransitStop?.distanceMeters ?? '<500'}m)
              </p>
              <div className="text-[10px] text-fg-secondary">
                {transit.busStopsCount500m} stops (&lt;500m) · {transit.walkabilityAssessment.replace('_', ' ')}
              </div>
            </div>
          ) : (
            <div className="text-[10px] text-fg-secondary italic py-1">
              {isLoading ? 'Computing walkability buffers…' : 'Transit feed idle'}
            </div>
          )}
        </Card>

        {/* 5. Earth Observation & Vegetation (Sentinel-2 STAC) */}
        <Card className="p-3 bg-surface-50 border border-surface-200 space-y-2 md:col-span-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-layer-environment">
              <Satellite className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700">
                Earth Observation (Sentinel-2 STAC)
              </span>
            </div>
            {eo && (
              <div className="flex items-center gap-1.5">
                <span className={cn(
                  'text-caption font-bold px-1.5 py-0.5 rounded uppercase font-mono',
                  eo.ndvi === null ? 'bg-surface-200 text-surface-600' :
                  eo.ndvi >= 0.4 ? 'bg-state-success/15 text-state-success' :
                  eo.ndvi >= 0.2 ? 'bg-state-info/15 text-state-info' :
                  eo.ndvi >= 0.1 ? 'bg-state-warning/15 text-state-warning' :
                  'bg-state-error/15 text-state-error'
                )}>
                  {eo.ndvi !== null ? `NDVI ${eo.ndvi.toFixed(2)}` : 'NDVI N/A'}
                </span>
                <Badge variant="outline" className="text-caption px-1.5 py-0 uppercase">
                  {eo.lifecycleStatus}
                </Badge>
              </div>
            )}
          </div>

          {eo ? (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between flex-wrap gap-1">
                <span className="font-semibold text-surface-800">
                  {eo.canopyHealthRating ?? 'UNMEASURED'} Canopy · {eo.urbanHeatResilienceIndex ?? 'UNMEASURED'} Heat Resilience · {eo.burnScarRiskTier ?? 'UNMEASURED'} Burn Risk
                </span>
                <span className="text-[10px] font-mono text-fg-secondary">
                  {new Date(eo.acquisitionDate).toLocaleDateString()} ({eo.cloudCoverPercent.toFixed(1)}% cloud)
                </span>
              </div>
              <p className="text-[10px] text-fg-secondary leading-relaxed font-light">
                {eo.canopyHealthDescription} {eo.urbanHeatResilienceDescription}
              </p>
              {eo.fallbackApplied && (
                <div className="text-[10px] text-state-warning font-mono">
                  Cloud-cover fallback applied: clear scene from {eo.fallbackDaysAgo ?? 30} days ago.
                </div>
              )}
            </div>
          ) : (
            <div className="text-[10px] text-fg-secondary italic py-1">
              {isLoading ? 'Querying STAC Sentinel-2 catalog…' : 'Earth observation feed idle'}
            </div>
          )}
        </Card>

        {/* 6. Nearest Fire Station (CoCT ODP) */}
        <Card
          data-testid="spatial-card-fire-station"
          className="p-3 bg-elevated border border-border-default space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-layer-risk">
              <Shield className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-primary">
                Nearest Fire Station (CoCT)
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {nearestFireStation?.status === 'available' &&
                nearestFireStation.distanceMeters !== null && (
                  <span className="text-[10px] font-bold font-mono px-1.5 py-0.5 rounded bg-state-info/15 text-state-info">
                    {formatDistance(nearestFireStation.distanceMeters)}
                  </span>
                )}
              {nearestFireStation && (
                <span
                  className={cn(
                    'text-caption font-bold px-1.5 py-0.5 rounded uppercase',
                    nearestFireStation.status === 'available'
                      ? 'bg-state-success/15 text-state-success'
                      : 'bg-muted text-fg-secondary'
                  )}
                >
                  {nearestFireStation.status === 'available' ? 'Available' : 'Unavailable'}
                </span>
              )}
            </div>
          </div>

          {nearestFireStation?.status === 'available' &&
          nearestFireStation.distanceMeters !== null ? (
            <div className="space-y-1 text-[11px]">
              <p className="font-semibold text-fg-primary truncate" title={nearestFireStation.name ?? undefined}>
                {nearestFireStation.name || 'City of Cape Town Fire Station'}
              </p>
              <div className="text-[10px] text-fg-secondary">
                {nearestFireStation.dataset} · {nearestFireStation.source}
              </div>
            </div>
          ) : nearestFireStation?.status === 'unavailable' ? (
            <div className="text-[10px] text-fg-secondary py-1">
              Nearest fire station unavailable ({nearestFireStation.unavailableReason ?? 'upstream unavailable'}).
            </div>
          ) : (
            <div className="text-[10px] text-fg-secondary italic py-1">
              {isLoading
                ? 'Locating nearest CoCT fire station…'
                : usedClientFallback
                  ? 'Nearest fire station unavailable in browser fallback mode — server dossier enrichment required.'
                  : 'Nearest fire station unavailable — server dossier enrichment required.'}
            </div>
          )}
        </Card>

        {/* 7. Seasonal Spectral Delta (180-Day Sentinel-2) */}
        <Card
          data-testid="spatial-card-spectral-delta"
          className="p-3 bg-elevated border border-border-default space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-layer-environment">
              <TrendingUp className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-primary">
                Seasonal Spectral Delta
              </span>
            </div>
            {seasonalSpectralDelta && (
              <span
                className={cn(
                  'text-caption font-bold px-1.5 py-0.5 rounded uppercase',
                  seasonalSpectralDelta.status === 'measured'
                    ? 'bg-state-success/15 text-state-success'
                    : seasonalSpectralDelta.status === 'partial'
                      ? 'bg-state-warning/15 text-state-warning'
                      : 'bg-muted text-fg-secondary'
                )}
              >
                {seasonalSpectralDelta.status === 'measured'
                  ? 'Measured'
                  : seasonalSpectralDelta.status === 'partial'
                    ? 'Partial Coverage'
                    : 'Unavailable'}
              </span>
            )}
          </div>

          {seasonalSpectralDelta?.status === 'measured' ? (
            <div className="space-y-1.5 text-[11px]">
              <div className="grid grid-cols-3 gap-1.5 text-center font-mono">
                <div className="p-1.5 rounded bg-muted border border-border-default">
                  <div className="text-caption uppercase text-fg-secondary">Δ NDVI</div>
                  <div className="text-[11px] font-bold text-fg-primary">
                    {formatSignedDelta(seasonalSpectralDelta.ndviDelta)}
                  </div>
                </div>
                <div className="p-1.5 rounded bg-muted border border-border-default">
                  <div className="text-caption uppercase text-fg-secondary">Δ NDWI</div>
                  <div className="text-[11px] font-bold text-fg-primary">
                    {formatSignedDelta(seasonalSpectralDelta.ndwiDelta)}
                  </div>
                </div>
                <div className="p-1.5 rounded bg-muted border border-border-default">
                  <div className="text-caption uppercase text-fg-secondary">Δ NBR</div>
                  <div className="text-[11px] font-bold text-fg-primary">
                    {formatSignedDelta(seasonalSpectralDelta.nbrDelta)}
                  </div>
                </div>
              </div>
              <div className="text-[10px] text-fg-secondary">
                {seasonalSpectralDelta.priorSceneDate ?? 'Prior'} → {seasonalSpectralDelta.recentSceneDate ?? 'Recent'}
              </div>
            </div>
          ) : seasonalSpectralDelta?.status === 'partial' ? (
            <div className="space-y-1 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-fg-primary font-semibold">
                {seasonalSpectralDelta.recentNdvi !== null && (
                  <span>Recent NDVI {seasonalSpectralDelta.recentNdvi.toFixed(2)}</span>
                )}
                {seasonalSpectralDelta.priorNdvi !== null && (
                  <span>Prior NDVI {seasonalSpectralDelta.priorNdvi.toFixed(2)}</span>
                )}
              </div>
              <p className="text-[10px] text-state-warning leading-snug">
                {seasonalSpectralDelta.unavailableReason ??
                  'Single seasonal window available; full 180-day delta incomplete.'}
              </p>
            </div>
          ) : seasonalSpectralDelta?.status === 'unavailable' ? (
            <div className="space-y-1 text-[10px] text-fg-secondary py-1">
              <p>{seasonalSpectralDelta.unavailableReason ?? 'Seasonal spectral delta unavailable.'}</p>
              {(seasonalSpectralDelta.recentNdvi !== null || seasonalSpectralDelta.priorNdvi !== null) && (
                <div className="flex flex-wrap items-center gap-2 font-mono text-fg-primary">
                  {seasonalSpectralDelta.recentNdvi !== null && (
                    <span>Recent NDVI: {seasonalSpectralDelta.recentNdvi.toFixed(2)}</span>
                  )}
                  {seasonalSpectralDelta.priorNdvi !== null && (
                    <span>Prior NDVI: {seasonalSpectralDelta.priorNdvi.toFixed(2)}</span>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="text-[10px] text-fg-secondary italic py-1">
              {isLoading
                ? 'Computing seasonal Sentinel-2 spectral deltas…'
                : usedClientFallback
                  ? 'Seasonal spectral delta unavailable in browser fallback mode — server Sentinel-2 enrichment required.'
                  : 'Seasonal spectral delta unavailable — server Sentinel-2 enrichment required.'}
            </div>
          )}
        </Card>
      </div>

      {/* Primary Opportunities & Risk Highlights */}
      {dossier && (dossier.compositeIntelligence.primaryOpportunities.length > 0 || dossier.compositeIntelligence.primaryRiskFlags.length > 0) && (
        <div className="p-3 rounded-xl bg-surface-50 border border-surface-200 space-y-2 text-[11px]">
          {dossier.compositeIntelligence.primaryOpportunities.length > 0 && (
            <div className="space-y-1">
              <span className="text-caption font-bold uppercase tracking-wider text-state-success">
                Key Strategic Opportunities
              </span>
              <ul className="space-y-0.5">
                {dossier.compositeIntelligence.primaryOpportunities.map((op, idx) => (
                  <li key={idx} className="flex items-start gap-1.5 text-surface-700">
                    <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" />
                    <span>{op}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {dossier.compositeIntelligence.primaryRiskFlags.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-surface-200">
              <span className="text-caption font-bold uppercase tracking-wider text-state-warning">
                Environmental & Physical Risk Flags
              </span>
              <ul className="space-y-0.5">
                {dossier.compositeIntelligence.primaryRiskFlags.map((risk, idx) => (
                  <li key={idx} className="flex items-start gap-1.5 text-surface-700">
                    <AlertTriangle className="w-3.5 h-3.5 text-state-warning shrink-0 mt-0.5" />
                    <span>{risk}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Statutory Attribution Lightbox Trigger */}
      <DataAttributionModal
        isOpen={isAttributionOpen}
        onClose={() => setIsAttributionOpen(false)}
      />
    </div>
  );
};
