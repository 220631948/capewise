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
 *   - Provide structured child-count (<=6, 7-34, 35+), floor-basis
 *     (single-storey vs multi-storey), and practitioner-count inputs
 *     with instant synchronous evaluation (zero network requests)
 *   - Evaluate CoCT DMS 2015 pathways, advisory operational review notices,
 *     Children's Act space norms, and DMS Item 137 parking via the single
 *     unified evaluateSocialFacilityCompliance() engine (fail-closed on
 *     unmapped or missing zoning)
 *   - Display transparent floor-basis, net-usable indoor ratio, and
 *     off-street parking/driveway outdoor yard deduction assumptions
 *   - Display the statutory indicative disclaimer on every evaluation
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
 *   - @/services/permitwise/SocialFacilityComplianceService
 *   - @/services/permitwise/dms2015RulesMatrix
 *   - @/services/ZoningEnvelopeMassingService
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: parcelId/sg26, zoningCode, parcelAreaM2, geometry?, erfNumber?, suburb?
 *   Output: Unified statutory verdict badge, advisory review notices, ECD
 *     indoor/outdoor capacity readout with deduction labels, and DMS Item 137
 *     parking bay schedule
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Wired directly to unified evaluateSocialFacilityCompliance()
 *     with floor-basis selector, advisory review notices, and transparent
 *     net-usable & parking deduction labels.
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
  evaluateSocialFacilityCompliance,
  type SocialFacilityComplianceEvaluation,
  type SocialFacilityParkingZone,
  type SocialFacilityType,
} from '@/services/permitwise/SocialFacilityComplianceService';
import {
  classifyEcdChildCountTier,
  type EcdScaleTier,
  type SocialUseIntentCategory,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  ECD_MIN_INDOOR_SQM_PER_CHILD,
  ECD_MIN_OUTDOOR_SQM_PER_CHILD,
  type SocialFacilityFloorBasis,
} from '@/services/ZoningEnvelopeMassingService';

export interface SocialUseCapacityScreenerCardProps {
  parcelId?: string | null;
  zoningCode?: string | null;
  parcelAreaM2?: number | null;
  geometry?: Polygon | MultiPolygon | null;
  erfNumber?: string | null;
  suburb?: string | null;
}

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

const PARKING_ZONE_OPTIONS: Array<{ value: SocialFacilityParkingZone; label: string }> = [
  { value: 'Standard', label: 'Standard Area (Full Item 137 bays)' },
  { value: 'PT1', label: 'PT1 (Public Transport 1 — Reduced)' },
  { value: 'PT2', label: 'PT2 (Public Transport 2 — Zero minimum)' },
];

const FLOOR_BASIS_OPTIONS: Array<{ value: SocialFacilityFloorBasis; label: string }> = [
  { value: 'single_storey', label: 'Single-storey footprint (Conservative default)' },
  { value: 'multi_storey', label: 'Multi-storey permissible GFA' },
];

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

