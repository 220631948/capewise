/**
 * ============================================================
 * FILE: src/pages/PublicParcelPreviewPage.tsx
 * PURPOSE:
 *   Public, indexable parcel preview page mounted at /parcel/:parcelId inside
 *   PublicLayout. Loads core City of Cape Town cadastre facts via the public
 *   proxy (getLiveErfRecordById) and models FY2025 municipal rates through
 *   SpatialComputationService.coctFY2025() without hydrating Firebase Auth or
 *   authenticated workspace providers.
 *
 * RESPONSIBILITIES:
 *   - Fetch core cadastre facts via getLiveErfRecordById with allowFallback: false
 *   - Validate spatial coordinates in EPSG:4326 [longitude, latitude], rejecting [0, 0]
 *   - Delegate municipal rates estimates strictly to SpatialComputationService.coctFY2025()
 *   - Publish dynamic route title, meta description, and canonical link via useRouteMeta
 *   - Provide CTAs to /app/map, /rates, sign-in for /app/parcel/:parcelId, and
 *     R199 / R450 sealed dossier checkout via lazy-loaded CommercialSnapshotCheckoutModal
 *
 * ARCHITECTURE ROLE:
 *   Read-only public parcel preview under PublicLayout (/parcel/:parcelId).
 *   Kept strictly free of useAuth, useBookmarks, useProjects, CompareContext,
 *   and authenticated enrichment endpoints so guest visits emit zero 401 errors.
 *
 * KEY ELEMENTS:
 *   - PublicParcelPreviewPage (named & default export)
 *   - PublicParcelPreviewPageProps (optional fetchParcelById override for unit tests)
 *   - validateParcelLngLat helper (EPSG:4326 [lng, lat] guard rejecting [0, 0])
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useParams), react-dom (createPortal)
 *   - lucide-react
 *   - @/source_connectors/cctOpenDataClient (getLiveErfRecordById)
 *   - @/services/SpatialComputationService (SpatialComputationService)
 *   - @/hooks/useRouteMeta
 *   - @/utils/areaSlug (toAreaSlug)
 *   - lazy @/components/commercial/CommercialSnapshotCheckoutModal
 *
 * DATA FLOW:
 *   Input: :parcelId route param -> getLiveErfRecordById -> SpatialComputationService.coctFY2025
 *   Output: Verified cadastre facts, zoning label, rates preview, provenance, and conversion CTAs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for public SEO parcel preview route (/parcel/:parcelId).
 *
 * AI AGENT NOTES:
 *   - Never hardcode municipal rate factors; always delegate to SpatialComputationService.coctFY2025().
 *   - Keep CommercialSnapshotCheckoutModal behind React.lazy to preserve standalone chunk boundaries.
 *   - Never import useAuth, useBookmarks, useProjects, or CompareContext here.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useParams } from 'react-router';
import {
  ArrowRight,
  Calculator,
  ChevronRight,
  FileCheck2,
  Landmark,
  Lock,
  MapPin,
  Maximize2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { Button, Skeleton } from '@/components/ui';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import type { DossierProfile } from '@/components/commercial/DossierTierComparisonTable';
import { toAreaSlug } from '@/utils/areaSlug';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

const LOOKUP_TIMEOUT_MS = 15_000;

export interface PublicParcelRecord {
  id?: string;
  erfNumber?: string | number | null;
  allotmentArea?: string | null;
  suburb?: string | null;
  zoning?: string | null;
  areaSqm?: number | null;
  officialValue?: number | null;
  center?: { lat?: number | null; lng?: number | null } | null;
  properties?: Record<string, unknown> | null;
  provenance?: {
    sourceName?: string;
    verificationStatus?: string;
  } | null;
}

export interface PublicParcelPreviewPageProps {
  /** Optional cadastre lookup override for isolated unit testing. */
  fetchParcelById?: typeof getLiveErfRecordById;
}

/**
 * Validates parcel coordinates in EPSG:4326 [longitude, latitude] order
 * and explicitly rejects [0, 0] and out-of-range coordinates.
 */
