/**
 * ============================================================
 * FILE: src/components/planning/AdaptiveReuseWorkbench.tsx
 * PURPOSE:
 *   Interactive single-parcel office-to-residential adaptive reuse
 *   feasibility workbench for City of Cape Town commercial and mixed-use
 *   properties. Combines DMS 2015 conversion rights, floor-plate daylighting
 *   checks, PT1/PT2 parking bay deltas, net Development Charges with
 *   surrendered office GLA credit, and SARS Section 13quat UDZ refurbishment
 *   vs. new-erection NPV tax shields in one unified underwriting view.
 *
 * RESPONSIBILITIES:
 *   - Capture analyst conversion assumptions (existing office GLA, proposed
 *     flats, retained commercial GLA, core-to-perimeter floor-plate depth,
 *     parking zone, conversion capex, UDZ purchase mode, DC credit toggle)
 *   - Execute deterministic feasibility evaluation via
 *     AdaptiveReuseFeasibilityService.evaluateAdaptiveReuse()
 *   - Fail closed with explicit unverified notices on unknown zoning or
 *     missing/invalid EPSG:4326 [lng, lat] coordinates
 *   - Label user-entered floor-plate dimensions as unverified assumptions
 *   - Display itemized net DC breakdown via DevelopmentChargesBreakdownPanel
 *   - Render side-by-side UDZ refurbishment vs. new-erection NPV comparison
 *   - Surface mandatory non-authoritative disclaimers for DMS 2015, CoCT
 *     MPBL Item 139 Development Charges, and SARS Section 13quat tax estimates
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded via React.lazy + Suspense inside:
 *     - ParcelPlanningTab.tsx ('adaptive_reuse' sub-tab in RightDetailDrawer)
 *     - PlanningPage.tsx ('adaptive_reuse' studio tab in /app/planning)
 *
 * KEY ELEMENTS:
 *   - AdaptiveReuseWorkbench (named & default export)
 *   - AdaptiveReuseWorkbenchProps
 *
 * DEPENDENCIES:
 *   - @/services/planning/AdaptiveReuseFeasibilityService
 *   - @/components/planning/BulkServicesDcEstimator (DevelopmentChargesBreakdownPanel)
 *   - @/services/permitwise/OpportunityScoringService (ParkingZone)
 *   - @/types/spatial (ErfRecord), @/types/domain (ParcelRecord), @/types/tax (UdzPurchaseMode)
 *   - @/components/ui/Badge, @/components/ui/Button, @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input:
 *     feature (selected parcel), optional fallbackCoord, optional suburbLabel
 *   Output:
 *     Real-time deterministic AdaptiveReuseFeasibilityReport rendered as UI cards
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for CapeWise Adaptive Reuse Workbench.
 *
 * AI AGENT NOTES:
 *   - Uses semantic design tokens from src/index.css only (no hardcoded hex
 *     colors or legacy surface-* classes; WCAG 2.2 AA contrast & 44px targets).
 *   - Never invents a default zoning class or UDZ status when inputs are missing.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Car,
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  FileDown,
  Info,
  Layers,
  Percent,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { formatZar } from '@/utils/formatters';
import {
  AdaptiveReuseFeasibilityService,
  type AdaptiveReuseVerdict,
  type FloorPlateDaylightingTier,
} from '@/services/planning/AdaptiveReuseFeasibilityService';
import { DevelopmentChargesBreakdownPanel } from './BulkServicesDcEstimator';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { PLAN_CATALOG, listCreditPacks } from '@/services/billing/planCatalog';
import { buildAdaptiveReusePath } from '@/utils/adaptiveReuseScreenerUrl';
import type { ParkingZone } from '@/services/permitwise/OpportunityScoringService';
import type { ErfRecord } from '@/types/spatial';
import type { ParcelRecord } from '@/types/domain';
import type { UdzPurchaseMode } from '@/types/tax';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

export interface AdaptiveReuseAssumptionsSnapshot {
  baselineOfficeGlaM2: number;
  proposedCommercialGlaM2: number;
  proposedResidentialUnits: number;
  floorPlateDepthMeters: number | null;
  parkingZone: ParkingZone;
  enableConversionCredit: boolean;
  refurbishmentCapexZar: number;
  udzPurchaseMode: UdzPurchaseMode;
}

export interface AdaptiveReuseWorkbenchProps {
  feature?: ErfRecord | ParcelRecord | null;
  fallbackCoord?: [number, number] | null;
  suburbLabel?: string;
  /** Optional explicit zoning code when no feature object is provided. Never fabricated. */
  zoningOverride?: string | null;
  /** Optional explicit erf number for checkout and shareable URLs. */
  erfNumber?: string | null;
  /** Optional canonical 21/26-char SG26 code for checkout and shareable URLs. */
  sg26?: string | null;
  /** Source route identifier recorded in non-PII checkout metadata. */
  sourceRoute?: string;
  /** Optional initial underwriting assumptions (e.g. hydrated from URL params). */
  initialAssumptions?: Partial<AdaptiveReuseAssumptionsSnapshot>;
  /** Callback fired when underwriting assumptions change (e.g. for URL sync). */
  onAssumptionsChange?: (snapshot: AdaptiveReuseAssumptionsSnapshot) => void;
  onNavigateMapZone?: () => void;
  onExportDossier?: () => void;
  onNavigateToDossier?: () => void;
}

