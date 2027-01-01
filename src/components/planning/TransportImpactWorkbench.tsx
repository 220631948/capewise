/**
 * ============================================================
 * FILE: src/components/planning/TransportImpactWorkbench.tsx
 * PURPOSE:
 *   Lazy-loaded TMH 16/17 Transport Impact & DMS Item 138 Shared-Parking
 *   Workbench mounted inside PlanningPage (/app/planning?tab=transport_impact)
 *   with Erf handoff from ParcelDetailPage and ParcelPlanningTab.
 *
 * RESPONSIBILITIES:
 *   - Resolve live City of Cape Town PT1/PT2/Standard parking zones from
 *     COCT_ODP_LAYERS.parkingPt1 (PRK_ZONE) plus road, MyCiTi, taxi, and
 *     Metrorail proximity via POST /api/transport/parking-zone.
 *   - Fail closed with an explicit UNKNOWN_COVERAGE warning banner when
 *     upstream municipal GIS is unreachable, disabling PT1/PT2 reductions
 *     until the user enables a clearly labeled manual override.
 *   - Provide an interactive mixed-use proposal builder (residential, office,
 *     retail, restaurant, hotel, PBSA, industrial) computing deterministic
 *     TMH 17 AM/PM/Saturday peak trips, TMH 16 TIS/TIA tier verdicts, DMS
 *     Item 140/141 access & loading prerequisites, and DMS Item 138 weekday
 *     and weekend shared-parking occupancy matrices vs DMS Item 137 totals.
 *   - Dynamically import dossierPdfService on demand to export a sealed
 *     PDF transport pre-screen brief with CW-XXXXXXXX verification seal.
 *   - Display mandatory statutory advisory disclaimers.
 *
 * ARCHITECTURE ROLE:
 *   Secondary planning studio panel lazy-loaded by PlanningPage.tsx so
 *   initial /app/planning bundles stay lightweight.
 *
 * KEY ELEMENTS:
 *   - TransportImpactWorkbench (named React.FC export)
 *   - TransportImpactWorkbenchProps
 *
 * DEPENDENCIES:
 *   - @/services/planning/TrafficImpactService
 *   - @/services/planning/SharedParkingService
 *   - @/services/planning/transportSpatialAdapter
 *   - @/services/dossierStatutoryConstants
 *   - @/utils/apiConfig (fetchWithAuthRetry, resolveApiUrl)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/lib/mapNavigationState (extractValidLngLat)
 *   - Dynamic import of @/services/dossierPdfService on PDF export
 *
 * DATA FLOW:
 *   Input:  activeParcel, workspaceCenter, selectedGeography
 *   Output: Live PT1/PT2 provenance, TMH 16/17 verdict, DMS 138 matrix, sealed PDF
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial implementation for TMH 16/17 transport workbench.
 *
 * AI AGENT NOTES:
 *   - Use semantic design tokens only (bg-elevated, text-fg-primary, state-*).
 *   - Enforce min-h-[44px] touch targets and WCAG 2.2 AA contrast.
 *   - Never statically import dossierPdfService or pdf-lib (lazy chunk rule).
 *   - Never silently default UNKNOWN_COVERAGE to PT2 or Standard reductions.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bus,
  Car,
  CheckCircle2,
  Download,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Route,
  ShieldAlert,
  TrainFront,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/useToast';
import {
  TMH17_TRIP_RATES,
  TrafficImpactService,
  type Tmh16ScreeningTier,
  type TransportLandUseInput,
  type TransportLandUseType,
} from '@/services/planning/TrafficImpactService';
import { SharedParkingService } from '@/services/planning/SharedParkingService';
import type {
  ParkingZoneClassification,
  TransportSpatialContext,
} from '@/services/planning/transportSpatialAdapter';
import { TRANSPORT_IMPACT_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import { fetchWithAuthRetry, resolveApiUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import { extractValidLngLat } from '@/lib/mapNavigationState';
import type { ParcelRecord } from '@/types/domain';
import { cn } from '@/lib/utils';

export interface TransportImpactWorkbenchProps {
  activeParcel: ParcelRecord | null;
  workspaceCenter: [number, number];
  selectedGeography: string;
}

interface EditableLandUseRow {
  id: string;
  useType: TransportLandUseType;
  quantityInput: string;
}

const ALL_LAND_USE_TYPES: ReadonlyArray<TransportLandUseType> = [
  'residential',
  'office',
  'retail',
  'restaurant',
  'hotel',
  'pbsa',
  'industrial',
];

const DEFAULT_MIXED_USE_ROWS: ReadonlyArray<EditableLandUseRow> = [
  { id: 'row-res', useType: 'residential', quantityInput: '45' },
  { id: 'row-off', useType: 'office', quantityInput: '1200' },
  { id: 'row-ret', useType: 'retail', quantityInput: '450' },
];

function buildFallbackUnknownContext(
  coordinates: [number, number],
  reason: string,
): TransportSpatialContext {
  const nowIso = new Date().toISOString();
  const envelope: [number, number, number, number] = [
    coordinates[0],
    coordinates[1],
    coordinates[0],
    coordinates[1],
  ];
  return {
    coordinates,
    parkingZone: {
      coverageStatus: 'UNKNOWN_COVERAGE',
      zone: null,
      rawPrkZone: null,
      matchedComment: null,
      endpointUrl: '',
      envelope,
      retrievedAt: nowIso,
      fromCache: false,
      failureReason: reason,
      matchedRecords: [],
    },
    roads: {
      status: 'UNKNOWN_COVERAGE',
      records: [],
      endpointUrl: '',
      envelope,
      retrievedAt: nowIso,
      fromCache: false,
      failureReason: reason,
    },
    mycitiStops: {
      status: 'UNKNOWN_COVERAGE',
      records: [],
      endpointUrl: '',
      envelope,
      retrievedAt: nowIso,
      fromCache: false,
      failureReason: reason,
    },
    taxiRoutes: {
      status: 'UNKNOWN_COVERAGE',
      records: [],
      endpointUrl: '',
      envelope,
      retrievedAt: nowIso,
      fromCache: false,
      failureReason: reason,
    },
    trainStations: {
      status: 'UNKNOWN_COVERAGE',
      records: [],
      endpointUrl: '',
      envelope,
      retrievedAt: nowIso,
      fromCache: false,
      failureReason: reason,
    },
    nearestArterialRoad: null,
    nearestMycitiStop: null,
    nearestTrainStation: null,
    hasArterialFrontage: false,
    warnings: [
      `Municipal GIS lookup unavailable (${reason}). Unverified PT1/PT2 parking reductions are disabled until an explicit manual override is enabled.`,
    ],
    retrievedAt: nowIso,
  };
}

function getTierBadgeStyle(tier: Tmh16ScreeningTier): { label: string; className: string } {
  switch (tier) {
    case 'TIA_REQUIRED':
      return {
        label: 'TIA Required (>= 150 trips/hr)',
        className: 'bg-state-error/15 text-state-error border-state-error/30',
      };
    case 'TIS_REQUIRED':
      return {
        label: 'TIS Required (50–149 trips/hr)',
        className: 'bg-state-warning/15 text-state-warning border-state-warning/30',
      };
    case 'NONE_OR_SITE_ACCESS':
      return {
        label: 'Site Access Review (< 50 trips/hr)',
        className: 'bg-state-success/15 text-state-success border-state-success/30',
      };
  }
}

export const TransportImpactWorkbench: React.FC<TransportImpactWorkbenchProps> = ({
  activeParcel,
  workspaceCenter,
  selectedGeography,
}) => {
  const { toast } = useToast();

  const [rows, setRows] = useState<EditableLandUseRow[]>([...DEFAULT_MIXED_USE_ROWS]);
  const [enableInternalCapture, setEnableInternalCapture] = useState<boolean>(true);
  const [manualOverrideEnabled, setManualOverrideEnabled] = useState<boolean>(false);
  const [manualParkingZone, setManualParkingZone] = useState<ParkingZoneClassification>('Standard');
  const [matrixDayView, setMatrixDayView] = useState<'WEEKDAY' | 'WEEKEND'>('WEEKDAY');

  const [spatial, setSpatial] = useState<TransportSpatialContext | null>(null);
  const [isLoadingSpatial, setIsLoadingSpatial] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);

  const effectiveCoords: [number, number] = useMemo(() => {
    const parcelCoord = extractValidLngLat(
      activeParcel?.center
        ? [activeParcel.center.lng, activeParcel.center.lat]
        : activeParcel?.coordinates,
    );
    return parcelCoord ?? workspaceCenter;
  }, [activeParcel, workspaceCenter]);

  const effectiveAreaM2 = useMemo(() => {
    const raw = activeParcel?.extentM2 ?? activeParcel?.areaSqm ?? null;
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
  }, [activeParcel]);

  const runLiveSpatialLookup = useCallback(async () => {
    setIsLoadingSpatial(true);
    try {
      const response = await fetchWithAuthRetry(resolveApiUrl('/api/transport/parking-zone'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coordinates: effectiveCoords }),
      });

      if (!response.ok) {
        const errPayload = (await response.json().catch(() => null)) as { message?: string } | null;
        const reason = errPayload?.message || `HTTP ${response.status}`;
        setSpatial(buildFallbackUnknownContext(effectiveCoords, reason));
        return;
      }

      const json = (await response.json()) as { data?: TransportSpatialContext };
      if (json.data) {
        setSpatial(json.data);
      } else {
        setSpatial(buildFallbackUnknownContext(effectiveCoords, 'Empty spatial response'));
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Network error';
      setSpatial(buildFallbackUnknownContext(effectiveCoords, reason));
    } finally {
      setIsLoadingSpatial(false);
    }
  }, [effectiveCoords]);

  useEffect(() => {
    void runLiveSpatialLookup();
  }, [runLiveSpatialLookup]);

  const parsedLandUses: TransportLandUseInput[] = useMemo(() => {
    const items: TransportLandUseInput[] = [];
    for (const row of rows) {
      const qty = Number(row.quantityInput);
      if (Number.isFinite(qty) && qty > 0) {
        items.push({ useType: row.useType, quantity: qty });
      }
    }
    return items;
  }, [rows]);

  const trafficResult = useMemo(
    () =>
      TrafficImpactService.evaluateTrafficImpact(parsedLandUses, {
        enableInternalCapture,
        hasArterialFrontage: spatial?.hasArterialFrontage ?? false,
        nearestArterialRoadName:
          spatial?.nearestArterialRoad?.streetName ??
          spatial?.nearestArterialRoad?.routeNumber ??
          null,
      }),
    [parsedLandUses, enableInternalCapture, spatial],
  );

  const sharedParkingResult = useMemo(
    () =>
      SharedParkingService.evaluateSharedParking(parsedLandUses, {
        parkingZoneCoverage: spatial?.parkingZone.coverageStatus ?? 'UNKNOWN_COVERAGE',
        liveParkingZone: spatial?.parkingZone.zone ?? null,
        manualOverrideEnabled,
        manualParkingZone: manualOverrideEnabled ? manualParkingZone : null,
      }),
    [parsedLandUses, spatial, manualOverrideEnabled, manualParkingZone],
  );

  const handleAddRow = () => {
    const unused = ALL_LAND_USE_TYPES.find((t) => !rows.some((r) => r.useType === t)) ?? 'retail';
    setRows((prev) => [
      ...prev,
      { id: `row-${Date.now()}-${prev.length}`, useType: unused, quantityInput: '500' },
    ]);
  };

  const handleUpdateRow = (id: string, patch: Partial<EditableLandUseRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const handleRemoveRow = (id: string) => {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  };

  const handleExportSealedPdf = async () => {
    if (!spatial) return;
    setIsExportingPdf(true);
    try {
      const [pdfModule, branding] = await Promise.all([
        import('@/services/dossierPdfService'),
        fetchActiveTenantBranding().catch(() => null),
      ]);
      const { pdfBytes, shortCode } = await pdfModule.buildTransportImpactDossierPdf(
        {
          spatial,
          traffic: trafficResult,
          sharedParking: sharedParkingResult,
        },
        {
          erfNumber: activeParcel?.erfNumber ?? null,
          parcelId: activeParcel?.id ?? null,
          suburb: activeParcel?.suburb || activeParcel?.allotmentArea || selectedGeography,
          address: activeParcel?.address ?? null,
          zoningCode: activeParcel?.zoning ?? null,
          extentM2: effectiveAreaM2,
          municipalValuationZar: activeParcel?.lastValuation ?? null,
          branding,
        },
      );
      const blob = new Blob([pdfBytes as BlobPart], { type: 'application/pdf' });
      const erfSlug = (activeParcel?.erfNumber || 'site').replace(/[^a-zA-Z0-9_-]/g, '');
      downloadBlob(blob, `CapeWise_Transport_Prescreen_Erf_${erfSlug}_${shortCode}.pdf`);
      toast({
        title: 'Sealed Transport Pre-Screen Brief Exported',
        description: `Downloaded PDF brief with verification seal ${shortCode}.`,
      });
    } catch (err) {
      toast({
        title: 'PDF Export Failed',
        description:
          err instanceof Error ? err.message : 'Unable to generate sealed transport brief.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const tierBadge = getTierBadgeStyle(trafficResult.screeningTier);
  const activeMatrix =
    matrixDayView === 'WEEKDAY'
      ? sharedParkingResult.weekdayMatrix
      : sharedParkingResult.weekendMatrix;
  const isUnknownCoverage =
    !spatial || spatial.parkingZone.coverageStatus === 'UNKNOWN_COVERAGE';

  return (
    <div className="space-y-6">
      {/* Studio Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border-default bg-elevated p-5">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Car className="w-5 h-5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            Transport Impact &amp; Shared Parking Studio (TMH 16/17 · DMS Item 138)
          </h2>
          <p className="text-xs text-fg-secondary">
            Live City of Cape Town PT1/PT2 zone resolution, TMH 17 AM/PM/Saturday peak trips, TMH 16
            TIS/TIA threshold screening, DMS Item 140/141 checks, and DMS Item 138 shared-parking
            optimization.
          </p>
          <p className="text-[11px] font-mono text-fg-secondary">
            Site: {activeParcel?.erfNumber ? `Erf ${activeParcel.erfNumber}` : 'Active Workspace Center'}{' '}
            · {activeParcel?.suburb || selectedGeography} · EPSG:4326 [{effectiveCoords[0].toFixed(5)},{' '}
            {effectiveCoords[1].toFixed(5)}]
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void runLiveSpatialLookup()}
            disabled={isLoadingSpatial}
            className="min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {isLoadingSpatial ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
            )}
            Refresh Live PT1/PT2
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleExportSealedPdf()}
            disabled={isExportingPdf || !spatial}
            className="min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {isExportingPdf ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="w-4 h-4 mr-2" aria-hidden="true" />
            )}
            Export Sealed PDF Brief
          </Button>
        </div>
      </div>

      {/* Fail-Closed UNKNOWN_COVERAGE Warning Banner */}
      {!isLoadingSpatial && isUnknownCoverage && (
        <div
          role="alert"
          className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 flex flex-col gap-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1 text-xs">
              <p className="font-bold text-fg-primary">
                Live Parking Zone Coverage Unavailable (UNKNOWN_COVERAGE)
              </p>
              <p className="text-fg-secondary">
                City of Cape Town GIS parking-zone lookup did not return verified live coverage
                {spatial?.parkingZone.failureReason ? ` (${spatial.parkingZone.failureReason})` : ''}.
                CapeWise refuses to assume a PT1 or PT2 reduction automatically and defaults to
                conservative Standard DMS Item 137 ratios unless you enable an explicit manual override
                below for sensitivity testing.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Live Spatial Provenance & Manual Override Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-xl border border-border-default bg-elevated p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
              Parking Zone Resolution
            </h3>
            <span
              className={cn(
                'px-2.5 py-0.5 rounded-full text-[11px] font-semibold border',
                isUnknownCoverage
                  ? 'bg-state-warning/15 text-state-warning border-state-warning/30'
                  : 'bg-state-success/15 text-state-success border-state-success/30',
              )}
            >
              {isLoadingSpatial
                ? 'Checking…'
                : isUnknownCoverage
                  ? 'UNKNOWN_COVERAGE'
                  : 'LIVE COCT GIS'}
            </span>
          </div>

          {isLoadingSpatial ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-1/2" />
              <Skeleton className="h-4 w-full" />
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-fg-primary">
                  {sharedParkingResult.effectiveParkingZone}
                </span>
                {sharedParkingResult.isManualOverride && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-state-warning/15 text-state-warning">
                    Manual Override
                  </span>
                )}
                {sharedParkingResult.ptReductionDisabled && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-muted text-fg-secondary">
                    Conservative Baseline
                  </span>
                )}
              </div>
              <p className="text-[11px] text-fg-secondary font-mono">
                Upstream PRK_ZONE: {spatial?.parkingZone.rawPrkZone ?? 'None detected'}
              </p>

              {/* Explicit Manual Override Controls */}
              <div className="pt-2 border-t border-border-default space-y-2">
                <label
                  htmlFor="transport-manual-override-toggle"
                  className="flex items-center gap-2 text-xs font-medium text-fg-primary cursor-pointer min-h-[44px]"
                >
                  <input
                    id="transport-manual-override-toggle"
                    type="checkbox"
                    checked={manualOverrideEnabled}
                    onChange={(e) => setManualOverrideEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <span>Enable manual parking zone override (sensitivity testing)</span>
                </label>

                {manualOverrideEnabled && (
                  <div className="space-y-1">
                    <label
                      htmlFor="transport-manual-zone-select"
                      className="block text-[11px] font-semibold text-fg-secondary"
                    >
                      Manual Override Zone
                    </label>
                    <select
                      id="transport-manual-zone-select"
                      value={manualParkingZone}
                      onChange={(e) =>
                        setManualParkingZone(e.target.value as ParkingZoneClassification)
                      }
                      className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <option value="Standard">Standard (Full DMS Item 137 Ratios)</option>
                      <option value="PT1">PT1 (Public Transport Area 1 Reduced Ratios)</option>
                      <option value="PT2">PT2 (Public Transport Area 2 — Zero Minimum Bays)</option>
                    </select>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Transit & Arterial Context */}
        <div className="rounded-xl border border-border-default bg-elevated p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
            <Bus className="w-4 h-4 text-primary-500" aria-hidden="true" />
            Transit &amp; Road Frontage Context
          </h3>
          {isLoadingSpatial ? (
            <div className="space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-4/6" />
            </div>
          ) : (
            <dl className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-fg-secondary flex items-center gap-1.5">
                  <Bus className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                  MyCiTi Stops (800m)
                </dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {spatial?.mycitiStops.status === 'LIVE'
                    ? spatial.nearestMycitiStop
                      ? `${spatial.mycitiStops.records.length} (${spatial.nearestMycitiStop.name}, ${spatial.nearestMycitiStop.distanceMeters ?? '?'}m)`
                      : '0'
                    : 'UNKNOWN_COVERAGE'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-fg-secondary flex items-center gap-1.5">
                  <TrainFront className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                  Metrorail (1.5km)
                </dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {spatial?.trainStations.status === 'LIVE'
                    ? spatial.nearestTrainStation
                      ? `${spatial.nearestTrainStation.name} (${spatial.nearestTrainStation.distanceMeters ?? '?'}m)`
                      : '0'
                    : 'UNKNOWN_COVERAGE'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-fg-secondary flex items-center gap-1.5">
                  <Route className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                  Taxi Routes (500m)
                </dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {spatial?.taxiRoutes.status === 'LIVE'
                    ? String(spatial.taxiRoutes.records.length)
                    : 'UNKNOWN_COVERAGE'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-fg-secondary">Nearest Arterial (200m)</dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {spatial?.roads.status === 'LIVE'
                    ? spatial.nearestArterialRoad
                      ? `${spatial.nearestArterialRoad.streetName ?? spatial.nearestArterialRoad.routeNumber ?? 'Arterial'} (${spatial.nearestArterialRoad.distanceMeters ?? '?'}m)`
                      : 'None within 200m'
                    : 'UNKNOWN_COVERAGE'}
                </dd>
              </div>
            </dl>
          )}
        </div>

        {/* TMH 16 Screening Tier Verdict */}
        <div className="rounded-xl border border-border-default bg-elevated p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
              TMH 16 Screening Verdict
            </h3>
            <span className={cn('px-2.5 py-0.5 rounded-full text-[11px] font-semibold border', tierBadge.className)}>
              {tierBadge.label}
            </span>
          </div>
          <p className="text-xs text-fg-secondary leading-relaxed">
            {trafficResult.screeningRationale}
          </p>
          <div className="grid grid-cols-3 gap-2 pt-1">
            {(['am', 'pm', 'saturday'] as const).map((key) => {
              const p = trafficResult.peaks[key];
              const isCritical = p.period === trafficResult.criticalPeakPeriod;
              return (
                <div
                  key={key}
                  className={cn(
                    'rounded-lg border p-2.5 text-center',
                    isCritical
                      ? 'border-primary-500/50 bg-primary-500/10'
                      : 'border-border-default bg-muted/40',
                  )}
                >
                  <div className="text-[10px] font-semibold uppercase text-fg-secondary">
                    {p.period} Peak
                  </div>
                  <div className="text-base font-bold font-mono text-fg-primary">{p.netTotal}</div>
                  <div className="text-[10px] font-mono text-fg-secondary">
                    {p.inbound} in / {p.outbound} out
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Mixed-Use Land-Use Program Builder */}
      <div className="rounded-xl border border-border-default bg-elevated p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-fg-primary">Mixed-Use Development Schedule</h3>
            <p className="text-xs text-fg-secondary">
              Configure proposed land uses to calculate TMH 17 peak trips and DMS Item 138 shared parking.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor="transport-internal-capture-toggle"
              className="flex items-center gap-2 text-xs font-medium text-fg-primary cursor-pointer min-h-[44px]"
            >
              <input
                id="transport-internal-capture-toggle"
                type="checkbox"
                checked={enableInternalCapture}
                onChange={(e) => setEnableInternalCapture(e.target.checked)}
                className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <span>Apply TMH 17 mixed-use internal capture</span>
            </label>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAddRow}
              className="min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Plus className="w-4 h-4 mr-1.5" aria-hidden="true" />
              Add Land Use
            </Button>
          </div>
        </div>

        <div className="space-y-3">
          {rows.map((row, idx) => {
            const profile = TMH17_TRIP_RATES[row.useType];
            const useSelectId = `transport-use-type-${row.id}`;
            const qtyInputId = `transport-use-qty-${row.id}`;
            return (
              <div
                key={row.id}
                className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end rounded-lg border border-border-default bg-muted/30 p-3"
              >
                <div className="md:col-span-6 space-y-1">
                  <label htmlFor={useSelectId} className="block text-[11px] font-semibold text-fg-secondary">
                    Land Use #{idx + 1}
                  </label>
                  <select
                    id={useSelectId}
                    value={row.useType}
                    onChange={(e) =>
                      handleUpdateRow(row.id, { useType: e.target.value as TransportLandUseType })
                    }
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    {ALL_LAND_USE_TYPES.map((typeKey) => (
                      <option key={typeKey} value={typeKey}>
                        {TMH17_TRIP_RATES[typeKey].displayName} ({TMH17_TRIP_RATES[typeKey].tmh17Code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-4 space-y-1">
                  <label htmlFor={qtyInputId} className="block text-[11px] font-semibold text-fg-secondary">
                    Scale ({profile.unitLabel})
                  </label>
                  <input
                    id={qtyInputId}
                    type="number"
                    min={0}
                    step="any"
                    value={row.quantityInput}
                    onChange={(e) => handleUpdateRow(row.id, { quantityInput: e.target.value })}
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 text-xs font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>

                <div className="md:col-span-2 flex justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={rows.length <= 1}
                    onClick={() => handleRemoveRow(row.id)}
                    aria-label={`Remove land use ${idx + 1}`}
                    className="min-h-[44px] min-w-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* DMS Item 138 Shared Parking Optimization Matrix */}
      <div className="rounded-xl border border-border-default bg-elevated p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-fg-primary">
              DMS Item 138 Shared Parking vs DMS Item 137 Unshared Demand
            </h3>
            <p className="text-xs text-fg-secondary">
              Effective Zone: <strong className="text-fg-primary">{sharedParkingResult.effectiveParkingZone}</strong> ·
              Critical Shared Peak: <strong className="text-fg-primary">{sharedParkingResult.criticalDayType} {sharedParkingResult.criticalSlotLabel}</strong>
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Shared parking occupancy schedule day type"
            className="inline-flex rounded-lg border border-border-default bg-muted/40 p-1 gap-1"
          >
            {(['WEEKDAY', 'WEEKEND'] as const).map((day) => (
              <button
                key={day}
                type="button"
                role="tab"
                aria-selected={matrixDayView === day}
                onClick={() => setMatrixDayView(day)}
                className={cn(
                  'px-3 min-h-[44px] rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  matrixDayView === day
                    ? 'bg-primary-600 text-surface-50'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                {day === 'WEEKDAY' ? 'Weekday Matrix' : 'Weekend Matrix'}
              </button>
            ))}
          </div>
        </div>

        {/* Summary KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border border-border-default bg-muted/30 p-3">
            <div className="text-[11px] font-semibold text-fg-secondary">
              Unshared Total (DMS Item 137)
            </div>
            <div className="text-2xl font-bold font-mono text-fg-primary">
              {sharedParkingResult.unsharedTotalBays} bays
            </div>
          </div>
          <div className="rounded-lg border border-primary-500/40 bg-primary-500/10 p-3">
            <div className="text-[11px] font-semibold text-fg-secondary">
              Simultaneous Peak (DMS Item 138)
            </div>
            <div className="text-2xl font-bold font-mono text-primary-600 dark:text-primary-400">
              {sharedParkingResult.sharedPeakBays} bays
            </div>
          </div>
          <div className="rounded-lg border border-state-success/40 bg-state-success/10 p-3">
            <div className="text-[11px] font-semibold text-fg-secondary">Shared Parking Savings</div>
            <div className="text-2xl font-bold font-mono text-state-success">
              {sharedParkingResult.baySavings} bays ({sharedParkingResult.baySavingsPct}%)
            </div>
          </div>
        </div>

        {/* Occupancy Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <caption className="sr-only">
              DMS Item 138 {matrixDayView.toLowerCase()} simultaneous parking occupancy by time period
            </caption>
            <thead>
              <tr className="border-b border-border-default text-left text-fg-secondary">
                <th scope="col" className="py-2 pr-3 font-semibold">Time Period</th>
                {sharedParkingResult.unsharedRows.map((row) => (
                  <th key={row.useType} scope="col" className="py-2 px-2 font-semibold text-right">
                    {row.displayName.split(' (')[0]}
                  </th>
                ))}
                <th scope="col" className="py-2 pl-3 font-semibold text-right">
                  Simultaneous Bays
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {activeMatrix.map((slot) => {
                const isPeakSlot =
                  matrixDayView === sharedParkingResult.criticalDayType &&
                  slot.slotKey === sharedParkingResult.criticalSlotKey;
                return (
                  <tr
                    key={slot.slotKey}
                    className={cn(isPeakSlot ? 'bg-primary-500/10 font-semibold' : undefined)}
                  >
                    <td className="py-2.5 pr-3 text-fg-primary">{slot.slotLabel}</td>
                    {sharedParkingResult.unsharedRows.map((row) => (
                      <td key={row.useType} className="py-2.5 px-2 text-right font-mono text-fg-secondary">
                        {slot.demandByUse[row.useType] ?? 0}
                      </td>
                    ))}
                    <td className="py-2.5 pl-3 text-right font-mono font-bold text-fg-primary">
                      {slot.totalSimultaneousBays}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* DMS Item 140 & Item 141 Prerequisites */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {trafficResult.prerequisites.map((flag) => (
          <div
            key={flag.id}
            className="rounded-xl border border-border-default bg-elevated p-4 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-fg-primary flex items-center gap-1.5">
                {flag.severity === 'HIGH' ? (
                  <ShieldAlert className="w-4 h-4 text-state-warning" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-state-success" aria-hidden="true" />
                )}
                {flag.title}
              </h3>
              <span
                className={cn(
                  'px-2 py-0.5 rounded-full text-[10px] font-semibold border',
                  flag.severity === 'HIGH'
                    ? 'bg-state-warning/15 text-state-warning border-state-warning/30'
                    : 'bg-muted text-fg-secondary border-border-default',
                )}
              >
                {flag.severity}
              </span>
            </div>
            <p className="text-xs text-fg-secondary leading-relaxed">{flag.summary}</p>
            <p className="text-[11px] font-mono text-fg-secondary">
              Authority: {flag.citation.fullCitation}
            </p>
          </div>
        ))}
      </div>

      {/* Mandatory Statutory Advisory Disclaimer */}
      <div className="rounded-xl border border-border-default bg-muted/40 p-4 flex items-start gap-3">
        <Info className="w-4 h-4 text-primary-500 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1 text-[11px] text-fg-secondary leading-relaxed">
          <p className="font-semibold text-fg-primary">Statutory Pre-Screening Advisory</p>
          <p>{TRANSPORT_IMPACT_STATUTORY_DISCLAIMER}</p>
        </div>
      </div>
    </div>
  );
};
