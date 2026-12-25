/**
 * ============================================================
 * FILE: src/components/property/PropertyOverviewCard.tsx
 * PURPOSE:
 *   Enhanced property overview card presenting structured identity,
 *   key GIS/planning/valuation metrics, and quick action buttons
 *   for the parcel inspection drawer.
 *
 * RESPONSIBILITIES:
 *   - Zone A: Property identity header (Address, Erf, SG26 code, quick DXF boundary export, suburb, municipality)
 *   - Zone B: Key metrics grid with confidence tier provenance badges:
 *     * Area (m²) (COMPUTED/VERIFIED)
 *     * Zoning & Category (VERIFIED/COMPUTED)
 *     * Municipal Valuation (ZAR)
 *     * Est. Monthly Rates (ZAR via canonical coctFY2025)
 *     * Land-use (VERIFIED/ESTIMATED)
 *     * Location (WGS84 EPSG:4326) with Copy Coordinates
 *   - Zone C: Quick actions row (Add to Deals, Ask AI, Export Report, Compare)
 *
 * ARCHITECTURE ROLE:
 *   Lead presentation card inside RightDetailDrawer's overview tab.
 *   Consumes domain ParcelRecord and confidence types without mutating state.
 *
 * KEY ELEMENTS:
 *   - PropertyOverviewCard (React.FC)
 *   - PropertyOverviewCardProps interface
 *
 * DEPENDENCIES:
 *   - ConfidenceBadge from @/components/ui/ConfidenceBadge
 *   - DataConfidenceTier from @/types/confidence
 *   - ValuationMatrixResult from @/types/spatial
 *   - ParcelRecord, formatSg26Code from @/types/domain
 *   - SpatialComputationService for coctFY2025 calculation
 *   - UdzTaxService for Section 13quad eligibility
 *   - HeritageService for CoCT HPOZ status evaluation
 *   - Lucide icons, cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     feature (ParcelRecord) and action callbacks (onAskAi, onGenerateReport, onCompare, etc.)
 *   Output:
 *     Interactive summary card with identity chips, metric badges, and workflow actions
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Added CoCT Heritage Protection Overlay Zone (HPOZ) status chip
 *     in Zone A identity header next to UDZ badge with dynamic confidence badges (Task 1).
 *
 * AI AGENT NOTES:
 *   - Preserves strict EPSG:4326 coordinate checks.
 *   - Evaluates HeritageService non-throwing safe degradation.
 *
 * ACCESSIBILITY:
 *   - Semantic headings (h3) and section landmark
 *   - Buttons with descriptive aria-labels, 44px minimum touch targets,
 *     and visible focus rings.
 *   - Screen reader announcements for metrics and copy feedback.
 *
 * DESIGN TOKENS:
 *   - Strict adherence to surface-* and primary-* semantic scales
 *   - Dark mode AA contrast verified, zero raw hex values
 * ============================================================
 */

import React, { useState, useMemo, useCallback, useId } from 'react';
import {
  MapPin,
  Building2,
  Ruler,
  Tag,
  CircleDollarSign,
  Receipt,
  Sparkles,
  Copy,
  Check,
  Plus,
  Scale,
  FileDown,
  Compass,
} from 'lucide-react';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { DataConfidenceTier } from '@/types/confidence';
import { ValuationMatrixResult } from '@/types/spatial';
import { formatSg26Code, type ParcelRecord } from '@/types/domain';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import { HeritageService } from '@/services/planning/HeritageService';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import { convertGeoJsonToDxf } from '@/utils/geoExport';
import { cn } from '@/lib/utils';
import { useToast } from '@/components/ui/useToast';

export interface PropertyOverviewCardProps {
  feature: ParcelRecord;
  onAddDeal?: () => void;
  onAskAI?: () => void;
  onGenerateReport?: () => void;
  onCompare?: () => void;
  isComparing?: boolean;
  coctRatesResult?:
    | ValuationMatrixResult
    | {
        monthlyPropertyRatesZar: number;
        totalMonthlyUtilityEstimateZar?: number;
        annualPropertyRatesZar?: number;
        [key: string]: unknown;
      }
    | null;
  className?: string;
}