function extractParcelZoning(feature?: ErfRecord | ParcelRecord | null): string | null {
  if (!feature) return null;
  const featAny = feature as unknown as Record<string, unknown>;
  const props = (featAny.properties as Record<string, unknown> | undefined) ?? undefined;
  const raw =
    (typeof featAny.zoning === 'string' && featAny.zoning) ||
    (typeof props?.zoning === 'string' && props.zoning) ||
    (typeof props?.ZONING === 'string' && props.ZONING) ||
    (typeof props?.zoning_code === 'string' && props.zoning_code) ||
    null;
  return raw ? raw.trim() : null;
}

function extractParcelCoord(
  feature?: ErfRecord | ParcelRecord | null,
  fallbackCoord?: [number, number] | null,
): [number, number] | null {
  if (feature) {
    const featAny = feature as unknown as Record<string, unknown>;
    const center = featAny.center as { lng?: unknown; lat?: unknown } | undefined;
    if (
      center &&
      typeof center.lng === 'number' &&
      typeof center.lat === 'number'
    ) {
      return [center.lng, center.lat];
    }
    if (
      typeof featAny.centroidLng === 'number' &&
      typeof featAny.centroidLat === 'number'
    ) {
      return [featAny.centroidLng, featAny.centroidLat];
    }
    if (
      Array.isArray(featAny.lngLat) &&
      featAny.lngLat.length === 2 &&
      typeof featAny.lngLat[0] === 'number' &&
      typeof featAny.lngLat[1] === 'number'
    ) {
      return [featAny.lngLat[0], featAny.lngLat[1]];
    }
  }
  if (
    fallbackCoord &&
    Array.isArray(fallbackCoord) &&
    fallbackCoord.length === 2
  ) {
    return fallbackCoord;
  }
  return null;
}

