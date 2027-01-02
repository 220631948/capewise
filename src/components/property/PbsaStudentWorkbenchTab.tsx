/**
 * ============================================================
 * FILE: src/components/property/PbsaStudentWorkbenchTab.tsx
 * PURPOSE:
 *   Lazy-loaded Purpose-Built Student Accommodation (PBSA) Parcel Screener
 *   and NSFAS Bed-Yield Calculator tab mounted inside ParcelDetailPage
 *   (/app/parcel/:parcelId).
 *
 * RESPONSIBILITIES:
 *   - Evaluate 5, 10, and 15-minute pedestrian campus catchments (UCT, CPUT,
 *     UWC, Stellenbosch University) via routed accessibility scorecards without
 *     synthesizing radial buffers when routing is offline or times out
 *   - Evaluate deterministic CoCT DMS 2015 Boarding house & Institution rights
 *     and DMS Item 137 parking bays (separate habitable rooms vs total beds) via
 *     PbsaComplianceService (fail-closed on missing/unknown zoning)
 *   - Provide an optional, fail-closed DHET GN 897 of 2015 room-size and shared
 *     ablution norms screener without fabricating default inputs
 *   - Provide fail-closed academic-year per-bed yield underwriting and
 *     user-configurable NSFAS rent cap variance via calculatePbsaBedYield()
 *     without fabricating default caps or yields
 *   - Display mandatory Planning Profession Act 36 of 2002 Section 41
 *     safe-harbor notice and NSFAS user-supplied cap disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Secondary parcel-detail tab panel loaded on demand via React.lazy() in
 *   ParcelDetailPage.tsx so initial summary-tab visits remain lightweight.
 *
 * KEY ELEMENTS:
 *   - PbsaStudentWorkbenchTab (named React.FC export)
 *   - PbsaStudentWorkbenchTabProps
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/PbsaComplianceService
 *   - @/services/pbsaYieldService
 *   - @/services/urban/PbsaCampusCatchmentService
 *   - @/types/accessibilityScorecard, @/types/spatial
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/utils/formatters (formatZar)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: parcelId, zoningCode, officialRollValue, erfNumber, suburb, origin
 *   Output: Interactive PBSA campus catchment, DMS 2015 compliance & Item 137
 *     parking schedule, and fail-closed NSFAS academic-year per-bed yield model
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Separated Habitable Rooms and Total Beds inputs and added
 *     fail-closed DHET GN 897 of 2015 Student Housing Norms Check card.
 *   - 2026-12-30: Created mirroring StrHospitalityWorkbenchTab for PBSA
 *     parcel screening and NSFAS per-bed yield underwriting.
 *
 * AI AGENT NOTES:
 *   - Use only semantic design tokens (bg-canvas, bg-elevated, bg-muted,
 *     text-fg-primary, text-fg-secondary, border-border-default, state-*,
 *     primary-*, focus-ring). Zero raw hex colors or slate/zinc/white/black.
 *   - Never fabricate default NSFAS caps, rent benchmarks, or zoning codes.
 *   - Never synthesize radial catchment buffers when Valhalla is unavailable.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bus,
  Calculator,
  Car,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  GraduationCap,
  Info,
  RefreshCw,
  Scale,
  ShieldAlert,
  Train,
  TrendingUp,
} from 'lucide-react';
import {
  DHET_MIN_DOUBLE_ROOM_AREA_SQM,
  DHET_MIN_SINGLE_ROOM_AREA_SQM,
  DHET_STUDENTS_PER_ABLUTION_FIXTURE,
  evaluateDhetStudentHousingNorms,
  evaluatePbsaCompliance,
  type DhetNormsOverallStatus,
  type PbsaComplianceStatus,
  type PbsaParkingZone,
  type PbsaRequestedUse,
} from '@/services/permitwise/PbsaComplianceService';
import { calculatePbsaBedYield } from '@/services/pbsaYieldService';
import {
  evaluateCampusCatchmentFromScorecard,
  PBSA_GIS_SOURCE_ENDPOINTS,
  type PbsaCampusCatchmentResult,
} from '@/services/urban/PbsaCampusCatchmentService';
import { WESTERN_CAPE_UNIVERSITY_CAMPUSES } from '@/services/urban/LocalAmenityCatalog';
import { isValidWgs84Coord, nullIslandGuard, type Wgs84Coord } from '@/types/spatial';
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { formatZar } from '@/utils/formatters';

export interface PbsaStudentWorkbenchTabProps {
  parcelId?: string | null;
  zoningCode?: string | null;
  officialRollValue?: number | null;
  erfNumber?: string | null;
  suburb?: string | null;
  origin?: Wgs84Coord | null;
  /** Optional precomputed catchment result (used by tests or host prefetch). */
  initialCatchment?: PbsaCampusCatchmentResult | null;
}

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

