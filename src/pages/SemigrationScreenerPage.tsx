/**
 * ============================================================
 * FILE: src/pages/SemigrationScreenerPage.tsx
 * PURPOSE:
 *   Public route (/semigration-screener) under AppRouteShell allowing
 *   relocating homebuyers to screen Cape Town properties for 15-minute
 *   walking access to schools, healthcare, groceries, parks, MyCiTi bus
 *   stops, and rail stations without signing in.
 *
 * RESPONSIBILITIES:
 *   - Resolve Cape Town erven via useCommercialErfLookup (GET /api/commercial/lookup/erf)
 *     with 409 suburb disambiguation, 404 not-found, and 503 graceful handling
 *   - Query POST /api/accessibility/public-summary with validated EPSG:4326 parcel coordinates
 *   - Display 15-minute walk score, transit score, six amenity counts, and
 *     OSM_WESTERN_CAPE_2026_Q4 network provenance badge
 *   - Fail closed cleanly when routing is unavailable or times out (never fabricate radial distances)
 *   - Sync erf and suburb query parameters to the browser URL for direct sharing
 *   - Lazy-load CommercialSnapshotCheckoutModal reading pricing from DOSSIER_TIERS
 *     and honoring WD_STAT_01_NO_PI_CLEARED via DEFAULT_DOSSIER_PRIVACY_MODE ('no_pi')
 *   - Render a shortlist upsell card referencing CREDIT_PACK_CATALOG.pack_5 (Starter 5-Pack)
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition & relocation screening route ('/semigration-screener')
 *   mounted under AppRouteShell in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - SemigrationScreenerPage (exported React.FC)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/hooks/useCommercialErfLookup
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/useToast
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, DEFAULT_DOSSIER_PRIVACY_MODE, getPopiaWarrantyNotice)
 *   - @/services/billing/planCatalog (CREDIT_PACK_CATALOG)
 *   - @/types/accessibilityScorecard (PublicAccessibilitySummary)
 *   - @/utils/semigrationScreenerUrl
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: Optional URL query params (erf, suburb) and guest erf/suburb form submission
 *   Output: Resolved parcel summary, 15-minute accessibility summary (or fail-closed notice),
 *           lazy dossier checkout modal, and Starter 5-Pack shortlist CTA
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Adopted shared PublicParcelLookupCard (requireZoning={false})
 *     and PublicParcelContext with resolveInitialPublicParcel hydration, and
 *     updated signed-in non-admin Starter 5-Pack CTA label and helper copy.
 *   - 2026-12-31: Created public /semigration-screener page with guest accessibility summary API.
 *
 * AI AGENT NOTES:
 *   - Never hardcode ZAR prices; read from DOSSIER_TIERS and CREDIT_PACK_CATALOG.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve bundle boundaries.
 *   - Never fabricate radial distances when Valhalla routing is unavailable.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Bus,
  CheckCircle2,
  Compass,
  FileCheck2,
  Footprints,
  GraduationCap,
  Hospital,
  Info,
  Layers,
  Link2,
  Link as LinkIcon,
  Loader2,
  RefreshCw,
  ShoppingBag,
  Train,
  Trees,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  PublicParcelLookupCard,
  type ResolvedPublicParcel,
} from '@/components/commercial/PublicParcelLookupCard';
import {
  resolveInitialPublicParcel,
  useOptionalPublicParcel,
} from '@/contexts/PublicParcelContext';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/useToast';
import {
  DEFAULT_DOSSIER_PRIVACY_MODE,
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import { CREDIT_PACK_CATALOG } from '@/services/billing/planCatalog';
import { formatZar } from '@/utils/formatters';
import {
  buildSemigrationScreenerPath,
  buildSemigrationScreenerSearchParams,
  extractValidWgs84Origin,
  parseSemigrationErf,
  parseSemigrationSuburb,
} from '@/utils/semigrationScreenerUrl';
import type {
  PublicAccessibilityAmenityCounts,
  PublicAccessibilitySummary,
} from '@/types/accessibilityScorecard';
import type { Wgs84Coord } from '@/types/spatial';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;
const DEFAULT_NETWORK_VERSION = 'OSM_WESTERN_CAPE_2026_Q4';

interface AmenityMetricTile {
  key: keyof PublicAccessibilityAmenityCounts;
  label: string;
  helper: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}

const AMENITY_TILES: readonly AmenityMetricTile[] = [
  {
    key: 'schools',
    label: 'Schools',
    helper: 'Primary & secondary within 15 min walk',
    icon: GraduationCap,
  },
  {
    key: 'healthcare',
    label: 'Healthcare & Clinics',
    helper: 'Clinics & medical facilities nearby',
    icon: Hospital,
  },
  {
    key: 'groceryRetail',
    label: 'Grocery & Retail',
    helper: 'Supermarkets & daily essentials',
    icon: ShoppingBag,
  },
  {
    key: 'publicParks',
    label: 'Public Parks',
    helper: 'Parks & green open spaces',
    icon: Trees,
  },
  {
    key: 'mycitiBusStops',
    label: 'MyCiTi Bus Stops',
    helper: 'Scheduled rapid-transit bus stops',
    icon: Bus,
  },
  {
    key: 'railStations',
    label: 'Rail Stations',
    helper: 'Metrorail commuter stations',
    icon: Train,
  },
] as const;

function getScoreToneClasses(score: number | null): string {
  if (score === null) {
    return 'border-border-default bg-muted/60 text-fg-secondary';
  }
  if (score >= 70) {
    return 'border-state-success/30 bg-state-success-bg text-state-success';
  }
  if (score >= 40) {
    return 'border-state-warning/30 bg-state-warning-bg text-state-warning';
  }
  return 'border-state-error/30 bg-state-error-bg text-state-error';
}

function getWalkabilityLabel(score: number | null): string {
  if (score === null) return 'Not available';
  if (score >= 70) return 'High walkability';
  if (score >= 40) return 'Moderate walkability';
  return 'Car-dependent pocket';
}

export const SemigrationScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Semigration & 15-Minute Accessibility Screener — CapeWise GIS',
    description:
      'Screen any Cape Town erf for 15-minute walking access to schools, clinics, groceries, parks, MyCiTi buses, and rail stations — free with no sign-in required.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const userRole = auth?.claims?.role ?? null;
  const isBillingAdmin = userRole === 'tenant_admin' || userRole === 'super_admin';
  const publicParcel = useOptionalPublicParcel();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const urlErf = parseSemigrationErf(searchParams.get('erf'));
  const urlSuburb = parseSemigrationSuburb(searchParams.get('suburb'));

  const initialResolutionRef = useRef<ReturnType<typeof resolveInitialPublicParcel> | null>(null);
  if (initialResolutionRef.current === null) {
    initialResolutionRef.current = resolveInitialPublicParcel(
      {
        erf: urlErf || null,
        suburb: urlSuburb || null,
      },
      publicParcel?.parcel
    );
  }
  const initialResolved = initialResolutionRef.current;

  const initialErf = initialResolved.parcel.erf ?? '';
  const initialSuburb = initialResolved.parcel.suburb ?? '';

  const [activeErfNumber, setActiveErfNumber] = useState<string>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb);
  const [activeOrigin, setActiveOrigin] = useState<Wgs84Coord | null>(null);
  const [activeSg26, setActiveSg26] = useState<string>(initialResolved.parcel.sg26 ?? '');

  const [summary, setSummary] = useState<PublicAccessibilitySummary | null>(null);
  const [isLoadingSummary, setIsLoadingSummary] = useState<boolean>(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [selectedDossierProfile, setSelectedDossierProfile] =
    useState<DossierProfile>('TIER_1_FACTUAL');

  const summaryRequestIdRef = useRef<number>(0);

  const hasSyncedInitialUrlRef = useRef(false);
  useEffect(() => {
    if (hasSyncedInitialUrlRef.current || !publicParcel) return;
    hasSyncedInitialUrlRef.current = true;
    if (initialResolved.hasExplicitParcelIdentityInUrl) {
      publicParcel.replaceParcel(initialResolved.parcel);
    }
  }, [publicParcel, initialResolved]);

  const syncUrlParams = useCallback(
    (erf: string, suburb: string) => {
      if (typeof window === 'undefined') return;
      const nextParams = buildSemigrationScreenerSearchParams({
        erf: erf || null,
        suburb: suburb || null,
      });
      setSearchParams(
        (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const fetchPublicAccessibilitySummary = useCallback(
    async (parcelSg26: string, origin: Wgs84Coord, isStillCurrent: () => boolean) => {
      if (typeof fetch !== 'function') {
        setSummary(null);
        setSummaryError(
          'Accessibility summary service is unavailable in this environment. You can still order an official property dossier below.'
        );
        return;
      }

      const localSummaryId = summaryRequestIdRef.current + 1;
      summaryRequestIdRef.current = localSummaryId;
      setIsLoadingSummary(true);
      setSummaryError(null);

      try {
        const response = await fetch('/api/accessibility/public-summary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parcelSg26,
            origin,
          }),
        });

        if (!isStillCurrent() || summaryRequestIdRef.current !== localSummaryId) {
          return;
        }

        let payload: Record<string, unknown> = {};
        try {
          const parsed: unknown = await response.json();
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            payload = parsed as Record<string, unknown>;
          }
        } catch {
          payload = {};
        }

        if (!response.ok) {
          const message =
            typeof payload.message === 'string' && payload.message.trim().length > 0
              ? payload.message.trim()
              : 'Unable to compute 15-minute accessibility summary for this parcel right now.';
          setSummary(null);
          setSummaryError(message);
          return;
        }

        setSummary(payload as unknown as PublicAccessibilitySummary);
      } catch {
        if (!isStillCurrent() || summaryRequestIdRef.current !== localSummaryId) {
          return;
        }
        setSummary(null);
        setSummaryError(
          'Unable to reach the street-network accessibility service. You can retry below or order an official property dossier.'
        );
      } finally {
        if (isStillCurrent() && summaryRequestIdRef.current === localSummaryId) {
          setIsLoadingSummary(false);
        }
      }
    },
    []
  );

  const handleLookupStart = useCallback(() => {
    summaryRequestIdRef.current += 1;
    setSummary(null);
    setSummaryError(null);
    setIsLoadingSummary(false);
    setActiveOrigin(null);
    setActiveSg26('');
  }, []);

  const handleParcelResolved = useCallback(
    (parcel: ResolvedPublicParcel) => {
      setActiveErfNumber(parcel.erfNumber);
      setActiveSuburb(parcel.suburb);
      syncUrlParams(parcel.erfNumber, parcel.suburb);

      const sg26Code = parcel.sg26Code || (parcel.erfNumber ? `ERF-${parcel.erfNumber}` : '');
      setActiveSg26(sg26Code);

      const origin = extractValidWgs84Origin(parcel.coordinates);
      setActiveOrigin(origin);

      if (!origin) {
        setSummary(null);
        setSummaryError(
          'Parcel coordinates could not be verified for street-network accessibility screening. No straight-line estimates were fabricated — you can still order an official property dossier below.'
        );
        return;
      }

      void fetchPublicAccessibilitySummary(sg26Code, origin, () => true);
    },
    [syncUrlParams, fetchPublicAccessibilitySummary]
  );

  const handleParcelCleared = useCallback(() => {
    summaryRequestIdRef.current += 1;
    setActiveErfNumber('');
    setActiveSuburb('');
    setActiveOrigin(null);
    setActiveSg26('');
    setSummary(null);
    setSummaryError(null);
    setIsLoadingSummary(false);
    syncUrlParams('', '');
  }, [syncUrlParams]);

  const handleRetrySummary = () => {
    if (!activeOrigin || !activeSg26) return;
    void fetchPublicAccessibilitySummary(activeSg26, activeOrigin, () => true);
  };

  const handleOpenCheckout = (profile: DossierProfile) => {
    setSelectedDossierProfile(profile);
    setIsCheckoutOpen(true);
  };

  const handleCopyShareableLink = async () => {
    const sharePath = buildSemigrationScreenerPath({
      erf: activeErfNumber || null,
      suburb: activeSuburb || null,
    });
    const shareUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${sharePath}`
        : sharePath;

    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.clipboard ||
        typeof navigator.clipboard.writeText !== 'function'
      ) {
        throw new Error('Clipboard access is unavailable in this browser.');
      }
      await navigator.clipboard.writeText(shareUrl);
      toast({
        title: 'Shareable Link Copied',
        description: 'Copied your /semigration-screener parcel link to the clipboard.',
        variant: 'default',
      });
    } catch {
      toast({
        title: 'Unable to Copy Link',
        description: 'Copy the link directly from your browser address bar to share this screen.',
        variant: 'destructive',
      });
    }
  };

  const tier1Spec = DOSSIER_TIERS.TIER_1_FACTUAL;
  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const starterPack = CREDIT_PACK_CATALOG.pack_5;
  const popiaNotice = getPopiaWarrantyNotice();

  const starterPackHref = isBillingAdmin
    ? `/app/settings?tab=billing&pack=${encodeURIComponent(starterPack.id)}`
    : user
      ? '/app/map'
      : `/sign-up?pack=${encodeURIComponent(starterPack.id)}`;
  const starterPackCtaLabel = isBillingAdmin
    ? `Buy ${starterPack.name} (${formatZar(starterPack.priceZar, WHOLE_ZAR_OPTIONS)})`
    : user
      ? 'Open Live Map'
      : `Get ${starterPack.name} (${formatZar(starterPack.priceZar, WHOLE_ZAR_OPTIONS)})`;

  const isUnavailableStatus =
    summary !== null && (summary.status === 'unavailable' || summary.status === 'timeout');
  const isAvailableStatus = summary !== null && summary.status === 'available';
  const displayedNetworkVersion =
    summary?.provenance?.networkVersion?.trim() || DEFAULT_NETWORK_VERSION;

  return (
    <div className="min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-5xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Semigration &amp; 15-Min Accessibility Screener</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-600 dark:text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Compass className="w-4 h-4 shrink-0" aria-hidden="true" />
            Free Public Relocation Tool · 15-Minute Street-Network Walkability
          </div>
          <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-fg-primary">
            Cape Town Semigration &amp; 15-Minute Accessibility Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Screen any shortlisted Cape Town erf for 15-minute walking access to schools, clinics,
            groceries, public parks, MyCiTi bus stops, and Metrorail stations — no sign-in required.
          </p>
        </header>

        {/* Shared Public Parcel Lookup Card */}
        <PublicParcelLookupCard
          idPrefix="semigration"
          heading="Screen a Cape Town Property by Street Address or Erf"
          description="Search by Cape Town street address or enter an erf number and optional suburb to resolve the live City of Cape Town cadastre parcel and compute its 15-minute walking amenity summary."
          variant="default"
          requireZoning={false}
          autoLookupInitialErf={Boolean(initialErf)}
          erfSubmitLabel="Screen Parcel"
          initialErf={activeErfNumber}
          initialSuburb={activeSuburb}
          hasActiveParcel={Boolean(activeErfNumber || publicParcel?.hasActiveParcel)}
          onLookupStart={handleLookupStart}
          onParcelResolved={handleParcelResolved}
          onParcelCleared={handleParcelCleared}
          headerAction={
            activeErfNumber ? (
              <button
                type="button"
                onClick={() => void handleCopyShareableLink()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border-control bg-canvas px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-600 dark:hover:text-primary-300 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Link2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Copy Share Link
              </button>
            ) : undefined
          }
        />

        {/* Accessibility Summary Results Panel */}
        <section
          aria-labelledby="accessibility-results-heading"
          data-testid="accessibility-results-panel"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <h2
                id="accessibility-results-heading"
                className="text-lg font-bold text-fg-primary flex items-center gap-2"
              >
                <Footprints
                  className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0"
                  aria-hidden="true"
                />
                15-Minute Walking &amp; Transit Summary
              </h2>
              <p className="text-xs text-fg-secondary">
                Aggregate street-network amenity counts within a 15-minute walk. Raw municipal
                facility coordinates and polygon overlays are redacted in guest previews.
              </p>
            </div>
            <span
              data-testid="network-provenance-badge"
              className="inline-flex items-center gap-1.5 rounded-full border border-border-default bg-canvas px-3 py-1 font-mono text-[11px] font-semibold text-fg-secondary shrink-0"
            >
              <Info className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              {displayedNetworkVersion}
            </span>
          </div>

          {isLoadingSummary && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-border-default bg-canvas p-5 text-sm text-fg-secondary flex items-center gap-3"
            >
              <Loader2 className="w-5 h-5 animate-spin text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <span>Computing 15-minute street-network walking and transit catchment...</span>
            </div>
          )}

          {!isLoadingSummary && summaryError && (
            <div
              role="alert"
              data-testid="accessibility-summary-error"
              className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-4 text-xs text-fg-primary space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                <p className="leading-relaxed min-w-0 whitespace-normal break-words">
                  {summaryError}
                </p>
              </div>
              {activeOrigin && activeSg26 && (
                <button
                  type="button"
                  onClick={handleRetrySummary}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Retry Accessibility Screen
                </button>
              )}
            </div>
          )}

          {!isLoadingSummary && isUnavailableStatus && summary && (
            <div
              role="status"
              data-testid="accessibility-unavailable-notice"
              className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-5 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className="w-5 h-5 text-state-warning shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1 min-w-0">
                  <p className="text-sm font-bold text-fg-primary">
                    {summary.status === 'timeout'
                      ? 'Street-network routing timed out for this parcel'
                      : 'Street-network pedestrian routing is temporarily unavailable'}
                  </p>
                  <p className="text-xs text-fg-secondary leading-relaxed whitespace-normal break-words">
                    {summary.unavailableReason ||
                      'Live pedestrian street-network routing is currently unreachable.'}{' '}
                    CapeWise fails closed rather than fabricating straight-line radial distances.
                    You can still order an official sealed property dossier below.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <span className="font-mono text-xs text-fg-secondary">
                  Walk Score: — · Transit Score: —
                </span>
                {activeOrigin && activeSg26 && (
                  <button
                    type="button"
                    onClick={handleRetrySummary}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Retry Routing Check
                  </button>
                )}
              </div>
            </div>
          )}

          {!isLoadingSummary && isAvailableStatus && summary && (
            <div className="space-y-5" data-testid="accessibility-available-results">
              {/* Walk & Transit Score Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div
                  data-testid="walk-score-card"
                  className={`rounded-xl border p-4 flex items-center justify-between gap-4 ${getScoreToneClasses(summary.walkScore15Min)}`}
                >
                  <div className="space-y-1 min-w-0">
                    <span className="block text-[11px] font-bold uppercase tracking-wider">
                      15-Min Walk Score
                    </span>
                    <p className="text-3xl font-mono font-bold leading-none">
                      {summary.walkScore15Min !== null ? (
                        <>
                          {summary.walkScore15Min}
                          <span className="text-sm font-normal opacity-80">/100</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </p>
                    <span className="block text-xs font-medium">
                      {getWalkabilityLabel(summary.walkScore15Min)}
                    </span>
                  </div>
                  <div className="h-11 w-11 rounded-xl bg-elevated/80 flex items-center justify-center shrink-0">
                    <Footprints className="w-6 h-6" aria-hidden="true" />
                  </div>
                </div>

                <div
                  data-testid="transit-score-card"
                  className={`rounded-xl border p-4 flex items-center justify-between gap-4 ${getScoreToneClasses(summary.transitScore15Min)}`}
                >
                  <div className="space-y-1 min-w-0">
                    <span className="block text-[11px] font-bold uppercase tracking-wider">
                      15-Min Transit Score
                    </span>
                    <p className="text-3xl font-mono font-bold leading-none">
                      {summary.transitScore15Min !== null ? (
                        <>
                          {summary.transitScore15Min}
                          <span className="text-sm font-normal opacity-80">/100</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </p>
                    <span className="block text-xs font-medium">
                      MyCiTi rapid bus &amp; commuter rail access
                    </span>
                  </div>
                  <div className="h-11 w-11 rounded-xl bg-elevated/80 flex items-center justify-center shrink-0">
                    <Bus className="w-6 h-6" aria-hidden="true" />
                  </div>
                </div>
              </div>

              {/* Six 15-Minute Walking Amenity Category Counts */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {AMENITY_TILES.map((tile) => {
                  const IconComponent = tile.icon;
                  const count = summary.amenitiesWithin15MinWalk[tile.key];
                  return (
                    <div
                      key={tile.key}
                      data-testid={`amenity-count-${tile.key}`}
                      className="rounded-xl border border-border-default bg-canvas p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-fg-primary min-w-0 whitespace-normal break-words">
                          {tile.label}
                        </span>
                        <IconComponent
                          className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0"
                          aria-hidden={true}
                        />
                      </div>
                      <p className="text-2xl font-mono font-bold text-fg-primary leading-none">
                        {count}
                      </p>
                      <p className="text-[11px] text-fg-secondary leading-snug">{tile.helper}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {!isLoadingSummary && !summary && !summaryError && (
            <div
              data-testid="accessibility-empty-state"
              className="rounded-xl border border-border-default bg-canvas p-5 text-sm text-fg-secondary space-y-2"
            >
              <p className="font-semibold text-fg-primary">
                Enter an erf number above to screen 15-minute school, clinic, park, and transit
                counts.
              </p>
              <p className="text-xs leading-relaxed">
                Results are computed on the Cape Town pedestrian street network (
                <span className="font-mono">{DEFAULT_NETWORK_VERSION}</span>) and return aggregate
                category counts only — never synthetic straight-line estimates.
              </p>
            </div>
          )}
        </section>

        {/* Conversion Row: Official Sealed Dossier CTA + Shortlist Starter 5-Pack Upsell */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Official Sealed Dossier Card */}
          <section
            aria-labelledby="semigration-dossier-cta-heading"
            data-testid="dossier-checkout-card"
            className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <p className="text-xs font-mono uppercase tracking-wider text-primary-600 dark:text-primary-400">
                Single-Parcel Verification · Self-Serve PayFast Checkout
              </p>
              <h2
                id="semigration-dossier-cta-heading"
                className="text-lg font-bold text-fg-primary flex items-center gap-2"
              >
                <FileCheck2
                  className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0"
                  aria-hidden="true"
                />
                Order an Official Sealed Property Dossier
              </h2>
              <p className="text-xs text-fg-secondary leading-relaxed">
                Before making an offer from another province, verify official parcel extent, DMS
                2015 zoning, GV2025 valuation, post-SAPOA rates, and hazard checks in a
                cryptographically sealed PDF.
              </p>

              <div className="space-y-2.5 pt-1">
                <div className="rounded-xl border border-border-default bg-canvas p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-fg-primary">{tier1Spec.shortLabel}</span>
                    <span className="font-mono text-xs font-bold text-primary-600 dark:text-primary-400">
                      {formatZar(tier1Spec.priceZar, WHOLE_ZAR_OPTIONS)}
                    </span>
                  </div>
                  <p className="text-[11px] text-fg-secondary leading-snug">{tier1Spec.summary}</p>
                </div>

                <div className="rounded-xl border border-border-default bg-canvas p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-fg-primary">{tier2Spec.shortLabel}</span>
                    <span className="font-mono text-xs font-bold text-primary-600 dark:text-primary-400">
                      {formatZar(tier2Spec.priceZar, WHOLE_ZAR_OPTIONS)}
                    </span>
                  </div>
                  <p className="text-[11px] text-fg-secondary leading-snug">{tier2Spec.summary}</p>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  data-testid="launch-tier1-checkout"
                  onClick={() => handleOpenCheckout('TIER_1_FACTUAL')}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-xs font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Order {tier1Spec.shortLabel}
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-testid="launch-tier2-checkout"
                  onClick={() => handleOpenCheckout('TIER_2_FEASIBILITY')}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-primary-500/50 bg-canvas hover:border-primary-500 px-4 py-2.5 text-xs font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Order {tier2Spec.shortLabel}
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </button>
              </div>
              <p className="text-[11px] text-fg-secondary leading-relaxed">{popiaNotice}</p>
            </div>
          </section>

          {/* Shortlist Starter 5-Pack Upsell Card */}
          <section
            aria-labelledby="semigration-pack5-heading"
            data-testid="shortlist-pack5-card"
            className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-mono uppercase tracking-wider text-primary-600 dark:text-primary-400">
                  Comparing Multiple Homes?
                </p>
                <span className="rounded-full border border-border-default bg-canvas px-2.5 py-0.5 font-mono text-[11px] font-semibold text-fg-primary">
                  {starterPack.credits} Credits ·{' '}
                  {formatZar(starterPack.pricePerCreditZar, WHOLE_ZAR_OPTIONS)} / dossier
                </span>
              </div>

              <h2
                id="semigration-pack5-heading"
                className="text-lg font-bold text-fg-primary flex items-center gap-2"
              >
                <Layers
                  className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0"
                  aria-hidden="true"
                />
                {starterPack.name}
              </h2>

              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-mono font-bold text-fg-primary">
                  {formatZar(starterPack.priceZar, WHOLE_ZAR_OPTIONS)}
                </span>
                <span className="text-xs text-fg-secondary">
                  one-off · {starterPack.credits} prepaid dossier credits (15% SA VAT incl.)
                </span>
              </div>

              <p className="text-xs text-fg-secondary leading-relaxed">{starterPack.tagline}</p>

              <ul className="space-y-1.5 text-xs text-fg-secondary pt-1">
                {starterPack.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <CheckCircle2
                      className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 whitespace-normal break-words">{feature}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2 pt-1">
              <Link
                to={starterPackHref}
                data-testid="shortlist-pack5-cta"
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-primary-500/50 bg-canvas hover:border-primary-500 px-5 py-2.5 text-xs font-bold text-fg-primary hover:text-primary-600 dark:hover:text-primary-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {starterPackCtaLabel}
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </Link>
              <p className="text-[11px] text-fg-secondary text-center">
                {isBillingAdmin
                  ? 'Self-serve PayFast checkout in Settings > Billing. No recurring subscription.'
                  : user
                    ? 'Ask a workspace billing admin to purchase prepaid 5-packs in Settings > Billing, or explore parcels on the Live Map.'
                    : 'Create a free workspace to activate your prepaid 5-pack via PayFast.'}
              </p>
            </div>
          </section>
        </div>

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            15-minute accessibility summaries reflect aggregate pedestrian network counts only and
            do not replace formal City of Cape Town zoning certificates or school-feeder
            confirmations.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4"
            >
              Rates Calculator
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4"
            >
              Terms of Use
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4"
            >
              Privacy Policy
            </Link>
          </div>
        </footer>
      </div>

      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={activeErfNumber}
            suburb={activeSuburb}
            user={user}
            initialProfile={selectedDossierProfile}
            initialPrivacyMode={DEFAULT_DOSSIER_PRIVACY_MODE}
          />
        </Suspense>
      )}
    </div>
  );
};
