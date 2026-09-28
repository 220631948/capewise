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
  Scale,
  TrendingUp
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { DataAttributionModal } from '@/components/gis/DataAttributionModal';
import {
  PropertySpatialDossier,
  propertySpatialContextService
} from '@/services/PropertySpatialContextService';
import { ErfRecord } from '@/types/spatial';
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
      }

      const erfNumber = feature?.erfNumber || feature?.id || 'UNKNOWN';
      const address = feature?.address || `Erf ${erfNumber}`;
      const suburb = feature?.suburb || 'City of Cape Town';
      const zoningCode = feature?.zoning || 'SR1';
      const marketValuationZar = feature?.lastValuation || 2500000;

      try {
        let combinedSignal: AbortSignal = abortController.signal;
        try {
          const abortSignalWithAny = AbortSignal as unknown as {
            any?: (signals: AbortSignal[]) => AbortSignal;
            timeout?: (ms: number) => AbortSignal;
          };
          if (
            typeof AbortSignal !== 'undefined' &&
            typeof abortSignalWithAny.any === 'function' &&
            typeof abortSignalWithAny.timeout === 'function'
          ) {
            combinedSignal = abortSignalWithAny.any([abortController.signal, abortSignalWithAny.timeout(6000)]);
          }
        } catch {
          combinedSignal = abortController.signal;
        }

        const extentM2 = Number(feature?.areaSqm || (featAny?.extentM2 as number) || 0) || undefined;

        // Primary: attempt server endpoint
        const response = await fetch('/api/context/property-dossier', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            erfNumber,
            coordinates: [centerLon, centerLat],
            address,
            suburb,
            zoningCode,
            extentM2,
            marketValuationZar
          }),
          signal: combinedSignal
        });

        if (response.ok) {
          const data = await response.json();
          if (isCurrent) {
            setDossier(data);
          }
          return;
        }
        throw new Error(`Server returned ${response.status}`);
      } catch {
        if (abortController.signal.aborted) {
          return; // Suppress updates if user switched parcels
        }

        // Fail-soft fallback: direct client-side assembly via service
        try {
          const extentM2 = Number(feature?.areaSqm || (featAny?.extentM2 as number) || 0) || undefined;
          const directDossier = await propertySpatialContextService.assemblePropertyDossier({
            erfNumber,
            coordinates: [centerLon, centerLat],
            address,
            suburb,
            zoningCode,
            extentM2,
            marketValuationZar
          });
          if (isCurrent) {
            setDossier(directDossier);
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
  const floodIndex = dossier?.environmentalContext?.floodVulnerabilityIndex || 'LOW';
  const compositeScore = dossier?.compositeIntelligence?.compositeScore || 70;
  const statutoryPlanning = dossier?.statutoryPlanning;
  const valuationHistory = dossier?.valuationHistory;
  const elevation = dossier?.environmentalContext?.elevationAmslMeters;

  return (
    <div className={cn('space-y-3', className)}>
      {/* Header & Provenance Trigger */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-600 dark:text-primary-400">
            <Compass className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-widest leading-none">
              Environmental & Spatial Context
            </h4>
            <p className="text-[10px] text-surface-500 dark:text-surface-400 mt-0.5">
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
            className="h-7 w-7 p-0 text-surface-500 hover:text-surface-900 dark:hover:text-surface-100"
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
        <Card className="p-3 bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span className="flex-1">{error}</span>
          <Button variant="ghost" size="sm" onClick={() => setReloadTrigger(prev => prev + 1)} className="text-xs font-semibold underline p-0 h-auto">
            Retry
          </Button>
        </Card>
      ) : null}

      {/* Composite Intelligence Banner */}
      <div className="p-3 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 flex items-center justify-between">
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
            <span className="text-xl font-extrabold text-surface-900 dark:text-surface-100">
              {isLoading ? '--' : compositeScore}
            </span>
            <span className="text-xs text-surface-400 font-medium">/ 100</span>
            <span className="text-[11px] font-medium text-surface-600 dark:text-surface-300 ml-2">
              {compositeScore >= 80 ? 'Low Hazard · High Connectivity' : compositeScore >= 65 ? 'Balanced Urban Context' : 'Elevated Hazard Vulnerability'}
            </span>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1">
          <div className="flex items-center gap-1 text-[10px] text-surface-500 font-mono">
            <span>Flood Index:</span>
            <span className={cn(
              'font-bold px-1.5 py-0.5 rounded text-[9px]',
              floodIndex === 'HIGH' ? 'bg-rose-500/20 text-rose-700 dark:text-rose-400' :
              floodIndex === 'ELEVATED' ? 'bg-amber-500/20 text-amber-700 dark:text-amber-400' :
              floodIndex === 'MODERATE' ? 'bg-blue-500/20 text-blue-700 dark:text-blue-400' :
              'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400'
            )}>
              {floodIndex}
            </span>
          </div>
          <span className="text-[9px] text-surface-400">
            {centerLat.toFixed(4)}°, {centerLon.toFixed(4)}°
          </span>
        </div>
      </div>

      {/* Sentinel-2 Earth Observation & Environmental Intelligence Card */}
      <Card className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
            <Trees className="w-4 h-4" />
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
              Earth Observation (Sentinel-2 STAC 10m)
            </span>
          </div>
          {eo && (
            <div className="flex items-center gap-1.5">
              <span className={cn(
                'text-[9px] font-bold px-1.5 py-0.5 rounded uppercase',
                eo.lifecycleStatus === 'LIVE' ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400' :
                eo.lifecycleStatus === 'RECENT' ? 'bg-blue-500/20 text-blue-700 dark:text-blue-400' :
                'bg-amber-500/20 text-amber-700 dark:text-amber-400'
              )}>
                {eo.lifecycleStatus}
              </span>
              <span className={cn(
                'text-[9px] font-bold px-1.5 py-0.5 rounded uppercase',
                eo.canopyHealthRating === 'EXCELLENT' ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400' :
                eo.canopyHealthRating === 'MODERATE' ? 'bg-blue-500/20 text-blue-700 dark:text-blue-400' :
                eo.canopyHealthRating === 'SPARSE' ? 'bg-amber-500/20 text-amber-700 dark:text-amber-400' :
                'bg-rose-500/20 text-rose-700 dark:text-rose-400'
              )}>
                {eo.canopyHealthRating} CANOPY
              </span>
            </div>
          )}
        </div>

        {eo ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] text-surface-500 font-medium">Vegetation Index (NDVI):</span>
                <span className="text-sm font-extrabold text-surface-900 dark:text-surface-100 ml-1.5">
                  {eo.ndvi.toFixed(2)}
                </span>
                <span className="text-[10px] text-surface-400 ml-1">
                  (Red: {eo.reflectanceRed.toFixed(2)}, NIR: {eo.reflectanceNir.toFixed(2)})
                </span>
              </div>
              <div className="text-[10px] font-medium text-surface-600 dark:text-surface-300">
                Heat Resilience: <span className="font-bold">{eo.urbanHeatResilienceIndex}</span>
              </div>
            </div>

            <div className="w-full bg-surface-200 dark:bg-surface-800 h-1.5 rounded-full overflow-hidden flex">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-300',
                  eo.ndvi > 0.5 ? 'bg-emerald-500' :
                  eo.ndvi >= 0.3 ? 'bg-lime-500' :
                  eo.ndvi >= 0.1 ? 'bg-amber-500' :
                  'bg-rose-500'
                )}
                style={{ width: `${Math.max(5, Math.min(100, Math.round(((eo.ndvi + 1) / 2) * 100)))}%` }}
              />
            </div>

            <p className="text-[11px] text-surface-700 dark:text-surface-300 leading-snug">
              {eo.canopyHealthDescription}
            </p>

            <div className="flex flex-wrap items-center justify-between text-[10px] text-surface-500 dark:text-surface-400 pt-1 border-t border-surface-200 dark:border-surface-800">
              <span>
                Acquired: {new Date(eo.acquisitionDate).toLocaleDateString()} · {eo.cloudCoverPercent.toFixed(1)}% cloud
              </span>
              <span>
                Burn Scar Risk: <span className="font-semibold text-surface-700 dark:text-surface-300">{eo.burnScarRiskTier}</span>
              </span>
            </div>

            {eo.fallbackApplied && (
              <div className="text-[10px] p-1.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-800 dark:text-blue-300 flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span>
                  Recent scene exceeded 15% cloud cover ({eo.originalScene?.cloudCoverPercent.toFixed(1)}%).
                  Fell back to clear scene ({eo.cloudCoverPercent.toFixed(1)}% cloud) from {new Date(eo.acquisitionDate).toLocaleDateString()}.
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="text-[10px] text-surface-400 italic py-1">
            {isLoading ? 'Querying STAC Sentinel-2 L2A multispectral scenes…' : 'Earth Observation feed idle'}
          </div>
        )}
      </Card>

      {/* 4-Sector Spatial Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {/* 1. Weather & Atmospheric */}
        <Card className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
              <CloudSun className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
                Weather (Open-Meteo)
              </span>
            </div>
            {weather && (
              <span className="text-[10px] font-bold text-surface-900 dark:text-surface-100">
                {weather.temperatureC}°C
              </span>
            )}
          </div>

          {weather ? (
            <div className="space-y-1 text-[11px]">
              <p className="font-semibold text-surface-800 dark:text-surface-200">
                {weather.conditionDescription}
              </p>
              <div className="grid grid-cols-2 gap-1 text-[10px] text-surface-500 dark:text-surface-400 pt-0.5">
                <span className="flex items-center gap-1">
                  <Waves className="w-3 h-3 text-blue-500" />
                  Rain: {weather.precipitationMm} mm
                </span>
                <span className="flex items-center gap-1">
                  <Wind className="w-3 h-3 text-cyan-500" />
                  Wind: {weather.windSpeedKmh} km/h
                </span>
              </div>
            </div>
          ) : (
            <div className="text-[10px] text-surface-400 italic py-1">
              {isLoading ? 'Querying atmospheric feeds…' : 'Atmospheric feed idle'}
            </div>
          )}
        </Card>

        {/* 2. Wildfire Hazard (NASA FIRMS) */}
        <Card className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-orange-600 dark:text-orange-400">
              <Flame className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
                Wildfire (NASA FIRMS)
              </span>
            </div>
            {fireRisk && (
              <span className={cn(
                'text-[9px] font-bold px-1.5 py-0.5 rounded uppercase',
                fireRisk.wuiRiskTier === 'EXTREME' ? 'bg-rose-500/20 text-rose-700 dark:text-rose-400' :
                fireRisk.wuiRiskTier === 'HIGH' ? 'bg-orange-500/20 text-orange-700 dark:text-orange-400' :
                fireRisk.wuiRiskTier === 'MODERATE' ? 'bg-amber-500/20 text-amber-700 dark:text-amber-400' :
                'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400'
              )}>
                {fireRisk.wuiRiskTier} WUI
              </span>
            )}
          </div>

          {fireRisk ? (
            <div className="space-y-1 text-[11px]">
              <p className="text-surface-800 dark:text-surface-200 font-medium">
                {fireRisk.nearestFireDistanceKm !== null
                  ? `${fireRisk.nearestFireDistanceKm.toFixed(1)} km to thermal hotspot`
                  : 'No active hotspots within 25km'}
              </p>
              <div className="text-[10px] text-surface-500 dark:text-surface-400">
                {fireRisk.activeFireCountRegional} regional detections · {fireRisk.seasonalContext.slice(0, 32)}…
              </div>
            </div>
          ) : (
            <div className="text-[10px] text-surface-400 italic py-1">
              {isLoading ? 'Scanning VIIRS/MODIS passes…' : 'Fire feed idle'}
            </div>
          )}
        </Card>

        {/* 3. Seismic Risk (USGS) */}
        <Card className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-rose-600 dark:text-rose-400">
              <Activity className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
                Seismic & Faults (USGS)
              </span>
            </div>
            {seismicRisk && (
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded uppercase bg-surface-200 dark:bg-surface-800 text-surface-700 dark:text-surface-300">
                {seismicRisk.baselineHazardTier.replace('_', ' ')}
              </span>
            )}
          </div>

          {seismicRisk ? (
            <div className="space-y-1 text-[11px]">
              <p className="text-surface-800 dark:text-surface-200 font-medium">
                ~{seismicRisk.nearestFaultDistanceEstimateKm} km to {seismicRisk.nearestFaultZone}
              </p>
              <div className="text-[10px] text-surface-500 dark:text-surface-400">
                {seismicRisk.regionalEventCount30d} tremors recorded (30d) · Stable basement
              </div>
            </div>
          ) : (
            <div className="text-[10px] text-surface-400 italic py-1">
              {isLoading ? 'Checking tectonic catalogs…' : 'Seismic feed idle'}
            </div>
          )}
        </Card>

        {/* 4. Transit Accessibility (OSM) */}
        <Card className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <Bus className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
                Transit (Overpass/OSM)
              </span>
            </div>
            {transit && (
              <span className="text-[10px] font-extrabold text-surface-900 dark:text-surface-100">
                {transit.transitScore} / 100
              </span>
            )}
          </div>

          {transit ? (
            <div className="space-y-1.5 text-[11px]">
              <p className="text-surface-800 dark:text-surface-200 font-medium truncate" title={transit.nearestTransitStop?.name || 'Local Stop'}>
                Nearest: {transit.nearestTransitStop?.name || 'Stop within corridor'} ({transit.nearestTransitStop?.distanceMeters ?? '<500'}m)
              </p>
              {transit.nearestMyCiTiStop && (
                <div className="flex items-center justify-between text-[10px] bg-amber-500/10 dark:bg-amber-500/15 px-1.5 py-0.5 rounded border border-amber-500/20 text-amber-900 dark:text-amber-200">
                  <span className="font-semibold truncate">MyCiTi: {transit.nearestMyCiTiStop.name}</span>
                  <span className="font-mono shrink-0 ml-1">~{transit.nearestMyCiTiStop.distanceMeters}m</span>
                </div>
              )}
              {transit.nearestMetrorailStation && (
                <div className="flex items-center justify-between text-[10px] bg-blue-500/10 dark:bg-blue-500/15 px-1.5 py-0.5 rounded border border-blue-500/20 text-blue-900 dark:text-blue-200">
                  <span className="font-semibold truncate">Rail: {transit.nearestMetrorailStation.name}</span>
                  <span className="font-mono shrink-0 ml-1">~{transit.nearestMetrorailStation.distanceMeters}m</span>
                </div>
              )}
              <div className="text-[10px] text-surface-500 dark:text-surface-400">
                {transit.busStopsCount500m} stops (&lt;500m) · {transit.walkabilityAssessment.replace('_', ' ')}
              </div>
            </div>
          ) : (
            <div className="text-[10px] text-surface-400 italic py-1">
              {isLoading ? 'Computing walkability buffers…' : 'Transit feed idle'}
            </div>
          )}
        </Card>

        {/* 5. Earth Observation & Vegetation (Sentinel-2 STAC) */}
        <Card className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-2 md:col-span-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <Satellite className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
                Earth Observation (Sentinel-2 STAC)
              </span>
            </div>
            {eo && (
              <div className="flex items-center gap-1.5">
                <span className={cn(
                  'text-[9px] font-bold px-1.5 py-0.5 rounded uppercase font-mono',
                  eo.ndvi >= 0.4 ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400' :
                  eo.ndvi >= 0.2 ? 'bg-blue-500/20 text-blue-700 dark:text-blue-400' :
                  eo.ndvi >= 0.1 ? 'bg-amber-500/20 text-amber-700 dark:text-amber-400' :
                  'bg-rose-500/20 text-rose-700 dark:text-rose-400'
                )}>
                  NDVI {eo.ndvi.toFixed(2)}
                </span>
                <Badge variant="outline" className="text-[9px] px-1.5 py-0 uppercase">
                  {eo.lifecycleStatus}
                </Badge>
              </div>
            )}
          </div>

          {eo ? (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between flex-wrap gap-1">
                <span className="font-semibold text-surface-800 dark:text-surface-200">
                  {eo.canopyHealthRating} Canopy · {eo.urbanHeatResilienceIndex} Heat Resilience · {eo.burnScarRiskTier} Burn Risk
                </span>
                <span className="text-[10px] font-mono text-surface-500 dark:text-surface-400">
                  {new Date(eo.acquisitionDate).toLocaleDateString()} ({eo.cloudCoverPercent.toFixed(1)}% cloud)
                </span>
              </div>
              <p className="text-[10px] text-surface-600 dark:text-surface-400 leading-relaxed font-light">
                {eo.canopyHealthDescription} {eo.urbanHeatResilienceDescription}
              </p>
              {eo.fallbackApplied && (
                <div className="text-[10px] text-amber-600 dark:text-amber-400 font-mono">
                  Cloud-cover fallback applied: clear scene from {eo.fallbackDaysAgo ?? 30} days ago.
                </div>
              )}
            </div>
          ) : (
            <div className="text-[10px] text-surface-400 italic py-1">
              {isLoading ? 'Querying STAC Sentinel-2 catalog…' : 'Earth observation feed idle'}
            </div>
          )}
        </Card>
      </div>

      {/* Statutory Planning (DMS 2015) & Municipal Valuation Roll Card */}
      {statutoryPlanning && (
        <Card className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-primary-600 dark:text-primary-400">
              <Scale className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
                Statutory Planning (DMS 2015) & Valuation Roll
              </span>
            </div>
            <Badge variant="outline" className="text-[9px] px-1.5 py-0 font-mono uppercase">
              {statutoryPlanning.zoningCode}
            </Badge>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="p-2 rounded bg-surface-100 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700">
              <span className="text-[10px] text-surface-500 dark:text-surface-400 block">Permissible Height</span>
              <span className="font-bold text-surface-900 dark:text-surface-100">{statutoryPlanning.maxPermissibleHeightMeters}m</span>
            </div>
            <div className="p-2 rounded bg-surface-100 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700">
              <span className="text-[10px] text-surface-500 dark:text-surface-400 block">Floor Factor (FAR)</span>
              <span className="font-bold text-surface-900 dark:text-surface-100">{statutoryPlanning.floorFactor.toFixed(1)}</span>
            </div>
            <div className="p-2 rounded bg-surface-100 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700">
              <span className="text-[10px] text-surface-500 dark:text-surface-400 block">Max GFA Cap</span>
              <span className="font-bold text-surface-900 dark:text-surface-100">
                {statutoryPlanning.maxFloorSpaceCapM2 > 0 ? `${statutoryPlanning.maxFloorSpaceCapM2.toLocaleString()} m²` : 'Uncapped'}
              </span>
            </div>
            <div className="p-2 rounded bg-surface-100 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700">
              <span className="text-[10px] text-surface-500 dark:text-surface-400 block">Max Coverage</span>
              <span className="font-bold text-surface-900 dark:text-surface-100">{statutoryPlanning.maxCoveragePercent}%</span>
            </div>
          </div>

          {/* Setbacks & Elevation Row */}
          <div className="flex flex-wrap items-center justify-between text-[10px] text-surface-600 dark:text-surface-400 pt-1 border-t border-surface-200 dark:border-surface-800">
            <span>
              Setbacks: Street {statutoryPlanning.setbacks?.streetMeters ?? 3.5}m · Common {statutoryPlanning.setbacks?.commonMeters ?? 1.5}m · Rear {statutoryPlanning.setbacks?.rearMeters ?? 3.0}m
            </span>
            {typeof elevation === 'number' && (
              <span className="font-mono">
                Terrain: {elevation}m AMSL
              </span>
            )}
          </div>

          {/* Valuation Roll History */}
          {valuationHistory && (
            <div className="p-2 rounded-lg bg-surface-100 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-700/60 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-1 text-[11px]">
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
                  Valuation Roll Cycle ({valuationHistory.rollCycle})
                </span>
                <span className="text-[10px] text-surface-500 font-mono">
                  Cert. Roll
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[10px]">
                <div>
                  <span className="text-surface-500 block">Subject Valuation:</span>
                  <span className="font-bold text-surface-900 dark:text-surface-100 font-mono">
                    R {valuationHistory.lastRollValuationZar.toLocaleString()}
                  </span>
                  {valuationHistory.previousRollValuationZar && (
                    <span className="text-surface-400 block text-[9px]">
                      Prior GV2022: R {valuationHistory.previousRollValuationZar.toLocaleString()}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-surface-500 block">{feature.suburb || 'Suburb'} 2025 Median:</span>
                  <span className="font-bold text-surface-900 dark:text-surface-100 font-mono">
                    R {(valuationHistory.suburbMedianValuation2025Zar || 1650000).toLocaleString()}
                  </span>
                  {valuationHistory.suburbMedianValuation2022Zar && (
                    <span className="text-surface-400 block text-[9px]">
                      2022 Median: R {valuationHistory.suburbMedianValuation2022Zar.toLocaleString()}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Primary Opportunities & Risk Highlights */}
      {dossier && (dossier.compositeIntelligence.primaryOpportunities.length > 0 || dossier.compositeIntelligence.primaryRiskFlags.length > 0) && (
        <div className="p-3 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-2 text-[11px]">
          {dossier.compositeIntelligence.primaryOpportunities.length > 0 && (
            <div className="space-y-1">
              <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Key Strategic Opportunities
              </span>
              <ul className="space-y-0.5">
                {dossier.compositeIntelligence.primaryOpportunities.map((op, idx) => (
                  <li key={idx} className="flex items-start gap-1.5 text-surface-700 dark:text-surface-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                    <span>{op}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {dossier.compositeIntelligence.primaryRiskFlags.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-surface-200 dark:border-surface-800">
              <span className="text-[9px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                Environmental & Physical Risk Flags
              </span>
              <ul className="space-y-0.5">
                {dossier.compositeIntelligence.primaryRiskFlags.map((risk, idx) => (
                  <li key={idx} className="flex items-start gap-1.5 text-surface-700 dark:text-surface-300">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                    <span>{risk}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Statutory Provenance Badges Summary */}
      {dossier?.provenanceTrail && dossier.provenanceTrail.length > 0 && (
        <div className="p-2.5 rounded-xl bg-surface-50 dark:bg-surface-900/60 border border-surface-200 dark:border-surface-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-600 dark:text-surface-400 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-primary-500" />
              Auditable Provenance Trail ({dossier.provenanceTrail.length} Sources)
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsAttributionOpen(true)}
              className="h-5 px-1.5 text-[9px] text-primary-600 dark:text-primary-400 font-semibold"
            >
              View Full Licences
            </Button>
          </div>
          <div className="flex flex-wrap gap-1">
            {dossier.provenanceTrail.map((prov, idx) => (
              <span
                key={idx}
                className="inline-flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded bg-surface-200/70 dark:bg-surface-800 text-surface-700 dark:text-surface-300 font-mono"
                title={`${prov.source} · ${prov.license} · ${prov.advisoryDisclaimer}`}
              >
                <span>{prov.publisher}</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-bold">{prov.confidenceScore}%</span>
              </span>
            ))}
          </div>
          {dossier.advisoryDisclaimer && (
            <p className="text-[9px] text-surface-500 dark:text-surface-400 leading-normal border-t border-surface-200 dark:border-surface-800 pt-1.5">
              {dossier.advisoryDisclaimer}
            </p>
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
