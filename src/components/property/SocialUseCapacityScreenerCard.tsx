/**
 * ============================================================
 * FILE: src/components/property/SocialUseCapacityScreenerCard.tsx
 * PURPOSE:
 *   Deterministic Early Childhood Development (ECD / Crèche) and
 *   Primary Clinic / Medical Consulting Rooms parcel compliance and
 *   capacity screener mounted in the Zoning & Land Use tab of
 *   ParcelDetailPage (/app/parcel/:parcelId).
 *
 * RESPONSIBILITIES:
 *   - Provide structured child-count (<=6, 7-34, 35+) and practitioner-count
 *     inputs with instant synchronous evaluation (zero network requests)
 *   - Evaluate CoCT DMS 2015 primary, additional, and Section 42(i) consent
 *     pathways via ConsentPrerequisiteService (fail-closed on unmapped zoning)
 *   - Compute deterministic indoor (1.5 m²/child) and outdoor play (2.0 m²/child)
 *     capacity caps via calculateSocialFacilityCapacity and render a clear
 *     capacity warning badge when the parcel cannot fit requested child counts
 *   - Compute CoCT DMS Item 137 stop-and-drop and practitioner parking bay
 *     requirements via DevelopmentRightsService.calculateSocialUseParking
 *   - Display the statutory indicative disclaimer from dms2015RulesMatrix.ts
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded parcel zoning panel composed inside ParcelDetailPage.tsx
 *   so summary-tab initial loads stay lightweight.
 *
 * KEY ELEMENTS:
 *   - SocialUseCapacityScreenerCard (named React.FC export)
 *   - SocialUseCapacityScreenerCardProps
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/ConsentPrerequisiteService
 *   - @/services/permitwise/dms2015RulesMatrix
 *   - @/services/ZoningEnvelopeMassingService
 *   - @/services/planning/DevelopmentRightsService
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: parcelId/sg26, zoningCode, parcelAreaM2, geometry?, erfNumber?, suburb?
 *   Output: Deterministic statutory verdict badge, ECD indoor/outdoor capacity
 *     readout with warning badge, and DMS Item 137 parking bay schedule
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for PermitWise social use (ECD & Clinic) compliance
 *     and capacity screening in ParcelDetailPage zoning tab.
 *
 * AI AGENT NOTES:
 *   - Use only design tokens (surface-50..900, primary-*, state-*, focus-ring).
 *   - Never trigger network calls when child or practitioner counts change.
 *   - Never render governance markers; spell out statutory sections.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import type { MultiPolygon, Polygon } from 'geojson';
import {
  AlertTriangle,
  Baby,
  Car,
  CheckCircle2,
  Info,
  Scale,
  ShieldAlert,
  Stethoscope,
} from 'lucide-react';
import {
  ConsentPrerequisiteService,
  type ConsentPrerequisiteResult,
  type PrerequisiteVerdict,
} from '@/services/permitwise/ConsentPrerequisiteService';
import {
  STATUTORY_DISCLAIMER,
  classifyEcdChildCountTier,
  getDmsZoningRules,
  type EcdScaleTier,
  type SocialUseIntentCategory,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  calculateSocialFacilityCapacity,
  ECD_MIN_INDOOR_SQM_PER_CHILD,
  ECD_MIN_OUTDOOR_SQM_PER_CHILD,
} from '@/services/ZoningEnvelopeMassingService';
import {
  DevelopmentRightsService,
  type SocialUseParkingCategory,
} from '@/services/planning/DevelopmentRightsService';

export interface SocialUseCapacityScreenerCardProps {
  parcelId?: string | null;
  zoningCode?: string | null;
  parcelAreaM2?: number | null;
  geometry?: Polygon | MultiPolygon | null;
  erfNumber?: string | null;
  suburb?: string | null;
}

type ParkingZoneOption = 'Standard' | 'PT1' | 'PT2';
type ClinicSubtype = 'Clinic' | 'Medical consulting rooms';

const ECD_PRESETS = [
  { value: 6, label: '6 children (≤6 Home care)' },
  { value: 15, label: '15 children (7–34 Crèche)' },
  { value: 40, label: '40 children (35+ Large ECD)' },
] as const;

const PRACTITIONER_PRESETS = [
  { value: 2, label: '2 practitioners' },
  { value: 4, label: '4 practitioners' },
  { value: 8, label: '8 practitioners' },
] as const;

const PARKING_ZONE_OPTIONS: Array<{ value: ParkingZoneOption; label: string }> = [
  { value: 'Standard', label: 'Standard Area (Full Item 137 bays)' },
  { value: 'PT1', label: 'PT1 (Public Transport 1 — Reduced)' },
  { value: 'PT2', label: 'PT2 (Public Transport 2 — Zero minimum)' },
];

const prerequisiteService = new ConsentPrerequisiteService();

function getEcdTierLabel(tier: EcdScaleTier): string {
  switch (tier) {
    case 'HOME_CHILD_CARE_UP_TO_6':
      return 'Tier 1: ≤6 children (Home child care)';
    case 'MEDIUM_ECD_7_TO_34':
      return 'Tier 2: 7–34 children (Medium ECD / Crèche)';
    case 'LARGE_ECD_35_PLUS':
      return 'Tier 3: 35+ children (Large-scale ECD)';
  }
}

function getVerdictBadgeMeta(
  result: ConsentPrerequisiteResult | null,
  hasVerifiedZoning: boolean
): {
  label: string;
  badgeClass: string;
  isPositive: boolean;
} {
  if (!hasVerifiedZoning || !result || result.status === 'INSUFFICIENT_EVIDENCE') {
    return {
      label: 'Zoning Unavailable (Fail-Closed)',
      badgeClass: 'bg-muted text-fg-secondary border border-border-default',
      isPositive: false,
    };
  }

  const verdict: PrerequisiteVerdict | 'AMBIGUOUS' = result.primaryVerdict;
  const isExceeded = result.conditionAssessment === 'EXCEEDED';

  switch (verdict) {
    case 'PRIMARY_RIGHT':
      return {
        label: 'Primary Right (As-of-Right)',
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        isPositive: true,
      };
    case 'ADDITIONAL_USE':
      return {
        label: `Additional Use (${result.concept.resolvedStatutoryUse || 'Conditional'})`,
        badgeClass: 'bg-state-info-bg text-state-info border border-state-info-border',
        isPositive: true,
      };
    case 'CONSENT_REQUIRED':
      return {
        label: isExceeded
          ? 'Section 42(i) Consent Use + Scale Departure'
          : 'Section 42(i) Consent Use',
        badgeClass: isExceeded
          ? 'bg-state-error-bg text-state-error border border-state-error-border'
          : 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        isPositive: false,
      };
    case 'DEPARTURE_REQUIRED':
      return {
        label: 'Section 42(b) Scale Departure Required',
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        isPositive: false,
      };
    case 'REZONING_REQUIRED':
      return {
        label: 'Section 42(a) Rezoning Required',
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        isPositive: false,
      };
    default:
      return {
        label: 'Scale Assessment Required',
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        isPositive: false,
      };
  }
}

export const SocialUseCapacityScreenerCard: React.FC<SocialUseCapacityScreenerCardProps> = ({
  parcelId,
  zoningCode,
  parcelAreaM2,
  geometry,
  erfNumber,
  suburb,
}) => {
  const [mode, setMode] = useState<SocialUseIntentCategory>('ECD_CRECHE');
  const [childCount, setChildCount] = useState<number>(15);
  const [practitionerCount, setPractitionerCount] = useState<number>(4);
  const [clinicSubtype, setClinicSubtype] = useState<ClinicSubtype>('Clinic');
  const [parkingZone, setParkingZone] = useState<ParkingZoneOption>('Standard');

  const rawZoning = String(zoningCode ?? '').trim();
  const zoneRules = useMemo(() => getDmsZoningRules(rawZoning), [rawZoning]);
  const hasVerifiedZoning = Boolean(rawZoning) && zoneRules.category !== 'OTHER';

  const safeAreaM2 =
    typeof parcelAreaM2 === 'number' && Number.isFinite(parcelAreaM2) && parcelAreaM2 > 0
      ? parcelAreaM2
      : 0;

  const safeChildCount = Number.isFinite(childCount) ? Math.max(0, Math.floor(childCount)) : 0;
  const safePractitionerCount = Number.isFinite(practitionerCount)
    ? Math.max(0, Math.floor(practitionerCount))
    : 0;

  const ecdTier = useMemo(() => classifyEcdChildCountTier(safeChildCount), [safeChildCount]);

  // Synchronous statutory prerequisite evaluation (zero network requests)
  const prerequisiteResult = useMemo(() => {
    if (!hasVerifiedZoning) return null;
    const sg26 = String(parcelId || 'C0160000000000000000000000');

    if (mode === 'ECD_CRECHE') {
      return prerequisiteService.evaluatePrerequisites({
        sg26,
        zoningCode: zoneRules.code,
        canonicalUse: 'Place of instruction',
        scale: { children: safeChildCount },
      });
    }

    return prerequisiteService.evaluatePrerequisites({
      sg26,
      zoningCode: zoneRules.code,
      canonicalUse: clinicSubtype,
      scale: { consulting_rooms: safePractitionerCount },
    });
  }, [
    hasVerifiedZoning,
    parcelId,
    zoneRules.code,
    mode,
    safeChildCount,
    clinicSubtype,
    safePractitionerCount,
  ]);

  // Deterministic ECD indoor (1.5 m²/child) & outdoor (2.0 m²/child) capacity evaluation
  const ecdCapacity = useMemo(() => {
    if (mode !== 'ECD_CRECHE') return null;
    try {
      return calculateSocialFacilityCapacity({
        parcelAreaM2: safeAreaM2,
        zoningCode: hasVerifiedZoning ? zoneRules.code : rawZoning || 'UNKNOWN',
        requestedChildren: safeChildCount,
        geometry: geometry ?? null,
      });
    } catch {
      return calculateSocialFacilityCapacity({
        parcelAreaM2: safeAreaM2,
        zoningCode: hasVerifiedZoning ? zoneRules.code : rawZoning || 'UNKNOWN',
        requestedChildren: safeChildCount,
      });
    }
  }, [mode, safeAreaM2, hasVerifiedZoning, zoneRules.code, rawZoning, safeChildCount, geometry]);

  // Deterministic DMS Item 137 parking bay calculation
  const parkingSchedule = useMemo(() => {
    const useCategory: SocialUseParkingCategory =
      mode === 'ECD_CRECHE'
        ? 'PLACE_OF_INSTRUCTION'
        : clinicSubtype === 'Medical consulting rooms'
          ? 'MEDICAL_CONSULTING_ROOMS'
          : 'CLINIC';
    const unitCount = mode === 'ECD_CRECHE' ? safeChildCount : safePractitionerCount;

    return DevelopmentRightsService.calculateSocialUseParking({
      useCategory,
      unitCount,
      parkingZone,
    });
  }, [mode, clinicSubtype, safeChildCount, safePractitionerCount, parkingZone]);

  const verdictBadge = getVerdictBadgeMeta(prerequisiteResult, hasVerifiedZoning);
  const primaryPathway = prerequisiteResult?.pathways?.[0] ?? null;

  return (
    <section
      aria-labelledby="social-use-screener-heading"
      data-testid="social-use-capacity-screener"
      className="bg-elevated rounded-lg border border-border-default p-6 shadow-sm space-y-5"
    >
      {/* Header + Consent Trigger Badge */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="social-use-screener-heading"
            className="text-lg font-semibold text-fg-primary flex items-center gap-2"
          >
            <Scale className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
            <span>PermitWise Social Use &amp; Capacity Screener</span>
          </h2>
          <p className="text-xs text-fg-secondary mt-1">
            Deterministic CoCT DMS 2015 ECD / Crèche and Primary Clinic compliance screening
            {erfNumber ? ` for ERF ${erfNumber}` : ''}
            {suburb ? ` (${suburb})` : ''}.
          </p>
        </div>

        <span
          data-testid="social-use-consent-badge"
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${verdictBadge.badgeClass}`}
        >
          {verdictBadge.isPositive ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{verdictBadge.label}</span>
        </span>
      </div>

      {/* Mode Switcher */}
      <div
        role="group"
        aria-label="Social facility category"
        className="flex flex-wrap items-center gap-2"
      >
        <button
          type="button"
          onClick={() => setMode('ECD_CRECHE')}
          aria-pressed={mode === 'ECD_CRECHE'}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
            mode === 'ECD_CRECHE'
              ? 'bg-primary-fill text-fg-on-primary border-primary-600'
              : 'bg-muted text-fg-primary border-border-default hover:bg-elevated'
          }`}
        >
          <Baby className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>ECD / Crèche</span>
        </button>

        <button
          type="button"
          onClick={() => setMode('PRIMARY_CLINIC')}
          aria-pressed={mode === 'PRIMARY_CLINIC'}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
            mode === 'PRIMARY_CLINIC'
              ? 'bg-primary-fill text-fg-on-primary border-primary-600'
              : 'bg-muted text-fg-primary border-border-default hover:bg-elevated'
          }`}
        >
          <Stethoscope className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Primary Clinic / Consulting Rooms</span>
        </button>
      </div>

      {/* Structured Parameter Inputs */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-lg border border-border-default bg-muted p-4">
        {mode === 'ECD_CRECHE' ? (
          <div className="space-y-2">
            <label
              htmlFor="social-screener-children-input"
              className="block text-xs font-semibold text-fg-primary"
            >
              Requested Child Count (Learners)
            </label>
            <input
              id="social-screener-children-input"
              type="number"
              min={0}
              max={500}
              step={1}
              value={childCount}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                setChildCount(Number.isFinite(parsed) && parsed >= 0 ? parsed : 0);
              }}
              className="w-full min-h-[44px] rounded-md border border-border-control bg-elevated px-3 py-2 text-sm font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            <div className="flex flex-wrap gap-1.5 pt-1">
              {ECD_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setChildCount(preset.value)}
                  className={`min-h-[32px] rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    safeChildCount === preset.value
                      ? 'bg-primary-tint text-fg-primary-tint border-primary-500'
                      : 'bg-elevated text-fg-secondary border-border-default hover:text-fg-primary'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-fg-secondary font-medium">
              {getEcdTierLabel(ecdTier)}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="social-screener-clinic-subtype"
                className="block text-xs font-semibold text-fg-primary"
              >
                Statutory Facility Classification
              </label>
              <select
                id="social-screener-clinic-subtype"
                value={clinicSubtype}
                onChange={(e) => setClinicSubtype(e.target.value as ClinicSubtype)}
                className="w-full min-h-[44px] rounded-md border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <option value="Clinic">Clinic (Primary health care facility)</option>
                <option value="Medical consulting rooms">
                  Medical consulting rooms (Doctor / Dental / Allied)
                </option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="social-screener-practitioners-input"
                className="block text-xs font-semibold text-fg-primary"
              >
                Practitioners / Consulting Rooms
              </label>
              <input
                id="social-screener-practitioners-input"
                type="number"
                min={0}
                max={50}
                step={1}
                value={practitionerCount}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  setPractitionerCount(Number.isFinite(parsed) && parsed >= 0 ? parsed : 0);
                }}
                className="w-full min-h-[44px] rounded-md border border-border-control bg-elevated px-3 py-2 text-sm font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {PRACTITIONER_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setPractitionerCount(preset.value)}
                    className={`min-h-[32px] rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                      safePractitionerCount === preset.value
                        ? 'bg-primary-tint text-fg-primary-tint border-primary-500'
                        : 'bg-elevated text-fg-secondary border-border-default hover:text-fg-primary'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Public Transport Parking Zone */}
        <div className="space-y-2">
          <label
            htmlFor="social-screener-parking-zone"
            className="block text-xs font-semibold text-fg-primary"
          >
            DMS Item 137 Parking Area
          </label>
          <select
            id="social-screener-parking-zone"
            value={parkingZone}
            onChange={(e) => setParkingZone(e.target.value as ParkingZoneOption)}
            className="w-full min-h-[44px] rounded-md border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {PARKING_ZONE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <div className="rounded-md border border-border-default bg-elevated p-3 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-fg-secondary font-medium">Resolved Base Zone</span>
              <span className="font-mono font-bold text-fg-primary">
                {hasVerifiedZoning ? `${zoneRules.code} (${zoneRules.category})` : 'Unverified'}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-fg-secondary font-medium">Resolved Statutory Use</span>
              <span className="font-semibold text-fg-primary">
                {prerequisiteResult?.concept.resolvedStatutoryUse ||
                  (mode === 'ECD_CRECHE' ? 'Place of instruction' : clinicSubtype)}
              </span>
            </div>
            {primaryPathway && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-fg-secondary font-medium">Scheme Reference</span>
                <span className="font-mono text-[11px] text-fg-primary text-right">
                  {primaryPathway.schemeReference.citation}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Deterministic ECD Indoor / Outdoor Capacity Readout */}
      {mode === 'ECD_CRECHE' && ecdCapacity && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-fg-primary">
              Parcel Space Capacity (Children&apos;s Act &amp; DMS Item 25 Norms)
            </h3>
            {ecdCapacity.hasCapacityWarning ? (
              <span
                data-testid="social-use-capacity-warning-badge"
                className="inline-flex items-center gap-1.5 rounded-full bg-state-error-bg text-state-error border border-state-error-border px-3 py-1 text-xs font-bold"
              >
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Capacity Warning — Parcel Space Exceeded</span>
              </span>
            ) : (
              <span
                data-testid="social-use-capacity-ok-badge"
                className="inline-flex items-center gap-1.5 rounded-full bg-state-success-bg text-state-success border border-state-success-border px-3 py-1 text-xs font-bold"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Within Parcel Space Envelope</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-lg border border-border-default bg-elevated p-3.5 space-y-1">
              <span className="text-[11px] font-medium text-fg-secondary block">
                Indoor Capacity ({ECD_MIN_INDOOR_SQM_PER_CHILD} m²/child)
              </span>
              <span
                data-testid="social-use-indoor-cap"
                className="text-xl font-bold font-mono text-fg-primary block"
              >
                {ecdCapacity.maxIndoorChildren} children
              </span>
              <span className="text-[11px] text-fg-secondary block">
                Permissible footprint: {ecdCapacity.permissibleFootprintM2.toLocaleString('en-ZA')} m²
              </span>
            </div>

            <div className="rounded-lg border border-border-default bg-elevated p-3.5 space-y-1">
              <span className="text-[11px] font-medium text-fg-secondary block">
                Outdoor Play ({ECD_MIN_OUTDOOR_SQM_PER_CHILD} m²/child)
              </span>
              <span
                data-testid="social-use-outdoor-cap"
                className="text-xl font-bold font-mono text-fg-primary block"
              >
                {ecdCapacity.maxOutdoorChildren} children
              </span>
              <span className="text-[11px] text-fg-secondary block">
                Open yard area: {ecdCapacity.openYardAreaM2.toLocaleString('en-ZA')} m²
              </span>
            </div>

            <div className="rounded-lg border border-border-default bg-elevated p-3.5 space-y-1">
              <span className="text-[11px] font-medium text-fg-secondary block">
                Max Recommended Capacity
              </span>
              <span
                data-testid="social-use-max-cap"
                className="text-xl font-bold font-mono text-fg-primary-tint block"
              >
                {ecdCapacity.maxRecommendedChildren} children
              </span>
              <span className="text-[11px] text-fg-secondary block">
                Parcel extent: {ecdCapacity.parcelAreaM2 > 0 ? `${ecdCapacity.parcelAreaM2.toLocaleString('en-ZA')} m²` : 'Unavailable'}
              </span>
            </div>
          </div>

          {ecdCapacity.warningMessage && (
            <div
              role="alert"
              className="rounded-lg border border-state-error-border bg-state-error-bg p-3 text-xs text-state-error font-medium flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{ecdCapacity.warningMessage}</span>
            </div>
          )}
        </div>
      )}

      {/* DMS Item 137 Parking Bay Readout */}
      <div className="rounded-lg border border-border-default bg-elevated p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-fg-primary flex items-center gap-2">
            <Car className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
            <span>DMS Item 137 Off-Street Parking Requirement</span>
          </h3>
          <span
            data-testid="social-use-parking-total"
            className="text-xs font-mono font-bold px-2.5 py-1 rounded-md bg-primary-tint text-fg-primary-tint border border-primary-tint"
          >
            {parkingSchedule.totalBaysRequired} bay{parkingSchedule.totalBaysRequired === 1 ? '' : 's'} required
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          {mode === 'ECD_CRECHE' ? (
            <>
              <div className="rounded border border-border-default bg-muted p-2.5">
                <span className="text-fg-secondary block text-[11px]">Stop-and-Drop Bays</span>
                <span
                  data-testid="social-use-stop-drop-bays"
                  className="font-mono font-bold text-fg-primary text-sm"
                >
                  {parkingSchedule.stopAndDropBays}
                </span>
              </div>
              <div className="rounded border border-border-default bg-muted p-2.5">
                <span className="text-fg-secondary block text-[11px]">Staff / Classroom Bays</span>
                <span className="font-mono font-bold text-fg-primary text-sm">
                  {parkingSchedule.staffOrPractitionerBays}
                </span>
              </div>
            </>
          ) : (
            <div className="rounded border border-border-default bg-muted p-2.5 sm:col-span-2">
              <span className="text-fg-secondary block text-[11px]">
                Practitioner &amp; Patient Bays ({parkingSchedule.ratioSummary})
              </span>
              <span
                data-testid="social-use-clinic-bays"
                className="font-mono font-bold text-fg-primary text-sm"
              >
                {parkingSchedule.staffOrPractitionerBays} bays ({safePractitionerCount} consulting room{safePractitionerCount === 1 ? '' : 's'})
              </span>
            </div>
          )}

          <div className="rounded border border-border-default bg-muted p-2.5">
            <span className="text-fg-secondary block text-[11px]">Policy Reference</span>
            <span className="font-mono text-[11px] font-semibold text-fg-primary">
              {parkingSchedule.policyReference}
            </span>
          </div>
        </div>

        <p className="text-xs text-fg-secondary">{parkingSchedule.rationale}</p>
      </div>

      {/* Statutory Pathways Summary */}
      {prerequisiteResult && prerequisiteResult.pathways.length > 0 && (
        <div className="space-y-2">
          {prerequisiteResult.pathways.map((pathway, idx) => (
            <div
              key={`${pathway.verdict}-${idx}`}
              className="rounded-lg border border-border-default bg-muted p-3 text-xs space-y-1"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-fg-primary">
                  {pathway.applicationType?.citation || pathway.schemeReference.citation}
                </span>
                <span className="font-mono text-[11px] text-fg-secondary">
                  {pathway.schemeReference.citation}
                </span>
              </div>
              {pathway.notes && <p className="text-fg-secondary">{pathway.notes}</p>}
            </div>
          ))}
        </div>
      )}

      {/* Mandatory Statutory Disclaimer */}
      <div
        data-testid="social-use-statutory-disclaimer"
        className="rounded-lg border border-border-default bg-muted p-3 text-[11px] text-fg-secondary flex items-start gap-2"
      >
        <Info className="w-4 h-4 text-fg-secondary shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong className="text-fg-primary">Statutory Advisory:</strong>{' '}
          {STATUTORY_DISCLAIMER} Indicative capacity and parking outputs do not replace formal
          municipal zoning, environmental health, or fire-safety certificates.
        </p>
      </div>
    </section>
  );
};
