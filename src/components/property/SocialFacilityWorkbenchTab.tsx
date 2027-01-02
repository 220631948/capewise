/**
 * ============================================================
 * FILE: src/components/property/SocialFacilityWorkbenchTab.tsx
 * PURPOSE:
 *   Lazy-loaded Social Facility Siting workbench tab mounted inside
 *   ParcelDetailPage (/app/parcel/:parcelId) and composed inside
 *   SocialFacilitySitingWorkbench (/app/planning). Evaluates ECD centres
 *   (<=6, 7-34, 35+ children) and primary healthcare clinics / medical
 *   consulting rooms against CoCT DMS 2015, Children's Act 38 of 2005,
 *   DMS Item 137 parking, live nearest fire station (ODP_SPLIT_5/7),
 *   SANS 10400-T clearance, and sealed vector PDF dossier export.
 *
 * RESPONSIBILITIES:
 *   - Evaluate deterministic DMS 2015 zoning pathway via evaluateSocialFacilityCompliance()
 *   - Compute Children's Act indoor (1.5 m2/child) and outdoor (2.0 m2/child) capacity
 *   - Display DMS Item 137 stop-and-drop and consulting-room parking schedules
 *   - Query /api/social-facility/fire-station with EPSG:4326 [lng, lat] and render
 *     honest unavailable state without fabricated distances when municipal GIS is offline
 *   - Export sealed compliance dossier PDF via dynamic import of buildSocialFacilityDossierPdf()
 *   - Render mandatory statutory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded secondary parcel-detail tab panel following the
 *   StrHospitalityWorkbenchTab pattern.
 *
 * KEY ELEMENTS:
 *   - SocialFacilityWorkbenchTab (named React.FC export)
 *   - SocialFacilityWorkbenchTabProps
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/SocialFacilityComplianceService
 *   - @/services/infrastructure/nearestFireStationService (type-only)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: parcel zoningCode, parcelAreaM2, coordinates, erfNumber, suburb, optional wardSummary
 *   Output: Interactive ECD / Clinic compliance evaluation, live fire station clearance,
 *     and sealed compliance dossier PDF download
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for CapeWise ECD & Primary Clinic Siting Workbench.
 *
 * AI AGENT NOTES:
 *   - Use only design tokens (surface-50..900, primary-*, state-*, focus-ring).
 *   - Never fabricate zoning, distances, or ward counts when live feeds are unavailable.
 *   - Never include internal engineering jargon or governance markers in user copy.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Baby,
  Car,
  CheckCircle2,
  Download,
  Flame,
  HeartPulse,
  Info,
  Loader2,
  RefreshCw,
  Ruler,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import {
  evaluateSocialFacilityCompliance,
  type SocialFacilityComplianceStatus,
  type SocialFacilityParkingZone,
  type SocialFacilityType,
} from '@/services/permitwise/SocialFacilityComplianceService';
import type { SocialFacilityFloorBasis } from '@/services/ZoningEnvelopeMassingService';
import type { NearestFireStationSummary } from '@/services/infrastructure/nearestFireStationService';
import { resolveApiUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';

export interface SocialFacilityWorkbenchTabProps {
  zoningCode?: string | null;
  parcelAreaM2?: number | null;
  coordinates?: [number, number] | null;
  erfNumber?: string | null;
  suburb?: string | null;
  initialFacilityType?: SocialFacilityType;
  wardSummary?: {
    wardName: string;
    gapTier: string;
    healthFacilityCount: number;
    schoolCount: number;
    residentialProperties: number;
  } | null;
}

const PARKING_ZONE_OPTIONS: Array<{ value: SocialFacilityParkingZone; label: string }> = [
  { value: 'Standard', label: 'Standard Area (Full DMS Item 137 ratios)' },
  { value: 'PT1', label: 'PT1 (Public Transport 1 — Reduced ratios)' },
  { value: 'PT2', label: 'PT2 (Public Transport 2 — Zero minimum bays)' },
];

const FLOOR_BASIS_OPTIONS: Array<{ value: SocialFacilityFloorBasis; label: string }> = [
  { value: 'single_storey', label: 'Single-storey footprint (Conservative default)' },
  { value: 'multi_storey', label: 'Multi-storey permissible GFA' },
];

function getStatusBadge(status: SocialFacilityComplianceStatus): {
  badgeClass: string;
  label: string;
} {
  switch (status) {
    case 'PERMITTED_PRIMARY':
      return {
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        label: 'Primary Right',
      };
    case 'PERMITTED_ADDITIONAL':
      return {
        badgeClass: 'bg-state-info/10 text-state-info border border-state-info/30',
        label: 'Additional Use Right',
      };
    case 'CONSENT_USE_REQUIRED':
      return {
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        label: 'Consent Use Required (Section 42(i))',
      };
    case 'DEPARTURE_REQUIRED':
      return {
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        label: 'Scale Departure Required (Section 42(b))',
      };
    case 'REZONING_REQUIRED':
    case 'PROHIBITED':
      return {
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Rezoning Required (Section 42(a))',
      };
    case 'ZONING_UNAVAILABLE':
    default:
      return {
        badgeClass: 'bg-muted text-fg-primary border border-border-control',
        label: 'Zoning Confirmation Required',
      };
  }
}

export const SocialFacilityWorkbenchTab: React.FC<SocialFacilityWorkbenchTabProps> = ({
  zoningCode,
  parcelAreaM2,
  coordinates,
  erfNumber,
  suburb,
  initialFacilityType = 'ecd',
  wardSummary = null,
}) => {
  const [facilityType, setFacilityType] = useState<SocialFacilityType>(initialFacilityType);
  const [childCount, setChildCount] = useState<number>(30);
  const [floorBasis, setFloorBasis] = useState<SocialFacilityFloorBasis>('single_storey');
  const [consultingRooms, setConsultingRooms] = useState<number>(3);
  const [parkingZone, setParkingZone] = useState<SocialFacilityParkingZone>('Standard');
  const [customAreaInput, setCustomAreaInput] = useState<string>('');
  const [customZoningInput, setCustomZoningInput] = useState<string>('');

  const [fireStation, setFireStation] = useState<NearestFireStationSummary | null>(null);
  const [fireLoading, setFireLoading] = useState<boolean>(false);
  const [fireRefreshTick, setFireRefreshTick] = useState<number>(0);

  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const effectiveZoning =
    zoningCode && zoningCode.trim() ? zoningCode.trim() : customZoningInput.trim() || null;

  const parsedCustomArea = customAreaInput.trim() ? Number(customAreaInput.trim()) : null;
  const effectiveAreaM2 =
    typeof parcelAreaM2 === 'number' && Number.isFinite(parcelAreaM2) && parcelAreaM2 > 0
      ? parcelAreaM2
      : parsedCustomArea !== null && Number.isFinite(parsedCustomArea) && parsedCustomArea > 0
        ? parsedCustomArea
        : null;

  const hasValidCoords =
    Array.isArray(coordinates) &&
    coordinates.length === 2 &&
    isValidLngLat(coordinates[0], coordinates[1], NULL_ISLAND_EPSILON_1E4);

  const evaluation = useMemo(
    () =>
      evaluateSocialFacilityCompliance({
        zoningCode: effectiveZoning,
        facilityType,
        parcelAreaM2: effectiveAreaM2,
        parkingZone,
        childCount,
        floorBasis,
        consultingRooms,
      }),
    [effectiveZoning, facilityType, effectiveAreaM2, parkingZone, childCount, floorBasis, consultingRooms],
  );

  useEffect(() => {
    if (!hasValidCoords || !coordinates) {
      setFireStation(null);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setFireLoading(true);

    const url = resolveApiUrl(
      `/api/social-facility/fire-station?lng=${encodeURIComponent(String(coordinates[0]))}&lat=${encodeURIComponent(String(coordinates[1]))}`,
    );

    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as { data?: NearestFireStationSummary };
        if (!cancelled) {
          setFireStation(json.data ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFireStation({
            status: 'unavailable',
            name: null,
            distanceMeters: null,
            coordinates: null,
            source: 'City of Cape Town Open Data Portal',
            dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
            retrievedAt: new Date().toISOString(),
            unavailableReason: 'municipal_service_unreachable',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setFireLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [hasValidCoords, coordinates, fireRefreshTick]);

  const handleExportDossier = async () => {
    if (!hasValidCoords || !coordinates) {
      setExportError('Valid Cape Town parcel coordinates are required before generating a compliance dossier.');
      return;
    }
    setExportingPdf(true);
    setExportError(null);
    try {
      const { buildSocialFacilityDossierPdf } = await import('@/services/dossierPdfService');
      const pdfBytes = await buildSocialFacilityDossierPdf({
        erfNumber: erfNumber || 'Selected Parcel',
        suburb: suburb || 'Cape Town',
        coordinates,
        parcelAreaM2: effectiveAreaM2,
        evaluation,
        fireStation,
        wardSummary,
      });
      const blob = new Blob([pdfBytes as BlobPart], { type: 'application/pdf' });
      const safeErf = (erfNumber || 'parcel').replace(/[^a-zA-Z0-9_-]/g, '_');
      downloadBlob(blob, `CapeWise_Social_Facility_Dossier_ERF_${safeErf}.pdf`);
    } catch {
      setExportError('Unable to generate the compliance dossier PDF right now. Please retry.');
    } finally {
      setExportingPdf(false);
    }
  };

  const badge = getStatusBadge(evaluation.status);

  return (
    <div className="space-y-6">
      {/* Header & Facility Mode Switcher */}
      <section
        aria-labelledby="social-facility-heading"
        className="bg-canvas rounded-lg border border-border-default p-6 shadow-sm space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="social-facility-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <HeartPulse className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
              <span>ECD &amp; Primary Clinic Siting Workbench</span>
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              CoCT DMS 2015 zoning tiers, Children&apos;s Act 38 of 2005 space norms, DMS Item 137 parking, and SANS 10400-T fire clearance
              {erfNumber ? ` for ERF ${erfNumber}` : ''}
              {suburb ? ` (${suburb})` : ''}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="sf-status-badge"
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${badge.badgeClass}`}
            >
              {evaluation.status === 'PERMITTED_PRIMARY' ||
              evaluation.status === 'PERMITTED_ADDITIONAL' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{badge.label}</span>
            </span>
            <button
              type="button"
              onClick={handleExportDossier}
              disabled={exportingPdf || !hasValidCoords}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary-600 px-3.5 py-2 min-h-[44px] text-xs font-semibold text-surface-50 hover:bg-primary-700 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {exportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{exportingPdf ? 'Generating PDF…' : 'Export Compliance Dossier (PDF)'}</span>
            </button>
          </div>
        </div>

        {exportError && (
          <div
            role="alert"
            className="rounded-md border border-state-error-border bg-state-error-bg p-3 text-xs text-state-error"
          >
            {exportError}
          </div>
        )}

        {/* Facility Category Selector */}
        <div role="radiogroup" aria-label="Facility category" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {[
            { id: 'ecd' as const, label: 'ECD / Crèche Centre', icon: Baby },
            { id: 'clinic' as const, label: 'Primary Clinic', icon: HeartPulse },
            { id: 'medical_consulting_rooms' as const, label: 'Medical Consulting Rooms', icon: Stethoscope },
          ].map((opt) => {
            const Icon = opt.icon;
            const active = facilityType === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setFacilityType(opt.id)}
                className={`flex items-center justify-center gap-2 rounded-md border px-3 py-2.5 min-h-[44px] text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  active
                    ? 'border-primary-500 bg-primary-500/10 text-primary-700'
                    : 'border-border-control bg-muted text-fg-primary hover:bg-muted'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* Interactive Parameter Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {!zoningCode && (
            <div>
              <label htmlFor="sf-zoning-input" className="block text-xs font-medium text-fg-primary mb-1">
                Base Zoning Code
              </label>
              <input
                id="sf-zoning-input"
                type="text"
                value={customZoningInput}
                onChange={(e) => setCustomZoningInput(e.target.value)}
                placeholder="e.g. SR1, GR2, LB2, CO1"
                className="w-full rounded-md border border-border-control bg-canvas px-3 py-2 min-h-[44px] text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          )}

          {(!parcelAreaM2 || parcelAreaM2 <= 0) && (
            <div>
              <label htmlFor="sf-area-input" className="block text-xs font-medium text-fg-primary mb-1">
                Parcel Area (m²)
              </label>
              <input
                id="sf-area-input"
                type="number"
                min={50}
                step={10}
                value={customAreaInput}
                onChange={(e) => setCustomAreaInput(e.target.value)}
                placeholder="e.g. 600"
                className="w-full rounded-md border border-border-control bg-canvas px-3 py-2 min-h-[44px] text-xs text-fg-primary font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          )}

          {facilityType === 'ecd' ? (
            <>
              <div>
                <label htmlFor="sf-child-count" className="block text-xs font-medium text-fg-primary mb-1">
                  Target Children (6 / 15 / 30 / 40+)
                </label>
                <input
                  id="sf-child-count"
                  type="number"
                  min={1}
                  max={500}
                  value={childCount}
                  onChange={(e) => setChildCount(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full rounded-md border border-border-control bg-canvas px-3 py-2 min-h-[44px] text-xs text-fg-primary font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
              <div>
                <label htmlFor="sf-floor-basis" className="block text-xs font-medium text-fg-primary mb-1">
                  Indoor Floor Basis
                </label>
                <select
                  id="sf-floor-basis"
                  data-testid="sf-floor-basis-select"
                  value={floorBasis}
                  onChange={(e) => setFloorBasis(e.target.value as SocialFacilityFloorBasis)}
                  className="w-full rounded-md border border-border-control bg-canvas px-3 py-2 min-h-[44px] text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {FLOOR_BASIS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <div>
              <label htmlFor="sf-consulting-rooms" className="block text-xs font-medium text-fg-primary mb-1">
                Consulting Rooms
              </label>
              <input
                id="sf-consulting-rooms"
                type="number"
                min={1}
                max={60}
                value={consultingRooms}
                onChange={(e) => setConsultingRooms(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-md border border-border-control bg-canvas px-3 py-2 min-h-[44px] text-xs text-fg-primary font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          )}

          <div>
            <label htmlFor="sf-parking-zone" className="block text-xs font-medium text-fg-primary mb-1">
              DMS Item 137 PT Zone
            </label>
            <select
              id="sf-parking-zone"
              value={parkingZone}
              onChange={(e) => setParkingZone(e.target.value as SocialFacilityParkingZone)}
              className="w-full rounded-md border border-border-control bg-canvas px-3 py-2 min-h-[44px] text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {PARKING_ZONE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* DMS 2015 Zoning Verdict Summary */}
        <div className="rounded-lg border border-border-default bg-muted p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-fg-primary">
              {evaluation.applicableUseCategory} ({evaluation.zoningCode}
              {evaluation.zoningName ? ` — ${evaluation.zoningName}` : ''})
            </span>
            <span className="font-mono text-fg-secondary">{evaluation.policyReference}</span>
          </div>
          <p className="text-xs text-fg-primary leading-relaxed">{evaluation.summary}</p>
          <p className="text-xs font-medium text-fg-primary">
            Required Application: <span className="text-primary-700">{evaluation.requiredApplication}</span>
          </p>
        </div>

        {/* Advisory Operational Review Notices (Primary Right at Large Scale) */}
        {evaluation.advisoryNotices.length > 0 && (
          <div
            data-testid="sf-advisory-notices"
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
      </section>

      {/* Children's Act Space Norms (ECD) + DMS Item 137 Parking */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {facilityType === 'ecd' && (
          <section
            aria-labelledby="childrens-act-heading"
            className="bg-canvas rounded-lg border border-border-default p-5 shadow-sm space-y-4"
          >
            <h3
              id="childrens-act-heading"
              className="text-sm font-semibold text-fg-primary flex items-center gap-2"
            >
              <Ruler className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
              <span>Children&apos;s Act 38 of 2005 Space-Norm Capacity</span>
            </h3>
            {evaluation.spaceNorms ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-md border border-border-default bg-muted p-3">
                    <p className="text-fg-secondary">Indoor Floor Space (1.5 m²/child)</p>
                    <p className="mt-1 font-mono text-sm font-bold text-fg-primary">
                      {evaluation.spaceNorms.requiredIndoorSqm} m² / {evaluation.spaceNorms.availableIndoorSqm} m²
                    </p>
                    <p
                      data-testid="sf-indoor-cap"
                      className={`mt-1 font-semibold ${
                        evaluation.spaceNorms.indoorCompliant ? 'text-state-success' : 'text-state-error'
                      }`}
                    >
                      Max {evaluation.spaceNorms.maxChildrenByIndoor} children (
                      {evaluation.spaceNorms.indoorCompliant ? 'Compliant' : 'Indoor Deficit'})
                    </p>
                  </div>
                  <div className="rounded-md border border-border-default bg-muted p-3">
                    <p className="text-fg-secondary">Outdoor Play Space (2.0 m²/child)</p>
                    <p className="mt-1 font-mono text-sm font-bold text-fg-primary">
                      {evaluation.spaceNorms.requiredOutdoorSqm} m² / {evaluation.spaceNorms.availableOutdoorSqm} m²
                    </p>
                    <p
                      data-testid="sf-outdoor-cap"
                      className={`mt-1 font-semibold ${
                        evaluation.spaceNorms.outdoorCompliant ? 'text-state-success' : 'text-state-error'
                      }`}
                    >
                      Max {evaluation.spaceNorms.maxChildrenByOutdoor} children (
                      {evaluation.spaceNorms.outdoorCompliant ? 'Compliant' : 'Outdoor Deficit'})
                    </p>
                  </div>
                </div>
                <p className="text-fg-primary">
                  Maximum compliant site capacity:{' '}
                  <strong data-testid="sf-max-cap" className="font-mono text-fg-primary">
                    {evaluation.spaceNorms.maxCompliantChildren} children
                  </strong>{' '}
                  (DMS permissible bulk: {evaluation.spaceNorms.statutoryBulkGfaM2} m² GFA; max footprint:{' '}
                  {evaluation.spaceNorms.maxCoverageFootprintM2} m²).
                </p>
                <p
                  data-testid="sf-assumptions-summary"
                  className="text-[11px] text-fg-secondary"
                >
                  <strong className="text-fg-primary">Area-Deduction Basis:</strong>{' '}
                  {evaluation.spaceNorms.assumptionsSummary}
                </p>
              </div>
            ) : (
              <p className="text-xs text-fg-secondary">
                Enter a verified parcel area (m²) and base zoning code to calculate Children&apos;s Act indoor and outdoor capacity.
              </p>
            )}
          </section>
        )}

        <section
          aria-labelledby="item-137-parking-heading"
          className="bg-canvas rounded-lg border border-border-default p-5 shadow-sm space-y-4"
        >
          <h3
            id="item-137-parking-heading"
            className="text-sm font-semibold text-fg-primary flex items-center gap-2"
          >
            <Car className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
            <span>DMS Item 137 Parking &amp; Stop-and-Drop Schedule</span>
          </h3>
          {evaluation.parking ? (
            <div className="space-y-3 text-xs">
              <div className="flex items-baseline justify-between rounded-md border border-border-default bg-muted p-3">
                <span className="text-fg-secondary font-medium">Total Minimum Off-Street Bays</span>
                <span data-testid="sf-parking-total" className="font-mono text-lg font-bold text-fg-primary">
                  {evaluation.parking.totalBaysRequired} bay{evaluation.parking.totalBaysRequired === 1 ? '' : 's'}
                </span>
              </div>
              {facilityType === 'ecd' && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-md border border-border-default bg-muted p-2.5">
                    <p className="text-fg-secondary text-[11px]">Stop-and-Drop Bays</p>
                    <p data-testid="sf-stop-drop-bays" className="font-mono text-sm font-bold text-fg-primary">
                      {evaluation.parking.stopAndDropBays}
                    </p>
                  </div>
                  <div className="rounded-md border border-border-default bg-muted p-2.5">
                    <p className="text-fg-secondary text-[11px]">
                      {evaluation.parking.useCategory === 'HOME_CHILD_CARE'
                        ? 'Base Dwelling Bays'
                        : 'Staff / Classroom Bays'}
                    </p>
                    <p data-testid="sf-staff-bays" className="font-mono text-sm font-bold text-fg-primary">
                      {evaluation.parking.useCategory === 'HOME_CHILD_CARE'
                        ? evaluation.parking.baseDwellingBays
                        : evaluation.parking.staffOrPractitionerBays}
                    </p>
                  </div>
                </div>
              )}
              <p className="text-fg-primary">{evaluation.parking.rationale}</p>
              <p className="font-mono text-[11px] text-fg-secondary">{evaluation.parking.policyReference}</p>
            </div>
          ) : (
            <p className="text-xs text-fg-secondary">
              Confirm parcel base zoning to calculate DMS Item 137 parking bays.
            </p>
          )}
        </section>
      </div>

      {/* Live Nearest Fire Station (ODP_SPLIT_5/7) & SANS 10400-T Clearance Checklist */}
      <section
        aria-labelledby="fire-clearance-heading"
        className="bg-canvas rounded-lg border border-border-default p-5 shadow-sm space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            id="fire-clearance-heading"
            className="text-sm font-semibold text-fg-primary flex items-center gap-2"
          >
            <Flame className="w-4 h-4 text-state-warning shrink-0" aria-hidden="true" />
            <span>Fire Safety (SANS 10400-T) &amp; City Health Clearance</span>
          </h3>
          {hasValidCoords && (
            <button
              type="button"
              onClick={() => setFireRefreshTick((t) => t + 1)}
              disabled={fireLoading}
              className="inline-flex items-center gap-1.5 rounded-md border border-border-control bg-muted px-3 py-1.5 min-h-[44px] text-xs font-medium text-fg-primary hover:bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${fireLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh Fire Station</span>
            </button>
          )}
        </div>

        {/* Live Fire Station Result or Explicit Unavailable State */}
        <div className="rounded-md border border-border-default bg-muted p-3.5 text-xs">
          {fireLoading ? (
            <div className="flex items-center gap-2 text-fg-secondary" role="status" aria-live="polite">
              <Loader2 className="w-4 h-4 animate-spin text-primary-600" aria-hidden="true" />
              <span>Querying City of Cape Town Fire Stations (ODP_SPLIT_5/7)…</span>
            </div>
          ) : !hasValidCoords ? (
            <p className="text-fg-secondary">
              Select a parcel with valid WGS84 coordinates to measure distance to the nearest City of Cape Town fire station.
            </p>
          ) : fireStation?.status === 'available' && fireStation.name && fireStation.distanceMeters !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-fg-primary">
                  Nearest Fire Station: {fireStation.name}
                </p>
                <p className="text-fg-secondary mt-0.5">
                  Source: {fireStation.source} — {fireStation.dataset}
                </p>
              </div>
              <span className="font-mono text-sm font-bold text-state-success">
                {(fireStation.distanceMeters / 1000).toFixed(2)} km ({fireStation.distanceMeters.toLocaleString('en-ZA')} m)
              </span>
            </div>
          ) : (
            <div className="flex items-start gap-2 text-state-warning">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  Live City of Cape Town Fire Station feed is currently unavailable
                </p>
                <p className="text-fg-primary mt-0.5">
                  No station distance is estimated while ODP_SPLIT_5/7 cannot be reached. Deterministic zoning, space-norm, and parking checks remain valid.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Statutory Clearance Checklist */}
        <ul className="space-y-2.5">
          {evaluation.clearanceChecklist.map((item) => (
            <li
              key={item.id}
              className="rounded-md border border-border-default bg-canvas p-3 text-xs flex items-start gap-2.5"
            >
              <ShieldCheck className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <p className="font-semibold text-fg-primary">{item.title}</p>
                <p className="text-fg-primary">{item.requirement}</p>
                <p className="font-mono text-[11px] text-fg-secondary">
                  {item.authority} • {item.citation}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* Mandatory Statutory Disclaimer */}
      <div
        role="note"
        className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 text-xs text-fg-primary flex items-start gap-2.5"
      >
        <Info className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">{evaluation.statutoryDisclaimer}</p>
      </div>
    </div>
  );
};

export default SocialFacilityWorkbenchTab;
