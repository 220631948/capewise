/**
 * ============================================================
 * FILE: src/components/property/SocialFacilityWorkbenchTab.tsx
 * PURPOSE:
 *   Lazy-loaded ECD & Primary Clinic Siting Workbench tab mounted inside
 *   ParcelDetailPage (/app/parcel/:parcelId) and reused in PlanningPage.
 *
 * RESPONSIBILITIES:
 *   - Evaluate deterministic CoCT DMS 2015 zoning pathways for ECD scale tiers
 *     (<=6 Home child care, 7-34 small Place of instruction, 35+ large Place of
 *     instruction) and primary clinic uses (Clinic, Medical consulting rooms)
 *   - Compute deterministic Children's Act 38 of 2005 indoor (1.5 m²/child)
 *     and fenced outdoor (2.0 m²/child) space capacities over parcel bulk
 *   - Display DMS Item 137 stop-and-drop and consulting-room parking schedules
 *   - Fetch live nearest CoCT Fire Station (ODP_SPLIT_5/7) via /api/proxy with
 *     fail-closed unavailable provenance (zero fabricated distances)
 *   - Render SANS 10400-T / CoCT Community Fire Safety By-law and City Health
 *     clearance checklists and mandatory statutory disclaimers
 *   - Export a sealed compliance dossier vector PDF via dossierPdfService
 *
 * ARCHITECTURE ROLE:
 *   Secondary parcel-detail tab panel loaded on demand via React.lazy() in
 *   ParcelDetailPage.tsx and embedded in SocialFacilitySitingStudio.tsx.
 *
 * KEY ELEMENTS:
 *   - SocialFacilityWorkbenchTab (named React.FC export)
 *   - SocialFacilityWorkbenchTabProps
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/SocialFacilityComplianceService
 *   - @/services/infrastructure/nearestFireStationService
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/services/branding/clientBranding (fetchActiveTenantBranding)
 *   - lucide-react
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial authoring for ECD & primary clinic siting workbench.
 *
 * AI AGENT NOTES:
 *   - Use only semantic Tailwind CSS v4 tokens from src/index.css.
 *   - Never emit raw hex, white/black/slate/zinc surfaces, or governance markers.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Baby,
  Building2,
  Car,
  CheckCircle2,
  Download,
  Flame,
  HeartPulse,
  Info,
  Loader2,
  RefreshCw,
  Ruler,
  Scale,
  ShieldAlert,
  Stethoscope,
  WifiOff,
} from 'lucide-react';
import {
  evaluateSocialFacilityCompliance,
  type ClinicSubUse,
  type SocialFacilityComplianceStatus,
  type SocialFacilityParkingZone,
  type SocialFacilityType,
} from '@/services/permitwise/SocialFacilityComplianceService';
import {
  findNearestFireStation,
  type NearestFireStationSummary,
} from '@/services/infrastructure/nearestFireStationService';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';
import { downloadBlob } from '@/utils/blobDownload';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';

export interface SocialFacilityWorkbenchTabProps {
  zoningCode?: string | null;
  parcelAreaM2?: number | null;
  coordinates?: [number, number] | null; // [lng, lat] EPSG:4326
  erfNumber?: string | null;
  suburb?: string | null;
  initialFacilityType?: SocialFacilityType;
  /** Optional custom fetch implementation for fire station lookup (defaults to /api/proxy). */
  fireStationFetchImpl?: typeof fetch;
}

const PARKING_ZONE_OPTIONS: Array<{ value: SocialFacilityParkingZone; label: string }> = [
  { value: 'Standard', label: 'Standard Area (Full DMS Item 137 bays)' },
  { value: 'PT1', label: 'PT1 (Public Transport 1 — Reduced ratio)' },
  { value: 'PT2', label: 'PT2 (Public Transport 2 — Zero minimum bays)' },
];

const ECD_TIER_PRESETS = [
  { count: 6, label: '6 children (Home Care)' },
  { count: 15, label: '15 children (Small ECD)' },
  { count: 30, label: '30 children (Consent)' },
  { count: 40, label: '40 children (Large 35+)' },
] as const;