function extractSiteAreaSqm(feature?: ErfRecord | ParcelRecord | null): number | null {
  if (!feature) return null;
  const featAny = feature as unknown as Record<string, unknown>;
  const props = (featAny.properties as Record<string, unknown> | undefined) ?? undefined;
  const candidate =
    featAny.areaSqm ??
    props?.['SHAPE.STArea()'] ??
    props?.extentM2 ??
    props?.areaSqm ??
    null;
  const num = Number(candidate);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

function getVerdictClasses(verdict: AdaptiveReuseVerdict): string {
  switch (verdict) {
    case 'VIABLE':
      return 'border-state-success-border bg-state-success-bg text-state-success';
    case 'CONDITIONAL':
      return 'border-state-warning-border bg-state-warning-bg text-state-warning';
    case 'CONSTRAINED':
      return 'border-state-error-border bg-state-error-bg text-state-error';
    case 'UNVERIFIED':
    default:
      return 'border-state-info-border bg-state-info-bg text-state-info';
  }
}

function getFloorPlateTierClasses(tier: FloorPlateDaylightingTier): string {
  switch (tier) {
    case 'optimal':
      return 'border-state-success-border bg-state-success-bg text-state-success';
    case 'lightwell_intervention':
      return 'border-state-warning-border bg-state-warning-bg text-state-warning';
    case 'deep_plate_risk':
      return 'border-state-error-border bg-state-error-bg text-state-error';
    case 'unverified':
    default:
      return 'border-state-info-border bg-state-info-bg text-state-info';
  }
}

const COMPACT_ZAR_OPTIONS = { spaceAfterSymbol: false } as const;

export const AdaptiveReuseWorkbench: React.FC<AdaptiveReuseWorkbenchProps> = ({
  feature,
  fallbackCoord,
  suburbLabel,
  zoningOverride,
  erfNumber: erfNumberProp,
  sg26: sg26Prop,
  sourceRoute = '/adaptive-reuse',
  initialAssumptions,
  onAssumptionsChange,
  onNavigateMapZone,
  onExportDossier,
  onNavigateToDossier,
}) => {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;

  const parcelZoning = useMemo(() => {
    const fromFeature = extractParcelZoning(feature);
    if (fromFeature) return fromFeature;
    const trimmedOverride = typeof zoningOverride === 'string' ? zoningOverride.trim() : '';
    return trimmedOverride || null;
  }, [feature, zoningOverride]);
  const parcelCoord = useMemo(
    () => extractParcelCoord(feature, fallbackCoord),
    [feature, fallbackCoord],
  );
  const siteAreaSqm = useMemo(() => extractSiteAreaSqm(feature), [feature]);

  const resolvedSuburb =
    suburbLabel?.trim() ||
    (feature && 'suburb' in feature && typeof feature.suburb === 'string' && feature.suburb.trim()) ||
    (feature && 'allotmentArea' in feature && typeof feature.allotmentArea === 'string' && feature.allotmentArea.trim()) ||
    'City of Cape Town';

  const resolvedErfNumber =
    (typeof erfNumberProp === 'string' && erfNumberProp.trim()) ||
    (feature && 'erfNumber' in feature && feature.erfNumber ? String(feature.erfNumber).trim() : '');

  const resolvedSg26 =
    (typeof sg26Prop === 'string' && sg26Prop.trim().toUpperCase()) ||
    (feature && typeof feature.id === 'string' && feature.id.trim().length >= 21
      ? feature.id.trim().toUpperCase()
      : '');

  const erfLabel =
    resolvedErfNumber
      ? `ERF ${resolvedErfNumber}`
      : feature?.id
        ? `Parcel ${feature.id}`
        : 'Selected Parcel';

  // Interactive underwriting inputs (instant feedback, no debounce)
  const [baselineOfficeGlaM2, setBaselineOfficeGlaM2] = useState<number>(
    initialAssumptions?.baselineOfficeGlaM2 ?? 5000,
  );
  const [proposedCommercialGlaM2, setProposedCommercialGlaM2] = useState<number>(
    initialAssumptions?.proposedCommercialGlaM2 ?? 0,
  );
  const [proposedResidentialUnits, setProposedResidentialUnits] = useState<number>(
    initialAssumptions?.proposedResidentialUnits ?? 60,
  );
  const [floorPlateDepthInput, setFloorPlateDepthInput] = useState<string>(
    initialAssumptions?.floorPlateDepthMeters !== undefined
      ? initialAssumptions.floorPlateDepthMeters === null
        ? ''
        : String(initialAssumptions.floorPlateDepthMeters)
      : '13.5',
  );
  const [parkingZone, setParkingZone] = useState<ParkingZone>(
    initialAssumptions?.parkingZone ?? 'PT1',
  );
  const [enableConversionCredit, setEnableConversionCredit] = useState<boolean>(
    initialAssumptions?.enableConversionCredit ?? true,
  );
  const [refurbishmentCapexZar, setRefurbishmentCapexZar] = useState<number>(
    initialAssumptions?.refurbishmentCapexZar ?? 60_000_000,
  );
  const [udzPurchaseMode, setUdzPurchaseMode] = useState<UdzPurchaseMode>(
    initialAssumptions?.udzPurchaseMode ?? 'direct_cost',
  );

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [linkCopied, setLinkCopied] = useState<boolean>(false);

  const parsedFloorPlateDepth = useMemo(() => {
    const trimmed = floorPlateDepthInput.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) && num > 0 ? num : null;
  }, [floorPlateDepthInput]);

  useEffect(() => {
    onAssumptionsChange?.({
      baselineOfficeGlaM2,
      proposedCommercialGlaM2,
      proposedResidentialUnits,
      floorPlateDepthMeters: parsedFloorPlateDepth,
      parkingZone,
      enableConversionCredit,
      refurbishmentCapexZar,
      udzPurchaseMode,
    });
  }, [
    onAssumptionsChange,
    baselineOfficeGlaM2,
    proposedCommercialGlaM2,
    proposedResidentialUnits,
    parsedFloorPlateDepth,
    parkingZone,
    enableConversionCredit,
    refurbishmentCapexZar,
    udzPurchaseMode,
  ]);

  const report = useMemo(
    () =>
      AdaptiveReuseFeasibilityService.evaluateAdaptiveReuse({
        zoning: parcelZoning,
        coord: parcelCoord,
        siteAreaSqm,
        baselineOfficeGlaM2,
        proposedCommercialGlaM2,
        proposedResidentialUnits,
        floorPlateDepthMeters: parsedFloorPlateDepth,
        floorPlateDepthSource: parsedFloorPlateDepth !== null ? 'user_entered' : 'missing',
        parkingZone,
        enableConversionCredit,
        refurbishmentCapexZar,
        udzPurchaseMode,
      }),
    [
      parcelZoning,
      parcelCoord,
      siteAreaSqm,
      baselineOfficeGlaM2,
      proposedCommercialGlaM2,
      proposedResidentialUnits,
      parsedFloorPlateDepth,
      parkingZone,
      enableConversionCredit,
      refurbishmentCapexZar,
      udzPurchaseMode,
    ],
  );

  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const teamPlan = PLAN_CATALOG.team;
  const creditPacks = useMemo(() => listCreditPacks(), []);
  const popiaNotice = getPopiaWarrantyNotice();

  const shareablePath = useMemo(
    () =>
      buildAdaptiveReusePath({
        zone: report.zoning.normalizedZone ?? parcelZoning,
        gla: baselineOfficeGlaM2,
        retGla: proposedCommercialGlaM2,
        units: proposedResidentialUnits,
        depth: parsedFloorPlateDepth,
        parking: parkingZone,
        dcCredit: enableConversionCredit,
        capex: refurbishmentCapexZar,
        udzMode: udzPurchaseMode,
        erf: resolvedErfNumber || null,
        suburb: resolvedSuburb !== 'City of Cape Town' ? resolvedSuburb : null,
        sg26: resolvedSg26 || null,
      }),
    [
      report.zoning.normalizedZone,
      parcelZoning,
      baselineOfficeGlaM2,
      proposedCommercialGlaM2,
      proposedResidentialUnits,
      parsedFloorPlateDepth,
      parkingZone,
      enableConversionCredit,
      refurbishmentCapexZar,
      udzPurchaseMode,
      resolvedErfNumber,
      resolvedSuburb,
      resolvedSg26,
    ],
  );

  const checkoutMetadata = useMemo<Record<string, unknown>>(
    () => ({
      sourceRoute,
      workflow: 'adaptive_reuse',
      zoning: report.zoning.normalizedZone,
      verdict: report.verdict,
      baselineOfficeGlaM2,
      proposedCommercialGlaM2,
      proposedResidentialUnits,
      floorPlateDepthMeters: parsedFloorPlateDepth,
      parkingZone,
      enableConversionCredit,
      refurbishmentCapexZar,
      udzPurchaseMode,
      dcConversionCreditZar: report.developmentCharges.conversionCreditTotalZar,
      netDcPayableInclVatZar: report.developmentCharges.netPayableInclVatZar,
      udzEligible: report.udz.eligibility?.isEligible ?? null,
      udzRefurbNpvZar: report.udz.comparison?.refurbishment.npvTaxSavingsZar ?? null,
    }),
    [
      sourceRoute,
      report.zoning.normalizedZone,
      report.verdict,
      report.developmentCharges.conversionCreditTotalZar,
      report.developmentCharges.netPayableInclVatZar,
      report.udz.eligibility,
      report.udz.comparison,
      baselineOfficeGlaM2,
      proposedCommercialGlaM2,
      proposedResidentialUnits,
      parsedFloorPlateDepth,
      parkingZone,
      enableConversionCredit,
      refurbishmentCapexZar,
      udzPurchaseMode,
    ],
  );

  const handleCopyShareLink = useCallback(async () => {
    const fullUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${shareablePath}`
        : shareablePath;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
      }
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2500);
    } catch {
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2500);
    }
  }, [shareablePath]);

  return (
    <div className="space-y-5">
      {/* Header & Unified Verdict Card */}
      <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-bold text-fg-primary">
                Adaptive Reuse Feasibility Workbench
              </h2>
            </div>
            <p className="text-xs text-fg-secondary mt-1">
              Single-parcel office-to-residential conversion screening for {erfLabel} ({resolvedSuburb}).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary" className="font-mono text-xs">
              {report.zoning.normalizedZone ?? 'Zoning Unverified'}
            </Badge>
            {siteAreaSqm !== null && (
              <Badge variant="secondary" className="font-mono text-xs">
                {siteAreaSqm.toLocaleString('en-ZA')} m²
              </Badge>
            )}
            <span
              role="status"
              className={cn(
                'inline-flex items-center px-2.5 py-1 rounded-md border text-xs font-semibold',
                getVerdictClasses(report.verdict),
              )}
            >
              {report.verdictLabel}
            </span>
          </div>
        </div>

        <p className="text-xs text-fg-primary leading-relaxed">{report.verdictSummary}</p>

        {report.keyFlags.length > 0 && (
          <ul className="space-y-1 text-xs text-fg-secondary list-disc pl-5">
            {report.keyFlags.map((flag, idx) => (
              <li key={idx}>{flag}</li>
            ))}
          </ul>
        )}
      </div>

      {/* Eddy-Style Conversion Savings Hero Strip */}
      <section
        aria-label="Adaptive reuse conversion savings summary"
        className="rounded-xl border border-primary-500/30 bg-elevated p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
            Estimated Conversion Savings &amp; Tax Shield
          </h3>
          <span className="text-[11px] text-fg-secondary">
            Indicative live calculation · updates synchronously
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Card 1: Surrendered-Office DC Credit Savings */}
          <div className="p-3.5 rounded-xl border border-state-success-border bg-state-success-bg/60 space-y-1 min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-state-success block">
              Surrendered-Office DC Credit
            </span>
            <div className="text-lg font-extrabold font-mono text-fg-primary break-words">
              {formatZar(report.developmentCharges.conversionCreditTotalZar, COMPACT_ZAR_OPTIONS)}
            </div>
            <span className="text-xs text-fg-secondary block">
              {report.developmentCharges.conversionCreditEnabled
                ? `${report.developmentCharges.surrenderedCommercialFloorAreaM2.toLocaleString('en-ZA')} m² office GLA offset (MPBL Item 139)`
                : 'Cross-use DC credit toggled off'}
            </span>
          </div>

          {/* Card 2: Net Development Charges Payable */}
          <div className="p-3.5 rounded-xl border border-border-default bg-canvas space-y-1 min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-secondary block">
              Net Development Charges (Incl. VAT)
            </span>
            <div className="text-lg font-extrabold font-mono text-fg-primary break-words">
              {formatZar(report.developmentCharges.netPayableInclVatZar, COMPACT_ZAR_OPTIONS)}
            </div>
            <span className="text-xs text-fg-secondary block">
              Excl. VAT: {formatZar(report.developmentCharges.netPayableZar, COMPACT_ZAR_OPTIONS)} · {report.developmentCharges.financialYear}
            </span>
          </div>

          {/* Card 3: SARS Section 13quat UDZ Refurbishment vs New-Erection NPV */}
          <div className="p-3.5 rounded-xl border border-border-default bg-canvas space-y-1 min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-secondary block">
              UDZ 5-Yr Refurbishment NPV Shield
            </span>
            <div className="text-lg font-extrabold font-mono text-primary-600 dark:text-primary-400 break-words">
              {report.udz.coordinateStatus === 'UNVERIFIED'
                ? 'Unverified'
                : report.udz.eligibility?.isEligible && report.udz.comparison
                  ? formatZar(
                      report.udz.comparison.refurbishment.npvTaxSavingsZar,
                      COMPACT_ZAR_OPTIONS,
                    )
                  : 'Outside UDZ'}
            </div>
            <span className="text-xs text-fg-secondary block">
              {report.udz.coordinateStatus === 'UNVERIFIED'
                ? 'Verified WGS84 coordinates required for SARS Section 13quat'
                : report.udz.eligibility?.isEligible && report.udz.comparison
                  ? `vs. ${formatZar(report.udz.comparison.newErection.npvTaxSavingsZar, COMPACT_ZAR_OPTIONS)} new erection (11 yrs)`
                  : report.udz.eligibility
                    ? `${report.udz.eligibility.distanceMeters.toLocaleString('en-ZA')} m from ${report.udz.eligibility.nearestZoneName}`
                    : 'Not eligible'}
            </span>
          </div>
        </div>
      </section>

      {/* Fail-Closed Notice for Missing / Unverified Zoning or Coordinates */}
      {(!report.zoning.isVerifiedZoning || report.udz.coordinateStatus === 'UNVERIFIED') && (
        <div
          role="alert"
          className="p-3.5 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs space-y-1.5"
        >
          <div className="font-semibold flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Unverified Parcel Data — Fail-Closed Screening Active</span>
          </div>
          {!report.zoning.isVerifiedZoning && (
            <p className="leading-relaxed">{report.zoning.explanation}</p>
          )}
          {report.udz.coordinateStatus === 'UNVERIFIED' && report.udz.unverifiedReason && (
            <p className="leading-relaxed">{report.udz.unverifiedReason}</p>
          )}
        </div>
      )}

      {/* Conversion Underwriting Inputs */}
      <section
        aria-label="Adaptive reuse conversion inputs"
        className="p-4 rounded-xl border border-border-default bg-muted/40 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-fg-secondary">
            Conversion Underwriting Parameters
          </h3>
          <span className="text-[11px] text-fg-secondary">
            Analyst assumptions — adjust inputs for instant recalculation
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label
              htmlFor="ar-baseline-office-gla"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              Existing Office GLA (m²)
            </label>
            <input
              id="ar-baseline-office-gla"
              type="number"
              min={0}
              max={500000}
              step={100}
              value={baselineOfficeGlaM2}
              onChange={(e) => setBaselineOfficeGlaM2(Math.max(0, Number(e.target.value) || 0))}
              className="w-full min-h-[44px] px-3 py-1.5 rounded-lg border border-border-control bg-elevated text-fg-primary font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          <div>
            <label
              htmlFor="ar-proposed-units"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              Proposed Residential Flats (Units)
            </label>
            <input
              id="ar-proposed-units"
              type="number"
              min={0}
              max={5000}
              step={1}
              value={proposedResidentialUnits}
              onChange={(e) =>
                setProposedResidentialUnits(Math.max(0, Math.round(Number(e.target.value) || 0)))
              }
              className="w-full min-h-[44px] px-3 py-1.5 rounded-lg border border-border-control bg-elevated text-fg-primary font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          <div>
            <label
              htmlFor="ar-retained-commercial-gla"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              Retained Commercial GLA (m²)
            </label>
            <input
              id="ar-retained-commercial-gla"
              type="number"
              min={0}
              max={500000}
              step={100}
              value={proposedCommercialGlaM2}
              onChange={(e) => setProposedCommercialGlaM2(Math.max(0, Number(e.target.value) || 0))}
              className="w-full min-h-[44px] px-3 py-1.5 rounded-lg border border-border-control bg-elevated text-fg-primary font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          <div>
            <label
              htmlFor="ar-floor-plate-depth"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              Floor-Plate Depth (m) — Unverified Assumption
            </label>
            <input
              id="ar-floor-plate-depth"
              type="number"
              min={0}
              max={60}
              step={0.5}
              value={floorPlateDepthInput}
              onChange={(e) => setFloorPlateDepthInput(e.target.value)}
              placeholder="e.g. 13.5"
              className="w-full min-h-[44px] px-3 py-1.5 rounded-lg border border-border-control bg-elevated text-fg-primary font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          <div>
            <label
              htmlFor="ar-parking-zone"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              DMS Table 13 Parking Zone
            </label>
            <select
              id="ar-parking-zone"
              value={parkingZone}
              onChange={(e) => setParkingZone(e.target.value as ParkingZone)}
              className="w-full min-h-[44px] px-3 py-1.5 rounded-lg border border-border-control bg-elevated text-fg-primary text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <option value="PT1">PT1 — Public Transport Area 1</option>
              <option value="PT2">PT2 — Public Transport Area 2 (Exempt)</option>
              <option value="STANDARD">STANDARD — Standard Off-Street Ratios</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="ar-refurb-capex"
              className="block text-xs font-semibold text-fg-primary mb-1"
            >
              Qualifying Conversion Capex (ZAR)
            </label>
            <input
              id="ar-refurb-capex"
              type="number"
              min={0}
              step={1000000}
              value={refurbishmentCapexZar}
              onChange={(e) => setRefurbishmentCapexZar(Math.max(0, Number(e.target.value) || 0))}
              className="w-full min-h-[44px] px-3 py-1.5 rounded-lg border border-border-control bg-elevated text-fg-primary font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1">
          <label
            htmlFor="ar-dc-conversion-credit"
            className="inline-flex items-center gap-2 min-h-[44px] text-xs font-medium text-fg-primary cursor-pointer"
          >
            <input
              id="ar-dc-conversion-credit"
              type="checkbox"
              checked={enableConversionCredit}
              onChange={(e) => setEnableConversionCredit(e.target.checked)}
              className="w-4 h-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
            <span>Apply Cross-Use DC Conversion Credit (Surrendered Office GLA)</span>
          </label>

          <div className="flex items-center gap-2">
            <label htmlFor="ar-udz-purchase-mode" className="text-xs font-medium text-fg-secondary">
              UDZ Capex Basis:
            </label>
            <select
              id="ar-udz-purchase-mode"
              value={udzPurchaseMode}
              onChange={(e) => setUdzPurchaseMode(e.target.value as UdzPurchaseMode)}
              className="min-h-[44px] px-2.5 py-1 rounded-lg border border-border-control bg-elevated text-fg-primary text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <option value="direct_cost">Direct Construction Cost (100%)</option>
              <option value="developer_purchase">Developer Purchase (30% Refurb / 55% New)</option>
            </select>
          </div>
        </div>
      </section>

      {/* Pillar 1 & 2: DMS Zoning Rights + Floor-Plate Daylighting */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* DMS 2015 Conversion Rights */}
        <section
          aria-label="DMS 2015 conversion rights"
          className="p-4 rounded-xl border border-border-default bg-elevated space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-fg-primary flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-primary-600" aria-hidden="true" />
              <span>DMS 2015 Conversion Rights</span>
            </h3>
            <Badge variant="secondary" className="text-[11px] font-mono">
              {report.zoning.regulatoryStatus.replace(/_/g, ' ')}
            </Badge>
          </div>

          <div className="text-xs text-fg-secondary space-y-1">
            <div>
              <span className="font-semibold text-fg-primary">Zone: </span>
              {report.zoning.normalizedZone
                ? `${report.zoning.normalizedZone} — ${report.zoning.zoneName}`
                : 'Unverified / Unknown'}
            </div>
            <div>
              <span className="font-semibold text-fg-primary">Policy Reference: </span>
              <span className="font-mono">{report.zoning.policyReference}</span>
            </div>
            {report.zoning.applicationType && (
              <div>
                <span className="font-semibold text-fg-primary">Required Application: </span>
                <span>{report.zoning.applicationType}</span>
              </div>
            )}
          </div>

          <p className="text-xs text-fg-secondary leading-relaxed">{report.zoning.explanation}</p>
        </section>

        {/* Floor-Plate Depth & Daylighting */}
        <section
          aria-label="Floor-plate daylighting feasibility"
          className="p-4 rounded-xl border border-border-default bg-elevated space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-fg-primary flex items-center gap-1.5">
              <Sun className="w-4 h-4 text-primary-600" aria-hidden="true" />
              <span>Floor-Plate Daylighting</span>
            </h3>
            <span
              className={cn(
                'inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold',
                getFloorPlateTierClasses(report.floorPlate.tier),
              )}
            >
              {report.floorPlate.label}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono font-bold text-fg-primary">
              {report.floorPlate.depthMeters !== null
                ? `${report.floorPlate.depthMeters} m core-to-perimeter`
                : 'Not entered'}
            </span>
            <Badge variant="outline" className="text-[10px]">
              {report.floorPlate.provenanceLabel}
            </Badge>
          </div>

          <p className="text-xs text-fg-secondary leading-relaxed">{report.floorPlate.summary}</p>
        </section>
      </div>

      {/* Pillar 3: Parking Bay Delta (STANDARD / PT1 / PT2) */}
      <section
        aria-label="Off-street parking bay delta"
        className="rounded-xl border border-border-default bg-elevated overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-border-default flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wide text-fg-primary flex items-center gap-1.5">
              <Car className="w-4 h-4 text-primary-600" aria-hidden="true" />
              <span>Off-Street Parking Bay Delta (DMS Table 13)</span>
            </h3>
            <p className="text-xs text-fg-secondary mt-0.5">{report.parking.summary}</p>
          </div>
          <Badge variant="secondary" className="text-[11px] font-mono">
            Active: {report.parking.selectedZone}
          </Badge>
        </div>

        <div className="overflow-x-auto">
          <table
            aria-label="Off-street parking bay comparison across STANDARD, PT1, and PT2 zones"
            className="w-full text-left border-collapse text-xs"
          >
            <thead>
              <tr className="border-b border-border-default bg-muted text-fg-secondary">
                <th scope="col" className="px-4 py-2 font-semibold">
                  Parking Zone
                </th>
                <th scope="col" className="px-4 py-2 font-semibold text-right">
                  Surrendered Office Bays
                </th>
                <th scope="col" className="px-4 py-2 font-semibold text-right">
                  Required Flat Bays
                </th>
                <th scope="col" className="px-4 py-2 font-semibold text-right">
                  Net Bay Delta
                </th>
                <th scope="col" className="px-4 py-2 font-semibold text-right">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {report.parking.zoneComparisons.map((row) => {
                const isSelected = row.parkingZone === report.parking.selectedZone;
                return (
                  <tr
                    key={row.parkingZone}
                    className={cn(isSelected && 'bg-primary-500/5 font-semibold')}
                  >
                    <td className="px-4 py-2 font-mono text-fg-primary">
                      {row.parkingZone}
                      {isSelected ? ' (Selected)' : ''}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-fg-primary">
                      {row.surrenderedOfficeBays}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-fg-primary">
                      {row.requiredFlatBays}
                    </td>
                    <td
                      className={cn(
                        'px-4 py-2 text-right font-mono',
                        row.netBayDelta > 0
                          ? 'text-state-success'
                          : row.netBayDelta < 0
                            ? 'text-state-error'
                            : 'text-fg-secondary',
                      )}
                    >
                      {row.netBayDelta > 0 ? `+${row.netBayDelta}` : row.netBayDelta}
                    </td>
                    <td className="px-4 py-2 text-right capitalize text-fg-secondary">
                      {row.status}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-2 border-t border-border-default bg-muted/40 text-[11px] text-fg-secondary flex flex-wrap items-center justify-between gap-2">
          <span>Reference Layer: {report.parking.parkingLayerSource.label}</span>
          <span className="font-mono">Layer #{report.parking.parkingLayerSource.layerId}</span>
        </div>
      </section>

      {/* Pillar 4: Net Development Charges with Surrendered Office GLA Credit */}
      <section aria-label="Net Development Charges with conversion credit" className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wide text-fg-primary">
          Net Development Charges (MPBL Item 139)
        </h3>
        <DevelopmentChargesBreakdownPanel
          estimate={report.developmentCharges}
          suburbLabel={resolvedSuburb}
        />
      </section>

      {/* Pillar 5: SARS Section 13quat UDZ Refurbishment vs New Erection */}
      <section
        aria-label="SARS Section 13quat UDZ refurbishment versus new erection comparison"
        className="p-4 rounded-xl border border-border-default bg-elevated space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wide text-fg-primary flex items-center gap-1.5">
              <Percent className="w-4 h-4 text-primary-600" aria-hidden="true" />
              <span>SARS Section 13quat UDZ Tax Shield Comparison</span>
            </h3>
            <p className="text-xs text-fg-secondary mt-0.5">
              Refurbishment (20% over 5 yrs · 30% developer deemed) vs. New Erection (20% + 8% over 11 yrs · 55% developer deemed).
            </p>
          </div>
          {onNavigateMapZone && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onNavigateMapZone}
              className="min-h-[44px] text-xs font-semibold"
            >
              Inspect UDZ Layer
            </Button>
          )}
        </div>

        {report.udz.coordinateStatus === 'UNVERIFIED' ? (
          <div
            role="status"
            className="p-3 rounded-lg border border-state-info-border bg-state-info-bg text-state-info text-xs flex items-start gap-2"
          >
            <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{report.udz.unverifiedReason}</span>
          </div>
        ) : report.udz.eligibility && !report.udz.eligibility.isEligible ? (
          <div
            role="status"
            className="p-3 rounded-lg border border-state-warning-border bg-state-warning-bg text-state-warning text-xs space-y-1"
          >
            <div className="font-semibold">
              Outside Promulgated CoCT UDZ Boundary ({report.udz.eligibility.distanceMeters.toLocaleString('en-ZA')} m from {report.udz.eligibility.nearestZoneName})
            </div>
            <p>{report.udz.eligibility.provenanceNote}</p>
          </div>
        ) : report.udz.eligibility && report.udz.comparison ? (
          <div className="space-y-3">
            <div className="p-3 rounded-lg border border-state-success-border bg-state-success-bg text-state-success text-xs flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <div className="font-semibold">
                  UDZ Eligible — {report.udz.eligibility.zoneName} ({report.udz.eligibility.boundaryQuality})
                </div>
                <p className="mt-0.5">{report.udz.comparison.summary}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-lg border border-border-default bg-muted/40 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-fg-primary">Refurbishment / Conversion</span>
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    5 yrs · {report.udz.comparison.refurbishment.deemedQualifyingPercent}% deemed
                  </Badge>
                </div>
                <div className="flex justify-between text-fg-secondary">
                  <span>Qualifying Capex:</span>
                  <span className="font-mono text-fg-primary">
                    {formatZar(report.udz.comparison.refurbishment.totalQualifyingCapexZar)}
                  </span>
                </div>
                <div className="flex justify-between text-fg-secondary">
                  <span>Total Tax Savings:</span>
                  <span className="font-mono text-fg-primary">
                    {formatZar(report.udz.comparison.refurbishment.totalTaxSavingsZar)}
                  </span>
                </div>
                <div className="flex justify-between font-semibold text-fg-primary pt-1 border-t border-border-default">
                  <span>NPV Tax Shield:</span>
                  <span className="font-mono text-primary-600">
                    {formatZar(report.udz.comparison.refurbishment.npvTaxSavingsZar)}
                  </span>
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-border-default bg-muted/40 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-fg-primary">Demolition &amp; New Erection</span>
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    11 yrs · {report.udz.comparison.newErection.deemedQualifyingPercent}% deemed
                  </Badge>
                </div>
                <div className="flex justify-between text-fg-secondary">
                  <span>Qualifying Capex:</span>
                  <span className="font-mono text-fg-primary">
                    {formatZar(report.udz.comparison.newErection.totalQualifyingCapexZar)}
                  </span>
                </div>
                <div className="flex justify-between text-fg-secondary">
                  <span>Total Tax Savings:</span>
                  <span className="font-mono text-fg-primary">
                    {formatZar(report.udz.comparison.newErection.totalTaxSavingsZar)}
                  </span>
                </div>
                <div className="flex justify-between font-semibold text-fg-primary pt-1 border-t border-border-default">
                  <span>NPV Tax Shield:</span>
                  <span className="font-mono text-fg-primary">
                    {formatZar(report.udz.comparison.newErection.npvTaxSavingsZar)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {/* Conversion Action Bar: Share Link, Tier 2 Dossier Checkout, & B2B Team / Credit Pack Upsell */}
      <section
        aria-labelledby="adaptive-reuse-conversion-heading"
        className="rounded-xl border border-primary-500/40 bg-elevated p-5 space-y-5"
      >
        <div className="space-y-2">
          <p className="text-xs font-mono uppercase tracking-wider text-primary-600 dark:text-primary-400">
            Self-Serve Conversion Dossier &amp; Team Workspace · {tier2Spec.shortLabel}
          </p>
          <h3
            id="adaptive-reuse-conversion-heading"
            className="text-base font-bold text-fg-primary flex items-center gap-2"
          >
            <FileCheck2
              className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0"
              aria-hidden="true"
            />
            <span>Export Lender-Grade Conversion Dossier or Share Scenario</span>
          </h3>
          <p className="text-xs text-fg-secondary leading-relaxed">
            {tier2Spec.summary} Existing Tier 1 buyers qualify for the verified R251 upgrade delta at
            checkout.
          </p>
        </div>

        {/* Primary Action Buttons */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setIsCheckoutOpen(true)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-5 py-2.5 text-sm font-bold text-fg-on-primary shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <span>Order {tier2Spec.shortLabel} Feasibility Dossier</span>
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => void handleCopyShareLink()}
            aria-label="Copy shareable adaptive reuse scenario link"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-canvas px-4 py-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {linkCopied ? (
              <Check className="w-4 h-4 text-state-success shrink-0" aria-hidden="true" />
            ) : (
              <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{linkCopied ? 'Scenario Link Copied' : 'Copy Shareable Link'}</span>
          </button>

          {onExportDossier && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onExportDossier}
              className="min-h-[44px] text-xs font-semibold"
            >
              <FileDown className="w-4 h-4 mr-1.5 shrink-0" aria-hidden="true" />
              Export Dossier
            </Button>
          )}

          {onNavigateToDossier && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onNavigateToDossier}
              className="min-h-[44px] text-xs font-semibold"
            >
              Open Feasibility Dossier
            </Button>
          )}
        </div>

        {/* B2B Team Plan & Prepaid Credit Packs Upsell */}
        <div className="border-t border-border-default pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                <span>Screening Multiple Office Buildings? {teamPlan.name} Plan &amp; Prepaid Packs</span>
              </p>
              <p className="text-xs text-fg-secondary mt-0.5">
                {teamPlan.name} Plan: {formatZar(teamPlan.monthlyPriceZar, COMPACT_ZAR_OPTIONS)}/mo
                or {formatZar(teamPlan.annualPriceZar, COMPACT_ZAR_OPTIONS)}/yr · up to{' '}
                {teamPlan.maxUsers} seats · {teamPlan.exportQuota} monthly exports.
              </p>
            </div>
            <Link
              to="/register-tenant?plan=team&source=adaptive-reuse"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-primary-500/40 bg-canvas px-4 py-2 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <span>Explore {teamPlan.name} Plan</span>
              <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {creditPacks.map((pack) => (
              <Link
                key={pack.id}
                to={`/register-tenant?intent=credit_pack&pack=${encodeURIComponent(pack.id)}&source=adaptive-reuse`}
                className="group min-h-[44px] rounded-xl border border-border-default bg-canvas p-3.5 space-y-1 hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-fg-primary group-hover:text-primary-600 dark:group-hover:text-primary-400 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    {pack.name}
                  </span>
                  <span className="text-xs font-mono font-bold text-primary-600 dark:text-primary-400">
                    {formatZar(pack.priceZar, COMPACT_ZAR_OPTIONS)}
                  </span>
                </div>
                <p className="text-xs text-fg-secondary">
                  {pack.credits} credits ({formatZar(pack.pricePerCreditZar, COMPACT_ZAR_OPTIONS)} / dossier)
                </p>
              </Link>
            ))}
          </div>
        </div>

        {/* POPIA & CoCT Commercial Clearance Boundary Notices */}
        <div className="rounded-lg border border-border-default bg-muted p-3 text-xs text-fg-secondary space-y-1.5">
          <div className="flex items-start gap-2">
            <ShieldCheck
              className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <p>{popiaNotice}</p>
          </div>
          {!COCT_COMMERCIAL_CLEARANCE_APPROVED && (
            <p className="pl-6 text-[11px] text-fg-secondary">
              Municipal Open Data Notice: Screening outputs are indicative advisory estimates only.
              Raw restricted City of Cape Town open datasets are not redistributed in public
              exports.
            </p>
          )}
        </div>
      </section>

      {/* Mandatory Statutory Advisory Disclaimers */}
      <div
        role="note"
        aria-label="Adaptive reuse statutory advisory disclaimers"
        className="p-4 rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning text-xs space-y-1.5"
      >
        <div className="font-semibold flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Mandatory Advisory Disclaimers (Non-Authoritative)</span>
        </div>
        <p className="leading-relaxed">
          <strong>DMS 2015 Zoning:</strong> {report.disclaimers.dms2015}
        </p>
        <p className="leading-relaxed">
          <strong>MPBL Item 139 Development Charges:</strong> {report.disclaimers.developmentCharges}
        </p>
        <p className="leading-relaxed">
          <strong>SARS Section 13quat UDZ:</strong> {report.disclaimers.udzTax}
        </p>
      </div>

      {/* Lazy-Loaded Tier 2 Feasibility Dossier Checkout Modal */}
      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={resolvedErfNumber}
            suburb={resolvedSuburb !== 'City of Cape Town' ? resolvedSuburb : ''}
            sg26={resolvedSg26 || undefined}
            user={user}
            initialProfile="TIER_2_FEASIBILITY"
            metadata={checkoutMetadata}
          />
        </Suspense>
      )}
    </div>
  );
};

export default AdaptiveReuseWorkbench;