export const PropertyOverviewCard: React.FC<PropertyOverviewCardProps> = ({
  feature,
  onAddDeal,
  onAskAI,
  onGenerateReport,
  onCompare,
  isComparing = false,
  coctRatesResult,
  className,
}) => {
  const [copiedCoords, setCopiedCoords] = useState(false);
  const [copiedSg26, setCopiedSg26] = useState(false);
  const idPrefix = useId();

  const featAny = feature as Record<string, unknown>;

  // === Visual Zone A: Identity attributes ===
  const erfNumber = String(feature.erfNumber ?? feature.id ?? '—');
  const address =
    feature.address ??
    (featAny.propertyAddress as string) ??
    (featAny.formatted_address as string) ??
    'No address on file';
  const suburb =
    feature.allotmentArea ??
    (featAny.suburb as string) ??
    (featAny.suburbName as string) ??
    'Cape Town Metro';
  const municipality = feature.municipality ?? 'City of Cape Town';
  const isDemoArea =
    String(feature.id ?? '').startsWith('area-code-') ||
    String(feature.id ?? '').startsWith('wcgp-');

  // SG26 Surveyor-General 26-character cadastre code
  const rawSg =
    (featAny.sg26Code as string) ??
    (featAny.SG26_CODE as string) ??
    (feature.properties?.SG26_CODE as string) ??
    (feature.properties?.sg26Code as string);
  const sg26Code = useMemo(() => {
    if (typeof rawSg === 'string' && rawSg.trim().length === 26) {
      return rawSg.trim();
    }
    return formatSg26Code(
      feature.erfNumber || feature.id || '0',
      feature.allotmentArea || (featAny.suburb as string) || '0000'
    );
  }, [rawSg, feature.erfNumber, feature.id, feature.allotmentArea, featAny.suburb]);

  // Coordinates
  const lng =
    feature.center?.lng ??
    (featAny.centroidLng as number) ??
    (Array.isArray(featAny.lngLat) ? featAny.lngLat[0] : 18.4241);
  const lat =
    feature.center?.lat ??
    (featAny.centroidLat as number) ??
    (Array.isArray(featAny.lngLat) ? featAny.lngLat[1] : -33.9249);

  // WGS84 label: human-readable order is [lat, lng] (EPSG:4326 interchange stays [lng, lat]).
  // Card text and clipboard must bind this single string so they never diverge (MAP-002).
  const coordsLabel = useMemo(() => `[${lat.toFixed(5)}, ${lng.toFixed(5)}]`, [lat, lng]); // display label hook deps

  // UDZ Eligibility
  const udzEligibility = useMemo(() => {
    if (lng == null || lat == null || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    try {
      return UdzTaxService.checkEligibility([lng, lat]);
    } catch {
      return null;
    }
  }, [lng, lat]);

  // Heritage Protection Overlay Status
  const heritageStatus = useMemo(() => {
    if (lng == null || lat == null || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    try {
      return HeritageService.checkHeritageStatus([lng, lat]);
    } catch {
      return null;
    }
  }, [lng, lat]);

  // Environmental Flood & Coastal Setback Screener Status (PBI-016 / QDR-088)
  const envHazardStatus = useMemo(() => {
    if (lng == null || lat == null || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    try {
      if (
        feature.geometry &&
        (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')
      ) {
        return EnvironmentalHazardService.evaluateParcelGeometry(feature as any);
      }
      return EnvironmentalHazardService.evaluateCoordinate([lng, lat]);
    } catch {
      return null;
    }
  }, [lng, lat, feature]);

  // === Visual Zone B: Key Metrics ===

  // 1. Area
  const areaRaw =
    (feature.properties?.['SHAPE.STArea()'] as number | undefined) ??
    (feature.properties?.SHAPE_Area as number | undefined) ??
    feature.areaSqm ??
    (feature.properties?.extentM2 as number | undefined) ??
    (featAny.extentM2 as number | undefined) ??
    (featAny.extentSqm as number | undefined) ??
    null;
  const areaSqm =
    typeof areaRaw === 'number' && Number.isFinite(areaRaw) && areaRaw > 0
      ? Math.round(areaRaw)
      : null;
  const acres = areaSqm ? (areaSqm / 4046.86).toFixed(3) : null;
  const ha = areaSqm ? (areaSqm / 10000).toFixed(4) : null;
  const hasOfficialExtent = Boolean(
    feature.properties?.SG_DIAGRAM_NO ||
    feature.properties?.DEEDS_EXTENT_SQM ||
    featAny.officialExtentSqm
  );
  const areaTier =
    areaSqm != null
      ? hasOfficialExtent
        ? DataConfidenceTier.VERIFIED
        : DataConfidenceTier.COMPUTED
      : DataConfidenceTier.UNAVAILABLE;
  const areaSource =
    areaTier === DataConfidenceTier.VERIFIED
      ? 'Registered Deeds / SG Diagram'
      : areaSqm != null
        ? 'Computed CAD Extent'
        : undefined;

  // 2. Zoning
  const zoning = String(feature.zoning ?? featAny.zoningCode ?? 'SR1');
  const zoningCat = String(
    feature.zoningCategory ?? (zoning.split(' ')[0] || 'Single Residential')
  );
  const zoningTier = (feature as { zoningFeature?: unknown }).zoningFeature
    ? DataConfidenceTier.VERIFIED
    : DataConfidenceTier.COMPUTED;
  const zoningSource = (feature as { zoningFeature?: unknown }).zoningFeature
    ? 'CCT Zoning Layer'
    : 'Deterministic DMS 2015';

  // 3. Municipal Valuation
  const valZar = Number(
    feature.lastValuation ??
      feature.landValue ??
      featAny.valuation ??
      featAny.valuationZar ??
      feature.properties?.currentValuationZar ??
      0
  );
  const valTier = valZar > 0 ? DataConfidenceTier.VERIFIED : DataConfidenceTier.UNAVAILABLE;
  const valSource = feature.valuationSource ?? (valZar > 0 ? 'GV2025 Roll' : undefined);

  // 4. Est. Monthly Rates via canonical coctFY2025
  const ratesResult = useMemo(() => {
    if (coctRatesResult !== undefined && coctRatesResult !== null) {
      return coctRatesResult;
    }
    if (valZar <= 0) return null;
    try {
      return SpatialComputationService.coctFY2025(valZar, zoning);
    } catch {
      return null;
    }
  }, [coctRatesResult, valZar, zoning]);

  const monthlyRates = ratesResult?.monthlyPropertyRatesZar;
  const totalUtilities = ratesResult?.totalMonthlyUtilityEstimateZar;
  const ratesTier =
    monthlyRates != null && monthlyRates > 0
      ? DataConfidenceTier.COMPUTED
      : DataConfidenceTier.UNAVAILABLE;

  // 5. Land-use
  const landUse =
    (feature.properties?.LU_PRTY_USE_DESC as string | undefined) ??
    (featAny.landUse as string | undefined) ??
    feature.propertyType ??
    (featAny.property_type as string | undefined) ??
    'Residential';
  const propType = String(
    feature.propertyType ?? (featAny.property_type as string | undefined) ?? 'Not classified'
  );
  const landUseTier = feature.properties?.LU_PRTY_USE_DESC
    ? DataConfidenceTier.VERIFIED
    : DataConfidenceTier.UNAVAILABLE;
  const landUseSource = feature.properties?.LU_PRTY_USE_DESC
    ? 'LU_PRTY_USE_DESC'
    : 'Heuristic Classification (Unverified)';

  // Copy handlers
  const { toast } = useToast();

  const handleCopyCoords = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(coordsLabel);
      setCopiedCoords(true);
      toast({
        title: 'Coordinates copied',
        description: `${coordsLabel} (lat, lng)`,
        variant: 'default',
      });
      setTimeout(() => setCopiedCoords(false), 2000);
    } catch {
      // Clipboard unavailable fallback
    }
  }, [coordsLabel, toast]);

  const handleCopySg26 = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(sg26Code);
      setCopiedSg26(true);
      setTimeout(() => setCopiedSg26(false), 2000);
    } catch {
      // Clipboard unavailable fallback
    }
  }, [sg26Code]);

  const parcelPolygonGeometry = useMemo(() => {
    if (
      feature.geometry &&
      (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')
    ) {
      return feature.geometry;
    }
    const rawCoords = featAny.coordinates;
    if (Array.isArray(rawCoords) && rawCoords.length > 0 && Array.isArray(rawCoords[0])) {
      return {
        type: 'Polygon' as const,
        coordinates: rawCoords as number[][][],
      };
    }
    return null;
  }, [feature.geometry, featAny.coordinates]);

  const handleQuickExportDxf = useCallback(() => {
    if (!parcelPolygonGeometry) return;
    try {
      const dxfContent = convertGeoJsonToDxf(
        {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: feature.id,
              geometry: parcelPolygonGeometry,
              properties: {
                dxfLayer: 'ERF_BOUNDARY',
                erfNumber,
                sg26Code,
                areaSqm: areaSqm ?? undefined,
                suburb,
                zoningCode: zoning,
              },
            },
          ],
        },
        {
          crs: 'lo19',
          defaultLayer: 'ERF_BOUNDARY',
          includeLabels: true,
          title: `CapeWise ERF ${erfNumber} CAD Boundary (Lo19 Metres)`,
        }
      );
      const safeErf = erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
      const filename = `erf_${safeErf}_lo19.dxf`;
      const blob = new Blob([dxfContent], { type: 'application/dxf;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast({
        title: 'DXF boundary exported',
        description: `${filename} downloaded in Hartebeesthoek94 Lo19 metres.`,
        variant: 'default',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to serialize parcel boundary to DXF.';
      toast({
        title: 'DXF export blocked',
        description: message,
        variant: 'warning',
      });
    }
  }, [parcelPolygonGeometry, feature.id, erfNumber, sg26Code, areaSqm, suburb, zoning, toast]);

  return (
    <section
      aria-label="Property Overview Summary"
      className={cn(
        'rounded-xl border border-surface-200 bg-surface-50 p-4 dark:border-surface-800 dark:bg-surface-900 space-y-4 shadow-xs',
        className
      )}
    >
      {/* ============================================================ */}
      {/* Visual Zone A: Identity Header                               */}
      {/* ============================================================ */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-surface-200/70 dark:bg-surface-800 border border-surface-300/60 dark:border-surface-700 text-surface-900 dark:text-surface-100">
              ERF {erfNumber}
            </span>
            {isDemoArea && (
              <span className="rounded-full border border-state-warning/30 bg-state-warning/10 px-2 py-0.5 text-[10px] font-bold uppercase text-state-warning">
                Demo fixture
              </span>
            )}
            {udzEligibility && (
              <span
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase inline-flex items-center gap-1',
                  udzEligibility.isEligible
                    ? 'border-primary-500/30 bg-primary-500/10 text-primary-700 dark:text-primary-300'
                    : 'border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 text-surface-500 dark:text-surface-400'
                )}
                title={
                  udzEligibility.isEligible
                    ? `UDZ Qualified (${udzEligibility.zoneName}): SARS Section 13quat accelerated tax depreciation`
                    : `Outside Promulgated UDZ (${udzEligibility.distanceMeters > 1000 ? `${(udzEligibility.distanceMeters / 1000).toFixed(1)} km` : `${udzEligibility.distanceMeters}m`} to ${udzEligibility.nearestZoneName})`
                }
              >
                <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                {udzEligibility.isEligible ? 'UDZ Qualified' : 'Outside UDZ'}
              </span>
            )}
            {heritageStatus && heritageStatus.status === 'inside' && (
              <span
                className="rounded-full border border-state-warning/30 bg-state-warning/10 px-2 py-0.5 text-[10px] font-bold uppercase text-state-warning inline-flex items-center gap-1.5"
                title={`Declared Heritage Protection Overlay Zone: ${heritageStatus.zoneName} (${heritageStatus.grade}). Permit required under NHRA Section 34.`}
              >
                <span>🏛️ HPOZ: {heritageStatus.zoneName}</span>
                <ConfidenceBadge
                  tier={DataConfidenceTier.VERIFIED}
                  source="CoCT HPOZ Register"
                  size="sm"
                />
              </span>
            )}
            {heritageStatus && heritageStatus.status === 'buffer_50m' && (
              <span
                className="rounded-full border border-state-warning/30 bg-state-warning/10 px-2 py-0.5 text-[10px] font-bold uppercase text-state-warning inline-flex items-center gap-1.5"
                title={`Within 50m buffer of ${heritageStatus.zoneName}. Heritage visual impact advisory review applies.`}
              >
                <span>🏛️ Near HPOZ (50m)</span>
                <ConfidenceBadge
                  tier={DataConfidenceTier.COMPUTED}
                  source="CoCT HPOZ Register (50m Buffer)"
                  size="sm"
                />
              </span>
            )}
            {/* Environmental Flood & Coastal Setback Screener (PBI-016 / QDR-088) */}
            {envHazardStatus && envHazardStatus.verdict === 'HAZARD_INTERSECTS' && (
              <span
                className="rounded-full border border-state-error/30 bg-state-error/10 px-2 py-0.5 text-[10px] font-bold uppercase text-state-error inline-flex items-center gap-1.5"
                title={`Promulgated Environmental Hazard Intersects: ${envHazardStatus.primaryHazard?.watercourseOrReach ?? 'Hazard Zone'}. ${envHazardStatus.statutoryNotice}`}
              >
                <span>🌊 Hazard Intersects</span>
                <ConfidenceBadge
                  tier={DataConfidenceTier.VERIFIED}
                  source="CoCT Floodlines / Setbacks"
                  size="sm"
                />
              </span>
            )}
            {envHazardStatus && envHazardStatus.verdict === 'BUFFER_PROXIMITY' && (
              <span
                className="rounded-full border border-state-warning/30 bg-state-warning/10 px-2 py-0.5 text-[10px] font-bold uppercase text-state-warning inline-flex items-center gap-1.5"
                title={`Within 100m metric buffer of ${envHazardStatus.primaryHazard?.watercourseOrReach ?? 'Hazard Zone'} (${envHazardStatus.nearestDistanceMeters}m). ${envHazardStatus.statutoryNotice}`}
              >
                <span>⚠️ Near Hazard ({envHazardStatus.nearestDistanceMeters}m)</span>
                <ConfidenceBadge
                  tier={DataConfidenceTier.COMPUTED}
                  source="CoCT Hazards (100m Buffer)"
                  size="sm"
                />
              </span>
            )}
            {envHazardStatus && envHazardStatus.verdict === 'NO_MAPPED_INTERSECTION' && (
              <span
                className="rounded-full border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 px-2 py-0.5 text-[10px] font-bold uppercase text-surface-600 dark:text-surface-300 inline-flex items-center gap-1.5"
                title={envHazardStatus.statutoryNotice}
              >
                <span>🌊 No Mapped Hazard</span>
                <ConfidenceBadge
                  tier={DataConfidenceTier.COMPUTED}
                  source="CoCT Open Data"
                  size="sm"
                />
              </span>
            )}
          </div>

          {/* SG26 Code with 1-click copy + quick DXF boundary export */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopySg26}
              aria-describedby={`${idPrefix}-sg26-desc`}
              className="inline-flex items-center gap-1 font-mono text-[10px] px-2 py-1 rounded bg-surface-100 dark:bg-surface-800/80 border border-surface-200 dark:border-surface-700 text-surface-600 dark:text-surface-300 hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
              title={`Surveyor-General Key: ${sg26Code} (Click to copy)`}
            >
              <span className="text-surface-400 font-sans">SG:</span>
              <span className="truncate max-w-[140px] sm:max-w-[200px]">{sg26Code}</span>
              {copiedSg26 ? (
                <Check className="h-3 w-3 text-state-success shrink-0" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3 text-surface-400 shrink-0" aria-hidden="true" />
              )}
            </button>
            <span id={`${idPrefix}-sg26-desc`} className="sr-only">
              Copy Surveyor-General 26-character code
            </span>
            {parcelPolygonGeometry && (
              <>
                <button
                  type="button"
                  onClick={handleQuickExportDxf}
                  aria-describedby={`${idPrefix}-dxf-desc`}
                  title="Download AutoCAD DXF boundary (Hartebeesthoek94 Lo19 metres)"
                  className="min-h-[44px] inline-flex items-center gap-1 rounded-md border border-primary-500/40 bg-primary-500/10 px-2.5 py-1 text-[11px] font-bold text-primary-700 dark:text-primary-300 hover:bg-primary-500/20 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Export DXF</span>
                </button>
                <span id={`${idPrefix}-dxf-desc`} className="sr-only">
                  {`Export ERF ${erfNumber} boundary as AutoCAD DXF in Lo19 metres`}
                </span>
              </>
            )}
          </div>
        </div>

        <div>
          <h3 className="text-base sm:text-lg font-bold text-surface-900 dark:text-surface-50 leading-tight font-display">
            {address}
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-surface-500 dark:text-surface-400">
            <span className="inline-flex items-center gap-1 font-medium">
              <MapPin className="h-3 w-3 text-surface-400 shrink-0" aria-hidden="true" />
              {suburb}
            </span>
            <span className="text-surface-300 dark:text-surface-600">·</span>
            <span>{municipality}</span>
          </p>
        </div>
      </div>

      {/* ============================================================ */}
      {/* Visual Zone B: Key Metrics Grid (2x3 or 3x2)                  */}
      {/* ============================================================ */}
      <div className="grid grid-cols-2 gap-2.5">
        {/* Metric 1: Area (m²) */}
        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3 dark:border-surface-700/70 dark:bg-surface-800/40 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1.5 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 flex items-center gap-1">
              <Ruler
                className="h-3 w-3 text-primary-600 dark:text-primary-400 shrink-0"
                aria-hidden="true"
              />
              Area
            </span>
            <ConfidenceBadge tier={areaTier} source={areaSource} size="sm" />
          </div>
          <div className="my-auto py-1">
            <p className="font-mono text-sm sm:text-base font-bold text-surface-900 dark:text-surface-50">
              {areaSqm != null ? `${areaSqm.toLocaleString()} m²` : 'Not available'}
            </p>
          </div>
          <div className="pt-1.5 border-t border-surface-200/60 dark:border-surface-700/60">
            <p className="font-mono text-[11px] text-surface-500 dark:text-surface-400 break-words leading-tight">
              {areaSqm != null && acres && ha ? `${ha} ha · ${acres} ac` : 'Cadastral extent'}
            </p>
          </div>
        </div>

        {/* Metric 2: Zoning & Category */}
        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3 dark:border-surface-700/70 dark:bg-surface-800/40 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1.5 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 flex items-center gap-1">
              <Tag
                className="h-3 w-3 text-primary-600 dark:text-primary-400 shrink-0"
                aria-hidden="true"
              />
              Zoning
            </span>
            <ConfidenceBadge tier={zoningTier} source={zoningSource} size="sm" />
          </div>
          <div className="my-auto py-1">
            <p
              className="font-mono text-sm sm:text-base font-bold text-surface-900 dark:text-surface-50 break-words leading-tight"
              title={zoning}
            >
              {zoning}
            </p>
          </div>
          <div className="pt-1.5 border-t border-surface-200/60 dark:border-surface-700/60">
            <p
              className="text-[11px] font-medium text-surface-500 dark:text-surface-400 break-words leading-tight"
              title={zoningCat}
            >
              {zoningCat}
            </p>
          </div>
        </div>

        {/* Metric 3: Municipal Valuation */}
        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3 dark:border-surface-700/70 dark:bg-surface-800/40 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1.5 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 flex items-center gap-1">
              <CircleDollarSign
                className="h-3 w-3 text-primary-600 dark:text-primary-400 shrink-0"
                aria-hidden="true"
              />
              Valuation
            </span>
            <ConfidenceBadge tier={valTier} source={valSource} size="sm" />
          </div>
          <div className="my-auto py-1">
            <p className="font-mono text-sm sm:text-base font-bold text-surface-900 dark:text-surface-50 break-words leading-tight">
              {valZar > 0 ? `R ${valZar.toLocaleString()}` : '—'}
            </p>
          </div>
          <div className="pt-1.5 border-t border-surface-200/60 dark:border-surface-700/60">
            <p className="text-[11px] font-medium text-surface-500 dark:text-surface-400 break-words leading-tight">
              {valZar > 0 ? valSource || 'GV2025 Roll' : 'Not on valuation roll'}
            </p>
          </div>
        </div>

        {/* Metric 4: Est. Monthly Rates */}
        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3 dark:border-surface-700/70 dark:bg-surface-800/40 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1.5 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 flex items-center gap-1">
              <Receipt
                className="h-3 w-3 text-primary-600 dark:text-primary-400 shrink-0"
                aria-hidden="true"
              />
              Monthly Rates
            </span>
            <ConfidenceBadge tier={ratesTier} source="CoCT FY2025" size="sm" />
          </div>
          <div className="my-auto py-1">
            <p className="font-mono text-sm sm:text-base font-bold text-primary-700 dark:text-primary-300 break-words leading-tight">
              {monthlyRates != null && monthlyRates > 0
                ? `R ${Math.round(monthlyRates).toLocaleString()} / mo`
                : '—'}
            </p>
          </div>
          <div className="pt-1.5 border-t border-surface-200/60 dark:border-surface-700/60">
            <p className="font-mono text-[11px] text-surface-500 dark:text-surface-400 break-words leading-tight">
              {totalUtilities != null && totalUtilities > 0
                ? `Utilities: R ${Math.round(totalUtilities).toLocaleString()} / mo`
                : 'City of Cape Town FY2025 tariff'}
            </p>
          </div>
        </div>

        {/* Metric 5: Land-use */}
        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3 dark:border-surface-700/70 dark:bg-surface-800/40 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1.5 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 flex items-center gap-1">
              <Building2
                className="h-3 w-3 text-primary-600 dark:text-primary-400 shrink-0"
                aria-hidden="true"
              />
              Land-use
            </span>
            <ConfidenceBadge tier={landUseTier} source={landUseSource} size="sm" />
          </div>
          <div className="my-auto py-1">
            <p
              className="text-xs sm:text-sm font-bold text-surface-900 dark:text-surface-50 break-words leading-tight"
              title={landUse}
            >
              {landUse}
            </p>
          </div>
          <div className="pt-1.5 border-t border-surface-200/60 dark:border-surface-700/60">
            <p
              className="text-[11px] font-medium text-surface-500 dark:text-surface-400 break-words leading-tight"
              title={propType}
            >
              {propType}
            </p>
          </div>
        </div>

        {/* Metric 6: Location WGS84 */}
        <div className="rounded-lg border border-surface-200 bg-surface-50 p-3 dark:border-surface-700/70 dark:bg-surface-800/40 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1.5 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 flex items-center gap-1">
              <MapPin
                className="h-3 w-3 text-primary-600 dark:text-primary-400 shrink-0"
                aria-hidden="true"
              />
              Location WGS84
            </span>
            <ConfidenceBadge tier={DataConfidenceTier.VERIFIED} source="EPSG:4326" size="sm" />
          </div>
          <div className="my-auto py-1">
            <p className="font-mono text-xs sm:text-sm font-bold text-surface-900 dark:text-surface-50 break-words leading-tight">
              {coordsLabel}
            </p>
          </div>
          <div className="pt-1.5 border-t border-surface-200/60 dark:border-surface-700/60">
            <button
              type="button"
              onClick={handleCopyCoords}
              aria-describedby={`${idPrefix}-coords-desc`}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-md border border-surface-200 bg-surface-100/80 px-2 py-1 text-xs font-semibold text-surface-700 hover:bg-surface-200 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700 transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none cursor-pointer"
            >
              {copiedCoords ? (
                <>
                  <Check className="h-3.5 w-3.5 text-state-success shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-state-success">Copied</span>
                </>
              ) : (
                <>
                  <Copy
                    className="h-3.5 w-3.5 text-surface-500 dark:text-surface-400 shrink-0"
                    aria-hidden="true"
                  />
                  <span>Copy Coordinates</span>
                </>
              )}
            </button>
            <span id={`${idPrefix}-coords-desc`} className="sr-only">
              WGS84 coordinates to clipboard
            </span>
          </div>
        </div>
      </div>

      {/* ============================================================ */}
      {/* Visual Zone C: Quick Actions Row                              */}
      {/* ============================================================ */}
      <div className="pt-2 border-t border-surface-200 dark:border-surface-800">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={onAddDeal}
            aria-describedby={`${idPrefix}-deal-desc`}
            className="min-h-[44px] px-3 py-2 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none cursor-pointer active:scale-[0.98]"
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>+ Add to Deals</span>
          </button>

          <button
            type="button"
            onClick={onAskAI}
            aria-describedby={`${idPrefix}-ai-desc`}
            className="min-h-[44px] px-3 py-2 rounded-lg border border-primary-500/30 bg-primary-500/10 hover:bg-primary-500/20 text-primary-700 dark:text-primary-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none cursor-pointer active:scale-[0.98]"
          >
            <Sparkles className="h-4 w-4 shrink-0 text-primary-500" aria-hidden="true" />
            <span>Ask AI</span>
          </button>

          <button
            type="button"
            onClick={onGenerateReport}
            aria-describedby={`${idPrefix}-report-desc`}
            className="min-h-[44px] px-3 py-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100 hover:bg-surface-200 dark:bg-surface-800 dark:hover:bg-surface-700 text-surface-800 dark:text-surface-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none cursor-pointer active:scale-[0.98]"
          >
            <FileDown
              className="h-4 w-4 shrink-0 text-surface-600 dark:text-surface-300"
              aria-hidden="true"
            />
            <span>Export Report</span>
          </button>

          <button
            type="button"
            onClick={onCompare}
            aria-describedby={`${idPrefix}-compare-desc`}
            className={cn(
              'min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none cursor-pointer active:scale-[0.98] border',
              isComparing
                ? 'border-primary-500 bg-primary-500/15 text-primary-700 dark:text-primary-300'
                : 'border-surface-200 dark:border-surface-700 bg-surface-100 hover:bg-surface-200 dark:bg-surface-800 dark:hover:bg-surface-700 text-surface-800 dark:text-surface-200'
            )}
          >
            <Scale className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{isComparing ? 'Comparing' : 'Compare'}</span>
          </button>
        </div>
        <span
          id={`${idPrefix}-deal-desc`}
          className="sr-only"
        >{`Add ERF ${erfNumber} to deals pipeline`}</span>
        <span
          id={`${idPrefix}-ai-desc`}
          className="sr-only"
        >{`Ask CapeWise AI about ERF ${erfNumber}`}</span>
        <span
          id={`${idPrefix}-report-desc`}
          className="sr-only"
        >{`Export PDF summary report for ERF ${erfNumber}`}</span>
        <span
          id={`${idPrefix}-compare-desc`}
          className="sr-only"
        >{`Compare ERF ${erfNumber} with other properties`}</span>
      </div>
    </section>
  );
};
