/**
 * ============================================================
 * FILE: src/components/planning/SsruFastTrackStudio.tsx
 * PURPOSE:
 *   Interactive Studio 12 component for Cape Town micro-developers,
 *   affordable-housing lenders, draughtspersons, and town planners to
 *   screen SR1, SR2, and GR2 erven for Small-Scale Rental Unit (SSRU)
 *   fast-track readiness and export a sealed A4 PDF readiness pack.
 *
 * RESPONSIBILITIES:
 *   - Display deterministic 2nd dwelling, 3rd dwelling, and 8–12 SSRU unit caps
 *   - Show live PT1/PT2 parking-zone lookup provenance and fail-closed unknown state
 *   - Allow manual Standard / PT1 / PT2 override testing with visible advisory notice
 *   - Render 0.0m boundary fire-wall & setback compliance checklist (SANS 10400-T)
 *   - Render CoCT pre-approved building plan typology matches
 *   - Display Development Charge (DC) rebate eligibility flag & statutory citations
 *   - Trigger A4 PDF SSRU Readiness Pack export via generateSsruReadinessPdf()
 *
 * ARCHITECTURE ROLE:
 *   Modular studio component mounted as Studio 12 ('ssru_studio') in
 *   src/pages/app/PlanningPage.tsx (following UdzTaxSimulatorStudio pattern).
 *
 * KEY ELEMENTS:
 *   - SsruFastTrackStudioProps
 *   - SsruFastTrackStudio (React.FC)
 *
 * DEPENDENCIES:
 *   - @/services/planning/SsruComplianceService
 *   - @/services/pdf/ssruReadinessPdfService
 *   - @/types/domain (ParcelRecord)
 *   - @/components/ui/Badge, @/components/ui/Button, @/components/ui/useToast
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input:  parcel, coord, serverEvaluation, suburb
 *   Output: Interactive SSRU readiness dashboard and A4 PDF readiness pack download
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for CoCT SSRU & Micro-Developer Fast-Track Studio.
 *
 * AI AGENT NOTES:
 *   - Uses semantic Tailwind v4 tokens from src/index.css exclusively.
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude].
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Car,
  CheckCircle2,
  Download,
  FileCheck2,
  Flame,
  Info,
  Percent,
  ShieldCheck,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import type { ParcelRecord } from '@/types/domain';
import {
  SSRU_ADVISORY_DISCLAIMER,
  SsruComplianceService,
  type SsruComplianceEvaluation,
} from '@/services/planning/SsruComplianceService';
import type { PtZoneLookupResult } from '@/services/planning/ptZoneLiveAdapter';
import { generateSsruReadinessPdf } from '@/services/pdf/ssruReadinessPdfService';

export interface SsruFastTrackStudioProps {
  parcel?: ParcelRecord | null;
  coord?: [number, number] | null;
  suburb?: string;
  serverEvaluation?: SsruComplianceEvaluation | null;
}

type ParkingOverrideOption = 'auto' | 'Standard' | 'PT1' | 'PT2';

const PARKING_OVERRIDE_OPTIONS: Array<{ value: ParkingOverrideOption; label: string }> = [
  { value: 'auto', label: 'Auto (Live)' },
  { value: 'Standard', label: 'Standard' },
  { value: 'PT1', label: 'PT1 (Reduced)' },
  { value: 'PT2', label: 'PT2 (0 Bays)' },
];

function resolveParcelAreaSqm(parcel: ParcelRecord | null | undefined): number {
  if (!parcel) return 0;
  if (typeof parcel.extent === 'number' && Number.isFinite(parcel.extent) && parcel.extent > 0) {
    return Math.round(parcel.extent);
  }
  const anyParcel = parcel as unknown as {
    areaSqm?: number;
    properties?: { SHAPE_Area?: number; Shape__Area?: number };
  };
  if (typeof anyParcel.areaSqm === 'number' && Number.isFinite(anyParcel.areaSqm)) {
    return Math.round(anyParcel.areaSqm);
  }
  const shapeArea = anyParcel.properties?.SHAPE_Area ?? anyParcel.properties?.Shape__Area;
  if (typeof shapeArea === 'number' && Number.isFinite(shapeArea)) {
    return Math.round(shapeArea);
  }
  return 0;
}

export const SsruFastTrackStudio: React.FC<SsruFastTrackStudioProps> = ({
  parcel,
  coord,
  suburb,
  serverEvaluation,
}) => {
  const { toast } = useToast();
  const [parkingOverride, setParkingOverride] = useState<ParkingOverrideOption>('auto');
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);

  const erfExtentSqm = useMemo(() => resolveParcelAreaSqm(parcel), [parcel]);

  const effectiveEvaluation: SsruComplianceEvaluation | null = useMemo(() => {
    if (!parcel && !serverEvaluation) return null;

    if (serverEvaluation && parkingOverride === 'auto') {
      return serverEvaluation;
    }

    const basePtLookup: PtZoneLookupResult | null = serverEvaluation
      ? {
          zone: serverEvaluation.parking.liveZone,
          coverageStatus: serverEvaluation.parking.coverageStatus,
          parkingWaiverVerified: serverEvaluation.parking.waiverVerified,
          zoneId: null,
          zoneLabel: serverEvaluation.parking.liveZone,
          areaName: null,
          gazetteReference: null,
          dataSource:
            serverEvaluation.parking.dataSource === 'coct-pt-areas-live'
              ? 'coct-pt-areas-live'
              : 'unavailable',
          datasetId: 'coct-pt-areas-live',
          retrievedAt: serverEvaluation.parking.retrievedAt,
          provenanceNote: serverEvaluation.parking.advisoryNote,
          liveFallbackReason:
            serverEvaluation.parking.coverageStatus === 'unknown'
              ? 'Live CoCT PT1/PT2 overlay unavailable'
              : null,
        }
      : null;

    return SsruComplianceService.evaluate({
      zoningCode: parcel?.zoning || serverEvaluation?.eligibility.zoningCode || 'SR1',
      erfAreaSqm: erfExtentSqm || serverEvaluation?.eligibility.erfAreaSqm || 0,
      suburb: parcel?.suburb || parcel?.allotmentArea || suburb || 'Cape Town',
      ptZoneLookup: basePtLookup,
      manualParkingZoneOverride: parkingOverride === 'auto' ? null : parkingOverride,
    });
  }, [parcel, serverEvaluation, parkingOverride, erfExtentSqm, suburb]);

  const handleDownloadPdf = async () => {
    if (!effectiveEvaluation) return;
    setIsExportingPdf(true);
    try {
      await generateSsruReadinessPdf({
        erfNumber: String(parcel?.erfNumber || parcel?.id || 'Unassigned'),
        suburb: parcel?.suburb || parcel?.allotmentArea || suburb || 'Cape Town',
        address: parcel?.address ?? null,
        coordinates: coord ?? null,
        evaluation: effectiveEvaluation,
      });
      toast({
        title: 'SSRU Readiness Pack exported',
        description: 'A4 PDF dossier downloaded with unit caps, PT1/PT2 provenance, fire-wall checks, and DC rebate flags.',
      });
    } catch (err) {
      toast({
        title: 'PDF export failed',
        description: err instanceof Error ? err.message : 'Unable to generate SSRU Readiness Pack.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  if (!effectiveEvaluation) {
    return (
      <div className="p-8 rounded-xl border border-border-default bg-elevated text-center space-y-3">
        <Building2 className="w-8 h-8 mx-auto text-primary-600 dark:text-primary-400" aria-hidden="true" />
        <h3 className="text-sm font-bold text-fg-primary">
          Select a Cape Town Erf to Screen SSRU Fast-Track Readiness
        </h3>
        <p className="text-xs text-fg-secondary max-w-lg mx-auto">
          Use the Erf search bar above or launch from a parcel&apos;s Quick Actions to evaluate SR1, SR2, and GR2
          second/third dwellings, 8–12 unit SSRU caps, live PT1/PT2 parking waivers, 0.0m fire-wall requirements,
          pre-approved building plan typologies, and Development Charge (DC) rebates.
        </p>
      </div>
    );
  }

  const { eligibility, parking, firewallChecklist, matchedTypologies, dcRebate } = effectiveEvaluation;

  const tierBadgeClass =
    eligibility.tier === 'fast_track'
      ? 'bg-state-success-bg text-state-success border border-state-success-border'
      : eligibility.tier === 'conditional'
        ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20'
        : 'bg-state-warning-bg text-state-warning border border-state-warning-border';

  return (
    <div className="space-y-6">
      {/* Top Action & Eligibility Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 rounded-xl border border-border-default bg-surface-50">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className={cn('text-[11px] font-bold uppercase font-mono', tierBadgeClass)}>
              {eligibility.tier === 'fast_track'
                ? 'Fast-Track Eligible'
                : eligibility.tier === 'conditional'
                  ? 'Conditional SSRU Infill'
                  : 'Outside SSRU Schedule'}
            </Badge>
            <span className="text-xs font-mono font-semibold text-fg-secondary">
              {parcel?.erfNumber ? `ERF ${parcel.erfNumber}` : 'Active Parcel'} • {eligibility.zoningCode} •{' '}
              {eligibility.erfAreaSqm.toLocaleString('en-ZA')} m²
            </span>
          </div>
          <p className="text-xs text-fg-secondary leading-relaxed">{eligibility.summary}</p>
        </div>

        <Button
          size="sm"
          onClick={handleDownloadPdf}
          disabled={isExportingPdf}
          className="min-h-[44px] text-xs font-semibold flex items-center gap-2 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          <span>{isExportingPdf ? 'Generating A4 PDF…' : 'Download Readiness Pack'}</span>
        </Button>
      </div>

      {/* Deterministic Unit Caps & Envelope KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-border-default bg-surface-50 space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
            2nd Dwelling Right
          </span>
          <p className="text-lg font-bold font-mono text-fg-primary">
            {eligibility.maxSecondDwellingUnits > 0 ? 'Permitted (1)' : 'Not Eligible'}
          </p>
          <p className="text-[11px] text-fg-secondary">MPBL §35 • Up to 120m²</p>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-surface-50 space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
            3rd Dwelling Right
          </span>
          <p className="text-lg font-bold font-mono text-fg-primary">
            {eligibility.maxThirdDwellingUnits > 0 ? 'Permitted (1)' : 'Not Eligible'}
          </p>
          <p className="text-[11px] text-fg-secondary">CoCT MPBL Item 25A</p>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-surface-50 space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
            SSRU Unit Cap (8–12)
          </span>
          <p className="text-lg font-bold font-mono text-primary-600 dark:text-primary-400">
            {eligibility.eligible ? `Up to ${eligibility.ssruEffectiveUnitCap} Units` : '0 Units'}
          </p>
          <p className="text-[11px] text-fg-secondary">
            Max {eligibility.maxStoreys} storeys • {eligibility.zoningCode}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-border-default bg-surface-50 space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
            Coverage &amp; Bulk Envelope
          </span>
          <p className="text-lg font-bold font-mono text-fg-primary">
            {eligibility.maxCoveragePct}% ({eligibility.maxCoverageSqm} m²)
          </p>
          <p className="text-[11px] text-fg-secondary">
            Max GFA {eligibility.maxGfaSqm} m² • St {eligibility.setbacks.streetM}m / Com{' '}
            {eligibility.setbacks.commonM}m
          </p>
        </div>
      </div>

      {/* PT1/PT2 Parking Waiver Provenance & Manual Override */}
      <section
        aria-labelledby="ssru-parking-heading"
        className="p-5 rounded-xl border border-border-default bg-surface-50 space-y-4"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <h3
              id="ssru-parking-heading"
              className="text-sm font-bold text-fg-primary flex items-center gap-2"
            >
              <Car className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <span>PT1 / PT2 Public Transport Parking Waiver Provenance</span>
            </h3>
            <p className="text-xs text-fg-secondary">
              Live CoCT Public Transport Area lookup fails closed to Standard parking when unreachable.
              Test scenarios with manual overrides below.
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Parking zone scenario override"
            className="flex flex-wrap items-center gap-1.5"
          >
            {PARKING_OVERRIDE_OPTIONS.map((opt) => {
              const selected = parkingOverride === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setParkingOverride(opt.value)}
                  className={cn(
                    'px-3 py-2 min-h-[44px] rounded-lg text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    selected
                      ? 'bg-primary-500/15 border-primary-500 text-primary-700 dark:text-primary-300'
                      : 'bg-elevated border-border-default text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {(parking.coverageStatus === 'unknown' || parking.isManualOverride) && (
          <div
            role="status"
            className="p-3.5 rounded-lg border border-state-warning-border bg-state-warning-bg text-state-warning flex items-start gap-2.5 text-xs"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="font-bold">
                {parking.isManualOverride
                  ? `Manual Override Active (${parking.effectiveZone})`
                  : 'Live PT1/PT2 Spatial Overlay Unverified (Fail-Closed)'}
              </p>
              <p>{parking.advisoryNote}</p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg border border-border-default bg-elevated">
            <span className="text-[11px] text-fg-secondary block">Effective Parking Zone</span>
            <span className="font-mono font-bold text-fg-primary text-sm">
              {parking.effectiveZone}{' '}
              {parking.waiverVerified ? '(Verified Live)' : '(Unverified / Advisory)'}
            </span>
          </div>
          <div className="p-3 rounded-lg border border-border-default bg-elevated">
            <span className="text-[11px] text-fg-secondary block">SSRU Bays Required</span>
            <span className="font-mono font-bold text-fg-primary text-sm">
              {parking.baysRequiredForSsru} bay(s){' '}
              <span className="text-xs font-normal text-fg-secondary">
                (vs {parking.standardBaysBaseline} standard)
              </span>
            </span>
          </div>
          <div className="p-3 rounded-lg border border-border-default bg-elevated">
            <span className="text-[11px] text-fg-secondary block">Parking Relief Savings</span>
            <span className="font-mono font-bold text-state-success text-sm">
              {parking.baysSaved} bay(s) waived
            </span>
          </div>
        </div>
      </section>

      {/* Two-Column Detail Grid: Fire-Wall Checklist & DC Rebate */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 0.0m Boundary Fire-Wall & Setback Checklist */}
        <section
          aria-labelledby="ssru-firewall-heading"
          className="p-5 rounded-xl border border-border-default bg-surface-50 space-y-4"
        >
          <h3
            id="ssru-firewall-heading"
            className="text-sm font-bold text-fg-primary flex items-center gap-2"
          >
            <Flame className="w-4 h-4 text-state-warning" aria-hidden="true" />
            <span>0.0m Boundary Fire-Wall &amp; Setback Checklist</span>
          </h3>
          <ul className="space-y-3">
            {firewallChecklist.map((item) => {
              const badgeTone =
                item.status === 'pass'
                  ? 'bg-state-success-bg text-state-success border border-state-success-border'
                  : item.status === 'action_required'
                    ? 'bg-state-warning-bg text-state-warning border border-state-warning-border'
                    : 'bg-muted text-fg-secondary border border-border-default';
              return (
                <li
                  key={item.id}
                  className="p-3 rounded-lg border border-border-default bg-elevated space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-fg-primary">{item.title}</span>
                    <Badge className={cn('text-[10px] font-mono uppercase shrink-0', badgeTone)}>
                      {item.status.replace('_', ' ')}
                    </Badge>
                  </div>
                  <p className="text-fg-secondary leading-relaxed">{item.requirement}</p>
                  <p className="text-[11px] font-mono text-surface-500">{item.citation}</p>
                </li>
              );
            })}
          </ul>
        </section>

        {/* DC Rebate Eligibility & Citations */}
        <section
          aria-labelledby="ssru-dc-heading"
          className="p-5 rounded-xl border border-border-default bg-surface-50 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3
              id="ssru-dc-heading"
              className="text-sm font-bold text-fg-primary flex items-center gap-2"
            >
              <Percent className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <span>Development Charge (DC) Rebate Screening</span>
            </h3>
            <Badge
              className={cn(
                'text-[11px] font-mono font-bold',
                dcRebate.eligible
                  ? 'bg-state-success-bg text-state-success border border-state-success-border'
                  : 'bg-muted text-fg-secondary border border-border-default',
              )}
            >
              {dcRebate.eligible
                ? `Rebate Candidate (${dcRebate.estimatedRebatePct}%)`
                : 'Standard Levy'}
            </Badge>
          </div>

          <p className="text-xs text-fg-secondary leading-relaxed">{dcRebate.summary}</p>

          {dcRebate.criteriaMatched.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                Matched Eligibility Criteria
              </span>
              <ul className="space-y-1.5 text-xs text-fg-primary">
                {dcRebate.criteriaMatched.map((criterion, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{criterion}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="p-3 rounded-lg border border-border-default bg-elevated space-y-1 text-[11px]">
            <span className="font-bold text-fg-primary block">Statutory Citations</span>
            <ul className="list-disc pl-4 text-fg-secondary space-y-0.5">
              {dcRebate.citations.map((cit, idx) => (
                <li key={idx}>{cit}</li>
              ))}
            </ul>
          </div>
        </section>
      </div>

      {/* CoCT Pre-Approved Building Plan Typology Matcher */}
      <section
        aria-labelledby="ssru-typologies-heading"
        className="p-5 rounded-xl border border-border-default bg-surface-50 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h3
            id="ssru-typologies-heading"
            className="text-sm font-bold text-fg-primary flex items-center gap-2"
          >
            <FileCheck2 className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <span>CoCT Pre-Approved Building Plan Typology Matches</span>
          </h3>
          <span className="text-[11px] font-mono text-fg-secondary">
            {matchedTypologies.filter((t) => t.fitsParcel).length} of {matchedTypologies.length} fit parcel
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {matchedTypologies.map((typ) => (
            <div
              key={typ.id}
              className={cn(
                'p-4 rounded-xl border space-y-2 text-xs',
                typ.fitsParcel
                  ? 'border-state-success-border bg-elevated'
                  : 'border-border-default bg-elevated opacity-85',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-bold text-fg-primary block">{typ.name}</span>
                  <span className="text-[10px] font-mono text-surface-500">{typ.coctPlanRef}</span>
                </div>
                <Badge
                  className={cn(
                    'text-[10px] font-mono shrink-0',
                    typ.fitsParcel
                      ? 'bg-state-success-bg text-state-success border border-state-success-border'
                      : 'bg-muted text-fg-secondary border border-border-default',
                  )}
                >
                  {typ.fitsParcel ? `Fit ${typ.fitScore}%` : `Review ${typ.fitScore}%`}
                </Badge>
              </div>

              <div className="flex flex-wrap gap-2 text-[11px] font-mono text-fg-secondary">
                <span>{typ.targetUnits} units</span>
                <span>•</span>
                <span>{typ.storeys} storey{typ.storeys > 1 ? 's' : ''}</span>
                <span>•</span>
                <span>{typ.footprintSqm} m² footprint</span>
              </div>

              <p className="text-fg-secondary leading-relaxed">{typ.matchReason}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Explicit Statutory Advisory Disclaimer */}
      <div className="p-4 rounded-xl border border-border-default bg-elevated flex items-start gap-3 text-xs text-fg-secondary">
        <ShieldCheck className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-bold text-fg-primary flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5" aria-hidden="true" />
            <span>City of Cape Town Statutory Advisory Notice</span>
          </p>
          <p className="leading-relaxed">{SSRU_ADVISORY_DISCLAIMER}</p>
        </div>
      </div>
    </div>
  );
};

export default SsruFastTrackStudio;