function getVerdictBadgeMeta(evaluation: SocialFacilityComplianceEvaluation): {
  label: string;
  badgeClass: string;
  isPositive: boolean;
} {
  const isExceeded = evaluation.prerequisiteResult?.conditionAssessment === 'EXCEEDED';

  switch (evaluation.status) {
    case 'PERMITTED_PRIMARY':
      return {
        label: 'Primary Right (As-of-Right)',
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        isPositive: true,
      };
    case 'PERMITTED_ADDITIONAL':
      return {
        label: `Additional Use (${evaluation.applicableUseCategory})`,
        badgeClass: 'bg-state-info-bg text-state-info border border-state-info-border',
        isPositive: true,
      };
    case 'CONSENT_USE_REQUIRED':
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
    case 'PROHIBITED':
      return {
        label: 'Section 42(a) Rezoning Required',
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        isPositive: false,
      };
    case 'ZONING_UNAVAILABLE':
    default:
      return {
        label: 'Zoning Unavailable (Fail-Closed)',
        badgeClass: 'bg-muted text-fg-secondary border border-border-default',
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
  const [parkingZone, setParkingZone] = useState<SocialFacilityParkingZone>('Standard');
  const [floorBasis, setFloorBasis] = useState<SocialFacilityFloorBasis>('single_storey');

  const safeAreaM2 =
    typeof parcelAreaM2 === 'number' && Number.isFinite(parcelAreaM2) && parcelAreaM2 > 0
      ? parcelAreaM2
      : null;

  const safeChildCount = Number.isFinite(childCount) ? Math.max(0, Math.floor(childCount)) : 0;
  const safePractitionerCount = Number.isFinite(practitionerCount)
    ? Math.max(0, Math.floor(practitionerCount))
    : 0;

  const ecdTier = useMemo(() => classifyEcdChildCountTier(safeChildCount), [safeChildCount]);

  const facilityType: SocialFacilityType =
    mode === 'ECD_CRECHE'
      ? 'ecd'
      : clinicSubtype === 'Medical consulting rooms'
        ? 'medical_consulting_rooms'
        : 'clinic';

  // Single unified synchronous evaluation (zero network requests)
  const evaluation = useMemo(() => {
    const baseInput = {
      sg26: String(parcelId || 'C0160000000000000000000000'),
      zoningCode: zoningCode ?? null,
      facilityType,
      parcelAreaM2: safeAreaM2,
      parkingZone,
      childCount: safeChildCount,
      consultingRooms: safePractitionerCount,
      floorBasis,
    };

    try {
      return evaluateSocialFacilityCompliance({
        ...baseInput,
        geometry: geometry ?? null,
      });
    } catch {
      return evaluateSocialFacilityCompliance(baseInput);
    }
  }, [
    parcelId,
    zoningCode,
    facilityType,
    safeAreaM2,
    parkingZone,
    safeChildCount,
    safePractitionerCount,
    floorBasis,
    geometry,
  ]);

  const hasVerifiedZoning = evaluation.status !== 'ZONING_UNAVAILABLE';
  const verdictBadge = getVerdictBadgeMeta(evaluation);
  const prerequisiteResult = evaluation.prerequisiteResult;
  const primaryPathway = prerequisiteResult?.pathways?.[0] ?? null;
  const spaceNorms = evaluation.spaceNorms;
  const parkingSchedule = evaluation.parking;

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
              : 'bg-muted text-fg-primary border-border-control hover:bg-elevated'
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
              : 'bg-muted text-fg-primary border-border-control hover:bg-elevated'
          }`}
        >
          <Stethoscope className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Primary Clinic / Consulting Rooms</span>
        </button>
      </div>

      {/* Structured Parameter Inputs */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-lg border border-border-default bg-muted p-4">
        {mode === 'ECD_CRECHE' ? (
          <div className="space-y-3">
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
                        : 'bg-elevated text-fg-secondary border-border-control hover:text-fg-primary'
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

            <div className="space-y-1.5">
              <label
                htmlFor="social-screener-floor-basis"
                className="block text-xs font-semibold text-fg-primary"
              >
                Indoor Floor Basis
              </label>
              <select
                id="social-screener-floor-basis"
                data-testid="social-use-floor-basis-select"
                value={floorBasis}
                onChange={(e) => setFloorBasis(e.target.value as SocialFacilityFloorBasis)}
                className="w-full min-h-[44px] rounded-md border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {FLOOR_BASIS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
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
                        : 'bg-elevated text-fg-secondary border-border-control hover:text-fg-primary'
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
            onChange={(e) => setParkingZone(e.target.value as SocialFacilityParkingZone)}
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
                {hasVerifiedZoning && prerequisiteResult
                  ? `${prerequisiteResult.zoning.code} (${prerequisiteResult.zoning.category})`
                  : 'Unverified'}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-fg-secondary font-medium">Resolved Statutory Use</span>
              <span className="font-semibold text-fg-primary">
                {evaluation.applicableUseCategory !== 'None'
                  ? evaluation.applicableUseCategory
                  : mode === 'ECD_CRECHE'
                    ? 'Place of instruction'
                    : clinicSubtype}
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

      {/* Advisory Operational Review Notices (Primary Right at Large Scale) */}
      {evaluation.advisoryNotices.length > 0 && (
        <div
          data-testid="social-use-advisory-notices"
          className="rounded-lg border border-state-info-border bg-state-info-bg p-3.5 text-xs text-fg-primary space-y-1.5"
        >
          <div className="flex items-center gap-1.5 font-semibold text-state-info">
            <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Advisory Operational Review Notice (Primary Right Preserved)</span>
          </div>
          <ul className="list-disc pl-5 space-y-1 text-fg-primary">
            {evaluation.advisoryNotices.map((notice, idx) => (
              <li key={idx}>{notice}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Deterministic ECD Indoor / Outdoor Capacity Readout */}
      {mode === 'ECD_CRECHE' && spaceNorms && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-fg-primary">
              Parcel Space Capacity (Children&apos;s Act &amp; DMS Item 25 Norms)
            </h3>
            {!spaceNorms.overallCompliant ? (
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
                {spaceNorms.maxChildrenByIndoor} children
              </span>
              <span className="text-[11px] text-fg-secondary block">
                Net usable: {spaceNorms.availableIndoorSqm.toLocaleString('en-ZA')} m² ({Math.round(spaceNorms.netIndoorUsableRatio * 100)}% of {spaceNorms.grossIndoorBasisM2.toLocaleString('en-ZA')} m² {spaceNorms.floorBasis === 'multi_storey' ? 'multi-storey GFA' : 'single-storey footprint'})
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
                {spaceNorms.maxChildrenByOutdoor} children
              </span>
              <span className="text-[11px] text-fg-secondary block">
                Net play yard: {spaceNorms.availableOutdoorSqm.toLocaleString('en-ZA')} m² ({spaceNorms.openYardAreaM2.toLocaleString('en-ZA')} m² yard − {spaceNorms.parkingDeductionM2.toLocaleString('en-ZA')} m² parking)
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
                {spaceNorms.maxCompliantChildren} children
              </span>
              <span className="text-[11px] text-fg-secondary block">
                Parcel extent: {spaceNorms.parcelAreaM2 > 0 ? `${spaceNorms.parcelAreaM2.toLocaleString('en-ZA')} m²` : 'Unavailable'}
              </span>
            </div>
          </div>

          <p
            data-testid="social-use-assumptions-summary"
            className="text-[11px] text-fg-secondary"
          >
            <strong className="text-fg-primary">Area-Deduction Basis:</strong>{' '}
            {spaceNorms.assumptionsSummary}
          </p>

          {spaceNorms.warningMessage && (
            <div
              role="alert"
              className="rounded-lg border border-state-error-border bg-state-error-bg p-3 text-xs text-state-error font-medium flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{spaceNorms.warningMessage}</span>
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
          {parkingSchedule && (
            <span
              data-testid="social-use-parking-total"
              className="text-xs font-mono font-bold px-2.5 py-1 rounded-md bg-primary-tint text-fg-primary-tint border border-primary-tint"
            >
              {parkingSchedule.totalBaysRequired} bay{parkingSchedule.totalBaysRequired === 1 ? '' : 's'} required
            </span>
          )}
        </div>

        {parkingSchedule ? (
          <>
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
                    <span className="text-fg-secondary block text-[11px]">
                      {parkingSchedule.useCategory === 'HOME_CHILD_CARE'
                        ? 'Base Dwelling Bays'
                        : 'Staff / Classroom Bays'}
                    </span>
                    <span
                      data-testid="social-use-staff-bays"
                      className="font-mono font-bold text-fg-primary text-sm"
                    >
                      {parkingSchedule.useCategory === 'HOME_CHILD_CARE'
                        ? parkingSchedule.baseDwellingBays
                        : parkingSchedule.staffOrPractitionerBays}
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
          </>
        ) : (
          <p className="text-xs text-fg-secondary">
            Confirm parcel base zoning to calculate DMS Item 137 parking bays.
          </p>
        )}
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
          {evaluation.statutoryDisclaimer}
        </p>
      </div>
    </section>
  );
};
