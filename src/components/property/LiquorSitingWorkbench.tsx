/**
 * ============================================================
 * FILE: src/components/property/LiquorSitingWorkbench.tsx
 * PURPOSE:
 *   Lazy-loaded Western Cape Liquor Act (WCLA) Liquor Licensing Siting
 *   Workbench mounted inside ParcelDetailPage (/app/parcel/:parcelId) and
 *   PlanningPage (/app/planning Studio 13).
 *
 * RESPONSIBILITIES:
 *   - Evaluate deterministic CoCT DMS 2015 zoning rights, WCLA Section 36(1)(b)
 *     prerequisites, and CoCT 2013 Liquor By-law Category 1-6 / Section 6
 *     trading hours via LiquorComplianceService (fail-closed on missing zoning)
 *   - Execute 500m WCLA Section 34(1)(e) sensitive-site spatial buffer screening
 *     via the authenticated server endpoint POST /api/permitwise/liquor/sensitive-sites
 *     across CoCT ODP schools, health, suburbWards, and bounded Overpass QL
 *     religious/aged-care/rehabilitation layers
 *   - Surface explicit per-layer attestation badges (ATTESTED, UNVERIFIED,
 *     TIMED_OUT, UNKNOWN_COVERAGE, ERROR) and block false-clear approvals
 *     whenever any required layer is unverified
 *   - Request a server-sealed WCLA Public-Interest Siting Dossier PDF via
 *     POST /api/planning/dossier/generate (reportType: 'liquor_siting_dossier')
 *     for entitled workspace users, or open CommercialSnapshotCheckoutModal
 *     pre-selected to TIER_3_LIQUOR_SITING when unentitled or quota-exhausted
 *   - Display statutory disclaimer stating results are indicative intelligence
 *     and do not replace a zoning certificate, DLO report, or WCLA adjudication
 *
 * ARCHITECTURE ROLE:
 *   Shared lazy-loaded workbench panel for both ParcelDetailPage (tab
 *   'liquor_siting') and PlanningPage (Studio 13 'liquor_siting').
 *
 * KEY ELEMENTS:
 *   - LiquorSitingWorkbench (named React.FC export)
 *   - LiquorSitingWorkbenchProps
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/LiquorComplianceService
 *   - @/services/permitwise/LiquorSensitiveSiteScreener (types only)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - Lazy modal import: @/components/commercial/CommercialSnapshotCheckoutModal
 *
 * DATA FLOW:
 *   Input:  parcelId, erfNumber, suburb, zoningCode, coordinates [lng, lat]
 *   Output: Interactive WCLA siting analysis, 500m proximity table, ward-notice
 *           card, and server-sealed WCLA siting dossier PDF or checkout modal
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Removed client-side preview-seal PDF generation; routed
 *     entitled workspace exports to POST /api/planning/dossier/generate and
 *     opened CommercialSnapshotCheckoutModal (TIER_3_LIQUOR_SITING) on
 *     unentitled or 402 QUOTA_EXHAUSTED responses.
 *   - 2026-12-31: Initial creation for Western Cape liquor licensing siting workbench.
 *
 * AI AGENT NOTES:
 *   - Use only Tailwind v4 semantic design tokens from src/index.css.
 *   - Never generate unbilled preview-seal PDFs in the browser.
 *   - Never render governance markers (§N) or internal jargon in UI copy.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  Info,
  Loader2,
  MapPin,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  defaultVenueSubtypeForLicence,
  evaluateLiquorCompliance,
  LIQUOR_STATUTORY_DISCLAIMER,
  type LiquorLicenceType,
  type LiquorVenueSubtype,
  type LiquorZoningComplianceStatus,
} from '@/services/permitwise/LiquorComplianceService';
import type { LiquorSensitiveScreeningResult } from '@/services/permitwise/LiquorSensitiveSiteScreener';
import type { LayerAttestation } from '@/services/permitwise/PermitWiseScreeningOrchestrator';
import { extractValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';
import { downloadBlob } from '@/utils/blobDownload';
import { resolveApiUrl } from '@/utils/apiConfig';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

function decodeBase64PdfBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface LiquorSitingWorkbenchProps {
  parcelId: string | null;
  erfNumber?: string | null;
  suburb?: string | null;
  zoningCode?: string | null;
  coordinates?: readonly [number, number] | null; // EPSG:4326 [lng, lat]
  officialRollValue?: number | null;
}

const ON_CONSUMPTION_SUBTYPES: ReadonlyArray<{ value: LiquorVenueSubtype; label: string }> = [
  { value: 'restaurant_bar', label: 'Restaurant / Bar (DMS: Business premises)' },
  { value: 'hotel_lounge', label: 'Hotel / Guest Lounge (DMS: Hotel / Sale of alcoholic beverages)' },
  { value: 'place_of_entertainment', label: 'Place of Entertainment / Nightclub (DMS: Place of entertainment)' },
  { value: 'tavern', label: 'Tavern / Shebeen (DMS: Place of entertainment)' },
  { value: 'micro_manufacturer_taproom', label: 'Micro-Manufacturer / Taproom (DMS: Sale of alcoholic beverages)' },
];

const OFF_CONSUMPTION_SUBTYPES: ReadonlyArray<{ value: LiquorVenueSubtype; label: string }> = [
  { value: 'liquor_shop', label: 'Bottle Store / Off-Consumption Retail (DMS: Business premises)' },
  { value: 'micro_manufacturer_taproom', label: 'Micro-Manufacturer Off-Sales Outlet (DMS: Sale of alcoholic beverages)' },
];

const ON_CLOSING_HOUR_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 22, label: '22:00 (Early evening)' },
  { value: 23, label: '23:00 (Category 1 ceiling)' },
  { value: 24, label: '00:00 Midnight (Category 2 standard ceiling)' },
  { value: 26, label: '02:00 (Category 3/4 standard; Hotel in Cat 1/2)' },
  { value: 28, label: '04:00 (Category 3/4 Section 6 extended)' },
];

const OFF_CLOSING_HOUR_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 18, label: '18:00 (Standard Mon-Sat limit, Section 5)' },
  { value: 20, label: '20:00 (Section 6(6)(b) extended Mon-Sat)' },
  { value: 21, label: '21:00 (Exceeds CoCT 2013 By-law ceiling)' },
];

function getZoningBadgeStyle(status: LiquorZoningComplianceStatus): {
  badgeClass: string;
  label: string;
} {
  switch (status) {
    case 'PERMITTED_PRIMARY':
      return {
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        label: 'Primary Right (DMS 2015)',
      };
    case 'PERMITTED_ADDITIONAL':
      return {
        badgeClass: 'bg-state-info/10 text-state-info border border-state-info/30',
        label: 'Additional Use (Conditional)',
      };
    case 'CONSENT_USE_REQUIRED':
      return {
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        label: 'Consent Use Required (Section 42(i))',
      };
    case 'REZONING_REQUIRED':
      return {
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Prohibited — Rezoning Required (Section 42(a))',
      };
    case 'ZONING_UNAVAILABLE':
    default:
      return {
        badgeClass: 'bg-surface-200 text-surface-700 border border-surface-300',
        label: 'Zoning Unavailable (Fail-Closed)',
      };
  }
}

function getAttestationBadge(attestation: LayerAttestation): {
  badgeClass: string;
  label: string;
} {
  if (attestation.attested && attestation.status === 'ATTESTED') {
    return {
      badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
      label: 'ATTESTED',
    };
  }
  if (attestation.status === 'TIMED_OUT') {
    return {
      badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
      label: 'TIMED OUT',
    };
  }
  if (attestation.status === 'ERROR') {
    return {
      badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
      label: 'ERROR',
    };
  }
  return {
    badgeClass: 'bg-surface-200 text-surface-700 border border-surface-300',
    label: attestation.status.replace(/_/g, ' '),
  };
}

export const LiquorSitingWorkbench: React.FC<LiquorSitingWorkbenchProps> = ({
  parcelId,
  erfNumber,
  suburb,
  zoningCode,
  coordinates,
  officialRollValue,
}) => {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;

  const [licenceType, setLicenceType] = useState<LiquorLicenceType>('on_consumption');
  const [venueSubtype, setVenueSubtype] = useState<LiquorVenueSubtype>('restaurant_bar');
  const [closingHour24, setClosingHour24] = useState<number>(23);
  const [sundayTradingRequested, setSundayTradingRequested] = useState<boolean>(false);

  const [screeningResult, setScreeningResult] = useState<LiquorSensitiveScreeningResult | null>(null);
  const [isScreening, setIsScreening] = useState<boolean>(false);
  const [screeningError, setScreeningError] = useState<string | null>(null);

  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [exportStatusMessage, setExportStatusMessage] = useState<string | null>(null);
  const [lastSealShortCode, setLastSealShortCode] = useState<string | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);

  const validCoords = useMemo(
    () =>
      coordinates
        ? extractValidLngLat([coordinates[0], coordinates[1]], NULL_ISLAND_EPSILON_1E4)
        : null,
    [coordinates],
  );

  const handleLicenceTypeChange = (nextType: LiquorLicenceType) => {
    setLicenceType(nextType);
    setVenueSubtype(defaultVenueSubtypeForLicence(nextType));
    setClosingHour24(nextType === 'off_consumption' ? 18 : 23);
    setSundayTradingRequested(false);
  };

  const compliance = useMemo(
    () =>
      evaluateLiquorCompliance({
        zoningCode,
        licenceType,
        venueSubtype,
        proposedTradingWindow: {
          closingHour24,
          sundayTradingRequested,
        },
      }),
    [zoningCode, licenceType, venueSubtype, closingHour24, sundayTradingRequested],
  );

  const runSpatialScreening = useCallback(async () => {
    if (!validCoords) {
      setScreeningError('Valid Cape Town parcel coordinates are required for 500m sensitive-site screening.');
      return;
    }

    setIsScreening(true);
    setScreeningError(null);
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      };
      try {
        const { auth } = await import('@/lib/firebase');
        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        if (idToken) {
          headers.Authorization = `Bearer ${idToken}`;
        }
      } catch {
        // Proceed without Bearer token if Firebase auth is unavailable in local/test mode
      }

      const response = await fetch(resolveApiUrl('/api/permitwise/liquor/sensitive-sites'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          coordinates: validCoords,
          radiusMeters: 500,
        }),
      });

      const payload = (await response.json().catch(() => null)) as
        | (LiquorSensitiveScreeningResult & { message?: string; error?: string })
        | null;

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error('Sign in to run 500m sensitive-site spatial screening.');
        }
        if (response.status === 403) {
          throw new Error('Your account does not have permission to run sensitive-site screening.');
        }
        throw new Error(
          payload?.message ||
            payload?.error ||
            `Unable to complete 500m sensitive-site spatial screening (HTTP ${response.status}).`,
        );
      }

      if (!payload || typeof payload !== 'object' || !('layers' in payload)) {
        throw new Error('Server returned an invalid sensitive-site screening payload.');
      }

      setScreeningResult(payload as LiquorSensitiveScreeningResult);
    } catch (err) {
      setScreeningError(
        err instanceof Error
          ? err.message
          : 'Unable to complete 500m sensitive-site spatial screening.',
      );
    } finally {
      setIsScreening(false);
    }
  }, [validCoords]);

  const validLng = validCoords?.[0] ?? null;
  const validLat = validCoords?.[1] ?? null;

  // Reset stale screening when parcel coordinates change
  useEffect(() => {
    setScreeningResult(null);
    setScreeningError(null);
    setLastSealShortCode(null);
    setExportStatusMessage(null);
  }, [validLng, validLat, parcelId]);

  const handleExportSealedPdf = async () => {
    if (!validCoords) {
      setExportStatusMessage(
        'Cannot seal a WCLA siting dossier without valid Cape Town parcel coordinates.',
      );
      return;
    }

    setIsExportingPdf(true);
    setExportStatusMessage(null);
    try {
      const idToken =
        user && typeof user.getIdToken === 'function'
          ? await user.getIdToken().catch(() => null)
          : null;

      if (!idToken) {
        setExportStatusMessage(
          'Sign in with an entitled workspace or complete single-dossier checkout to download a server-sealed WCLA dossier.',
        );
        setCheckoutOpen(true);
        return;
      }

      const response = await fetch(resolveApiUrl('/api/planning/dossier/generate'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          reportType: 'liquor_siting_dossier',
          profile: 'TIER_3_LIQUOR_SITING',
          parcelId: parcelId || `cct-${erfNumber || 'parcel'}`,
          erfNumber: erfNumber || parcelId || 'Unverified',
          suburb: suburb || 'Cape Town Metro',
          zoningCode: compliance.normalizedZoneCode || zoningCode || 'UNVERIFIED',
          coordinates: [validCoords[0], validCoords[1]],
          ...(typeof officialRollValue === 'number' && Number.isFinite(officialRollValue)
            ? { valuationZar: officialRollValue }
            : {}),
          licenceType,
          venueSubtype,
          proposedTradingWindow: {
            closingHour24,
            sundayTradingRequested,
          },
          ...(screeningResult ? { sensitiveScreening: screeningResult } : {}),
        }),
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as {
          error?: string;
          code?: string;
        };
        if (
          response.status === 401 ||
          response.status === 402 ||
          response.status === 403 ||
          errBody.code === 'QUOTA_EXHAUSTED'
        ) {
          setExportStatusMessage(
            errBody.error ||
              'Workspace export quota exhausted or entitlement required. Purchase a standalone WCLA Liquor Siting Dossier to continue.',
          );
          setCheckoutOpen(true);
          return;
        }
        throw new Error(
          errBody.error || `Failed to generate server-sealed WCLA siting dossier (HTTP ${response.status}).`,
        );
      }

      const payload = (await response.json()) as {
        pdfBase64?: string;
        filename?: string;
        shortCode?: string;
      };
      if (!payload.pdfBase64) {
        throw new Error('Server returned an empty sealed WCLA dossier payload.');
      }

      const pdfBytes = decodeBase64PdfBytes(payload.pdfBase64);
      const shortCode = payload.shortCode || 'SEALED';
      const safeSlug = (erfNumber || parcelId || 'parcel').replace(/[^a-zA-Z0-9_-]/g, '_');
      const filename =
        payload.filename || `CapeWise_WCLA_Liquor_Siting_Dossier_${safeSlug}_${shortCode}.pdf`;
      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      downloadBlob(blob, filename);

      setLastSealShortCode(shortCode);
      setExportStatusMessage(
        `Server-sealed WCLA public-interest siting dossier exported (Seal ${shortCode}).`,
      );
    } catch (err) {
      setExportStatusMessage(
        err instanceof Error
          ? err.message
          : 'Failed to generate sealed WCLA siting dossier PDF.',
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const zoningBadge = getZoningBadgeStyle(compliance.status);
  const subtypeOptions =
    licenceType === 'off_consumption' ? OFF_CONSUMPTION_SUBTYPES : ON_CONSUMPTION_SUBTYPES;
  const closingOptions =
    licenceType === 'off_consumption' ? OFF_CLOSING_HOUR_OPTIONS : ON_CLOSING_HOUR_OPTIONS;

  return (
    <div data-testid="liquor-siting-workbench" className="space-y-6">
      {/* Header & Controls Card */}
      <section className="bg-elevated rounded-xl border border-border-default p-5 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <h2 className="text-lg font-semibold text-fg-primary flex items-center gap-2">
              <Scale className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <span className="min-w-0 whitespace-normal break-words">
                Western Cape Liquor Licensing Siting Workbench (WCLA)
              </span>
            </h2>
            <p className="text-xs text-fg-secondary">
              Pre-application siting due diligence for Erf {erfNumber || parcelId || 'Unselected'}{' '}
              {suburb ? `(${suburb})` : ''} under CoCT DMS 2015, Western Cape Liquor Act 4 of 2008
              (Sections 34(1), 36(1)(b) &amp; 59(1)), and CoCT 2013 Liquor Trading By-law.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={runSpatialScreening}
              disabled={isScreening || !validCoords}
              className={cn(
                'inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                validCoords
                  ? 'bg-primary-fill text-fg-on-primary border-primary-fill hover:bg-primary-fill-hover disabled:opacity-60'
                  : 'bg-surface-200 text-surface-500 border-surface-300 cursor-not-allowed',
              )}
            >
              {isScreening ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{screeningResult ? 'Re-run 500m Sensitive-Site Check' : 'Run 500m Sensitive-Site Check'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportSealedPdf}
              disabled={isExportingPdf || !validCoords}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-xs font-semibold bg-surface-100 text-fg-primary border border-border-control hover:bg-surface-200 disabled:opacity-60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {isExportingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-4 h-4" aria-hidden="true" />
              )}
              <span>Export Sealed WCLA Dossier (PDF)</span>
            </button>
          </div>
        </div>

        {/* Configuration Controls */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-3 border-t border-border-default">
          <div className="space-y-1.5">
            <label htmlFor="wcla-licence-type" className="block text-xs font-semibold text-fg-primary">
              WCLA Licence Type
            </label>
            <select
              id="wcla-licence-type"
              value={licenceType}
              onChange={(e) => handleLicenceTypeChange(e.target.value as LiquorLicenceType)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <option value="on_consumption">On-Consumption Licence</option>
              <option value="off_consumption">Off-Consumption Licence</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="wcla-venue-subtype" className="block text-xs font-semibold text-fg-primary">
              Premises / DMS Land Use
            </label>
            <select
              id="wcla-venue-subtype"
              value={venueSubtype}
              onChange={(e) => setVenueSubtype(e.target.value as LiquorVenueSubtype)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {subtypeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="wcla-closing-hour" className="block text-xs font-semibold text-fg-primary">
              Proposed Closing Time
            </label>
            <select
              id="wcla-closing-hour"
              value={closingHour24}
              onChange={(e) => setClosingHour24(Number(e.target.value))}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {closingOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <label
              htmlFor="wcla-sunday-trading"
              className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2 rounded-lg border border-border-default bg-surface-50 text-xs font-medium text-fg-primary cursor-pointer"
            >
              <input
                id="wcla-sunday-trading"
                type="checkbox"
                checked={sundayTradingRequested}
                onChange={(e) => setSundayTradingRequested(e.target.checked)}
                className="w-4 h-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <span>Request Sunday Trading</span>
            </label>
          </div>
        </div>

        {exportStatusMessage && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-state-info/10 border border-state-info/30 text-xs text-fg-primary"
          >
            <span className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-state-info shrink-0" aria-hidden="true" />
              {exportStatusMessage}
            </span>
            {lastSealShortCode && (
              <span className="font-mono font-bold text-primary-600 dark:text-primary-400">
                {lastSealShortCode}
              </span>
            )}
          </div>
        )}
      </section>

      {/* Deterministic DMS 2015 Zoning & CoCT 2013 Trading Hours Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: DMS 2015 Zoning & WCLA Section 36 */}
        <section className="bg-elevated rounded-xl border border-border-default p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-fg-primary flex items-center gap-2">
              <Building2 className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <span>DMS 2015 Zoning &amp; WCLA Section 36</span>
            </h3>
            <span className={cn('px-2.5 py-1 rounded-full text-[11px] font-semibold', zoningBadge.badgeClass)}>
              {zoningBadge.label}
            </span>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-surface-50 border border-border-default">
              <dt className="text-fg-secondary font-medium">Resolved Base Zone</dt>
              <dd className="text-fg-primary font-semibold mt-0.5">
                {compliance.normalizedZoneCode
                  ? `${compliance.normalizedZoneCode} — ${compliance.zoneName}`
                  : 'Unavailable (Fail-Closed)'}
              </dd>
            </div>
            <div className="p-3 rounded-lg bg-surface-50 border border-border-default">
              <dt className="text-fg-secondary font-medium">DMS 2015 Item Reference</dt>
              <dd className="text-fg-primary font-semibold mt-0.5">{compliance.dmsItemReference}</dd>
            </div>
            <div className="p-3 rounded-lg bg-surface-50 border border-border-default sm:col-span-2">
              <dt className="text-fg-secondary font-medium">{compliance.wclaSection36.statutoryCitation} Prerequisite</dt>
              <dd className="text-fg-primary font-semibold mt-0.5">{compliance.wclaSection36.requiredDocument}</dd>
              <p className="text-fg-secondary mt-1 leading-relaxed">{compliance.wclaSection36.summary}</p>
            </div>
          </dl>

          <div className="text-[11px] text-fg-secondary space-y-1">
            {compliance.advisoryNotes.map((note, idx) => (
              <p key={idx} className="flex items-start gap-1.5">
                <Info className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{note}</span>
              </p>
            ))}
          </div>
        </section>

        {/* Card 2: CoCT 2013 Liquor By-law Trading Hours (WCLA Section 59(1)) */}
        <section className="bg-elevated rounded-xl border border-border-default p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-fg-primary flex items-center gap-2">
              <Clock className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <span>CoCT 2013 By-law Trading Hours (WCLA Section 59(1))</span>
            </h3>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-surface-100 text-fg-primary border border-border-default">
              {compliance.tradingHours.bylawCategory.replace('_', ' ')}
            </span>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-surface-50 border border-border-default sm:col-span-2">
              <dt className="text-fg-secondary font-medium">Municipal By-law Category</dt>
              <dd className="text-fg-primary font-semibold mt-0.5">{compliance.tradingHours.categoryLabel}</dd>
            </div>
            <div className="p-3 rounded-lg bg-surface-50 border border-border-default">
              <dt className="text-fg-secondary font-medium">Standard Trading Window</dt>
              <dd className="text-fg-primary font-semibold mt-0.5">
                {compliance.tradingHours.standardOpeningTime} – {compliance.tradingHours.standardClosingTime}
              </dd>
              <p className="text-[11px] text-fg-secondary mt-0.5">{compliance.tradingHours.standardTradingDays}</p>
            </div>
            <div className="p-3 rounded-lg bg-surface-50 border border-border-default">
              <dt className="text-fg-secondary font-medium">Section 6 Extended Ceiling</dt>
              <dd className="text-fg-primary font-semibold mt-0.5">
                {compliance.tradingHours.extendedHoursEligible
                  ? `Up to ${compliance.tradingHours.maxExtendedClosingTime}`
                  : 'Not Eligible Beyond Standard Cap'}
              </dd>
              <p className="text-[11px] text-fg-secondary mt-0.5">
                Sunday: {compliance.tradingHours.sundayHoursWindow || 'Not permitted'}
              </p>
            </div>
          </dl>

          {compliance.tradingHours.flags.length > 0 && (
            <div className="p-3 rounded-lg bg-state-warning-bg border border-state-warning-border space-y-1.5">
              {compliance.tradingHours.flags.map((flag, idx) => (
                <p key={idx} className="text-xs text-state-warning flex items-start gap-2 font-medium">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{flag}</span>
                </p>
              ))}
            </div>
          )}

          {compliance.tradingHours.consentPrerequisites.length > 0 && (
            <ul className="text-xs text-fg-secondary space-y-1 list-disc list-inside">
              {compliance.tradingHours.consentPrerequisites.map((req, idx) => (
                <li key={idx}>{req}</li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* 500m Sensitive-Site Spatial Buffer & Ward Notice Section */}
      <section className="bg-elevated rounded-xl border border-border-default p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-fg-primary flex items-center gap-2">
              <MapPin className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <span>500m Sensitive-Site Buffer &amp; Municipal Ward Notice (WCLA Section 34(1)(e))</span>
            </h3>
            <p className="text-xs text-fg-secondary mt-0.5">
              Queries CoCT ODP schools, health facilities, ward boundaries, and OpenStreetMap places of worship, aged-care, and rehabilitation centres.
            </p>
          </div>
          {validCoords && (
            <span className="font-mono text-[11px] text-fg-secondary">
              EPSG:4326 [{validCoords[0].toFixed(5)}, {validCoords[1].toFixed(5)}]
            </span>
          )}
        </div>

        {!validCoords && (
          <div className="p-4 rounded-lg bg-state-warning-bg border border-state-warning-border text-xs text-state-warning flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">Coordinates Unavailable (Fail-Closed)</p>
              <p className="mt-0.5">
                Valid Cape Town parcel coordinates are required before running a 500m sensitive-site buffer or ward-boundary lookup. Select a geocoded parcel to enable spatial screening.
              </p>
            </div>
          </div>
        )}

        {screeningError && (
          <div className="p-4 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{screeningError}</span>
          </div>
        )}

        {validCoords && !screeningResult && !isScreening && !screeningError && (
          <div className="p-4 rounded-lg bg-surface-50 border border-border-default text-xs text-fg-secondary flex items-center justify-between gap-3">
            <span>
              500m sensitive-site screening has not been run yet for this parcel. Click{' '}
              <strong className="text-fg-primary">Run 500m Sensitive-Site Check</strong> above to query CoCT ODP and Overpass layers with fail-closed layer attestation.
            </span>
          </div>
        )}

        {screeningResult && (
          <div className="space-y-4">
            {/* Fail-Closed Unverified Banner */}
            {screeningResult.clearApprovalBlocked ? (
              <div
                role="alert"
                className="p-4 rounded-lg bg-state-warning-bg border border-state-warning-border text-xs text-state-warning flex items-start gap-2.5"
              >
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    Partial / Unverified Screening — Clear Approval Blocked ({screeningResult.completenessStatus})
                  </p>
                  <p className="mt-0.5">{screeningResult.blockedReason}</p>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-lg bg-state-success-bg border border-state-success-border text-xs text-state-success flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="font-semibold">
                  All 4 spatial layers attested (schools, health, suburbWards, overpassSensitiveSites).
                </span>
              </div>
            )}

            {/* Per-Layer Attestation Pills */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(
                [
                  screeningResult.layers.schools,
                  screeningResult.layers.health,
                  screeningResult.layers.suburbWards,
                  screeningResult.layers.overpassSensitiveSites,
                ] as const
              ).map((layer) => {
                const badge = getAttestationBadge(layer);
                return (
                  <div
                    key={layer.layer}
                    className="p-3 rounded-lg bg-surface-50 border border-border-default space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-fg-primary font-mono">
                        {layer.layer}
                      </span>
                      <span className={cn('px-2 py-0.5 rounded text-[10px] font-bold', badge.badgeClass)}>
                        {badge.label}
                      </span>
                    </div>
                    {layer.reason && (
                      <p className="text-[11px] text-fg-secondary line-clamp-2">{layer.reason}</p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Ward Boundary Notice Card */}
            <div className="p-3.5 rounded-lg bg-surface-50 border border-border-default text-xs flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="font-semibold text-fg-primary">Municipal Ward &amp; Subcouncil Notice: </span>
                {screeningResult.wardBoundary ? (
                  <span className="text-fg-secondary">
                    Ward {screeningResult.wardBoundary.wardNumber || 'Unresolved'} • Subcouncil{' '}
                    {screeningResult.wardBoundary.subcouncil || 'Unresolved'} • Suburb{' '}
                    {screeningResult.wardBoundary.suburbName || suburb || 'Cape Town'}
                  </span>
                ) : (
                  <span className="text-state-warning font-medium">
                    Unverified — Confirm ward boundary manually before serving WCLA Section 37 notices.
                  </span>
                )}
              </div>
              <span className="text-[11px] font-mono text-fg-secondary">
                {screeningResult.summaryCounts.total} site(s) within {screeningResult.radiusMeters}m
              </span>
            </div>

            {/* 500m Sensitive-Site Proximity Table */}
            <div className="overflow-x-auto rounded-lg border border-border-default">
              <table className="w-full text-left border-collapse text-xs">
                <caption className="sr-only">
                  Sensitive institutions within 500 meters for WCLA Section 34(1)(e) screening
                </caption>
                <thead className="bg-surface-100 border-b border-border-default text-fg-secondary">
                  <tr>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold">Institution Name</th>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold">Category</th>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold">Distance (m)</th>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold">WCLA Reference</th>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold">Source Layer</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default bg-elevated">
                  {screeningResult.sites.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3.5 py-4 text-center text-fg-secondary">
                        {screeningResult.clearApprovalBlocked
                          ? 'No sensitive institutions returned from attested layers, but missing layers block a clear determination.'
                          : 'No mapped sensitive institutions identified within 500m across all attested layers.'}
                      </td>
                    </tr>
                  ) : (
                    screeningResult.sites.map((site) => (
                      <tr key={site.id} className="hover:bg-surface-50">
                        <td className="px-3.5 py-2.5 font-medium text-fg-primary">{site.name}</td>
                        <td className="px-3.5 py-2.5 text-fg-secondary">{site.categoryLabel}</td>
                        <td className="px-3.5 py-2.5 font-mono font-semibold text-fg-primary">
                          {site.distanceMeters} m
                        </td>
                        <td className="px-3.5 py-2.5 text-fg-secondary">{site.wclaClause}</td>
                        <td className="px-3.5 py-2.5 font-mono text-[11px] text-fg-secondary">
                          {site.sourceLayer}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Mandatory Statutory Disclaimer */}
      <footer className="p-4 rounded-xl bg-surface-100 border border-border-default text-[11px] text-fg-secondary leading-relaxed">
        <p className="font-semibold text-fg-primary mb-1">Statutory Disclaimer</p>
        <p>{LIQUOR_STATUTORY_DISCLAIMER}</p>
      </footer>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={user}
            erfNumber={erfNumber || ''}
            suburb={suburb || ''}
            initialProfile="TIER_3_LIQUOR_SITING"
            initialPrivacyMode="no_pi"
            metadata={{
              licenceType,
              venueSubtype,
              closingHour24,
              sundayTradingRequested,
            }}
            onComplete={(result) => {
              setLastSealShortCode(result.shortCode);
              setExportStatusMessage(
                `Server-sealed WCLA public-interest siting dossier ready (Seal ${result.shortCode}).`,
              );
              setCheckoutOpen(false);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
