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

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Car,
  CheckCircle2,
  Info,
  Percent,
  RefreshCw,
  ShieldAlert,
  Sun,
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
import type { ParkingZone } from '@/services/permitwise/OpportunityScoringService';
import type { ErfRecord } from '@/types/spatial';
import type { ParcelRecord } from '@/types/domain';
import type { UdzPurchaseMode } from '@/types/tax';

export interface AdaptiveReuseWorkbenchProps {
  feature?: ErfRecord | ParcelRecord | null;
  fallbackCoord?: [number, number] | null;
  suburbLabel?: string;
  onNavigateMapZone?: () => void;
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

export const AdaptiveReuseWorkbench: React.FC<AdaptiveReuseWorkbenchProps> = ({
  feature,
  fallbackCoord,
  suburbLabel,
  onNavigateMapZone,
}) => {
  const parcelZoning = useMemo(() => extractParcelZoning(feature), [feature]);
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

  const erfLabel =
    feature && 'erfNumber' in feature && feature.erfNumber
      ? `ERF ${feature.erfNumber}`
      : feature?.id
        ? `Parcel ${feature.id}`
        : 'Selected Parcel';

  // Interactive underwriting inputs (instant feedback, no debounce)
  const [baselineOfficeGlaM2, setBaselineOfficeGlaM2] = useState<number>(5000);
  const [proposedCommercialGlaM2, setProposedCommercialGlaM2] = useState<number>(0);
  const [proposedResidentialUnits, setProposedResidentialUnits] = useState<number>(60);
  const [floorPlateDepthInput, setFloorPlateDepthInput] = useState<string>('13.5');
  const [parkingZone, setParkingZone] = useState<ParkingZone>('PT1');
  const [enableConversionCredit, setEnableConversionCredit] = useState<boolean>(true);
  const [refurbishmentCapexZar, setRefurbishmentCapexZar] = useState<number>(60_000_000);
  const [udzPurchaseMode, setUdzPurchaseMode] = useState<UdzPurchaseMode>('direct_cost');

  const parsedFloorPlateDepth = useMemo(() => {
    const trimmed = floorPlateDepthInput.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) && num > 0 ? num : null;
  }, [floorPlateDepthInput]);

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
          <strong>SARS Section 13quat UDZ:</strong> {report.disclaimers.udzTax}
        </p>
      </div>
    </div>
  );
};

export default AdaptiveReuseWorkbench;