const PARKING_AREA_OPTIONS: Array<{ value: PbsaParkingZone; label: string }> = [
  { value: 'Standard', label: 'Standard Area (Full DMS Item 137 bays)' },
  { value: 'PT1', label: 'PT1 (Public Transport 1 — Reduced ratio)' },
  { value: 'PT2', label: 'PT2 (Public Transport 2 — Zero minimum bays)' },
];

const REQUESTED_USE_OPTIONS: Array<{ value: PbsaRequestedUse; label: string }> = [
  { value: 'Auto', label: 'Auto (Best statutory pathway)' },
  { value: 'Boarding house', label: 'Boarding house (Per habitable room)' },
  { value: 'Institution', label: 'Institution / Student residence (Per bed)' },
];

function getVerdictStyle(status: PbsaComplianceStatus): {
  badgeClass: string;
  label: string;
} {
  switch (status) {
    case 'PERMITTED_PRIMARY':
      return {
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        label: 'Primary Right',
      };
    case 'CONSENT_USE_REQUIRED':
      return {
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        label: 'Consent Use Required (Section 42(i))',
      };
    case 'PROHIBITED':
      return {
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Rezoning Required (Section 42(a))',
      };
    case 'ZONING_UNAVAILABLE':
    default:
      return {
        badgeClass: 'bg-muted text-fg-secondary border border-border-default',
        label: 'Zoning Unavailable (Fail-Closed)',
      };
  }
}

