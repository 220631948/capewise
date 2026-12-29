/**
 * ============================================================
 * FILE: src/pages/BuildingPlanScreenerPage.tsx
 * PURPOSE:
 *   Public route (/building-plans) allowing homebuyers, estate agents, and
 *   conveyancers to screen Cape Town erven against the official City of Cape
 *   Town 2014–2026 Building Plan Approvals register without signing in,
 *   paired with plain-language pre-Offer-to-Purchase risk guidance and
 *   pre-filled R199/R450 due-diligence dossier checkout hooks.
 *
 * RESPONSIBILITIES:
 *   - Render a .public-editorial screener page under PublicLayout
 *   - Synchronize ?erf=&suburb= URL query parameters for shareable lookups
 *   - Provide an erf number and suburb lookup form with optional debounced
 *     public /api/search parcel suggestion support
 *   - Render results through DevelopmentPrecedentCard across
 *     TIER_1_OFFICIAL_REGISTER, NO_RECORD_ON_REGISTER, and UPSTREAM_UNAVAILABLE
 *   - Present plain-language pre-OTP risk guidance without clearance claims
 *   - Open lazy-loaded CommercialSnapshotCheckoutModal pre-filled for R199
 *     (TIER_1_FACTUAL) or R450 (TIER_2_FEASIBILITY), plus deep link to /app/map
 *
 * ARCHITECTURE ROLE:
 *   Public page route ('/building-plans') under PublicLayout. Never imports
 *   GIS vendor chunks; lazy-loads CommercialSnapshotCheckoutModal on demand.
 *
 * KEY ELEMENTS:
 *   - BuildingPlanScreenerPage (exported functional component)
 *   - buildBuildingPlansPath() URL helper
 *
 * DEPENDENCIES:
 *   - react, react-dom (createPortal), react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (optional read)
 *   - @/services/planning/developmentPrecedentClient
 *   - @/components/planning/DevelopmentPrecedentCard
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *
 * DATA FLOW:
 *   Input:  URL ?erf=&suburb= query params or user form / /api/search input
 *   Output: Official CoCT register summary, pre-OTP guidance, and pre-filled
 *           dossier checkout modal trigger
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial release for the public building plan screener and
 *     guest dossier conversion funnel.
 *
 * AI AGENT NOTES:
 *   - Respect COCT_COMMERCIAL_CLEARANCE_APPROVED = false and
 *     WD_STAT_01_NO_PI_CLEARED = false: keep the screener free, show full CoCT
 *     attribution and licence text, and never display clearance or warranty
 *     badges.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded and avoid importing GIS
 *     vendor chunks into the public shell.
 * ============================================================
 */

import React, {
  Suspense,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  Building2,
  FileText,
  Info,
  Link as LinkIcon,
  Map as MapIcon,
  RefreshCw,
  Search,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { AuthContext } from '@/contexts/AuthContext';
import { DevelopmentPrecedentCard } from '@/components/planning/DevelopmentPrecedentCard';
import { Button } from '@/components/ui/Button';
import type { DevelopmentPrecedentResult } from '@/types/developmentPrecedent';
import type { DossierProfile } from '@/components/commercial/DossierTierComparisonTable';
import {
  fetchPublicBuildingPlanScreen,
  type DevelopmentPrecedentClientDeps,
  type DevelopmentPrecedentFetchOutcome,
} from '@/services/planning/developmentPrecedentClient';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

const SLOW_NETWORK_MS = 6000;
const SEARCH_DEBOUNCE_MS = 350;

export interface ParcelSearchSuggestion {
  id: string;
  label: string;
  erfNumber: string;
  suburb: string;
}

type ScreenerState =
  | { kind: 'idle' }
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; result: DevelopmentPrecedentResult }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

export interface BuildingPlanScreenerPageProps {
  clientDeps?: Omit<DevelopmentPrecedentClientDeps, 'getToken'>;
}