function getComplianceBadge(status: SocialFacilityComplianceStatus): {
  badgeClass: string;
  label: string;
} {
  switch (status) {
    case 'PERMITTED_PRIMARY':
      return {
        badgeClass: 'bg-state-success/10 text-state-success border border-state-success/30',
        label: 'Primary Right',
      };
    case 'PERMITTED_ADDITIONAL':
      return {
        badgeClass: 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/30',
        label: 'Additional Use (DMS Item 25)',
      };
    case 'CONSENT_USE_REQUIRED':
      return {
        badgeClass: 'bg-state-warning/10 text-state-warning border border-state-warning/30',
        label: 'Consent Use Required (Section 42(i))',
      };
    case 'LARGE_SCALE_CONSENT_REQUIRED':
      return {
        badgeClass: 'bg-state-warning/10 text-state-warning border border-state-warning/30',
        label: 'Large-Scale Consent + SDP (35+)',
      };
    case 'REZONING_REQUIRED':
      return {
        badgeClass: 'bg-state-error/10 text-state-error border border-state-error/30',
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

function createProxyFetch(baseFetch: typeof fetch): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (/^https?:\/\//i.test(rawUrl)) {
      const proxied = `/api/proxy?url=${encodeURIComponent(rawUrl)}`;
      return baseFetch(proxied, init);
    }
    return baseFetch(input, init);
  };
}

function parseOptionalPositive(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export const SocialFacilityWorkbenchTab: React.FC<SocialFacilityWorkbenchTabProps> = ({
  zoningCode,
  parcelAreaM2,
  coordinates,
  erfNumber,
  suburb,
  initialFacilityType = 'ECD',
  fireStationFetchImpl,
}) => {
  const [facilityType, setFacilityType] = useState<SocialFacilityType>(initialFacilityType);
  const [childrenCount, setChildrenCount] = useState<number>(15);
  const [classrooms, setClassrooms] = useState<number>(2);
  const [offices, setOffices] = useState<number>(1);
  const [indoorOverride, setIndoorOverride] = useState<string>('');
  const [outdoorOverride, setOutdoorOverride] = useState<string>('');

  const [clinicSubUse, setClinicSubUse] = useState<ClinicSubUse>('Clinic');
  const [consultingRooms, setConsultingRooms] = useState<number>(4);
  const [parkingZone, setParkingZone] = useState<SocialFacilityParkingZone>('Standard');

  const [fireStation, setFireStation] = useState<NearestFireStationSummary | null>(null);
  const [isLoadingFire, setIsLoadingFire] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);

  const hasValidCoordinates = Boolean(
    coordinates &&
      Array.isArray(coordinates) &&
      coordinates.length === 2 &&
      isValidLngLat(coordinates[0], coordinates[1], NULL_ISLAND_EPSILON_1E4),
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const loadNearestFireStation = useCallback(async () => {
    if (!hasValidCoordinates || !coordinates) {
      setFireStation({
        status: 'unavailable',
        name: null,
        distanceMeters: null,
        coordinates: null,
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt: new Date().toISOString(),
        unavailableReason: 'coordinates_unavailable',
      });
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setFireStation({
        status: 'unavailable',
        name: null,
        distanceMeters: null,
        coordinates: null,
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt: new Date().toISOString(),
        unavailableReason: 'offline',
      });
      return;
    }

    setIsLoadingFire(true);
    try {
      const fetchImpl = fireStationFetchImpl ?? createProxyFetch(fetch);
      const summary = await findNearestFireStation(coordinates, { fetchImpl });
      setFireStation(summary);
    } catch {
      setFireStation({
        status: 'unavailable',
        name: null,
        distanceMeters: null,
        coordinates: null,
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt: new Date().toISOString(),
        unavailableReason: 'upstream_error',
      });
    } finally {
      setIsLoadingFire(false);
    }
  }, [coordinates, hasValidCoordinates, fireStationFetchImpl]);

  useEffect(() => {
    void loadNearestFireStation();
  }, [loadNearestFireStation]);

  const evaluation = useMemo(
    () =>
      evaluateSocialFacilityCompliance({
        facilityType,
        zoningCode,
        parcelAreaM2: parcelAreaM2 ?? null,
        parkingZone,
        childrenCount,
        classrooms,
        offices,
        indoorFloorSpaceSqmOverride: parseOptionalPositive(indoorOverride),
        outdoorPlaySpaceSqmOverride: parseOptionalPositive(outdoorOverride),
        clinicSubUse,
        consultingRooms,
        nearestFireStation: fireStation,
      }),
    [
      facilityType,
      zoningCode,
      parcelAreaM2,
      parkingZone,
      childrenCount,
      classrooms,
      offices,
      indoorOverride,
      outdoorOverride,
      clinicSubUse,
      consultingRooms,
      fireStation,
    ],
  );

  const badge = getComplianceBadge(evaluation.status);

  const handleExportDossier = async () => {
    if (!hasValidCoordinates || !coordinates) {
      setExportError('Valid parcel coordinates are required to seal and export a compliance dossier.');
      return;
    }
    setIsExportingPdf(true);
    setExportError(null);
    setExportSuccess(null);
    try {
      const [{ buildSocialFacilityDossierPdf }, branding] = await Promise.all([
        import('@/services/dossierPdfService'),
        fetchActiveTenantBranding().catch(() => null),
      ]);
      const pdfBytes = await buildSocialFacilityDossierPdf({
        erfNumber: erfNumber || 'Unspecified',
        suburb: suburb || 'Cape Town',
        coordinates,
        parcelAreaM2: parcelAreaM2 ?? null,
        evaluation,
        branding,
      });
      const blob = new Blob([pdfBytes as BlobPart], { type: 'application/pdf' });
      const slug = facilityType === 'ECD' ? 'ecd-siting' : 'clinic-siting';
      const erfSlug = (erfNumber || 'parcel').replace(/[^a-zA-Z0-9_-]/g, '-');
      downloadBlob(blob, `capewise-${slug}-dossier-erf-${erfSlug}.pdf`);
      setExportSuccess('Sealed compliance dossier PDF generated and downloaded.');
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'Could not generate the compliance dossier PDF. Please retry.',
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Facility Type Switcher */}
      <section
        aria-labelledby="social-facility-heading"
        className="bg-elevated rounded-lg border border-border-default p-6 shadow-sm space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="social-facility-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <Scale className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <span>ECD &amp; Primary Clinic Siting Compliance Workbench</span>
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              Deterministic CoCT DMS 2015 zoning tiers, Children&apos;s Act 38 of 2005 space norms,
              DMS Item 137 parking, and SANS 10400-T fire-safety clearance
              {erfNumber ? ` for ERF ${erfNumber}` : ''}
              {suburb ? ` (${suburb})` : ''}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${badge.badgeClass}`}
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
              onClick={() => void handleExportDossier()}
              disabled={isExportingPdf || !hasValidCoordinates}
              className="inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 rounded-lg bg-primary-fill text-fg-on-primary text-xs font-semibold hover:bg-primary-fill-hover disabled:opacity-50 focus-ring transition-colors"
            >
              {isExportingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-4 h-4" aria-hidden="true" />
              )}
              <span>Export Sealed Compliance Dossier (PDF)</span>
            </button>
          </div>
        </div>

        {exportError && (
          <div
            role="alert"
            className="rounded-lg border border-state-error/30 bg-state-error/10 px-3.5 py-2.5 text-xs text-state-error flex items-center gap-2"
          >
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{exportError}</span>
          </div>
        )}
        {exportSuccess && (
          <div
            role="status"
            className="rounded-lg border border-state-success/30 bg-state-success/10 px-3.5 py-2.5 text-xs text-state-success flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{exportSuccess}</span>
          </div>
        )}

        {/* Facility Type Selector */}
        <div
          role="group"
          aria-label="Social facility category"
          className="inline-flex flex-wrap gap-2 p-1 rounded-lg bg-muted border border-border-default"
        >
          <button
            type="button"
            onClick={() => setFacilityType('ECD')}
            aria-pressed={facilityType === 'ECD'}
            className={`inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-md text-xs font-semibold focus-ring transition-colors ${
              facilityType === 'ECD'
                ? 'bg-elevated text-fg-primary shadow-sm border border-border-default'
                : 'text-fg-secondary hover:text-fg-primary'
            }`}
          >
            <Baby className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <span>ECD Centre / Crèche</span>
          </button>
          <button
            type="button"
            onClick={() => setFacilityType('CLINIC')}
            aria-pressed={facilityType === 'CLINIC'}
            className={`inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-md text-xs font-semibold focus-ring transition-colors ${
              facilityType === 'CLINIC'
                ? 'bg-elevated text-fg-primary shadow-sm border border-border-default'
                : 'text-fg-secondary hover:text-fg-primary'
            }`}
          >
            <Stethoscope className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <span>Primary Clinic / Medical Rooms</span>
          </button>
        </div>

        {/* Interactive Parameter Controls */}
        {facilityType === 'ECD' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-fg-secondary">Quick scale tiers:</span>
              {ECD_TIER_PRESETS.map((preset) => (
                <button
                  key={preset.count}
                  type="button"
                  onClick={() => {
                    setChildrenCount(preset.count);
                    setClassrooms(Math.max(1, Math.ceil(preset.count / 15)));
                  }}
                  className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-medium border focus-ring transition-colors ${
                    childrenCount === preset.count
                      ? 'bg-primary-500/15 text-primary-700 dark:text-primary-300 border-primary-500/40'
                      : 'bg-muted text-fg-secondary border-border-default hover:text-fg-primary'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label
                  htmlFor="sf-children-count"
                  className="block text-xs font-semibold text-fg-primary mb-1"
                >
                  Enrolled Children
                </label>
                <input
                  id="sf-children-count"
                  type="number"
                  min={1}
                  max={500}
                  step={1}
                  value={childrenCount}
                  onChange={(e) => {
                    const next = Math.max(1, Math.min(500, Math.floor(Number(e.target.value) || 1)));
                    setChildrenCount(next);
                  }}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 font-mono text-sm text-fg-primary focus-ring"
                />
              </div>

              <div>
                <label
                  htmlFor="sf-classrooms"
                  className="block text-xs font-semibold text-fg-primary mb-1"
                >
                  Classrooms
                </label>
                <input
                  id="sf-classrooms"
                  type="number"
                  min={1}
                  max={50}
                  step={1}
                  value={classrooms}
                  onChange={(e) => {
                    const next = Math.max(1, Math.min(50, Math.floor(Number(e.target.value) || 1)));
                    setClassrooms(next);
                  }}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 font-mono text-sm text-fg-primary focus-ring"
                />
              </div>

              <div>
                <label
                  htmlFor="sf-offices"
                  className="block text-xs font-semibold text-fg-primary mb-1"
                >
                  Admin Offices
                </label>
                <input
                  id="sf-offices"
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  value={offices}
                  onChange={(e) => {
                    const next = Math.max(0, Math.min(20, Math.floor(Number(e.target.value) || 0)));
                    setOffices(next);
                  }}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 font-mono text-sm text-fg-primary focus-ring"
                />
              </div>

              <div>
                <label
                  htmlFor="sf-parking-zone-ecd"
                  className="block text-xs font-semibold text-fg-primary mb-1"
                >
                  DMS Item 137 Parking Area
                </label>
                <select
                  id="sf-parking-zone-ecd"
                  value={parkingZone}
                  onChange={(e) => setParkingZone(e.target.value as SocialFacilityParkingZone)}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary focus-ring"
                >
                  {PARKING_ZONE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="sf-indoor-override"
                  className="block text-xs font-medium text-fg-secondary mb-1"
                >
                  Measured Indoor Play Area Override (m², optional)
                </label>
                <input
                  id="sf-indoor-override"
                  type="number"
                  min={1}
                  step={1}
                  placeholder="Derived from parcel DMS bulk envelope"
                  value={indoorOverride}
                  onChange={(e) => setIndoorOverride(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-border-control bg-elevated px-3 py-2 font-mono text-xs text-fg-primary focus-ring"
                />
              </div>
              <div>
                <label
                  htmlFor="sf-outdoor-override"
                  className="block text-xs font-medium text-fg-secondary mb-1"
                >
                  Measured Fenced Outdoor Play Area Override (m², optional)
                </label>
                <input
                  id="sf-outdoor-override"
                  type="number"
                  min={1}
                  step={1}
                  placeholder="Derived from unbuilt parcel footprint"
                  value={outdoorOverride}
                  onChange={(e) => setOutdoorOverride(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-border-control bg-elevated px-3 py-2 font-mono text-xs text-fg-primary focus-ring"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="sf-clinic-subuse"
                className="block text-xs font-semibold text-fg-primary mb-1"
              >
                DMS 2015 Health Facility Use
              </label>
              <select
                id="sf-clinic-subuse"
                value={clinicSubUse}
                onChange={(e) => setClinicSubUse(e.target.value as ClinicSubUse)}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary focus-ring"
              >
                <option value="Clinic">Clinic (Primary Health Care)</option>
                <option value="Medical consulting rooms">Medical consulting rooms</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="sf-consulting-rooms"
                className="block text-xs font-semibold text-fg-primary mb-1"
              >
                Consulting Rooms
              </label>
              <input
                id="sf-consulting-rooms"
                type="number"
                min={1}
                max={60}
                step={1}
                value={consultingRooms}
                onChange={(e) => {
                  const next = Math.max(1, Math.min(60, Math.floor(Number(e.target.value) || 1)));
                  setConsultingRooms(next);
                }}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 font-mono text-sm text-fg-primary focus-ring"
              />
            </div>

            <div>
              <label
                htmlFor="sf-parking-zone-clinic"
                className="block text-xs font-semibold text-fg-primary mb-1"
              >
                DMS Item 137 Parking Area
              </label>
              <select
                id="sf-parking-zone-clinic"
                value={parkingZone}
                onChange={(e) => setParkingZone(e.target.value as SocialFacilityParkingZone)}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary focus-ring"
              >
                {PARKING_ZONE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Zoning Verdict Summary Card */}
        <div className="rounded-lg border border-border-default bg-muted p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-fg-secondary block">Base Zone</span>
              <span className="font-semibold text-fg-primary">
                {evaluation.zoningCode}
                {evaluation.zoningName ? ` — ${evaluation.zoningName}` : ''}
              </span>
            </div>
            <div>
              <span className="text-fg-secondary block">Statutory Use Category</span>
              <span className="font-semibold text-fg-primary">
                {evaluation.applicableUseCategory}
              </span>
            </div>
            <div>
              <span className="text-fg-secondary block">Required Application</span>
              <span className="font-semibold text-fg-primary">
                {evaluation.requiredApplication}
              </span>
            </div>
            <div>
              <span className="text-fg-secondary block">Policy Reference</span>
              <span className="font-mono font-semibold text-fg-primary">
                {evaluation.policyReference}
              </span>
            </div>
          </div>
          <p className="text-xs text-fg-primary leading-relaxed">{evaluation.summary}</p>
          {evaluation.conditions.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 text-xs text-fg-secondary">
              {evaluation.conditions.map((cond, idx) => (
                <li key={idx}>{cond}</li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Children's Act 38 of 2005 Space Norms (ECD) + DMS Item 137 Parking */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {evaluation.spaceNorms && (
          <section
            aria-labelledby="space-norms-heading"
            className="bg-elevated rounded-lg border border-border-default p-6 shadow-sm space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3
                id="space-norms-heading"
                className="text-base font-semibold text-fg-primary flex items-center gap-2"
              >
                <Ruler className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                <span>Children&apos;s Act 38 of 2005 Space Norms</span>
              </h3>
              <span
                className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${
                  evaluation.spaceNorms.overallCompliant === true
                    ? 'bg-state-success/10 text-state-success border-state-success/30'
                    : evaluation.spaceNorms.overallCompliant === false
                      ? 'bg-state-error/10 text-state-error border-state-error/30'
                      : 'bg-muted text-fg-secondary border-border-default'
                }`}
              >
                {evaluation.spaceNorms.overallCompliant === true
                  ? 'Within Capacity'
                  : evaluation.spaceNorms.overallCompliant === false
                    ? 'Capacity Exceeded'
                    : 'Parcel Extent Needed'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-border-default bg-muted p-3">
                <span className="text-fg-secondary block">Indoor Floor Space (1.5 m²/child)</span>
                <span className="font-mono text-sm font-bold text-fg-primary mt-1 block">
                  {evaluation.spaceNorms.requiredIndoorSqm} m² req
                </span>
                <span className="text-fg-secondary block mt-0.5">
                  {evaluation.spaceNorms.availableIndoorSqm !== null
                    ? `${evaluation.spaceNorms.availableIndoorSqm} m² avail (max ${evaluation.spaceNorms.maxIndoorChildren})`
                    : 'Extent unavailable'}
                </span>
              </div>

              <div className="rounded-lg border border-border-default bg-muted p-3">
                <span className="text-fg-secondary block">Fenced Outdoor Play (2.0 m²/child)</span>
                <span className="font-mono text-sm font-bold text-fg-primary mt-1 block">
                  {evaluation.spaceNorms.requiredOutdoorSqm} m² req
                </span>
                <span className="text-fg-secondary block mt-0.5">
                  {evaluation.spaceNorms.availableOutdoorSqm !== null
                    ? `${evaluation.spaceNorms.availableOutdoorSqm} m² avail (max ${evaluation.spaceNorms.maxOutdoorChildren})`
                    : 'Extent unavailable'}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-border-default bg-muted p-3 flex items-center justify-between text-xs">
              <span className="font-medium text-fg-secondary">Effective Deterministic Maximum</span>
              <span className="font-mono text-sm font-bold text-fg-primary">
                {evaluation.spaceNorms.effectiveMaxChildren !== null
                  ? `${evaluation.spaceNorms.effectiveMaxChildren} children`
                  : 'Unavailable'}
              </span>
            </div>

            <p className="text-xs text-fg-secondary leading-relaxed">
              {evaluation.spaceNorms.rationale}
            </p>
          </section>
        )}

        <section
          aria-labelledby="item-137-parking-heading"
          className={`bg-elevated rounded-lg border border-border-default p-6 shadow-sm space-y-4 ${
            evaluation.spaceNorms ? '' : 'lg:col-span-2'
          }`}
        >
          <h3
            id="item-137-parking-heading"
            className="text-base font-semibold text-fg-primary flex items-center gap-2"
          >
            <Car className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            <span>DMS Item 137 Off-Street Parking &amp; Stop-and-Drop</span>
          </h3>

          {evaluation.parking ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                {evaluation.parking.useCategory === 'PLACE_OF_INSTRUCTION' ? (
                  <>
                    <div className="rounded-lg border border-border-default bg-muted p-3">
                      <span className="text-fg-secondary block">Stop-and-Drop Bays</span>
                      <span className="font-mono text-base font-bold text-fg-primary mt-1 block">
                        {evaluation.parking.stopAndDropBays}
                      </span>
                      <span className="text-fg-secondary block">1 per 20 learners</span>
                    </div>
                    <div className="rounded-lg border border-border-default bg-muted p-3">
                      <span className="text-fg-secondary block">Classroom &amp; Office Bays</span>
                      <span className="font-mono text-base font-bold text-fg-primary mt-1 block">
                        {evaluation.parking.staffAndClassroomBays}
                      </span>
                      <span className="text-fg-secondary block">
                        {evaluation.parking.classrooms} rooms, {evaluation.parking.offices} offices
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="rounded-lg border border-border-default bg-muted p-3">
                      <span className="text-fg-secondary block">Consulting Rooms</span>
                      <span className="font-mono text-base font-bold text-fg-primary mt-1 block">
                        {evaluation.parking.consultingRooms}
                      </span>
                      <span className="text-fg-secondary block">{evaluation.parking.parkingZone} area</span>
                    </div>
                    <div className="rounded-lg border border-border-default bg-muted p-3">
                      <span className="text-fg-secondary block">Applied Ratio</span>
                      <span className="font-mono text-base font-bold text-fg-primary mt-1 block">
                        {evaluation.parking.ratioPerConsultingRoom} / room
                      </span>
                      <span className="text-fg-secondary block">Range 2.5–5 bays/room</span>
                    </div>
                  </>
                )}

                <div className="rounded-lg border border-primary-500/30 bg-primary-500/10 p-3">
                  <span className="text-fg-secondary block">Total Bays Required</span>
                  <span className="font-mono text-base font-bold text-fg-primary mt-1 block">
                    {evaluation.parking.totalBaysRequired}
                  </span>
                  <span className="text-fg-secondary block">{evaluation.parking.parkingZone} zone</span>
                </div>
              </div>
              <p className="text-xs text-fg-secondary leading-relaxed">
                {evaluation.parking.rationale}
              </p>
            </>
          ) : (
            <p className="text-xs text-fg-secondary">
              DMS Item 137 parking schedule is unavailable until parcel base zoning is confirmed.
            </p>
          )}
        </section>
      </div>

      {/* Fire Safety (SANS 10400-T) & City Health Clearance Checklist */}
      <section
        aria-labelledby="fire-health-heading"
        className="bg-elevated rounded-lg border border-border-default p-6 shadow-sm space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3
            id="fire-health-heading"
            className="text-base font-semibold text-fg-primary flex items-center gap-2"
          >
            <Flame className="w-4 h-4 text-state-warning shrink-0" aria-hidden="true" />
            <span>Fire Safety (SANS 10400-T) &amp; City Health Clearance</span>
          </h3>

          <button
            type="button"
            onClick={() => void loadNearestFireStation()}
            disabled={isLoadingFire}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-border-default bg-muted text-xs font-medium text-fg-primary hover:bg-elevated focus-ring"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoadingFire ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh Fire Station Feed</span>
          </button>
        </div>

        {/* Live Nearest Fire Station Provenance Card */}
        <div className="rounded-lg border border-border-default bg-muted p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              {isOffline ? (
                <WifiOff className="w-4 h-4 text-state-warning shrink-0" aria-hidden="true" />
              ) : (
                <Building2 className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              )}
              <span className="text-xs font-semibold text-fg-primary">
                Nearest CoCT Fire Station (ODP_SPLIT_5/7)
              </span>
            </div>
            {isLoadingFire ? (
              <p className="text-xs text-fg-secondary">Querying live CoCT Fire Stations feed…</p>
            ) : fireStation && fireStation.status === 'available' && fireStation.distanceMeters !== null ? (
              <p className="text-xs text-fg-primary">
                <span className="font-semibold">{fireStation.name}</span> —{' '}
                <span className="font-mono font-bold">
                  {(fireStation.distanceMeters / 1000).toFixed(2)} km
                </span>{' '}
                ({fireStation.distanceMeters.toLocaleString('en-ZA')} m geodesic distance)
              </p>
            ) : (
              <p className="text-xs text-state-warning">
                Upstream unavailable ({fireStation?.unavailableReason ?? 'unavailable'}) — no
                fallback fire station distance is fabricated.
              </p>
            )}
          </div>
          <span
            className={`text-[11px] font-mono font-semibold uppercase px-2.5 py-1 rounded border ${
              fireStation?.status === 'available'
                ? 'bg-state-success/10 text-state-success border-state-success/30'
                : 'bg-state-warning/10 text-state-warning border-state-warning/30'
            }`}
          >
            {fireStation?.status === 'available' ? 'live' : 'unavailable'}
          </span>
        </div>

        {/* Statutory Clearance Items */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {evaluation.clearanceChecklist.map((item) => (
            <div
              key={item.id}
              className="rounded-lg border border-border-default bg-muted p-4 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <HeartPulse className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                  <span className="text-xs font-semibold text-fg-primary">{item.title}</span>
                </div>
                <span
                  className={`text-[10px] font-mono font-semibold uppercase px-2 py-0.5 rounded border shrink-0 ${
                    item.status === 'UPSTREAM_UNAVAILABLE'
                      ? 'bg-state-warning/10 text-state-warning border-state-warning/30'
                      : 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/30'
                  }`}
                >
                  {item.status.replace(/_/g, ' ')}
                </span>
              </div>
              <p className="text-[11px] font-medium text-fg-secondary">{item.authority}</p>
              <p className="text-xs text-fg-primary leading-relaxed">{item.requirementSummary}</p>
              <p className="text-[11px] font-mono text-fg-secondary pt-1 border-t border-border-default">
                Citation: {item.citationText}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Mandatory Statutory Disclaimer */}
      <div
        role="note"
        aria-label="Statutory disclaimer"
        className="rounded-lg border border-state-warning/30 bg-state-warning/10 p-4 flex items-start gap-3 text-xs text-fg-primary"
      >
        <Info className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">{evaluation.statutoryDisclaimer}</p>
      </div>
    </div>
  );
};
