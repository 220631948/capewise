/**
 * ============================================================
 * FILE: src/components/planning/OutdoorAdvertisingWorkbench.tsx
 * PURPOSE:
 *   Lazy-loaded Outdoor Advertising & DOOH Siting Workbench mounted as
 *   Studio 13 inside PlanningPage (/app/planning?tab=outdoor_advertising)
 *   with Erf handoff from ParcelDetailPage.
 *
 * RESPONSIBILITIES:
 *   - Screen a single Cape Town parcel (preloaded Erf or manual entry) via
 *     SignageControlAreaService against CoCT DMS 2015 base zones, live HPOZ
 *     polygons (with static promulgated fallback provenance), coastal setback
 *     zones, parks, scenic drives/routes, bounded road centerlines, Turf.js
 *     spacing buffers, and residential DOOH LED light-trespass setbacks.
 *   - Estimate maximum rooftop and facade sign area from statutory height
 *     envelopes (ZoningEnvelopeMassingService) and compute indicative lease
 *     yield strictly from explicit operator rate-card inputs (failing closed
 *     with a warning banner when inputs are absent).
 *   - Lazy-load OutdoorAdvertisingCorridorPanel for corridor batch-screening.
 *   - Export a server-sealed PDF pre-screen dossier via
 *     POST /api/planning/dossier/generate with reportType
 *     'signage_prescreen_dossier', real parcel area, and registered CW- seal.
 *   - Display the statutory safe-harbor disclaimer for the City of Cape Town
 *     Outdoor Advertising and Signage By-law and SANRAL Act.
 *
 * ARCHITECTURE ROLE:
 *   Secondary planning studio panel lazy-loaded by PlanningPage.tsx so
 *   initial planning workspace visits remain lightweight.
 *
 * KEY ELEMENTS:
 *   - OutdoorAdvertisingWorkbench (named React.FC export)
 *   - OutdoorAdvertisingWorkbenchProps
 *
 * DEPENDENCIES:
 *   - @/services/planning/SignageControlAreaService
 *   - @/services/dossierStatutoryConstants
 *   - @/utils/apiConfig (fetchWithAuthRetry, resolveApiUrl)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/utils/dossierExportErrors (mapDossierExportError)
 *   - @/utils/formatters (formatZar)
 *   - @/components/ui/Button, @/components/ui/Skeleton, @/components/ui/useToast
 *   - Lazy-loaded OutdoorAdvertisingCorridorPanel
 *
 * DATA FLOW:
 *   Input:  activeParcel, workspaceCenter, selectedGeography
 *   Output: Interactive Outdoor Advertising & DOOH pre-screen report + server-sealed PDF
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Routed sealed PDF export through POST /api/planning/dossier/generate
 *     via fetchWithAuthRetry, passing real parcel area and removing client-side sealing.
 *   - 2026-12-31: Initial implementation for Outdoor Advertising & DOOH workbench.
 *
 * AI AGENT NOTES:
 *   - Use semantic design tokens only (bg-elevated, text-fg-primary, state-*).
 *   - Enforce min-h-[44px] touch targets and WCAG 2.2 AA contrast.
 *   - Never generate client-side CW- seals or fall back to unsealed browser PDFs.
 *   - Never fabricate lease yields or compliance clearances on missing data.
 * ============================================================
 */

import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Compass,
  Download,
  Info,
  Loader2,
  Monitor,
  RefreshCw,
  Route,
  Scale,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/useToast';