export function buildBuildingPlansPath(erf?: string | null, suburb?: string | null): string {
  const params = new URLSearchParams();
  const cleanErf = erf?.trim();
  const cleanSuburb = suburb?.trim();
  if (cleanErf) params.set('erf', cleanErf);
  if (cleanSuburb) params.set('suburb', cleanSuburb);
  const qs = params.toString();
  return qs ? `/building-plans?${qs}` : '/building-plans';
}

function parseSearchSuggestions(payload: unknown): ParcelSearchSuggestion[] {
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;
  const rawList = Array.isArray(record.hits)
    ? record.hits
    : Array.isArray(record.results)
      ? record.results
      : Array.isArray(record.data)
        ? record.data
        : [];

  const suggestions: ParcelSearchSuggestion[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawErf = obj.erfNumber ?? obj.erf ?? obj.PRTY_NMBR;
    const rawSuburb = obj.suburb ?? obj.OFC_SBRB_NAME;
    const erfNumber = typeof rawErf === 'string' || typeof rawErf === 'number' ? String(rawErf).trim() : '';
    const suburb = typeof rawSuburb === 'string' ? rawSuburb.trim() : '';
    if (!erfNumber || !suburb) continue;

    const dedupeKey = `${erfNumber.toUpperCase()}|${suburb.toUpperCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `Erf ${erfNumber}, ${suburb}`;
    const id = typeof obj.objectID === 'string' ? obj.objectID : typeof obj.id === 'string' ? obj.id : dedupeKey;
    suggestions.push({ id, label: name, erfNumber, suburb });
    if (suggestions.length >= 5) break;
  }

  return suggestions;
}

export const BuildingPlanScreenerPage: React.FC<BuildingPlanScreenerPageProps> = ({
  clientDeps,
}) => {
  useRouteMeta({
    title: 'Cape Town Building Plan Approval Screener — CapeWise GIS',
    description:
      'Free pre-Offer-to-Purchase screener for City of Cape Town 2014–2026 building plan approvals by erf number and suburb, with risk guidance and due-diligence dossiers.',
  });

  const authContext = useContext(AuthContext);
  const user = authContext?.user ?? null;

  const [searchParams, setSearchParams] = useSearchParams();
  const initialErf = searchParams.get('erf')?.trim() ?? '';
  const initialSuburb = searchParams.get('suburb')?.trim() ?? '';

  const [erfInput, setErfInput] = useState(initialErf);
  const [suburbInput, setSuburbInput] = useState(initialSuburb);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [state, setState] = useState<ScreenerState>({ kind: 'idle' });
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<ParcelSearchSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const runIdRef = useRef(0);
  const lastSubmittedRef = useRef<{ erfNumber: string; suburb: string } | null>(null);

  const executeLookup = useCallback(
    (erfNumber: string, suburb: string, syncUrl: boolean) => {
      const cleanErf = erfNumber.trim();
      const cleanSuburb = suburb.trim();

      if (!cleanErf || !cleanSuburb) {
        setValidationError('Enter both an erf number and a suburb to screen the municipal register.');
        return;
      }

      setValidationError(null);
      lastSubmittedRef.current = { erfNumber: cleanErf, suburb: cleanSuburb };

      if (syncUrl) {
        const nextParams = new URLSearchParams();
        nextParams.set('erf', cleanErf);
        nextParams.set('suburb', cleanSuburb);
        setSearchParams(
          (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
          { replace: true },
        );
      }

      const runId = ++runIdRef.current;
      setState({ kind: 'loading', slow: false });
      const slowTimer = setTimeout(() => {
        if (runIdRef.current === runId) {
          setState({ kind: 'loading', slow: true });
        }
      }, SLOW_NETWORK_MS);

      fetchPublicBuildingPlanScreen({ erfNumber: cleanErf, suburb: cleanSuburb }, clientDeps)
        .then((outcome: DevelopmentPrecedentFetchOutcome) => {
          clearTimeout(slowTimer);
          if (runIdRef.current !== runId) return;
          switch (outcome.kind) {
            case 'ok':
            case 'unavailable':
              setState({ kind: 'ready', result: outcome.result });
              break;
            case 'offline':
              setState({ kind: 'offline' });
              break;
            case 'error':
              setState({ kind: 'error', message: outcome.message });
              break;
            case 'unauthorized':
            case 'forbidden':
              setState({
                kind: 'error',
                message: 'The public building plan screener could not be reached right now. Please try again.',
              });
              break;
          }
        })
        .catch(() => {
          clearTimeout(slowTimer);
          if (runIdRef.current !== runId) return;
          setState({
            kind: 'error',
            message: 'Building plan history could not be loaded right now. Please try again.',
          });
        });
    },
    [clientDeps, setSearchParams],
  );

  // Auto-run lookup on initial load when ?erf=&suburb= are present in the URL.
  const initialLookupTriggeredRef = useRef(false);
  useEffect(() => {
    if (initialLookupTriggeredRef.current) return;
    initialLookupTriggeredRef.current = true;
    if (initialErf && initialSuburb) {
      executeLookup(initialErf, initialSuburb, false);
    }
  }, [initialErf, initialSuburb, executeLookup]);

  // Debounced optional public /api/search parcel suggestions.
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setIsSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setIsSearching(true);
      const fetchImpl = clientDeps?.fetchImpl ?? fetch;
      fetchImpl(`/api/search?q=${encodeURIComponent(trimmed)}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) return [];
          const json = await res.json();
          return parseSearchSuggestions(json);
        })
        .then((parsed) => {
          if (!controller.signal.aborted) {
            setSuggestions(parsed);
            setIsSearching(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSuggestions([]);
            setIsSearching(false);
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, clientDeps]);

  const handleSubmit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    executeLookup(erfInput, suburbInput, true);
  };

  const handleSelectSuggestion = (suggestion: ParcelSearchSuggestion) => {
    setErfInput(suggestion.erfNumber);
    setSuburbInput(suggestion.suburb);
    setSearchQuery('');
    setSuggestions([]);
    executeLookup(suggestion.erfNumber, suggestion.suburb, true);
  };

  const handleRetry = () => {
    const target = lastSubmittedRef.current ?? { erfNumber: erfInput, suburb: suburbInput };
    executeLookup(target.erfNumber, target.suburb, true);
  };

  const resolvedErf =
    (state.kind === 'ready' ? state.result.erfNumber : null) ?? erfInput.trim();
  const resolvedSuburb =
    (state.kind === 'ready' ? state.result.suburb : null) ?? suburbInput.trim();

  const mapHref = useMemo(() => {
    const params = new URLSearchParams();
    if (resolvedErf) params.set('erf', resolvedErf);
    if (resolvedSuburb) params.set('allotmentArea', resolvedSuburb);
    const qs = params.toString();
    return qs ? `/app/map?${qs}` : '/app/map';
  }, [resolvedErf, resolvedSuburb]);

  const checkoutModal =
    checkoutProfile !== null ? (
      <Suspense fallback={null}>
        <CommercialSnapshotCheckoutModal
          isOpen={true}
          onClose={() => setCheckoutProfile(null)}
          erfNumber={resolvedErf}
          suburb={resolvedSuburb}
          user={user}
          initialProfile={checkoutProfile}
        />
      </Suspense>
    ) : null;

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-6xl mx-auto flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Building Plan Screener</span>
      </nav>

      <div className="max-w-6xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Building2 className="w-4 h-4" aria-hidden="true" />
            Free Public Municipal Tool · 2014–2026 Register
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Cape Town Building Plan Approval Screener
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed max-w-3xl">
            Screen any City of Cape Town erf number and suburb against the official 2014–2026
            building plan approvals register before signing an Offer to Purchase. Free to use with
            no account required.
          </p>
        </header>

        {/* Lookup Form & Optional Parcel Search */}
        <section
          aria-labelledby="screener-lookup-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="screener-lookup-heading" className="text-lg font-semibold text-fg-primary">
              Look up a Cape Town parcel
            </h2>
            <button
              type="button"
              onClick={() => {
                setErfInput('20488');
                setSuburbInput('HUNTERS CREEK');
                executeLookup('20488', 'HUNTERS CREEK', true);
              }}
              className="inline-flex min-h-[44px] items-center rounded-lg border border-border-default bg-muted px-3 py-1.5 text-xs font-medium text-primary-400 hover:bg-surface-800 transition-colors cursor-pointer focus-ring"
            >
              Try example: Erf 20488, Hunters Creek
            </button>
          </div>

          {/* Optional public /api/search parcel suggestion helper */}
          <div className="space-y-2">
            <label
              htmlFor="screener-search-input"
              className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
            >
              Optional parcel search (address, erf, or suburb)
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-secondary"
                aria-hidden="true"
              />
              <input
                id="screener-search-input"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search e.g. Camps Bay, 20488, or street name..."
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-muted pl-10 pr-4 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-ring"
              />
            </div>
            {isSearching && (
              <p className="text-xs text-fg-secondary" aria-live="polite">
                Searching Cape Town parcels…
              </p>
            )}
            {suggestions.length > 0 && (
              <ul
                aria-label="Parcel suggestions"
                className="rounded-xl border border-border-default bg-surface-900 divide-y divide-border-default overflow-hidden"
              >
                {suggestions.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectSuggestion(item)}
                      className="w-full min-h-[44px] px-4 py-2.5 text-left text-sm text-fg-primary hover:bg-muted transition-colors flex flex-wrap items-center justify-between gap-2 cursor-pointer focus-ring"
                    >
                      <span className="font-medium">{item.label}</span>
                      <span className="text-xs font-mono text-fg-secondary">
                        Erf {item.erfNumber} · {item.suburb}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-4 space-y-1.5">
              <label
                htmlFor="screener-erf-input"
                className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
              >
                Erf number
              </label>
              <input
                id="screener-erf-input"
                name="erf"
                type="text"
                inputMode="numeric"
                value={erfInput}
                onChange={(e) => setErfInput(e.target.value)}
                placeholder="e.g. 20488"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-muted px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-ring"
              />
            </div>

            <div className="sm:col-span-5 space-y-1.5">
              <label
                htmlFor="screener-suburb-input"
                className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
              >
                Suburb
              </label>
              <input
                id="screener-suburb-input"
                name="suburb"
                type="text"
                value={suburbInput}
                onChange={(e) => setSuburbInput(e.target.value)}
                placeholder="e.g. HUNTERS CREEK"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-muted px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-ring"
              />
            </div>

            <div className="sm:col-span-3">
              <Button
                type="submit"
                variant="primary"
                className="w-full min-h-[44px] font-semibold"
                disabled={state.kind === 'loading'}
              >
                <Search className="h-4 w-4 mr-2" aria-hidden="true" />
                {state.kind === 'loading' ? 'Screening…' : 'Screen building plans'}
              </Button>
            </div>
          </form>

          {validationError && (
            <p role="alert" className="text-sm text-state-error">
              {validationError}
            </p>
          )}
        </section>

        {/* Results + Pre-OTP Guidance & Dossier Funnel */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left column: Register Result */}
          <div className="lg:col-span-7 space-y-4">
            {state.kind === 'idle' && (
              <div className="rounded-2xl border border-border-default bg-elevated p-6 space-y-3">
                <div className="flex items-center gap-2 text-fg-primary font-semibold">
                  <Info className="h-5 w-5 text-primary-400" aria-hidden="true" />
                  <span>Ready to check the official CoCT building plan register</span>
                </div>
                <p className="text-sm text-fg-secondary leading-relaxed">
                  Enter an erf number and suburb above to view recorded submission, approval,
                  commencement, and completion dates from the City of Cape Town Open Data register
                  (2014–2026). Every lookup returns full municipal provenance and statutory notices.
                </p>
              </div>
            )}

            {state.kind === 'loading' && (
              <div
                className="rounded-2xl border border-border-default bg-elevated p-6"
                aria-busy="true"
                aria-live="polite"
              >
                <div className="h-5 w-2/5 rounded bg-muted animate-pulse" />
                <div className="mt-4 h-3 w-4/5 rounded bg-muted animate-pulse" />
                <div className="mt-2 h-3 w-3/5 rounded bg-muted animate-pulse" />
                {state.slow && (
                  <p className="mt-4 text-xs text-fg-secondary">
                    The City of Cape Town building-plan register is responding slowly — still working…
                  </p>
                )}
              </div>
            )}

            {state.kind === 'ready' && (
              <div className="space-y-4">
                <DevelopmentPrecedentCard result={state.result} />

                {state.result.evidenceTier === 'UPSTREAM_UNAVAILABLE' && (
                  <div className="rounded-xl border border-border-default bg-elevated p-4 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-fg-secondary">
                      The municipal register could not be reached. No clearance or refusal was
                      inferred.
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="min-h-[44px]"
                      onClick={handleRetry}
                    >
                      <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                      Retry lookup
                    </Button>
                  </div>
                )}
              </div>
            )}

            {state.kind === 'offline' && (
              <div className="rounded-2xl border border-border-default bg-elevated p-6 space-y-3">
                <div className="flex items-start gap-3">
                  <WifiOff className="mt-0.5 h-5 w-5 text-fg-secondary shrink-0" aria-hidden="true" />
                  <p className="text-sm text-fg-secondary">
                    You appear to be offline or the request timed out. Check your connection and
                    retry the register lookup.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-[44px]"
                  onClick={handleRetry}
                >
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry lookup
                </Button>
              </div>
            )}

            {state.kind === 'error' && (
              <div
                className="rounded-2xl border border-state-error/40 bg-elevated p-6 space-y-3"
                role="alert"
              >
                <p className="text-sm text-state-error">{state.message}</p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-[44px]"
                  onClick={handleRetry}
                >
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry lookup
                </Button>
              </div>
            )}

            {/* Pre-filled Dossier Conversion Funnel & Live Map Deep Link */}
            <section
              aria-labelledby="dossier-funnel-heading"
              className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="space-y-1">
                <h2 id="dossier-funnel-heading" className="text-lg font-semibold text-fg-primary">
                  Order a sealed pre-purchase due-diligence dossier
                </h2>
                <p className="text-sm text-fg-secondary">
                  Need zoning rules, municipal valuation context, heritage overlays, and a
                  cryptographically sealed PDF for your Offer to Purchase or client file? Checkout
                  instantly as a guest via PayFast
                  {resolvedErf && resolvedSuburb
                    ? ` — pre-filled for Erf ${resolvedErf}, ${resolvedSuburb}.`
                    : '.'}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-border-default bg-muted p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-fg-primary">Factual Dossier</span>
                      <span className="font-mono text-sm font-bold text-primary-400">R199</span>
                    </div>
                    <p className="text-xs text-fg-secondary">
                      Parcel identity, zoning summary, municipal valuation roll context, and
                      building-plan register snapshot.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    className="w-full min-h-[44px]"
                    onClick={() => setCheckoutProfile('TIER_1_FACTUAL')}
                  >
                    <FileText className="h-4 w-4 mr-1.5" aria-hidden="true" />
                    Order Factual Dossier (R199)
                  </Button>
                </div>

                <div className="rounded-xl border border-border-default bg-muted p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-fg-primary">
                        Full Feasibility Dossier
                      </span>
                      <span className="font-mono text-sm font-bold text-primary-400">R450</span>
                    </div>
                    <p className="text-xs text-fg-secondary">
                      Complete DMS 2015 rights matrix, statutory overlay screening, departure delta
                      analysis, and sealed PDF report.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full min-h-[44px]"
                    onClick={() => setCheckoutProfile('TIER_2_FEASIBILITY')}
                  >
                    <FileText className="h-4 w-4 mr-1.5" aria-hidden="true" />
                    Order Feasibility Dossier (R450)
                  </Button>
                </div>
              </div>

              <div className="pt-2 border-t border-border-default flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-fg-secondary">
                  Want to inspect parcel boundaries, zoning overlays, and neighbouring erven?
                </span>
                <Link
                  to={mapHref}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-default bg-muted px-4 py-2 text-xs font-semibold text-primary-400 hover:bg-surface-800 transition-colors focus-ring"
                >
                  <MapIcon className="h-4 w-4" aria-hidden="true" />
                  Inspect on Live Map
                </Link>
              </div>
            </section>
          </div>

          {/* Right column: Pre-OTP Risk Guidance */}
          <aside
            aria-labelledby="pre-otp-guidance-heading"
            className="lg:col-span-5 rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-state-warning shrink-0" aria-hidden="true" />
              <h2 id="pre-otp-guidance-heading" className="text-lg font-semibold text-fg-primary">
                Pre-Offer-to-Purchase risk guidance
              </h2>
            </div>

            <p className="text-xs text-fg-secondary leading-relaxed">
              Plain-language checklist for homebuyers, estate agents, and conveyancers interpreting
              City of Cape Town building plan records before signing an Offer to Purchase (OTP).
            </p>

            <ul className="space-y-3 text-sm">
              <li className="rounded-xl border border-border-default bg-muted p-4 space-y-1">
                <h3 className="text-sm font-semibold text-fg-primary">
                  1. Missing approvals (No record on register)
                </h3>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  An empty result is an absence of record — never a municipal refusal and never a
                  statement that existing structures are lawful. If you see extensions, carports,
                  flatlets, or swimming pools on site, ask the seller for stamped approved plans
                  before signing an OTP.
                </p>
              </li>

              <li className="rounded-xl border border-border-default bg-muted p-4 space-y-1">
                <h3 className="text-sm font-semibold text-fg-primary">
                  2. Uncompleted stages (Submitted, Approved, or Commenced)
                </h3>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  A plan recorded as Submitted, Approved, or Commenced without a completion date
                  does not confirm a final inspection or Occupancy Certificate was issued. Banks
                  and conveyancers may flag unfinalised building work during bond registration.
                </p>
              </li>

              <li className="rounded-xl border border-border-default bg-muted p-4 space-y-1">
                <h3 className="text-sm font-semibold text-fg-primary">
                  3. Pre-2014 register coverage gaps
                </h3>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  The published open-data register covers City approvals from 2014 to 2026
                  (submission dates from 2007-03-06 to 2026-06-23). Older homes may have valid
                  paper plans archived at the local City of Cape Town District Planning Office that
                  do not appear in this digital register.
                </p>
              </li>
            </ul>

            <div className="rounded-xl border border-border-default bg-surface-900 p-4 flex items-start gap-2.5 text-xs text-fg-secondary leading-relaxed">
              <ShieldCheck className="mt-0.5 h-4 w-4 text-primary-400 shrink-0" aria-hidden="true" />
              <span>
                This public screener is free, non-commercial, and advisory only. It does not issue
                municipal clearance, compliance determinations, or bank-submission warranties.
                Confirm all building-plan records directly with the City of Cape Town.
              </span>
            </div>
          </aside>
        </div>

        <footer className="rounded-xl border border-surface-800 bg-surface-900 p-5 text-xs text-surface-300 flex flex-wrap items-center justify-between gap-3">
          <span>
            Data source: City of Cape Town Open Data Portal — Building Plan Approvals (2014–2026).
            Advisory screening only; confirm statutory records with the City of Cape Town.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/sources"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Data Catalog
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Terms of Use
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Privacy Policy
            </Link>
            <Link
              to="/paia"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              PAIA Manual
            </Link>
          </div>
        </footer>
      </div>

      {checkoutModal &&
        (typeof document !== 'undefined' ? createPortal(checkoutModal, document.body) : checkoutModal)}
    </div>
  );
};
