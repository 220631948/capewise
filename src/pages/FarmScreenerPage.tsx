/**
 * ============================================================
 * FILE: src/pages/FarmScreenerPage.tsx
 * PURPOSE:
 *   Public route (/farm-screener) under PublicLayout allowing Western Cape
 *   rural buyers, conveyancers, and agricultural brokerages to search seeded
 *   provincial farm portions, view instant fail-closed SALA Act 70 of 1970 and
 *   DWS WARMS Section 21 previews, purchase sealed PROVINCIAL_FARM dossiers
 *   via guest checkout, and compare Team / Enterprise volume workspace plans.
 *
 * RESPONSIBILITIES:
 *   - Search Western Cape farms by PRCL_KEY, FARM_NAME, PORTION_NO, RD_name, or DISTRICT
 *   - Sync shareable URL query parameters (key or q) and copy share links
 *   - Render portion disambiguation for multiple matches and an honest fail-closed
 *     notice with manual SG21 entry guidance and /pilot + /support links on zero matches
 *   - Render instant fail-closed SALA Act 70 of 1970 and DWS WARMS Section 21 screening
 *   - Lazy-load CommercialSnapshotCheckoutModal pre-selected to PROVINCIAL_FARM
 *   - Render brokerage & conveyancer volume upsell sourced from PLAN_CATALOG (Team & Enterprise)
 *   - Set route-specific SEO metadata via useRouteMeta
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition & rural due-diligence route ('/farm-screener') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - FarmScreenerPage (exported React.FC)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/useToast
 *   - @/services/provincialFarmService (searchProvincialFarms, ProvincialFarmRecord)
 *   - @/services/agriculturalComplianceService (evaluateAgriculturalCompliance)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: Optional URL query params (key or q) and user search/selection
 *   Output: Provincial farm metadata, fail-closed SALA & DWS WARMS checklists,
 *           lazy PROVINCIAL_FARM checkout modal, and Team/Enterprise plan links
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created public Western Cape provincial farm screener and
 *     PROVINCIAL_FARM guest checkout surface.
 *
 * AI AGENT NOTES:
 *   - Never import src/services/reports/provincialFarmDossierSeal.ts here (server-only).
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve bundle boundaries.
 *   - Use semantic Tailwind v4 tokens from src/index.css only and plain-English statutory copy.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Droplets,
  ExternalLink,
  FileCheck2,
  Link2,
  MapPin,
  Search,
  Shield,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/useToast';
import {
  searchProvincialFarms,
  type ProvincialFarmRecord,
} from '@/services/provincialFarmService';
import { evaluateAgriculturalCompliance } from '@/services/agriculturalComplianceService';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import { formatZar } from '@/utils/formatters';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const RURAL_DISTRICT_FILTERS = [
  'Cape Winelands',
  'Overberg',
  'Garden Route',
  'West Coast',
  'Central Karoo',
] as const;

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

export const FarmScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Western Cape Farm SALA & DWS WARMS Due Diligence Screener — CapeWise GIS',
    description:
      'Screen Western Cape agricultural parcels for Subdivision of Agricultural Land Act 70 of 1970 (SALA) triggers and Department of Water and Sanitation WARMS Section 21 obligations, then purchase a sealed provincial farm PDF dossier.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialKey = searchParams.get('key')?.trim() ?? '';
  const initialQuery = searchParams.get('q')?.trim() ?? '';

  const [queryInput, setQueryInput] = useState<string>(initialKey || initialQuery);
  const [activeQuery, setActiveQuery] = useState<string>(initialKey || initialQuery);
  const [results, setResults] = useState<ProvincialFarmRecord[]>([]);
  const [selectedFarm, setSelectedFarm] = useState<ProvincialFarmRecord | null>(null);
  const [hasSearched, setHasSearched] = useState<boolean>(false);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);

  const syncUrlParams = useCallback(
    (next: { key?: string | null; q?: string | null }) => {
      const params = new URLSearchParams();
      if (next.key && next.key.trim()) {
        params.set('key', next.key.trim());
      } else if (next.q && next.q.trim()) {
        params.set('q', next.q.trim());
      }
      setSearchParams(
        (prev) => (prev.toString() === params.toString() ? prev : params),
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const runSearch = useCallback(
    async (rawQuery: string, options?: { autoSelectExactKey?: string; syncUrl?: boolean }) => {
      const trimmed = rawQuery.trim();
      setIsSearching(true);
      setSearchError(null);
      setActiveQuery(trimmed);

      try {
        const matches = await searchProvincialFarms(trimmed, 12);
        setResults(matches);
        setHasSearched(true);

        if (options?.autoSelectExactKey) {
          const exact =
            matches.find(
              (farm) => farm.prclKey.toLowerCase() === options.autoSelectExactKey!.toLowerCase()
            ) ?? matches[0] ?? null;
          setSelectedFarm(exact);
          if (options.syncUrl && exact) {
            syncUrlParams({ key: exact.prclKey });
          }
        } else if (matches.length === 1) {
          setSelectedFarm(matches[0]);
          if (options?.syncUrl) {
            syncUrlParams({ key: matches[0].prclKey });
          }
        } else {
          setSelectedFarm(null);
          if (options?.syncUrl) {
            syncUrlParams({ q: trimmed });
          }
        }
      } catch {
        setSearchError('Unable to load the Western Cape farm cadastre dataset. Please try again.');
        setResults([]);
        setSelectedFarm(null);
      } finally {
        setIsSearching(false);
      }
    },
    [syncUrlParams]
  );

  // Hydrate initial URL query (?key= or ?q=) or load a Cape Winelands preview list
  useEffect(() => {
    let active = true;
    const hydrate = async () => {
      if (initialKey) {
        if (!active) return;
        await runSearch(initialKey, { autoSelectExactKey: initialKey, syncUrl: false });
      } else if (initialQuery) {
        if (!active) return;
        await runSearch(initialQuery, { syncUrl: false });
      } else {
        setIsSearching(true);
        try {
          const featured = await searchProvincialFarms('Cape Winelands', 6);
          if (!active) return;
          setResults(featured);
          if (featured.length > 0) {
            setSelectedFarm(featured[0]);
          }
        } catch {
          if (!active) return;
          setResults([]);
        } finally {
          if (active) setIsSearching(false);
        }
      }
    };
    void hydrate();
    return () => {
      active = false;
    };
    // Initial hydration only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFormSubmit = (e: React.SyntheticEvent) => {
    e.preventDefault();
    void runSearch(queryInput, { syncUrl: true });
  };

  const handleDistrictSelect = (district: string) => {
    setQueryInput(district);
    void runSearch(district, { syncUrl: true });
  };

  const handleSelectFarm = (farm: ProvincialFarmRecord) => {
    setSelectedFarm(farm);
    syncUrlParams({ key: farm.prclKey });
  };

  const handleCopyShareLink = async () => {
    const shareUrl =
      typeof window !== 'undefined'
        ? selectedFarm
          ? `${window.location.origin}/farm-screener?key=${encodeURIComponent(selectedFarm.prclKey)}`
          : activeQuery
            ? `${window.location.origin}/farm-screener?q=${encodeURIComponent(activeQuery)}`
            : `${window.location.origin}/farm-screener`
        : '/farm-screener';

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        toast({
          title: 'Share link copied',
          description: selectedFarm
            ? `Copied direct link for ${selectedFarm.farmName} (Portion ${selectedFarm.portionNo}).`
            : 'Copied Western Cape farm screener link.',
        });
      }
    } catch {
      toast({
        title: 'Copy unavailable',
        description: 'Copy the URL directly from your browser address bar.',
      });
    }
  };

  const compliance = useMemo(() => {
    if (!selectedFarm) return null;
    return evaluateAgriculturalCompliance({
      prclKey: selectedFarm.prclKey,
      farmName: selectedFarm.farmName,
      portionNo: selectedFarm.portionNo,
      rdName: selectedFarm.rdName,
      district: selectedFarm.district,
      municipality: selectedFarm.municipality,
      areaM2: selectedFarm.areaM2,
      zoningCode: String(selectedFarm.rawProperties?.ZONING ?? selectedFarm.rawProperties?.zoning ?? 'Agricultural'),
    });
  }, [selectedFarm]);

  const farmTier = DOSSIER_TIERS.PROVINCIAL_FARM;
  const teamPlan = PLAN_CATALOG.team;
  const enterprisePlan = PLAN_CATALOG.enterprise;
  const popiaNotice = getPopiaWarrantyNotice();

  const checkoutFarmMetadata = selectedFarm
    ? {
        prclKey: selectedFarm.prclKey,
        farmName: selectedFarm.farmName,
        portionNo: selectedFarm.portionNo,
        district: selectedFarm.district,
        municipality: selectedFarm.municipality,
        rdName: selectedFarm.rdName,
        areaM2: selectedFarm.areaM2,
        csgLink: selectedFarm.csgLink,
      }
    : null;

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-10">
        {/* Breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="flex items-center justify-between gap-4 flex-wrap text-xs font-mono text-fg-secondary uppercase tracking-wider"
        >
          <div className="flex items-center gap-2">
            <Link
              to="/"
              className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <ArrowRight className="w-3 h-3 rotate-180" aria-hidden="true" /> Home
            </Link>
            <span aria-hidden="true">&rsaquo;</span>
            <span className="text-fg-primary">Western Cape Farm Screener</span>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyShareLink()}
            className="inline-flex min-h-[44px] items-center gap-1.5 px-3 py-2 rounded-lg border border-border-control bg-elevated text-fg-secondary hover:bg-muted hover:text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            Copy share link
          </button>
        </nav>

        {/* Hero Header */}
        <header className="space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-primary-500/40 text-primary-300 text-xs font-semibold tracking-wide uppercase">
            <ShieldAlert className="w-4 h-4" aria-hidden="true" />
            Western Cape Rural Land Due Diligence
          </div>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-fg-primary max-w-4xl">
            Western Cape Farm SALA &amp; DWS WARMS Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Screen Western Cape farm portions for Subdivision of Agricultural Land Act 70 of 1970 (SALA)
            restriction triggers and National Water Act 36 of 1998 Section 21 water-use obligations before
            signing an offer. No account required to preview or purchase a cryptographically sealed
            provincial farm PDF dossier.
          </p>
        </header>

        {/* Search & District Filter Bar */}
        <section
          aria-label="Search Western Cape farms"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
        >
          <form onSubmit={handleFormSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1">
              <label
                htmlFor="farm-screener-search"
                className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary mb-1.5"
              >
                Search by SG21 Parcel Key, Farm Name, Portion, Registration Division, or District
              </label>
              <input
                id="farm-screener-search"
                type="text"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder="e.g. Cape Winelands, Overberg, RIVERSDALE, 44/162, or W053C009..."
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-border-control bg-canvas text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={isSearching}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-primary-600 hover:bg-primary-700 text-fg-primary text-sm font-bold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Search className="w-4 h-4" aria-hidden="true" />
                {isSearching ? 'Searching…' : 'Screen Farm'}
              </button>
            </div>
          </form>

          {/* District Quick-Filter Chips */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs font-semibold text-fg-secondary uppercase tracking-wider mr-1">
              Browse districts:
            </span>
            {RURAL_DISTRICT_FILTERS.map((district) => {
              const isActive = activeQuery.toLowerCase() === district.toLowerCase();
              return (
                <button
                  key={district}
                  type="button"
                  onClick={() => handleDistrictSelect(district)}
                  aria-pressed={isActive}
                  className={`inline-flex min-h-[44px] items-center px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    isActive
                      ? 'border-primary-500 bg-primary-600/20 text-primary-300'
                      : 'border-border-control bg-canvas text-fg-secondary hover:border-primary-500/60 hover:text-fg-primary'
                  }`}
                >
                  {district}
                </button>
              );
            })}
          </div>

          {searchError && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 text-sm text-state-error flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{searchError}</span>
            </div>
          )}
        </section>

        {/* Zero Matches — Honest Fail-Closed Notice */}
        {hasSearched && !isSearching && results.length === 0 && !searchError && (
          <section
            data-testid="farm-screener-zero-matches"
            aria-label="No matching farm portion found"
            className="rounded-2xl border border-state-warning/40 bg-elevated p-6 sm:p-8 space-y-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-2">
                <h2 className="text-lg font-bold text-fg-primary">
                  No matching farm portion found in the public seed dataset
                </h2>
                <p className="text-sm text-fg-secondary leading-relaxed">
                  No Western Cape farm parcel matched <strong className="text-fg-primary">&ldquo;{activeQuery}&rdquo;</strong> in
                  our 200-parcel Western Cape Surveyor-General public preview dataset. CapeWise fails closed
                  when a parcel is unseeded and never fabricates Subdivision of Agricultural Land Act 70 of 1970
                  exemptions or water-use clearances.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2 text-xs text-fg-secondary">
              <p className="font-semibold text-fg-primary">
                Manual SG21 parcel key guidance
              </p>
              <p className="leading-relaxed">
                Locate the 21-digit or 26-character Surveyor-General parcel key (for example, starting with{' '}
                <span className="font-mono text-fg-primary">W053C009...</span> or{' '}
                <span className="font-mono text-fg-primary">W042C064...</span>) on the parent title deed
                or Chief Surveyor-General diagram, or search by Registration Division or District name above.
                For unseeded rural mandates, request a custom Western Cape parcel screening through our team.
              </p>
            </div>

            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/pilot"
                className="inline-flex min-h-[44px] items-center gap-2 px-4 py-2.5 rounded-xl bg-primary-600 hover:bg-primary-700 text-fg-primary text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Request Unseeded Farm Screening (/pilot)
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
              <Link
                to="/support"
                className="inline-flex min-h-[44px] items-center gap-2 px-4 py-2.5 rounded-xl border border-border-control bg-canvas hover:bg-muted text-fg-primary text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Contact Support &amp; Conveyancer Desk
              </Link>
            </div>
          </section>
        )}

        {/* Portion Disambiguation List (Multiple Matches) */}
        {results.length > 1 && (
          <section
            data-testid="farm-screener-disambiguation"
            aria-label="Matching Western Cape farm portions"
            className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  {selectedFarm ? 'Switch matching farm portion' : 'Select a farm portion to screen'}
                </h2>
                <p className="text-xs text-fg-secondary">
                  Showing {results.length} matching Western Cape Surveyor-General portions
                  {activeQuery ? ` for "${activeQuery}"` : ' (Cape Winelands preview)'}.
                </p>
              </div>
            </div>

            <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {results.map((farm) => {
                const isSelected = selectedFarm?.prclKey === farm.prclKey;
                return (
                  <li key={farm.prclKey}>
                    <button
                      type="button"
                      onClick={() => handleSelectFarm(farm)}
                      aria-pressed={isSelected}
                      className={`w-full min-h-[44px] text-left p-3.5 rounded-xl border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                        isSelected
                          ? 'border-primary-500 bg-primary-600/15'
                          : 'border-border-default bg-canvas hover:border-primary-500/60 hover:bg-canvas/80'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-fg-primary truncate">
                            {farm.farmName} — Portion {farm.portionNo}
                          </p>
                          <p className="text-xs text-fg-secondary mt-0.5 flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                            <span>
                              {farm.district} · {farm.municipality}
                            </span>
                          </p>
                        </div>
                        {isSelected && (
                          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-primary-600/25 text-primary-300 border border-primary-500/40">
                            Selected
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-fg-secondary mt-2 break-all">
                        PRCL_KEY: {farm.prclKey}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Selected Farm Screening Results + Primary Provincial Farm Dossier CTA */}
        {selectedFarm && compliance && (
          <div data-testid="farm-screener-selected-panel" className="space-y-6">
            {/* Metadata & Primary CTA Banner */}
            <section
              aria-label="Selected Western Cape farm metadata"
              className="rounded-2xl border border-border-default bg-elevated p-6 sm:p-8 space-y-6"
            >
              <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
                <div className="space-y-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-primary-400 block">
                    Western Cape Provincial Cadastre
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-extrabold text-fg-primary">
                    {selectedFarm.farmName} — Portion {selectedFarm.portionNo}
                  </h2>
                  <p className="text-sm text-fg-secondary flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                    <span>
                      {selectedFarm.district} District · {selectedFarm.municipality} Local Municipality
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  {selectedFarm.csgLink && (
                    <a
                      href={selectedFarm.csgLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] items-center gap-1.5 px-4 py-2.5 rounded-xl border border-border-control bg-canvas text-fg-primary text-xs font-semibold hover:border-primary-500/60 hover:text-primary-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <ExternalLink className="w-4 h-4" aria-hidden="true" />
                      Chief Surveyor-General Diagram
                    </a>
                  )}
                  <button
                    type="button"
                    data-testid="buy-provincial-farm-dossier-cta"
                    onClick={() => setIsCheckoutOpen(true)}
                    className="inline-flex min-h-[44px] items-center gap-2 px-5 py-2.5 rounded-xl bg-primary-600 hover:bg-primary-700 text-fg-primary text-sm font-bold shadow-lg shadow-primary-600/20 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                    Buy Sealed Provincial Farm Dossier ({formatZar(farmTier.priceZar, WHOLE_ZAR_OPTIONS)})
                  </button>
                </div>
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
                <div className="p-3.5 rounded-xl bg-canvas border border-border-default">
                  <span className="text-[11px] uppercase font-bold text-fg-secondary block">
                    SG21 Parcel Key
                  </span>
                  <span className="font-mono font-semibold text-fg-primary break-all mt-1 block">
                    {selectedFarm.prclKey}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-canvas border border-border-default">
                  <span className="text-[11px] uppercase font-bold text-fg-secondary block">
                    Registration Division
                  </span>
                  <span className="font-semibold text-fg-primary mt-1 block">
                    {selectedFarm.rdName}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-canvas border border-border-default">
                  <span className="text-[11px] uppercase font-bold text-fg-secondary block">
                    District &amp; Municipality
                  </span>
                  <span className="font-semibold text-fg-primary mt-1 block">
                    {selectedFarm.district} ({selectedFarm.municipality})
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-canvas border border-border-default">
                  <span className="text-[11px] uppercase font-bold text-fg-secondary block">
                    Farm Extent
                  </span>
                  <span className="font-mono font-semibold text-fg-primary mt-1 block">
                    {selectedFarm.areaM2 !== null
                      ? `${Math.round(selectedFarm.areaM2).toLocaleString('en-ZA')} m² (${(selectedFarm.areaM2 / 10_000).toFixed(2)} ha)`
                      : 'Unverified'}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-canvas border border-border-default">
                  <span className="text-[11px] uppercase font-bold text-fg-secondary block">
                    Portion Identifier
                  </span>
                  <span className="font-mono font-semibold text-fg-primary mt-1 block">
                    {selectedFarm.portionNo}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-canvas border border-border-default">
                  <span className="text-[11px] uppercase font-bold text-fg-secondary block">
                    Municipal Agricultural Rates
                  </span>
                  <span className="font-semibold text-state-warning mt-1 block">
                    Fail-closed (verify with {selectedFarm.municipality})
                  </span>
                </div>
              </div>

              {/* POPIA Warranty Notice */}
              <p className="flex items-start gap-2 text-xs text-fg-secondary leading-relaxed pt-2 border-t border-border-default">
                <Shield className="w-4 h-4 shrink-0 mt-0.5 text-primary-400" aria-hidden="true" />
                <span>{popiaNotice}</span>
              </p>
            </section>

            {/* SALA Act 70 of 1970 & DWS WARMS Section 21 Screening Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* SALA Screening Card */}
              <section
                aria-label="SALA Act 70 of 1970 screening"
                className="rounded-2xl border border-border-default bg-elevated p-6 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <ShieldAlert className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <h3 className="text-base font-bold text-fg-primary">
                        SALA Act 70 of 1970 Screening
                      </h3>
                      <p className="text-xs text-fg-secondary">
                        {compliance.sala.statute}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-state-warning/15 text-state-warning border border-state-warning/30 max-w-full">
                    {compliance.sala.statusLabel}
                  </span>
                </div>

                <ul className="space-y-3">
                  {compliance.sala.triggers.map((trigger) => (
                    <li
                      key={trigger.code}
                      className="p-3.5 rounded-xl bg-canvas border border-border-default space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-fg-primary">
                          {trigger.label}
                        </span>
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0 ${
                            trigger.triggered
                              ? 'bg-state-warning/15 text-state-warning border border-state-warning/30'
                              : 'bg-muted text-fg-secondary border border-border-control'
                          }`}
                        >
                          {trigger.triggered ? 'Trigger Active' : 'Verify Manually'}
                        </span>
                      </div>
                      <p className="text-[11px] font-medium text-primary-300">
                        {trigger.statutoryReference}
                      </p>
                      <p className="text-xs text-fg-secondary leading-relaxed">
                        {trigger.detail}
                      </p>
                    </li>
                  ))}
                </ul>

                <p className="text-xs text-fg-secondary leading-relaxed rounded-xl bg-canvas border border-state-warning/30 p-3.5">
                  {compliance.sala.advisoryNotice}
                </p>
              </section>

              {/* DWS WARMS & National Water Act Section 21 Checklist */}
              <section
                aria-label="DWS WARMS and National Water Act Section 21 checklist"
                className="rounded-2xl border border-border-default bg-elevated p-6 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Droplets className="w-5 h-5 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <h3 className="text-base font-bold text-fg-primary">
                        DWS WARMS &amp; Section 21 Water Checklist
                      </h3>
                      <p className="text-xs text-fg-secondary">
                        {compliance.warms.statute}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-muted text-fg-secondary border border-border-control shrink-0">
                    {compliance.warms.verifiedCount}/{compliance.warms.totalCount} Verified
                  </span>
                </div>

                <ul className="space-y-3">
                  {compliance.warms.items.map((item) => (
                    <li
                      key={item.id}
                      className="p-3.5 rounded-xl bg-canvas border border-border-default space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-fg-primary">
                          {item.title}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0 ${
                            item.status === 'verified'
                              ? 'bg-state-success/15 text-state-success border border-state-success/30'
                              : 'bg-state-warning/15 text-state-warning border border-state-warning/30'
                          }`}
                        >
                          {item.status === 'verified' ? (
                            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Clock className="w-3 h-3" aria-hidden="true" />
                          )}
                          {item.status === 'verified' ? 'Verified' : 'Unverified'}
                        </span>
                      </div>
                      <p className="text-[11px] font-medium text-primary-300">
                        {item.section}
                      </p>
                      <p className="text-xs text-fg-secondary leading-relaxed">
                        {item.requirement}
                      </p>
                    </li>
                  ))}
                </ul>

                <p className="text-xs text-fg-secondary leading-relaxed rounded-xl bg-canvas border border-primary-500/30 p-3.5">
                  {compliance.warms.advisoryNotice}
                </p>
              </section>
            </div>

            {/* Statutory Disclaimer */}
            <div className="rounded-xl border border-border-default bg-elevated/70 p-4 text-xs text-fg-secondary leading-relaxed">
              {compliance.statutoryDisclaimer}
            </div>
          </div>
        )}

        {/* Agricultural Brokerage & Conveyancer Volume Upsell Band */}
        <section
          data-testid="farm-screener-brokerage-upsell"
          aria-label="Agricultural brokerage and conveyancer workspace plans"
          className="rounded-2xl border border-border-default bg-elevated p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary-400">
                <Users className="w-4 h-4" aria-hidden="true" />
                For Agricultural Brokerages &amp; Conveyancers
              </div>
              <h2 className="text-2xl font-extrabold text-fg-primary">
                Screening multiple Western Cape farm mandates every month?
              </h2>
              <p className="text-sm text-fg-secondary leading-relaxed">
                Replace {formatZar(farmTier.priceZar, WHOLE_ZAR_OPTIONS)} pay-per-dossier checkout with a
                multi-seat workspace built for rural property teams, agricultural valuations, and conveyancing
                practices.
              </p>
            </div>
            <Link
              to="/pilot"
              className="inline-flex min-h-[44px] items-center gap-2 px-4 py-2.5 rounded-xl border border-border-control bg-canvas hover:bg-muted text-fg-primary text-xs font-semibold transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Book a Brokerage Pilot
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Single-Parcel Pay-Per-Dossier Baseline */}
            <div className="rounded-xl border border-border-default bg-canvas p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                  Pay-Per-Parcel
                </span>
                <h3 className="text-lg font-bold text-fg-primary">Single Farm Dossier</h3>
                <p className="text-2xl font-mono font-extrabold text-fg-primary">
                  {formatZar(farmTier.priceZar, WHOLE_ZAR_OPTIONS)}
                  <span className="text-xs font-sans font-normal text-fg-secondary"> / parcel</span>
                </p>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  Best for once-off farm buyers checking a single Winelands, Overberg, or Garden Route portion.
                </p>
              </div>
              <ul className="space-y-2 text-xs text-fg-secondary border-t border-border-default pt-4">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                  <span>No subscription or sign-in required</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Sealed PDF with public /verify/:sealId link</span>
                </li>
              </ul>
            </div>

            {/* Team Plan from PLAN_CATALOG */}
            <div className="rounded-xl border border-primary-500 bg-primary-600/10 p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-primary-300">
                    Most Popular for Brokerages
                  </span>
                </div>
                <h3 className="text-lg font-bold text-fg-primary">{teamPlan.name} Workspace</h3>
                <p className="text-2xl font-mono font-extrabold text-primary-300">
                  {formatZar(teamPlan.monthlyPriceZar, WHOLE_ZAR_OPTIONS)}
                  <span className="text-xs font-sans font-normal text-fg-secondary"> / month</span>
                </p>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  {teamPlan.tagline}
                </p>
              </div>
              <div className="space-y-4">
                <ul className="space-y-2 text-xs text-fg-secondary border-t border-primary-500/30 pt-4">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Up to {teamPlan.maxUsers} workspace seats</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{teamPlan.exportQuota.toLocaleString('en-ZA')} monthly dossier &amp; CSV exports</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Team role permissions &amp; VAT-ready invoicing</span>
                  </li>
                </ul>
                <Link
                  to="/sign-up?plan=team"
                  className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary-600 hover:bg-primary-700 text-fg-primary text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Start {teamPlan.name} Workspace
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            {/* Enterprise Plan from PLAN_CATALOG */}
            <div className="rounded-xl border border-border-default bg-canvas p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                  High-Volume Conveyancing
                </span>
                <h3 className="text-lg font-bold text-fg-primary">{enterprisePlan.name} Workspace</h3>
                <p className="text-2xl font-mono font-extrabold text-fg-primary">
                  {formatZar(enterprisePlan.monthlyPriceZar, WHOLE_ZAR_OPTIONS)}
                  <span className="text-xs font-sans font-normal text-fg-secondary"> / month</span>
                </p>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  {enterprisePlan.tagline}
                </p>
              </div>
              <div className="space-y-4">
                <ul className="space-y-2 text-xs text-fg-secondary border-t border-border-default pt-4">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Up to {enterprisePlan.maxUsers} workspace seats</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{enterprisePlan.exportQuota.toLocaleString('en-ZA')} monthly dossier &amp; CSV exports</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Custom branding, API access &amp; dedicated onboarding</span>
                  </li>
                </ul>
                <Link
                  to="/pilot?plan=enterprise"
                  className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-border-control bg-elevated hover:bg-muted text-fg-primary text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Request {enterprisePlan.name} Pilot
                </Link>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Lazy-loaded Guest Checkout Modal pre-selected to PROVINCIAL_FARM */}
      {isCheckoutOpen && checkoutFarmMetadata && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={checkoutFarmMetadata.portionNo}
            suburb={checkoutFarmMetadata.municipality}
            initialProfile="PROVINCIAL_FARM"
            farmMetadata={checkoutFarmMetadata}
            user={user}
          />
        </Suspense>
      )}
    </div>
  );
};