import {
  SignageControlAreaService,
  type OperatorRateCardInput,
  type SignageComplianceStatus,
  type SignageControlArea,
  type SignageFormatType,
  type SignageScreeningResult,
} from '@/services/planning/SignageControlAreaService';
import { OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';
import { fetchWithAuthRetry, resolveApiUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import { mapDossierExportError, type DossierExportErrorPayload } from '@/utils/dossierExportErrors';
import { formatZar } from '@/utils/formatters';
import { extractValidLngLat } from '@/lib/mapNavigationState';
import type { ParcelRecord } from '@/types/domain';
import { cn } from '@/lib/utils';

const OutdoorAdvertisingCorridorPanel = lazy(() =>
  import('./OutdoorAdvertisingCorridorPanel').then((m) => ({
    default: m.OutdoorAdvertisingCorridorPanel,
  })),
);

export interface OutdoorAdvertisingWorkbenchProps {
  activeParcel: ParcelRecord | null;
  workspaceCenter: [number, number];
  selectedGeography: string;
}

const FORMAT_OPTIONS: ReadonlyArray<{ value: SignageFormatType; label: string }> = [
  { value: 'rooftop_dooh', label: 'Rooftop DOOH / Sky Sign' },
  { value: 'facade_led', label: 'Facade / Wall-Mounted LED' },
  { value: 'freestanding_billboard', label: 'Freestanding Billboard / Gantry' },
];

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function getControlAreaBadge(controlArea: SignageControlArea): {
  label: string;
  className: string;
} {
  switch (controlArea) {
    case 'MINIMUM_CONTROL':
      return {
        label: 'Area of Minimum Control',
        className: 'bg-state-success-bg text-state-success border-state-success-border',
      };
    case 'PARTIAL_CONTROL':
      return {
        label: 'Area of Partial Control',
        className: 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/30',
      };
    case 'MAXIMUM_CONTROL':
      return {
        label: 'Area of Maximum Control',
        className: 'bg-state-error-bg text-state-error border-state-error-border',
      };
    case 'UNKNOWN_COVERAGE':
    default:
      return {
        label: 'UNKNOWN_COVERAGE (Fail-Closed)',
        className: 'bg-state-warning-bg text-state-warning border-state-warning-border',
      };
  }
}

function getComplianceBadge(status: SignageComplianceStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'ELIGIBLE_WITH_PERMIT':
      return {
        label: 'Eligible Subject to Municipal Permit',
        className: 'bg-state-success-bg text-state-success border-state-success-border',
      };
    case 'CONDITIONAL_REVIEW':
      return {
        label: 'Conditional Review Required',
        className: 'bg-state-warning-bg text-state-warning border-state-warning-border',
      };
    case 'PROHIBITED':
      return {
        label: 'Prohibited / Setback Blocker',
        className: 'bg-state-error-bg text-state-error border-state-error-border',
      };
    case 'UNKNOWN_COVERAGE':
    default:
      return {
        label: 'Unverified — Coverage Incomplete',
        className: 'bg-state-warning-bg text-state-warning border-state-warning-border',
      };
  }
}

export const OutdoorAdvertisingWorkbench: React.FC<OutdoorAdvertisingWorkbenchProps> = ({
  activeParcel,
  workspaceCenter,
  selectedGeography,
}) => {
  const { toast } = useToast();
  const [workbenchMode, setWorkbenchMode] = useState<'single' | 'corridor'>('single');

  // Sign configuration & explicit operator rate-card inputs (initially empty — fail-closed)
  const [signFormat, setSignFormat] = useState<SignageFormatType>('rooftop_dooh');
  const [isIlluminatedLed, setIsIlluminatedLed] = useState<boolean>(true);
  const [azimuthInput, setAzimuthInput] = useState<string>('180');
  const [frontageWidthInput, setFrontageWidthInput] = useState<string>('');
  const [zoningOverride, setZoningOverride] = useState<string>(activeParcel?.zoning ?? '');
  const [ratePerSqmInput, setRatePerSqmInput] = useState<string>('');
  const [occupancyPctInput, setOccupancyPctInput] = useState<string>('');
  const [revSharePctInput, setRevSharePctInput] = useState<string>('100');

  // Screening execution state
  const [result, setResult] = useState<SignageScreeningResult | null>(null);
  const [isScreening, setIsScreening] = useState<boolean>(false);
  const [screenError, setScreenError] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastSealShortCode, setLastSealShortCode] = useState<string | null>(null);

  // Sync zoning input when activeParcel changes
  useEffect(() => {
    if (activeParcel?.zoning) {
      setZoningOverride(activeParcel.zoning);
    }
  }, [activeParcel?.id, activeParcel?.zoning]);

  const effectiveCoords: [number, number] = useMemo(() => {
    if (activeParcel) {
      const extracted = extractValidLngLat(activeParcel);
      if (extracted) return extracted;
    }
    return workspaceCenter;
  }, [activeParcel, workspaceCenter]);

  const effectiveAreaM2: number | null = useMemo(() => {
    const raw =
      activeParcel?.areaSqm ??
      (activeParcel?.properties?.SHAPE_Area as number | undefined) ??
      null;
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
  }, [activeParcel]);

  const rateCard: OperatorRateCardInput | null = useMemo(() => {
    const rate = parseOptionalNumber(ratePerSqmInput);
    const occ = parseOptionalNumber(occupancyPctInput);
    const share = parseOptionalNumber(revSharePctInput);
    if (rate === null && occ === null) return null;
    return {
      ratePerSqmMonthlyZar: rate,
      occupancyRatePct: occ,
      landlordRevenueSharePct: share ?? 100,
    };
  }, [ratePerSqmInput, occupancyPctInput, revSharePctInput]);

  const runSingleParcelScreen = async () => {
    setIsScreening(true);
    setScreenError(null);
    try {
      const proxyWrapper = (url: string) =>
        resolveApiUrl(`/api/proxy?url=${encodeURIComponent(url)}`);

      const screened = await SignageControlAreaService.screenParcel(
        {
          erfNumber: activeParcel?.erfNumber ?? null,
          parcelId: activeParcel?.id ?? null,
          suburb: activeParcel?.suburb || activeParcel?.allotmentArea || selectedGeography,
          address: activeParcel?.address ?? null,
          coordinates: effectiveCoords,
          zoningCode: zoningOverride.trim() || activeParcel?.zoning || null,
          parcelAreaM2: effectiveAreaM2,
          signFormat,
          signAzimuthDegrees: parseOptionalNumber(azimuthInput),
          isIlluminatedLed,
          frontageWidthMeters: parseOptionalNumber(frontageWidthInput),
          rateCard,
        },
        {
          spatialDeps: { urlTransformer: proxyWrapper },
        },
      );
      setResult(screened);
    } catch (err) {
      setScreenError(
        err instanceof Error ? err.message : 'Unable to evaluate outdoor advertising compliance.',
      );
    } finally {
      setIsScreening(false);
    }
  };

  // Auto-run screening when a parcel is handed off or changes
  useEffect(() => {
    setExportError(null);
    setLastSealShortCode(null);
    void runSingleParcelScreen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeParcel?.id, effectiveCoords[0], effectiveCoords[1]]);

  const handleExportSealedPdf = async () => {
    if (!result) return;
    setIsExportingPdf(true);
    setExportError(null);
    setLastSealShortCode(null);
    try {
      const resolvedErf = result.erfNumber || activeParcel?.erfNumber || activeParcel?.id || '';
      const resolvedSuburb =
        result.suburb || activeParcel?.suburb || activeParcel?.allotmentArea || selectedGeography;
      const resolvedZoning = zoningOverride.trim() || result.zoningCode || activeParcel?.zoning || '';

      const requestBody: Record<string, unknown> = {
        reportType: 'signage_prescreen_dossier',
        parcelId: activeParcel?.id || result.parcelId || (resolvedErf ? `cct-${resolvedErf}` : ''),
        erfNumber: resolvedErf,
        suburb: resolvedSuburb,
        zoningCode: resolvedZoning,
        extentM2: effectiveAreaM2,
        valuationZar:
          typeof activeParcel?.lastValuation === 'number' && Number.isFinite(activeParcel.lastValuation)
            ? activeParcel.lastValuation
            : 0,
        coordinates: [effectiveCoords[0], effectiveCoords[1]],
        signFormat,
        isIlluminatedLed,
        screening: result,
      };
      const parsedAzimuth = parseOptionalNumber(azimuthInput);
      if (parsedAzimuth !== null) {
        requestBody.signAzimuthDegrees = parsedAzimuth;
      }
      const parsedFrontage = parseOptionalNumber(frontageWidthInput);
      if (parsedFrontage !== null) {
        requestBody.frontageWidthMeters = parsedFrontage;
      }
      if (rateCard) {
        requestBody.rateCard = rateCard;
      }

      const response = await fetchWithAuthRetry('/api/planning/dossier/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      const payload = (await response.json().catch(() => null)) as
        | (DossierExportErrorPayload & {
            pdfBase64?: string;
            shortCode?: string;
            filename?: string;
          })
        | null;

      if (!response.ok) {
        const mapped = mapDossierExportError(response.status, payload);
        setExportError(mapped.message);
        toast({
          title: mapped.title,
          description: mapped.message,
          variant: 'destructive',
        });
        return;
      }

      if (!payload?.pdfBase64 || !payload?.shortCode) {
        const message =
          'The server did not return a sealed PDF document. Please try again in a moment.';
        setExportError(message);
        toast({
          title: 'PDF Export Failed',
          description: message,
          variant: 'destructive',
        });
        return;
      }

      const binary = atob(payload.pdfBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }

      const blob = new Blob([bytes], { type: 'application/pdf' });
      const erfSlug = (resolvedErf || 'site').replace(/[^a-zA-Z0-9_-]/g, '');
      const filename =
        payload.filename ||
        `CapeWise_Signage_Prescreen_Erf_${erfSlug}_${payload.shortCode}.pdf`;
      downloadBlob(blob, filename);
      setLastSealShortCode(payload.shortCode);
      toast({
        title: 'Sealed Pre-Screen Dossier Exported',
        description: `Downloaded PDF with registered verification seal ${payload.shortCode}.`,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to reach the sealing service. Check your connection and try again.';
      setExportError(message);
      toast({
        title: 'PDF Export Failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const controlBadge = result ? getControlAreaBadge(result.controlArea) : null;
  const complianceBadge = result ? getComplianceBadge(result.complianceStatus) : null;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border-default bg-elevated p-5">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Monitor className="w-5 h-5 text-primary-600 dark:text-primary-400" aria-hidden />
            Outdoor Advertising &amp; DOOH Siting Workbench
          </h2>
          <p className="text-xs text-fg-secondary">
            Cape Town billboard and digital sign pre-screening: Area of Control mapping, SANRAL &amp; arterial frontage, spacing buffers, LED light-trespass checks, and sealed PDF dossiers.
          </p>
        </div>

        {/* Mode Switcher */}
        <div
          role="tablist"
          aria-label="Outdoor advertising screening mode"
          className="inline-flex rounded-lg border border-border-default bg-muted/40 p-1 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={workbenchMode === 'single'}
            onClick={() => setWorkbenchMode('single')}
            className={cn(
              'px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              workbenchMode === 'single'
                ? 'bg-elevated text-primary-600 dark:text-primary-400 shadow-xs'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            Single-Parcel Pre-Screen
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workbenchMode === 'corridor'}
            onClick={() => setWorkbenchMode('corridor')}
            className={cn(
              'px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              workbenchMode === 'corridor'
                ? 'bg-elevated text-primary-600 dark:text-primary-400 shadow-xs'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            Corridor Batch-Screening
          </button>
        </div>
      </div>

      {/* Corridor Mode (Lazy-Loaded Secondary Panel) */}
      {workbenchMode === 'corridor' && (
        <Suspense
          fallback={
            <div className="rounded-xl border border-border-default bg-elevated p-6 space-y-3">
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-44 w-full" />
            </div>
          }
        >
          <OutdoorAdvertisingCorridorPanel
            selectedGeography={selectedGeography}
            signFormat={signFormat}
            rateCard={rateCard}
            onInspectResult={(selected) => {
              setResult(selected);
              setWorkbenchMode('single');
            }}
          />
        </Suspense>
      )}

      {/* Single-Parcel Pre-Screening Mode */}
      {workbenchMode === 'single' && (
        <div className="space-y-5">
          {/* Site Parameters & Explicit Operator Rate Card */}
          <section
            aria-label="Site parameters and operator rate card"
            className="rounded-xl border border-border-default bg-elevated p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-fg-primary">
                  {activeParcel?.erfNumber
                    ? `Active Site: Erf ${activeParcel.erfNumber} (${activeParcel.suburb || activeParcel.allotmentArea || selectedGeography})`
                    : `Screening Coordinates: ${selectedGeography}`}
                </h3>
                <p className="text-xs text-fg-secondary font-mono">
                  WGS84 EPSG:4326 [{effectiveCoords[0].toFixed(5)}, {effectiveCoords[1].toFixed(5)}]
                  {effectiveAreaM2 ? ` · ${Math.round(effectiveAreaM2).toLocaleString('en-ZA')} m²` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void runSingleParcelScreen();
                  }}
                  disabled={isScreening}
                  className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {isScreening ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden />
                  )}
                  <span>{isScreening ? 'Evaluating…' : 'Run Pre-Screen'}</span>
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    void handleExportSealedPdf();
                  }}
                  disabled={!result || isExportingPdf}
                  className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {isExportingPdf ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Download className="w-3.5 h-3.5" aria-hidden />
                  )}
                  <span>{isExportingPdf ? 'Sealing PDF…' : 'Export Sealed PDF Dossier'}</span>
                </Button>
              </div>
            </div>

            {exportError && (
              <div
                role="alert"
                className="flex items-start gap-2 px-3.5 py-2.5 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
                <span className="min-w-0 whitespace-normal break-words">{exportError}</span>
              </div>
            )}

            {lastSealShortCode && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-state-info/10 border border-state-info/30 text-xs text-fg-primary"
              >
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" aria-hidden />
                  <span>Sealed Outdoor Advertising pre-screen dossier exported and registered.</span>
                </span>
                <span className="font-mono font-bold text-primary-600 dark:text-primary-400">
                  {lastSealShortCode}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-border-default">
              <div className="space-y-1">
                <label htmlFor="signage-zoning-input" className="block text-xs font-semibold text-fg-primary">
                  CoCT DMS Base Zoning
                </label>
                <input
                  id="signage-zoning-input"
                  type="text"
                  value={zoningOverride}
                  onChange={(e) => setZoningOverride(e.target.value)}
                  placeholder="e.g. GB5, MU2, GI1, SR1"
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="signage-format-select" className="block text-xs font-semibold text-fg-primary">
                  Proposed Sign Format
                </label>
                <select
                  id="signage-format-select"
                  value={signFormat}
                  onChange={(e) => setSignFormat(e.target.value as SignageFormatType)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="signage-azimuth-input" className="block text-xs font-semibold text-fg-primary">
                  Sign Face Azimuth (deg)
                </label>
                <input
                  id="signage-azimuth-input"
                  type="number"
                  min={0}
                  max={360}
                  value={azimuthInput}
                  onChange={(e) => setAzimuthInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="signage-frontage-input" className="block text-xs font-semibold text-fg-primary">
                  Street Frontage Width (m)
                </label>
                <input
                  id="signage-frontage-input"
                  type="number"
                  min={1}
                  max={200}
                  value={frontageWidthInput}
                  onChange={(e) => setFrontageWidthInput(e.target.value)}
                  placeholder="Optional (auto from extent)"
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
            </div>

            {/* Operator Rate-Card Inputs (Fail-Closed) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-border-default">
              <div className="space-y-1">
                <label htmlFor="signage-rate-input" className="block text-xs font-semibold text-fg-primary">
                  Operator Rate (ZAR / m² / mo)
                </label>
                <input
                  id="signage-rate-input"
                  type="number"
                  min={0}
                  step={50}
                  value={ratePerSqmInput}
                  onChange={(e) => setRatePerSqmInput(e.target.value)}
                  placeholder="Enter explicit rate card"
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="signage-occupancy-input" className="block text-xs font-semibold text-fg-primary">
                  Occupancy / Sell-Through (%)
                </label>
                <input
                  id="signage-occupancy-input"
                  type="number"
                  min={1}
                  max={100}
                  value={occupancyPctInput}
                  onChange={(e) => setOccupancyPctInput(e.target.value)}
                  placeholder="e.g. 75"
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="signage-revshare-input" className="block text-xs font-semibold text-fg-primary">
                  Landlord Revenue Share (%)
                </label>
                <input
                  id="signage-revshare-input"
                  type="number"
                  min={1}
                  max={100}
                  value={revSharePctInput}
                  onChange={(e) => setRevSharePctInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div className="flex items-end">
                <label className="inline-flex items-center gap-2 w-full min-h-[44px] px-3 rounded-lg border border-border-default bg-muted/40 text-xs font-medium text-fg-primary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isIlluminatedLed}
                    onChange={(e) => setIsIlluminatedLed(e.target.checked)}
                    className="w-4 h-4 accent-primary-600"
                  />
                  <span>Illuminated Digital LED (DOOH)</span>
                </label>
              </div>
            </div>
          </section>

          {screenError && (
            <div
              role="alert"
              className="rounded-xl border border-state-error-border bg-state-error-bg p-4 text-xs text-state-error flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />
              <span>{screenError}</span>
            </div>
          )}

          {/* Results Summary & Cards */}
          {result && controlBadge && complianceBadge && (
            <div className="space-y-5">
              {/* Top Classification Banner */}
              <div className="rounded-xl border border-border-default bg-elevated p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center px-3 py-1 rounded-full border text-xs font-bold',
                        controlBadge.className,
                      )}
                    >
                      {controlBadge.label}
                    </span>
                    <span
                      className={cn(
                        'inline-flex items-center px-3 py-1 rounded-full border text-xs font-semibold',
                        complianceBadge.className,
                      )}
                    >
                      {complianceBadge.label}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-fg-secondary">
                    HPOZ source: {result.heritageProvenance.dataSource}
                  </span>
                </div>

                {result.warnings.length > 0 && (
                  <div
                    role="status"
                    className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs text-state-warning space-y-1"
                  >
                    <div className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />
                      <span>Coverage &amp; Data Warnings (Fail-Closed)</span>
                    </div>
                    <ul className="list-disc pl-5 space-y-0.5 text-fg-primary">
                      {result.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {result.roadFrontage.sanralJurisdiction && result.roadFrontage.sanralNotice && (
                  <div
                    role="alert"
                    className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3.5 text-xs text-fg-primary space-y-1"
                  >
                    <div className="font-bold text-state-warning flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden />
                      <span>SANRAL National Road Statutory Notice</span>
                    </div>
                    <p>{result.roadFrontage.sanralNotice}</p>
                  </div>
                )}
              </div>

              {/* 4-Card Analytical Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* 1. Prohibition Gates */}
                <section
                  aria-label="Statutory prohibition gates"
                  className="rounded-xl border border-border-default bg-elevated p-5 space-y-3"
                >
                  <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden />
                    Statutory Prohibition Gates
                  </h3>
                  <ul className="space-y-2.5 text-xs">
                    {result.prohibitionGates.map((gate) => (
                      <li
                        key={`${gate.gateId}-${gate.title}`}
                        className="rounded-lg border border-border-default bg-muted/25 p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-fg-primary">{gate.title}</span>
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded font-mono font-semibold border',
                              gate.status === 'TRIGGERED' && gate.severity === 'HARD_PROHIBITION'
                                ? 'bg-state-error-bg text-state-error border-state-error-border'
                                : gate.status === 'UNKNOWN_COVERAGE' || gate.severity === 'REVIEW_REQUIRED'
                                  ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                                  : 'bg-state-success-bg text-state-success border-state-success-border',
                            )}
                          >
                            {gate.status}
                          </span>
                        </div>
                        <p className="text-fg-secondary">{gate.detail}</p>
                        <p className="text-fg-secondary font-mono">
                          Basis: {gate.statutoryBasis}
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>

                {/* 2. Road Frontage, Intersection & Sign Spacing */}
                <section
                  aria-label="Road frontage and spacing buffers"
                  className="rounded-xl border border-border-default bg-elevated p-5 space-y-4"
                >
                  <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                    <Route className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden />
                    Road Frontage &amp; Spacing Buffers
                  </h3>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-border-default bg-muted/25 p-3">
                      <div className="text-fg-secondary">Primary Road / Route</div>
                      <div className="font-bold text-fg-primary mt-0.5">
                        {result.roadFrontage.status === 'UNKNOWN_COVERAGE'
                          ? 'UNKNOWN_COVERAGE'
                          : result.roadFrontage.routeNumber ||
                            result.roadFrontage.primaryRoadName ||
                            'No nearby centerline'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border-default bg-muted/25 p-3">
                      <div className="text-fg-secondary">Road Authority / Speed</div>
                      <div className="font-bold text-fg-primary mt-0.5">
                        {result.roadFrontage.status === 'UNKNOWN_COVERAGE'
                          ? 'Unverified'
                          : `${result.roadFrontage.maintenanceAuthority ?? 'Municipal'} · ${result.roadFrontage.speedLimitKmh ? `${result.roadFrontage.speedLimitKmh} km/h` : 'Speed N/A'}`}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border-default bg-muted/25 p-3">
                      <div className="text-fg-secondary">Intersection Clearance</div>
                      <div className="font-mono font-bold text-fg-primary mt-0.5">
                        {result.spacing.nearestIntersectionDistanceMeters !== null
                          ? `${result.spacing.nearestIntersectionDistanceMeters}m (min ${result.spacing.intersectionRequiredClearanceMeters}m)`
                          : `Min ${result.spacing.intersectionRequiredClearanceMeters}m`}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border-default bg-muted/25 p-3">
                      <div className="text-fg-secondary">Sign-to-Sign Buffer</div>
                      <div className="font-mono font-bold text-fg-primary mt-0.5">
                        {result.spacing.nearestExistingSignDistanceMeters !== null
                          ? `${result.spacing.nearestExistingSignDistanceMeters}m (min ${result.spacing.signSpacingRequiredMeters}m)`
                          : `Min ${result.spacing.signSpacingRequiredMeters}m`}
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-fg-secondary">{result.spacing.summary}</p>
                </section>

                {/* 3. Residential DOOH LED Light-Trespass */}
                <section
                  aria-label="Residential LED light-trespass evaluation"
                  className="rounded-xl border border-border-default bg-elevated p-5 space-y-3"
                >
                  <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                    <Sun className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden />
                    Residential DOOH LED Light-Trespass Setback
                  </h3>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-fg-secondary flex items-center gap-1.5">
                      <Compass className="w-3.5 h-3.5" aria-hidden />
                      Nearest Residential Parcel:{' '}
                      <strong className="text-fg-primary font-mono">
                        {result.ledLightTrespass.nearestResidentialDistanceMeters !== null
                          ? `${result.ledLightTrespass.nearestResidentialDistanceMeters}m (${result.ledLightTrespass.nearestResidentialZoneCode})`
                          : result.ledLightTrespass.status === 'UNKNOWN_COVERAGE'
                            ? 'UNKNOWN_COVERAGE'
                            : 'None within 100m'}
                      </strong>
                    </span>
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded font-mono font-semibold border',
                        result.ledLightTrespass.status === 'VIOLATION'
                          ? 'bg-state-error-bg text-state-error border-state-error-border'
                          : result.ledLightTrespass.status === 'CLEAR'
                            ? 'bg-state-success-bg text-state-success border-state-success-border'
                            : 'bg-state-warning-bg text-state-warning border-state-warning-border',
                      )}
                    >
                      {result.ledLightTrespass.status}
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary">{result.ledLightTrespass.summary}</p>
                </section>

                {/* 4. Height Envelope Sizing & Indicative Lease Yield */}
                <section
                  aria-label="Sign sizing and lease yield"
                  className="rounded-xl border border-border-default bg-elevated p-5 space-y-3"
                >
                  <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden />
                    Height Envelope Sizing &amp; Lease Yield
                  </h3>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-border-default bg-muted/25 p-3">
                      <div className="text-fg-secondary">Permissible Height Envelope</div>
                      <div className="font-mono font-bold text-fg-primary mt-0.5">
                        {result.sizingAndYield.envelopeStatus === 'RESOLVED'
                          ? `Wall ${result.sizingAndYield.wallPlateHeightMeters}m · Roof ${result.sizingAndYield.roofHeightMeters}m`
                          : 'DATA_NOT_RELEASED'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border-default bg-muted/25 p-3">
                      <div className="text-fg-secondary">Max Rooftop / Facade Area</div>
                      <div className="font-mono font-bold text-fg-primary mt-0.5">
                        {result.sizingAndYield.maxRooftopSignAreaM2 !== null
                          ? `${result.sizingAndYield.maxRooftopSignAreaM2} m² / ${result.sizingAndYield.maxFacadeSignAreaM2} m²`
                          : 'DATA_NOT_RELEASED'}
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-fg-secondary">{result.sizingAndYield.heightEnvelopeBasis}</p>

                  {result.sizingAndYield.estimatedMonthlyLeaseYieldZar !== null &&
                  result.sizingAndYield.estimatedAnnualLeaseYieldZar !== null ? (
                    <div className="rounded-lg border border-state-success-border bg-state-success-bg p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-state-success flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" aria-hidden />
                        Indicative Operator Lease Yield
                      </span>
                      <span className="font-mono font-bold text-fg-primary">
                        {formatZar(result.sizingAndYield.estimatedMonthlyLeaseYieldZar, {
                          spaceAfterSymbol: true,
                        })}
                        /mo ·{' '}
                        {formatZar(result.sizingAndYield.estimatedAnnualLeaseYieldZar, {
                          spaceAfterSymbol: true,
                        })}
                        /yr
                      </span>
                    </div>
                  ) : (
                    <div
                      role="status"
                      className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs text-fg-primary flex items-start gap-2"
                    >
                      <Info className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden />
                      <span>
                        {result.sizingAndYield.missingRateCardWarning ??
                          'Enter explicit operator rate-card inputs above to compute indicative lease yield.'}
                      </span>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Statutory Safe-Harbor Disclaimer */}
      <footer
        aria-label="Statutory safe-harbor disclaimer"
        className="rounded-xl border border-border-default bg-muted/30 p-4 text-xs text-fg-secondary flex items-start gap-2.5"
      >
        <Scale className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden />
        <p>{OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER}</p>
      </footer>
    </div>
  );
};