function getDhetStatusStyle(status: DhetNormsOverallStatus): {
  badgeClass: string;
  label: string;
} {
  switch (status) {
    case 'COMPLIANT':
      return {
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        label: 'Compliant (DHET GN 897)',
      };
    case 'NON_COMPLIANT':
      return {
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Non-Compliant',
      };
    case 'INPUTS_REQUIRED':
    default:
      return {
        badgeClass: 'bg-muted text-fg-secondary border border-border-default',
        label: 'Inputs Required',
      };
  }
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function isOriginSafe(origin: Wgs84Coord | null | undefined): origin is Wgs84Coord {
  if (!origin || !isValidWgs84Coord(origin)) return false;
  try {
    nullIslandGuard(origin);
    return true;
  } catch {
    return false;
  }
}

export const PbsaStudentWorkbenchTab: React.FC<PbsaStudentWorkbenchTabProps> = ({
  parcelId,
  zoningCode,
  officialRollValue,
  erfNumber,
  suburb,
  origin,
  initialCatchment = null,
}) => {
  // 1. Campus catchment state (fail-closed, routed via Valhalla when available)
  const [catchment, setCatchment] = useState<PbsaCampusCatchmentResult | null>(initialCatchment);
  const [isLoadingCatchment, setIsLoadingCatchment] = useState<boolean>(false);

  const validOrigin = useMemo(() => (isOriginSafe(origin) ? origin : null), [origin]);

  const fetchCampusCatchment = useCallback(async () => {
    if (!validOrigin || !parcelId) {
      setCatchment({
        parcelSg26: parcelId || 'UNKNOWN',
        status: 'unavailable',
        campuses: [],
        campusesWithin15Min: [],
        nearestWalkableCampus: null,
        transitWithin15Min: null,
        gisSources: PBSA_GIS_SOURCE_ENDPOINTS,
        provenance: {
          networkVersion: 'unavailable',
          evidenceTier: 'unavailable',
        },
        unavailableReason:
          'Verified EPSG:4326 parcel coordinates are required before querying pedestrian campus catchments.',
      });
      return;
    }

    setIsLoadingCatchment(true);
    try {
      const response = await fetchWithAuthRetry('/api/accessibility/scorecard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: parcelId,
          origin: validOrigin,
        }),
      });

      if (!response.ok) {
        setCatchment({
          parcelSg26: parcelId,
          status: 'unavailable',
          campuses: [],
          campusesWithin15Min: [],
          nearestWalkableCampus: null,
          transitWithin15Min: null,
          gisSources: PBSA_GIS_SOURCE_ENDPOINTS,
          provenance: {
            networkVersion: 'unavailable',
            evidenceTier: 'unavailable',
          },
          unavailableReason: `Pedestrian routing service returned HTTP ${response.status}. No synthetic radial catchment was generated.`,
        });
        return;
      }

      const scorecard = (await response.json()) as AccessibilityScorecard;
      setCatchment(evaluateCampusCatchmentFromScorecard(scorecard));
    } catch {
      setCatchment({
        parcelSg26: parcelId,
        status: 'unavailable',
        campuses: [],
        campusesWithin15Min: [],
        nearestWalkableCampus: null,
        transitWithin15Min: null,
        gisSources: PBSA_GIS_SOURCE_ENDPOINTS,
        provenance: {
          networkVersion: 'unavailable',
          evidenceTier: 'unavailable',
        },
        unavailableReason:
          'Pedestrian routing service is currently unreachable; no synthetic radial catchment was generated.',
      });
    } finally {
      setIsLoadingCatchment(false);
    }
  }, [parcelId, validOrigin]);

  useEffect(() => {
    if (initialCatchment !== null) {
      setCatchment(initialCatchment);
      return;
    }
    void fetchCampusCatchment();
  }, [initialCatchment, fetchCampusCatchment]);

  // 2. DMS 2015 Compliance & Item 137 Parking controls (separate habitable rooms vs total beds)
  const [habitableRooms, setHabitableRooms] = useState<number>(20);
  const [totalBeds, setTotalBeds] = useState<number>(40);
  const [requestedUse, setRequestedUse] = useState<PbsaRequestedUse>('Auto');
  const [parkingZone, setParkingZone] = useState<PbsaParkingZone>('Standard');

  const compliance = useMemo(
    () =>
      evaluatePbsaCompliance({
        zoningCode,
        habitableRooms,
        beds: totalBeds,
        requestedUse,
        parkingZone,
      }),
    [zoningCode, habitableRooms, totalBeds, requestedUse, parkingZone]
  );

  // 2b. Fail-closed DHET GN 897 of 2015 student housing norms inputs (blank by default — never fabricated)
  const [dhetSingleRoomAreaInput, setDhetSingleRoomAreaInput] = useState<string>('');
  const [dhetDoubleRoomAreaInput, setDhetDoubleRoomAreaInput] = useState<string>('');
  const [dhetStudentCountInput, setDhetStudentCountInput] = useState<string>('');
  const [dhetToiletsInput, setDhetToiletsInput] = useState<string>('');
  const [dhetShowersInput, setDhetShowersInput] = useState<string>('');
  const [dhetBasinsInput, setDhetBasinsInput] = useState<string>('');

  const dhetEvaluation = useMemo(
    () =>
      evaluateDhetStudentHousingNorms({
        singleRoomAreaSqm: parseOptionalNumber(dhetSingleRoomAreaInput),
        doubleRoomAreaSqm: parseOptionalNumber(dhetDoubleRoomAreaInput),
        studentCount: parseOptionalNumber(dhetStudentCountInput),
        toilets: parseOptionalNumber(dhetToiletsInput),
        showers: parseOptionalNumber(dhetShowersInput),
        basins: parseOptionalNumber(dhetBasinsInput),
      }),
    [
      dhetSingleRoomAreaInput,
      dhetDoubleRoomAreaInput,
      dhetStudentCountInput,
      dhetToiletsInput,
      dhetShowersInput,
      dhetBasinsInput,
    ]
  );

  const dhetStyle = getDhetStatusStyle(dhetEvaluation.status);

  // 3. Valuation basis (official roll value or user-supplied indicative valuation)
  const hasOfficialValuation =
    typeof officialRollValue === 'number' &&
    Number.isFinite(officialRollValue) &&
    officialRollValue > 0;
  const [customValuationInput, setCustomValuationInput] = useState<string>('');

  const parsedCustomValuation = parseOptionalNumber(customValuationInput);
  const effectiveValuationZar = hasOfficialValuation
    ? officialRollValue!
    : parsedCustomValuation !== null &&
        Number.isFinite(parsedCustomValuation) &&
        parsedCustomValuation > 0
      ? parsedCustomValuation
      : null;

  // 4. Fail-closed NSFAS academic-year per-bed yield inputs (all blank initially — never fabricated)
  const [bedCountInput, setBedCountInput] = useState<string>('');
  const [monthlyRentInput, setMonthlyRentInput] = useState<string>('');
  const [academicMonthsInput, setAcademicMonthsInput] = useState<string>('');
  const [opexRatioInput, setOpexRatioInput] = useState<string>('');
  const [nsfasCapInput, setNsfasCapInput] = useState<string>('');

  const yieldEvaluation = useMemo(
    () =>
      calculatePbsaBedYield({
        marketValueZar: effectiveValuationZar ?? 0,
        bedCount: parseOptionalNumber(bedCountInput),
        monthlyRentPerBedZar: parseOptionalNumber(monthlyRentInput),
        academicMonths: parseOptionalNumber(academicMonthsInput),
        operatingExpenseRatioPct: parseOptionalNumber(opexRatioInput),
        nsfasAnnualCapZar: parseOptionalNumber(nsfasCapInput),
      }),
    [
      effectiveValuationZar,
      bedCountInput,
      monthlyRentInput,
      academicMonthsInput,
      opexRatioInput,
      nsfasCapInput,
    ]
  );

  const verdictStyle = getVerdictStyle(compliance.status);

  return (
    <div className="space-y-6 bg-canvas text-fg-primary">
      {/* Section 1: Campus Catchment & Transit Proximity */}
      <section
        aria-labelledby="pbsa-catchment-heading"
        className="bg-elevated rounded-lg border border-border-default p-6 shadow-sm space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="pbsa-catchment-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <GraduationCap className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
              <span>University Campus Catchment &amp; Transit Proximity</span>
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              5, 10, and 15-minute routed pedestrian catchments across UCT, CPUT, UWC, and
              Stellenbosch University{erfNumber ? ` for ERF ${erfNumber}` : ''}
              {suburb ? ` (${suburb})` : ''}.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {catchment && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold border ${
                  catchment.status === 'available'
                    ? 'bg-state-success-bg text-state-success border-state-success-border'
                    : catchment.status === 'timeout'
                      ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                      : 'bg-muted text-fg-secondary border-border-default'
                }`}
              >
                <Compass className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {catchment.status === 'available'
                    ? 'Routed Catchment Available'
                    : catchment.status === 'timeout'
                      ? 'Routing Timeout'
                      : 'Routing Unavailable'}
                </span>
              </span>
            )}
            <button
              type="button"
              onClick={() => void fetchCampusCatchment()}
              disabled={isLoadingCatchment}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3 py-2 text-xs font-semibold text-fg-primary hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${isLoadingCatchment ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {isLoadingCatchment ? (
          <div className="rounded-lg border border-border-default bg-muted/50 p-4 text-xs text-fg-secondary animate-pulse">
            Querying pedestrian routing network for 5, 10, and 15-minute campus catchments...
          </div>
        ) : catchment && catchment.status === 'available' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-lg border border-border-default bg-canvas p-4">
                <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                  Nearest Walkable Campus
                </p>
                <p className="mt-1 text-base font-bold text-fg-primary">
                  {catchment.nearestWalkableCampus
                    ? catchment.nearestWalkableCampus.campusName
                    : 'None within 15-min walk'}
                </p>
                <p className="text-xs font-mono text-fg-secondary mt-0.5">
                  {catchment.nearestWalkableCampus
                    ? `${catchment.nearestWalkableCampus.walkBandMinutes}-min pedestrian contour (${catchment.nearestWalkableCampus.institution})`
                    : 'Verify shuttle or public transit corridor'}
                </p>
              </div>

              <div className="rounded-lg border border-border-default bg-canvas p-4">
                <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider flex items-center gap-1.5">
                  <Bus className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                  <span>MyCiTi Stops (15-min walk)</span>
                </p>
                <p className="mt-1 text-2xl font-extrabold font-mono text-fg-primary">
                  {catchment.transitWithin15Min?.mycitiBusStops15Min ?? 0}
                </p>
                <p className="text-xs text-fg-secondary">
                  Transit Score:{' '}
                  <span className="font-mono font-semibold">
                    {catchment.transitWithin15Min?.transitScore15Min ?? 'N/A'}
                  </span>
                </p>
              </div>

              <div className="rounded-lg border border-border-default bg-canvas p-4">
                <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider flex items-center gap-1.5">
                  <Train className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                  <span>Rail Stations (15-min walk)</span>
                </p>
                <p className="mt-1 text-2xl font-extrabold font-mono text-fg-primary">
                  {catchment.transitWithin15Min?.railStations15Min ?? 0}
                </p>
                <p className="text-xs text-fg-secondary">
                  Walk Score:{' '}
                  <span className="font-mono font-semibold">
                    {catchment.transitWithin15Min?.walkScore15Min ?? 'N/A'}
                  </span>
                </p>
              </div>
            </div>

            {catchment.campusesWithin15Min.length > 0 && (
              <div className="rounded-lg border border-border-default bg-canvas p-4 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  Campuses Within 15-Minute Pedestrian Isochrone
                </h3>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {catchment.campusesWithin15Min.map((campus) => (
                    <li
                      key={campus.id}
                      className="flex items-center justify-between gap-2 rounded border border-border-default bg-elevated px-3 py-2"
                    >
                      <span className="font-medium text-fg-primary">{campus.campusName}</span>
                      <span className="font-mono text-xs font-bold text-state-success">
                        {campus.walkBandMinutes} min
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div
            role="status"
            className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 flex items-start gap-3 text-xs text-state-warning"
          >
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-bold">
                Campus Catchment {catchment?.status === 'timeout' ? 'Timed Out' : 'Unavailable'} —
                No Synthetic Radial Buffer Generated
              </p>
              <p>
                {catchment?.unavailableReason ||
                  'Pedestrian routing service is offline. CapeWise fails closed rather than drawing unrouted radial circles.'}
              </p>
              <p className="text-[11px] text-fg-secondary pt-1">
                Tracked Western Cape anchors ({WESTERN_CAPE_UNIVERSITY_CAMPUSES.length}): UCT,
                CPUT, UWC, and Stellenbosch University.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Section 2: DMS 2015 Boarding House / Institution Compliance & Item 137 Parking */}
      <section
        aria-labelledby="pbsa-compliance-heading"
        className="bg-elevated rounded-lg border border-border-default p-6 shadow-sm space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="pbsa-compliance-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <Scale className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
              <span>DMS 2015 Student Accommodation Compliance &amp; Item 137 Parking</span>
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              Deterministic CoCT DMS 2015 Boarding house and Institution rights matrix with Standard,
              PT1, and PT2 off-street parking schedules.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${verdictStyle.badgeClass}`}
          >
            {compliance.status === 'PERMITTED_PRIMARY' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{verdictStyle.label}</span>
          </span>
        </div>

        {/* Interactive Compliance & Parking Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label
              htmlFor="pbsa-habitable-rooms"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Habitable Rooms (Boarding House)
            </label>
            <input
              id="pbsa-habitable-rooms"
              type="number"
              min={1}
              max={1000}
              step={1}
              value={habitableRooms}
              onChange={(e) => {
                const next = Math.max(1, Math.min(1000, Math.floor(Number(e.target.value) || 1)));
                setHabitableRooms(next);
              }}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-total-beds"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Total Beds (Institution)
            </label>
            <input
              id="pbsa-total-beds"
              type="number"
              min={1}
              max={5000}
              step={1}
              value={totalBeds}
              onChange={(e) => {
                const next = Math.max(1, Math.min(5000, Math.floor(Number(e.target.value) || 1)));
                setTotalBeds(next);
              }}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-use-pathway"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              DMS 2015 Use Classification
            </label>
            <select
              id="pbsa-use-pathway"
              value={requestedUse}
              onChange={(e) => setRequestedUse(e.target.value as PbsaRequestedUse)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {REQUESTED_USE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="pbsa-parking-area"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              DMS Item 137 Parking Area
            </label>
            <select
              id="pbsa-parking-area"
              value={parkingZone}
              onChange={(e) => setParkingZone(e.target.value as PbsaParkingZone)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {PARKING_AREA_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Verdict & Parking Summary */}
        {compliance.status === 'ZONING_UNAVAILABLE' ? (
          <div
            role="status"
            className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 flex items-start gap-3 text-sm text-state-warning"
          >
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-bold">Zoning Unavailable — Fail-Closed Screening</p>
              <p className="text-xs">{compliance.summary}</p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg border border-border-default bg-canvas p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  Statutory Classification
                </span>
                <span className="font-mono text-xs font-bold text-primary-700 dark:text-primary-400">
                  Zone: {compliance.zoningCode}
                </span>
              </div>
              <p className="text-sm font-semibold text-fg-primary">
                {compliance.applicableUseCategory}
              </p>
              <p className="text-xs text-fg-secondary leading-relaxed">{compliance.summary}</p>
              <div className="pt-2 border-t border-border-default text-[11px] font-mono text-fg-secondary space-y-0.5">
                <p>
                  Boarding house: {compliance.boardingHouseRight} • Institution:{' '}
                  {compliance.institutionRight}
                </p>
                <p>By-law Reference: {compliance.policyReference}</p>
                <p>Application Pathway: {compliance.requiredApplication}</p>
              </div>
            </div>

            <div className="rounded-lg border border-border-default bg-canvas p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                  <Car className="w-4 h-4 text-primary-600" aria-hidden="true" />
                  <span>DMS Item 137 Off-Street Parking</span>
                </span>
                <span className="font-mono text-xs font-semibold text-fg-secondary">
                  {parkingZone}
                </span>
              </div>
              {compliance.parking ? (
                <>
                  <p className="text-2xl font-extrabold font-mono text-fg-primary">
                    {compliance.parking.totalBaysRequired}{' '}
                    <span className="text-sm font-semibold text-fg-secondary">
                      {compliance.parking.totalBaysRequired === 1
                        ? 'bay required'
                        : 'bays required'}
                    </span>
                  </p>
                  <p className="text-xs text-fg-secondary">{compliance.parking.rationale}</p>
                  <p className="text-[11px] font-mono text-fg-secondary">
                    Ratio: {compliance.parking.ratioPerUnit} bays / {compliance.parking.unitBasis} •{' '}
                    {compliance.parking.policyReference}
                  </p>
                </>
              ) : (
                <p className="text-xs text-fg-secondary">
                  Parking bays unavailable without verified zoning classification.
                </p>
              )}
            </div>
          </div>
        )}

        {compliance.conditions.length > 0 && (
          <div className="rounded-lg border border-border-default bg-canvas p-3.5 space-y-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              Statutory Conditions &amp; Requirements
            </h3>
            <ul className="space-y-1 text-xs text-fg-secondary">
              {compliance.conditions.map((cond, idx) => (
                <li key={idx}>• {cond}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Section 2b: Optional Fail-Closed DHET GN 897 of 2015 Student Housing Norms Check */}
      <section
        aria-labelledby="pbsa-dhet-norms-heading"
        className="bg-elevated rounded-lg border border-border-default p-6 shadow-sm space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="pbsa-dhet-norms-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <ClipboardCheck className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
              <span>DHET GN 897 of 2015 Student Housing Norms Check</span>
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              Optional accreditation pre-screen against DHET minimum single-room (
              {DHET_MIN_SINGLE_ROOM_AREA_SQM} m²), double-room ({DHET_MIN_DOUBLE_ROOM_AREA_SQM} m²),
              and 1:{DHET_STUDENTS_PER_ABLUTION_FIXTURE} shared ablution ratios. All fields fail
              closed until entered.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${dhetStyle.badgeClass}`}
          >
            {dhetEvaluation.status === 'COMPLIANT' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{dhetStyle.label}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label
              htmlFor="pbsa-dhet-single-area"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Single Room Area (m²)
            </label>
            <input
              id="pbsa-dhet-single-area"
              type="number"
              min={0}
              step={0.5}
              value={dhetSingleRoomAreaInput}
              onChange={(e) => setDhetSingleRoomAreaInput(e.target.value)}
              placeholder={`Min ${DHET_MIN_SINGLE_ROOM_AREA_SQM} m²`}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-dhet-double-area"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Double Room Area (m²)
            </label>
            <input
              id="pbsa-dhet-double-area"
              type="number"
              min={0}
              step={0.5}
              value={dhetDoubleRoomAreaInput}
              onChange={(e) => setDhetDoubleRoomAreaInput(e.target.value)}
              placeholder={`Min ${DHET_MIN_DOUBLE_ROOM_AREA_SQM} m²`}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-dhet-student-count"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Students (Shared Ablutions)
            </label>
            <input
              id="pbsa-dhet-student-count"
              type="number"
              min={1}
              step={1}
              value={dhetStudentCountInput}
              onChange={(e) => setDhetStudentCountInput(e.target.value)}
              placeholder="e.g. 40"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-dhet-toilets"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Shared Toilets
            </label>
            <input
              id="pbsa-dhet-toilets"
              type="number"
              min={0}
              step={1}
              value={dhetToiletsInput}
              onChange={(e) => setDhetToiletsInput(e.target.value)}
              placeholder="1 per 5 students"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-dhet-showers"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Shared Showers
            </label>
            <input
              id="pbsa-dhet-showers"
              type="number"
              min={0}
              step={1}
              value={dhetShowersInput}
              onChange={(e) => setDhetShowersInput(e.target.value)}
              placeholder="1 per 5 students"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-dhet-basins"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Shared Wash Basins
            </label>
            <input
              id="pbsa-dhet-basins"
              type="number"
              min={0}
              step={1}
              value={dhetBasinsInput}
              onChange={(e) => setDhetBasinsInput(e.target.value)}
              placeholder="1 per 5 students"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>
        </div>

        {dhetEvaluation.assessedCount === 0 ? (
          <div
            role="status"
            className="rounded-lg border border-border-default bg-muted/60 p-4 flex items-start gap-3 text-xs text-fg-secondary"
          >
            <ClipboardCheck className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold text-fg-primary">
                Inputs Required — {dhetEvaluation.citation}
              </p>
              <p>{dhetEvaluation.summary}</p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-fg-secondary">{dhetEvaluation.summary}</p>
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              {dhetEvaluation.findings.map((finding) => {
                const badgeClass =
                  finding.status === 'PASS'
                    ? 'bg-state-success-bg text-state-success border-state-success-border'
                    : finding.status === 'FAIL'
                      ? 'bg-state-error-bg text-state-error border-state-error-border'
                      : 'bg-muted text-fg-secondary border-border-default';
                const statusText =
                  finding.status === 'PASS'
                    ? 'Pass'
                    : finding.status === 'FAIL'
                      ? 'Fail'
                      : 'Inputs Required';
                return (
                  <li
                    key={finding.id}
                    className="rounded-lg border border-border-default bg-canvas p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-fg-primary">{finding.label}</span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${badgeClass}`}
                      >
                        {statusText}
                      </span>
                    </div>
                    <p className="text-fg-secondary leading-relaxed">{finding.detail}</p>
                  </li>
                );
              })}
            </ul>
            <p className="text-[11px] font-mono text-fg-secondary">
              Statutory Basis: {dhetEvaluation.fullCitation}
            </p>
          </div>
        )}
      </section>

      {/* Section 3: Fail-Closed Academic-Year Per-Bed NSFAS Yield Calculator */}
      <section
        aria-labelledby="pbsa-yield-heading"
        className="bg-elevated rounded-lg border border-border-default p-6 shadow-sm space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="pbsa-yield-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <TrendingUp className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
              <span>NSFAS Academic-Year Per-Bed Yield Underwriting</span>
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              Fail-closed student accommodation underwriting. Enter your bed count, rent, academic
              months, operating expense ratio, and optional NSFAS annual cap — no benchmarks or caps
              are fabricated.
            </p>
          </div>
          <span className="font-mono text-xs font-semibold text-fg-secondary bg-muted border border-border-default rounded px-2.5 py-1">
            {hasOfficialValuation
              ? `Roll Value: ${formatZar(officialRollValue!, WHOLE_ZAR_OPTIONS)}`
              : 'Roll Value Unavailable'}
          </span>
        </div>

        {!hasOfficialValuation && (
          <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 space-y-2.5">
            <p className="text-xs font-semibold text-state-warning">
              Official municipal valuation is unavailable for this parcel. Enter an indicative
              property or development cost below to compute implied cap rate and municipal rates
              impact (no value is assumed automatically).
            </p>
            <div className="max-w-xs">
              <label
                htmlFor="pbsa-custom-valuation"
                className="block text-xs font-semibold text-fg-primary mb-1"
              >
                Indicative Property Valuation / Capex (ZAR)
              </label>
              <input
                id="pbsa-custom-valuation"
                type="number"
                min={1}
                step={100000}
                value={customValuationInput}
                onChange={(e) => setCustomValuationInput(e.target.value)}
                placeholder="e.g. 12000000"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>
          </div>
        )}

        {/* User-Supplied Underwriting Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end">
          <div>
            <label
              htmlFor="pbsa-bed-count"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Bed Count
            </label>
            <input
              id="pbsa-bed-count"
              type="number"
              min={1}
              step={1}
              value={bedCountInput}
              onChange={(e) => setBedCountInput(e.target.value)}
              placeholder="e.g. 40"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-1.5 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-monthly-rent"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Monthly Rent / Bed (ZAR)
            </label>
            <input
              id="pbsa-monthly-rent"
              type="number"
              min={1}
              step={100}
              value={monthlyRentInput}
              onChange={(e) => setMonthlyRentInput(e.target.value)}
              placeholder="e.g. 5000"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-1.5 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-academic-months"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Academic Months (1–12)
            </label>
            <input
              id="pbsa-academic-months"
              type="number"
              min={1}
              max={12}
              step={1}
              value={academicMonthsInput}
              onChange={(e) => setAcademicMonthsInput(e.target.value)}
              placeholder="e.g. 10"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-1.5 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-opex-ratio"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              Opex Ratio (%)
            </label>
            <input
              id="pbsa-opex-ratio"
              type="number"
              min={0}
              max={100}
              step={1}
              value={opexRatioInput}
              onChange={(e) => setOpexRatioInput(e.target.value)}
              placeholder="e.g. 30"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-1.5 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div>
            <label
              htmlFor="pbsa-nsfas-cap"
              className="block text-xs font-semibold text-fg-secondary mb-1"
            >
              NSFAS Annual Cap / Bed (Opt.)
            </label>
            <input
              id="pbsa-nsfas-cap"
              type="number"
              min={1}
              step={500}
              value={nsfasCapInput}
              onChange={(e) => setNsfasCapInput(e.target.value)}
              placeholder="User-supplied ZAR"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-1.5 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>
        </div>

        {/* Yield Results or Fail-Closed Prompt */}
        {yieldEvaluation.status === 'COMPUTED' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg border border-border-default bg-canvas p-3">
                <span className="block text-fg-secondary">Gross Academic Revenue</span>
                <span className="mt-0.5 block font-mono font-bold text-fg-primary text-sm">
                  {formatZar(yieldEvaluation.grossAcademicRevenueZar, WHOLE_ZAR_OPTIONS)}
                </span>
              </div>
              <div className="rounded-lg border border-border-default bg-canvas p-3">
                <span className="block text-fg-secondary">Annual Rent / Bed</span>
                <span className="mt-0.5 block font-mono font-bold text-fg-primary text-sm">
                  {formatZar(yieldEvaluation.annualRentPerBedZar, WHOLE_ZAR_OPTIONS)}
                </span>
              </div>
              <div className="rounded-lg border border-border-default bg-canvas p-3">
                <span className="block text-fg-secondary">Opex (Excl. Rates)</span>
                <span className="mt-0.5 block font-mono font-bold text-fg-primary text-sm">
                  {formatZar(yieldEvaluation.totalOperatingExpensesExRatesZar, WHOLE_ZAR_OPTIONS)}
                </span>
              </div>
              <div className="rounded-lg border border-border-default bg-canvas p-3">
                <span className="block text-fg-secondary">NSFAS Cap Variance / Bed</span>
                {yieldEvaluation.nsfasComparison.status === 'CONFIGURED' ? (
                  <span
                    className={`mt-0.5 block font-mono font-bold text-sm ${
                      yieldEvaluation.nsfasComparison.withinCap
                        ? 'text-state-success'
                        : 'text-state-error'
                    }`}
                  >
                    {yieldEvaluation.nsfasComparison.variancePerBedZar > 0 ? '+' : ''}
                    {formatZar(
                      yieldEvaluation.nsfasComparison.variancePerBedZar,
                      WHOLE_ZAR_OPTIONS
                    )}{' '}
                    ({yieldEvaluation.nsfasComparison.variancePct > 0 ? '+' : ''}
                    {yieldEvaluation.nsfasComparison.variancePct}%)
                  </span>
                ) : (
                  <span className="mt-0.5 block font-mono font-semibold text-fg-secondary text-sm">
                    Not configured
                  </span>
                )}
              </div>
            </div>

            {/* Side-by-side Residential vs Commercial Municipal Rates Cases */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                { label: 'Residential Rates Case', scenario: yieldEvaluation.residentialRatesCase },
                { label: 'Commercial Rates Case', scenario: yieldEvaluation.commercialRatesCase },
              ].map(({ label, scenario }) => {
                const isCommercial = scenario.ratingCategory === 'commercial';
                return (
                  <div
                    key={scenario.ratingCategory}
                    className={`rounded-lg border p-4 space-y-2 ${
                      isCommercial
                        ? 'border-state-warning-border bg-state-warning-bg'
                        : 'border-state-success-border bg-state-success-bg'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                        {label}
                      </span>
                      <span className="font-mono text-sm font-extrabold text-fg-primary">
                        {scenario.impliedCapRatePct !== null
                          ? `${scenario.impliedCapRatePct.toFixed(2)}% Implied Cap Rate`
                          : 'N/A'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs font-mono text-fg-primary">
                      <div>
                        <span className="block text-[11px] font-sans text-fg-secondary">
                          Net Operating Income
                        </span>
                        <span className="font-bold">
                          {formatZar(scenario.netOperatingIncomeZar, WHOLE_ZAR_OPTIONS)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] font-sans text-fg-secondary">
                          Per-Bed Net / Yr
                        </span>
                        <span className="font-bold">
                          {formatZar(scenario.perBedNetAnnualIncomeZar, WHOLE_ZAR_OPTIONS)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] font-sans text-fg-secondary">
                          Municipal Rates / Yr
                        </span>
                        <span className="font-bold">
                          {formatZar(scenario.annualMunicipalRatesZar, WHOLE_ZAR_OPTIONS)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Cap-Rate Sensitivity Schedule */}
            <div className="rounded-lg border border-border-default bg-canvas p-4 space-y-2 overflow-x-auto">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                Cap-Rate Sensitivity (Implied Asset Value)
              </h3>
              <table className="w-full text-left text-xs font-mono">
                <caption className="sr-only">
                  Implied PBSA asset value across exit cap-rate assumptions
                </caption>
                <thead>
                  <tr className="border-b border-border-default text-fg-secondary">
                    <th scope="col" className="py-2 pr-4 font-sans font-semibold">
                      Cap Rate
                    </th>
                    <th scope="col" className="py-2 pr-4 font-sans font-semibold">
                      Implied Value (Res. Rates)
                    </th>
                    <th scope="col" className="py-2 pr-4 font-sans font-semibold">
                      Implied Value (Com. Rates)
                    </th>
                    <th scope="col" className="py-2 font-sans font-semibold">
                      Value / Bed (Com. Rates)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {yieldEvaluation.capRateSensitivity.map((row) => (
                    <tr key={row.capRatePct} className="border-b border-border-default/60">
                      <td className="py-2 pr-4 font-semibold text-fg-primary">
                        {row.capRatePct.toFixed(1)}%
                      </td>
                      <td className="py-2 pr-4 text-fg-primary">
                        {formatZar(row.impliedAssetValueResidentialZar, WHOLE_ZAR_OPTIONS)}
                      </td>
                      <td className="py-2 pr-4 text-fg-primary">
                        {formatZar(row.impliedAssetValueCommercialZar, WHOLE_ZAR_OPTIONS)}
                      </td>
                      <td className="py-2 text-fg-primary">
                        {formatZar(row.impliedValuePerBedCommercialZar, WHOLE_ZAR_OPTIONS)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="text-[11px] text-fg-secondary">{yieldEvaluation.disclaimer}</p>
          </div>
        ) : (
          <div
            role="status"
            className="rounded-lg border border-border-default bg-muted/60 p-4 flex items-start gap-3 text-xs text-fg-secondary"
          >
            <Calculator className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold text-fg-primary">
                Enter bed count, monthly rent per bed, academic months, and operating expense ratio
                to compute PBSA yield
              </p>
              <p>{yieldEvaluation.reason}</p>
              <p className="text-[11px] text-fg-secondary">{yieldEvaluation.disclaimer}</p>
            </div>
          </div>
        )}
      </section>

      {/* Mandatory Statutory Safe-Harbor & NSFAS Disclaimers */}
      <div className="rounded-lg border border-border-default bg-muted/50 p-4 text-xs text-fg-secondary space-y-2">
        <div className="flex items-start gap-2.5">
          <Info className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
          <p>{compliance.statutoryDisclaimer}</p>
        </div>
        <div className="flex items-start gap-2.5 pt-2 border-t border-border-default">
          <ShieldAlert className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
          <p>{yieldEvaluation.disclaimer}</p>
        </div>
      </div>
    </div>
  );
};