export function validateParcelLngLat(
  lng: unknown,
  lat: unknown,
): [number, number] | null {
  if (typeof lng !== 'number' || typeof lat !== 'number') return null;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  if (Math.abs(lng) < 1e-6 && Math.abs(lat) < 1e-6) return null;
  return [lng, lat];
}

function formatZar(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Not available from source';
  return `R ${Math.round(value).toLocaleString('en-ZA')}`;
}

function extractOfficialValue(parcel: PublicParcelRecord | null): number | null {
  if (!parcel) return null;
  const candidates = [
    parcel.officialValue,
    parcel.properties?.OFFICIAL_VALUE,
    parcel.properties?.GV2025_VAL,
    parcel.properties?.MARKET_VALUATION,
  ];
  for (const candidate of candidates) {
    const num = typeof candidate === 'number' ? candidate : Number(candidate);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return null;
}

function extractAreaSqm(parcel: PublicParcelRecord | null): number | null {
  if (!parcel) return null;
  const candidates = [
    parcel.areaSqm,
    parcel.properties?.SHAPE_Area,
    parcel.properties?.AREA_SQM,
    parcel.properties?.LAND_EXTENT,
  ];
  for (const candidate of candidates) {
    const num = typeof candidate === 'number' ? candidate : Number(candidate);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return null;
}

export const PublicParcelPreviewPage: React.FC<PublicParcelPreviewPageProps> = ({
  fetchParcelById = getLiveErfRecordById,
}) => {
  const { parcelId } = useParams<{ parcelId: string }>();
  const [parcel, setParcel] = useState<PublicParcelRecord | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(parcelId));
  const [error, setError] = useState<string | null>(null);
  const [fetchNonce, setFetchNonce] = useState(0);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile>('TIER_1_FACTUAL');

  const erfLabel = parcel?.erfNumber ? `ERF ${parcel.erfNumber}` : parcelId ? `Parcel ${parcelId}` : 'Parcel Preview';
  const suburbName =
    (typeof parcel?.allotmentArea === 'string' && parcel.allotmentArea.trim()) ||
    (typeof parcel?.suburb === 'string' && parcel.suburb.trim()) ||
    null;
  const zoningLabel =
    (typeof parcel?.zoning === 'string' && parcel.zoning.trim()) ||
    (typeof parcel?.properties?.ZONE_DESC === 'string' && parcel.properties.ZONE_DESC.trim()) ||
    (typeof parcel?.properties?.ZONING === 'string' && parcel.properties.ZONING.trim()) ||
    'Not available from source';

  const canonicalPath = parcelId ? `/parcel/${encodeURIComponent(parcelId)}` : '/suburbs';

  useRouteMeta({
    title: suburbName
      ? `${erfLabel}, ${suburbName} — Cape Town Parcel Preview — CapeWise GIS`
      : `${erfLabel} — Cape Town Parcel Preview — CapeWise GIS`,
    description: suburbName
      ? `Public City of Cape Town cadastral preview for ${erfLabel} in ${suburbName}: land extent, indicative zoning (${zoningLabel}), municipal rates estimate, and instant feasibility dossier unlock.`
      : `Public City of Cape Town cadastral and zoning preview for ${erfLabel}, with municipal rates modelling and sealed feasibility dossier options.`,
    canonicalPath,
  });

  useEffect(() => {
    let cancelled = false;
    if (!parcelId) {
      setParcel(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);

    const loadParcel = async () => {
      setIsLoading(true);
      setParcel(null);
      setError(null);
      try {
        const record = (await fetchParcelById(parcelId, {
          allowFallback: false,
          signal: controller.signal,
        })) as PublicParcelRecord | null;
        if (cancelled) return;
        setParcel(record ?? null);
      } catch (err: unknown) {
        if (cancelled) return;
        const isAbort = err instanceof Error && err.name === 'AbortError';
        setError(
          isAbort
            ? 'The City of Cape Town cadastre lookup timed out. Please try again.'
            : err instanceof Error && err.message
              ? err.message
              : 'Unable to load parcel details from the City of Cape Town cadastre service.',
        );
      } finally {
        window.clearTimeout(timeoutId);
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void loadParcel();
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [parcelId, fetchParcelById, fetchNonce]);

  const handleRetry = useCallback(() => {
    setFetchNonce((n) => n + 1);
  }, []);

  const officialValue = useMemo(() => extractOfficialValue(parcel), [parcel]);
  const areaSqm = useMemo(() => extractAreaSqm(parcel), [parcel]);
  const validatedLngLat = useMemo(
    () => validateParcelLngLat(parcel?.center?.lng, parcel?.center?.lat),
    [parcel?.center?.lng, parcel?.center?.lat],
  );

  const fy2025Rates = useMemo(() => {
    if (officialValue == null) return null;
    return SpatialComputationService.coctFY2025(
      officialValue,
      zoningLabel !== 'Not available from source' ? zoningLabel : 'Single Residential 1',
    );
  }, [officialValue, zoningLabel]);

  const erfNumberString = parcel?.erfNumber ? String(parcel.erfNumber).trim() : '';
  const mapHref = erfNumberString
    ? `/app/map?erf=${encodeURIComponent(erfNumberString)}${
        suburbName ? `&allotmentArea=${encodeURIComponent(suburbName)}` : ''
      }`
    : suburbName
      ? `/app/map?allotmentArea=${encodeURIComponent(suburbName)}`
      : '/app/map';

  const ratesParams = new URLSearchParams();
  if (officialValue != null) {
    ratesParams.set('val', String(Math.round(officialValue)));
  }
  if (erfNumberString) {
    ratesParams.set('erf', erfNumberString);
  }
  if (suburbName) {
    ratesParams.set('suburb', suburbName);
  }
  const ratesHref = ratesParams.toString() ? `/rates?${ratesParams.toString()}` : '/rates';

  const suburbHref = suburbName ? `/suburbs/${toAreaSlug(suburbName)}` : '/suburbs';
  const workspaceParcelPath = parcelId ? `/app/parcel/${encodeURIComponent(parcelId)}` : '/app/map';

  const openCheckout = (profile: DossierProfile) => {
    setCheckoutProfile(profile);
    setCheckoutOpen(true);
  };

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-surface-300"
        >
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center hover:text-surface-50 transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Home
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
          <Link
            to={suburbHref}
            className="inline-flex min-h-[44px] items-center hover:text-surface-50 transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {suburbName || 'Suburbs'}
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
          <span className="text-surface-200">{erfLabel}</span>
        </nav>

        <header className="space-y-4 border-b border-surface-800 pb-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-surface-700 bg-surface-900 px-3 py-1 text-xs font-mono font-semibold uppercase tracking-wider text-primary-400">
            <Landmark className="h-3.5 w-3.5" aria-hidden="true" />
            Public Cadastral Preview · City of Cape Town
          </div>
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="space-y-2">
              <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
                {erfLabel}
                {suburbName ? `, ${suburbName}` : ''}
              </h1>
              <p className="text-sm sm:text-base text-surface-300 max-w-2xl">
                Verified cadastral summary, indicative zoning label, and municipal rates screening.
                Open the live map or unlock a sealed PDF feasibility dossier.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                to={mapHref}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <MapPin className="h-4 w-4" aria-hidden="true" />
                View on Live Map
              </Link>
              <Link
                to={ratesHref}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-900 px-5 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Calculator className="h-4 w-4" aria-hidden="true" />
                Post-SAPOA Rates
              </Link>
            </div>
          </div>
        </header>

        {isLoading ? (
          <div
            aria-label="Loading parcel cadastral preview"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
          >
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-3"
              >
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-7 w-36" />
                <Skeleton className="h-3 w-24" />
              </div>
            ))}
          </div>
        ) : error ? (
          <InlineAlert variant="error" title="Unable to load parcel record">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs leading-relaxed">{error}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-[44px] shrink-0"
                onClick={handleRetry}
              >
                <RefreshCw className="h-4 w-4 mr-2" aria-hidden="true" />
                Retry
              </Button>
            </div>
          </InlineAlert>
        ) : parcel ? (
          <>
            <section aria-label="Core cadastral facts" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-1.5">
                <span className="text-xs font-mono uppercase tracking-wider text-surface-400 block">
                  Erf &amp; Allotment Area
                </span>
                <span className="text-xl font-bold text-surface-50 block">{erfLabel}</span>
                {suburbName ? (
                  <Link
                    to={suburbHref}
                    className="inline-flex min-h-[44px] -my-2 items-center text-xs font-medium text-primary-400 hover:text-primary-300 underline rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {suburbName} suburb profile
                  </Link>
                ) : (
                  <span className="text-xs text-surface-400 block">City of Cape Town</span>
                )}
              </div>

              <div className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-1.5">
                <span className="text-xs font-mono uppercase tracking-wider text-surface-400 block">
                  Indicative Zoning
                </span>
                <span className="text-xl font-bold text-surface-50 block">{zoningLabel}</span>
                <span className="text-xs text-surface-400 block">Advisory municipal overlay</span>
              </div>

              <div className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-1.5">
                <span className="text-xs font-mono uppercase tracking-wider text-surface-400 block">
                  Land Extent
                </span>
                <span className="text-xl font-bold tabular-nums font-mono text-surface-50 flex items-center gap-1.5">
                  <Maximize2 className="h-4 w-4 text-primary-400 shrink-0" aria-hidden="true" />
                  {areaSqm != null ? `${Math.round(areaSqm).toLocaleString('en-ZA')} m²` : 'Not available'}
                </span>
                <span className="text-xs text-surface-400 block">
                  {validatedLngLat
                    ? `${validatedLngLat[0].toFixed(5)}°E, ${validatedLngLat[1].toFixed(5)}°N`
                    : 'Coordinates unavailable'}
                </span>
              </div>

              <div className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-1.5">
                <span className="text-xs font-mono uppercase tracking-wider text-surface-400 block">
                  Municipal Valuation
                </span>
                <span className="text-xl font-bold tabular-nums font-mono text-surface-50 block">
                  {formatZar(officialValue)}
                </span>
                <span className="text-xs text-surface-400 block">
                  {fy2025Rates
                    ? `Est. FY2025 rates: ${formatZar(fy2025Rates.monthlyPropertyRatesZar)}/mo`
                    : 'Valuation not published on parcel'}
                </span>
              </div>
            </section>

            {fy2025Rates && (
              <section
                aria-label="Municipal rates screening"
                className="rounded-2xl border border-surface-800 bg-surface-900 p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-surface-50">
                      FY2025 Municipal Rates Preview
                    </h2>
                    <p className="text-xs text-surface-300 mt-0.5">
                      Calculated using the City of Cape Town {fy2025Rates.band.tier} tariff band.
                      Compare against FY2026/27 post-SAPOA rates in the calculator.
                    </p>
                  </div>
                  <Link
                    to={ratesHref}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-4 py-2 text-xs font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <Calculator className="h-4 w-4" aria-hidden="true" />
                    Open FY2026/27 Rates Calculator
                  </Link>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="rounded-xl border border-surface-800 bg-surface-950/60 p-4">
                    <span className="text-xs text-surface-400 block">Monthly Property Rates</span>
                    <span className="text-lg font-bold tabular-nums font-mono text-surface-50 mt-1 block">
                      {formatZar(fy2025Rates.monthlyPropertyRatesZar)} / mo
                    </span>
                  </div>
                  <div className="rounded-xl border border-surface-800 bg-surface-950/60 p-4">
                    <span className="text-xs text-surface-400 block">Est. Fixed Utility Tariffs</span>
                    <span className="text-lg font-bold tabular-nums font-mono text-surface-50 mt-1 block">
                      {formatZar(
                        fy2025Rates.monthlyWaterBaseZar +
                          fy2025Rates.monthlyElectricityBaseZar +
                          fy2025Rates.monthlyRefuseBaseZar,
                      )}{' '}
                      / mo
                    </span>
                  </div>
                  <div className="rounded-xl border border-surface-800 bg-surface-950/60 p-4">
                    <span className="text-xs text-surface-400 block">Combined Monthly Estimate</span>
                    <span className="text-lg font-bold tabular-nums font-mono text-primary-300 mt-1 block">
                      {formatZar(fy2025Rates.totalMonthlyUtilityEstimateZar)} / mo
                    </span>
                  </div>
                </div>
              </section>
            )}

            <section
              aria-label="Unlock full dossier or workspace analysis"
              className="grid grid-cols-1 md:grid-cols-2 gap-6"
            >
              <div className="rounded-2xl border border-primary-500/40 bg-surface-900 p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-1.5 rounded border border-primary-500/30 bg-primary-500/10 px-2.5 py-0.5 text-[11px] font-mono font-bold uppercase text-primary-300">
                    <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Sealed PDF Dossier · No Account Required
                  </div>
                  <h2 className="text-lg font-bold text-surface-50">
                    Unlock Instant Feasibility Dossier
                  </h2>
                  <p className="text-sm text-surface-300 leading-relaxed">
                    Download a SHA-256 sealed PDF report for {erfLabel} via PayFast. Choose the
                    R199 Factual Snapshot or the R450 Full Feasibility Dossier with departure and
                    statutory screening.
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => openCheckout('TIER_1_FACTUAL')}
                    className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Unlock R199 Snapshot
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openCheckout('TIER_2_FEASIBILITY')}
                    className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-primary-500/50 bg-primary-600/15 px-4 py-2.5 text-sm font-semibold text-primary-300 hover:bg-primary-600/25 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Unlock R450 Full Dossier
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-surface-800 bg-surface-900 p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-1.5 rounded border border-surface-700 bg-surface-800 px-2.5 py-0.5 text-[11px] font-mono font-bold uppercase text-surface-200">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    Workspace Suite
                  </div>
                  <h2 className="text-lg font-bold text-surface-50">
                    Open Full Parcel Workspace
                  </h2>
                  <p className="text-sm text-surface-300 leading-relaxed">
                    Sign in to run full departure analysis, compare comparable sales, bookmark{' '}
                    {erfLabel}, and attach it to a team feasibility project.
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Link
                    to="/sign-in"
                    state={{ from: { pathname: workspaceParcelPath } }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-4 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Sign in to Open Workspace
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <Link
                    to={workspaceParcelPath}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-surface-700 px-4 py-2.5 text-sm font-medium text-surface-200 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Open /app/parcel
                  </Link>
                </div>
              </div>
            </section>

            <section
              aria-label="Provenance and advisory notice"
              className="rounded-2xl border border-surface-800 bg-surface-900/70 p-5 space-y-2 text-xs text-surface-300"
            >
              <div className="flex items-center gap-2 font-mono uppercase tracking-wider text-surface-200 font-semibold">
                <ShieldCheck className="h-4 w-4 text-primary-400" aria-hidden="true" />
                Provenance &amp; Advisory Notice
              </div>
              <p className="leading-relaxed">
                Source: {parcel.provenance?.sourceName || 'City of Cape Town Open Data Portal (Cadastral & Zoning layers)'}.
                Zoning overlays and municipal rates calculations are advisory screening figures and
                must be confirmed against the City of Cape Town zoning certificate, official title
                deed, and municipal rates clearance statement.
              </p>
            </section>
          </>
        ) : (
          <div className="rounded-2xl border border-surface-800 bg-surface-900 p-8 text-center space-y-4">
            <h2 className="text-xl font-bold text-surface-50">Parcel not found</h2>
            <p className="text-sm text-surface-300 max-w-lg mx-auto">
              No verified cadastral parcel matched &ldquo;{parcelId}&rdquo; in the City of Cape Town
              open data register. Search by erf number or suburb on the live map.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link
                to="/app/map"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Search on Live Map
              </Link>
              <Link
                to="/suburbs"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-surface-700 bg-surface-800 px-5 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Browse Cape Town Suburbs
              </Link>
            </div>
          </div>
        )}
      </div>

      {checkoutOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <Suspense fallback={null}>
            <CommercialSnapshotCheckoutModal
              isOpen={checkoutOpen}
              onClose={() => setCheckoutOpen(false)}
              erfNumber={erfNumberString || parcelId || ''}
              suburb={suburbName || 'Cape Town'}
              initialProfile={checkoutProfile}
            />
          </Suspense>,
          document.body,
        )}
    </div>
  );
};

export default PublicParcelPreviewPage;
